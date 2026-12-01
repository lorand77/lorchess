"use strict";

// REST persistence for AI games. The browser is authoritative for its own solo
// game (it runs the rules and the engine), so the server simply records what
// the client reports — there's no move validation here. That trust is why the
// write routes accept AI games only: a PvP game is validated and recorded by
// the socket handlers, and its record must not be editable from here.
// Also the game lists, a game for the replay, and stars: a user may star any
// game that is over (anyone may replay it), up to STAR_LIMIT, and only they
// ever see their stars.

const express = require("express");
const queries = require("../db/queries");
const { requireAuth } = require("../auth/middleware");
const { STANDARD_START, Chess } = require("../shared/chess");
const { aiLevelOf, aiLevelForDepth } = require("../shared/aiLevels");
const { resolveVariant, variantLabel, hasBot, startOf, isFourPlayer, isFreeForAll } = require("../shared/variants");
const { createEngine } = require("../shared/engines");
const { moveFromUci } = require("../shared/uci");
const chess960 = require("../shared/chess960");
const config = require("../config");
const achievements = require("../achievements/service");
const fourGames = require("./fourGames");
const handBrain = require("./handBrain");

const router = express.Router();

// The reserved AI account id (seeded in db/index.js). Games store it as the
// white_id/black_id of the AI side; individual AI moves record by_user = NULL.
const AI_ID = queries.getUserByUsername.get(config.AI_USERNAME).id;

// How many games one user may have starred.
const STAR_LIMIT = 500;

const VALID_RESULTS = new Set(["1-0", "0-1", "1/2-1/2"]);
// The ways the client's rules engine can end a game (terminationReason in
// ui.js). Anything else is refused: the value is stored and later shown in the
// game history, so it must never be free text.
// Every ending Chess.termination() can name, the variants' own included.
const VALID_TERMINATIONS = new Set([
  "checkmate", "stalemate", "insufficient", "threefold", "fifty-move",
  "explosion", "pawns captured", "all pieces lost", "no moves", "king in the centre", "three checks",
  "king captured", "horde captured", "race won", "race drawn", "flag captured", "out of moves",
]);

// The side to move: FEN's second field, or an infinite-chess position's first
// (ICN puts it first; a FEN's first field is the whole board, never "w" or "b").
const turnOf = (fen) => {
  const fields = String(fen).split(/\s+/);
  if (fields[0] === "w" || fields[0] === "b") return fields[0];
  return fields[1] === "b" ? "b" : "w";
};
// "A Chess960 game", "An Atomic game".
const aGame = (variant) => `${/^[AEIOU]/.test(variantLabel(variant)) ? "An" : "A"} ${variantLabel(variant)} game`;

router.use(requireAuth);

// Load a game for one of the write routes below: the session user must be a
// participant, and the game an AI game. PvP games belong to the socket layer.
function loadOwnAiGame(req, res) {
  const game = queries.getGameById.get(Number(req.params.id));
  if (!game) {
    res.status(404).json({ error: "No such game." });
    return null;
  }
  const uid = req.session.userId;
  if (game.white_id !== uid && game.black_id !== uid) {
    res.status(403).json({ error: "Not your game." });
    return null;
  }
  if (game.mode !== "ai") {
    res.status(403).json({ error: "PvP games are played over the socket." });
    return null;
  }
  return game;
}

// POST /api/games — create a new AI game for the current user.
router.post("/", (req, res) => {
  const { humanColor, level: levelKey, depth, startFen } = req.body || {};
  // Only a variant LorFish plays (the catalogue's `bot`).
  const variant = resolveVariant(req.body && req.body.variant);
  if (!hasBot(variant)) {
    return res.status(400).json({ error: `LorFish doesn't play ${variantLabel(variant)} yet.` });
  }
  const human = humanColor === "b" ? "b" : "w";
  const aiColor = human === "w" ? "b" : "w";
  const uid = req.session.userId;
  const whiteId = human === "w" ? uid : AI_ID;
  const blackId = human === "w" ? AI_ID : uid;
  const given = typeof startFen === "string" && startFen.trim() ? startFen.trim() : null;
  // Where the game starts. Standard chess takes any position the player
  // pastes; a variant starts from its own: a Chess960 back rank (drawn by the
  // page, and checked to be one), its fixed start, or the standard setup.
  const opening = startOf(variant);
  let fen;
  if (variant === "standard") fen = given || STANDARD_START;
  else if (opening === "setup") {
    // Hidden Armies: both armies as the page set them up (the player's, and
    // LorFish's drawn at random).
    if (!Chess.isHiddenSetupFen(given)) {
      return res.status(400).json({ error: `${aGame(variant)} starts from both armies' setups.` });
    }
    fen = given;
  } else if (opening === "shuffled") {
    if (!chess960.isStartFen(given)) {
      return res.status(400).json({ error: `${aGame(variant)} starts from a Chess960 position.` });
    }
    fen = given;
  } else {
    fen = opening || STANDARD_START;
    if (given && given !== fen) {
      return res.status(400).json({ error: `${aGame(variant)} starts from its own position.` });
    }
  }
  // The client's own board has already loaded this FEN, but the record must
  // not hold a position the rules engine refuses: everything that later
  // replays the game (review, achievements, history) runs it through loadFen.
  if (fen !== STANDARD_START) {
    try {
      const position = createEngine(variant);
      position.loadFen(fen);
      if (position.isGameOver()) {
        return res.status(400).json({ error: "The start position is already over. Choose an unfinished position." });
      }
    } catch (err) {
      return res.status(400).json({ error: `Invalid start position: ${err.message}` });
    }
  }
  // The level comes from the allowlist and the depth from the level, never
  // from the client. A bare depth is what a page loaded before levels existed
  // sends; it gets the level that depth stood for.
  const level = aiLevelOf(levelKey != null ? levelKey : aiLevelForDepth(depth));

  const info = queries.createGame.run(
    whiteId, blackId, "ai", aiColor, level.depth, level.key, fen, fen, turnOf(fen),
    null, null, 0, variant   // untimed, unrated
  );
  res.status(201).json({
    gameId: Number(info.lastInsertRowid),
    humanColor: human,
    aiColor,
    turn: turnOf(fen),
    variant,
  });
});

// A user's games, newest first. A four-player game's row has no White or
// Black, so it carries its `seats` instead, and `seat`, the user's colour.
// `starred` is the viewer's own star, whoever's list it is.
function gamesOf(userId, viewerId) {
  return withSeats(queries.listGamesForUser.all({ me: userId, viewer: viewerId }));
}
// A Fog of War game between people, still being played, lists without its
// position, which would show the whole board. (Against LorFish the page
// holds the whole game anyway.)
function withSeats(games) {
  return games.map((g) => ({
    ...g,
    starred: !!g.starred,
    ...(isFourPlayer(g.variant) ? { seats: seatsOf(g) } : {}),
    ...(g.variant === handBrain.VARIANT ? { brains: brainsOf(g) } : {}),
    ...(g.variant === "fog" && g.mode === "pvp" && g.status === "active" ? { current_fen: null } : {}),
    // Hidden Armies likewise, and its start, which shows the other army.
    ...(g.variant === "hidden" && g.mode === "pvp" && g.status === "active" ? { current_fen: null, start_fen: null } : {}),
  }));
}

// GET /api/games — the user's games, newest first.
router.get("/", (req, res) => {
  res.json(gamesOf(req.session.userId, req.session.userId));
});

// GET /api/games/starred — the games the user has starred, theirs or anyone's,
// newest game first. `seat` is null in a four-player game they didn't play.
router.get("/starred", (req, res) => {
  res.json(withSeats(queries.listStarredGames.all({ me: req.session.userId })));
});

// GET /api/games/user/:id — someone else's games, for the Games tab of their
// profile. LorFish is not a player, so it has no profile and no list.
router.get("/user/:id", (req, res) => {
  const id = Number(req.params.id);
  if (!Number.isInteger(id) || id <= 0) return res.status(400).json({ error: "Bad user id." });
  if (id === AI_ID || !queries.getActiveUserById.get(id)) {
    return res.status(404).json({ error: "No such player." });
  }
  res.json(gamesOf(id, req.session.userId));
});

// GET /api/games/:id — a single game with both player names and its full
// move list (san + uci + fen_after per ply) for the replay viewer. Anyone may
// replay a game that is over; one still in progress is its players' alone —
// everyone else watches it live, through the spectator room. A four-player
// game also carries its seats (seatsOf).
router.get("/:id", (req, res) => {
  const game = queries.getGameById.get(Number(req.params.id));
  if (!game) return res.status(404).json({ error: "No such game." });
  const uid = req.session.userId;
  const four = isFourPlayer(game.variant);
  const seated = game.white_id === uid || game.black_id === uid || (four && !!fourGames.colorIn(game.id, uid)) ||
    (game.variant === handBrain.VARIANT && !!handBrain.brainIn(game.id, uid));
  if (game.status === "active" && !seated) {
    return res.status(403).json({ error: "That game is still being played." });
  }
  const white = queries.getUserById.get(game.white_id);
  const black = queries.getUserById.get(game.black_id);
  // Fog of War between people, still being played (so asked by one of its
  // players): the position as they see it, and no moves, each of which holds
  // the whole board. Against LorFish the page holds the whole game anyway.
  if (game.variant === "fog" && game.mode === "pvp" && game.status === "active") {
    const view = createEngine("fog");
    view.loadFen(game.current_fen);
    const fog = view.fogView(game.white_id === uid ? "w" : "b");
    return res.json({
      ...game,
      current_fen: fog.fen,
      fog_view: fog,
      white_username: white ? white.username : "?",
      black_username: black ? black.username : "?",
      moves: [],
      match: null,
      seats: null,
      starred: !!queries.isGameStarred.get(uid, game.id),
    });
  }
  // Hidden Armies between people, still being played: the position as the
  // player sees it (the other army as tokens), no start and no moves, which
  // would show the other army. Before both have set up there is no position.
  if (game.variant === "hidden" && game.mode === "pvp" && game.status === "active") {
    let view = null;
    if (game.start_fen) {
      const real = createEngine("hidden");
      real.loadFen(game.start_fen);
      for (const m of queries.getMovesForGame.all(game.id)) real.makeMove(moveFromUci(real, m.uci));
      view = real.hiddenView(game.white_id === uid ? "w" : "b");
    }
    return res.json({
      ...game,
      start_fen: null,
      current_fen: view ? view.fen : null,
      hidden_view: view,
      white_username: white ? white.username : "?",
      black_username: black ? black.username : "?",
      moves: [],
      match: null,
      seats: null,
      starred: !!queries.isGameStarred.get(uid, game.id),
    });
  }
  res.json({
    ...game,
    white_username: white ? white.username : "?",
    black_username: black ? black.username : "?",
    moves: queries.getMovesForGame.all(game.id),
    match: game.match_id ? matchOf(game.match_id) : null,
    seats: four ? seatsOf(game) : null,
    brains: game.variant === handBrain.VARIANT ? brainsOf(game) : null,
    starred: !!queries.isGameStarred.get(uid, game.id),
  });
});

// GET /api/games/:id/star — whether the user has starred the game, for a page
// that has the game without it (the game page, once the game is over).
router.get("/:id/star", (req, res) => {
  const game = queries.getGameById.get(Number(req.params.id));
  if (!game) return res.status(404).json({ error: "No such game." });
  res.json({ starred: !!queries.isGameStarred.get(req.session.userId, game.id) });
});

// POST /api/games/:id/star — star the game ({ starred: true }) or take the star
// off ({ starred: false }). Any game that is over, since anyone may replay it;
// one still being played can be starred once it ends. Starring twice, or
// unstarring a game not starred, changes nothing.
router.post("/:id/star", (req, res) => {
  const game = queries.getGameById.get(Number(req.params.id));
  if (!game) return res.status(404).json({ error: "No such game." });
  const starred = req.body && req.body.starred;
  if (typeof starred !== "boolean") return res.status(400).json({ error: "Say starred: true or false." });
  const uid = req.session.userId;
  if (!starred) {
    queries.unstarGame.run(uid, game.id);
    return res.json({ ok: true, starred: false });
  }
  if (game.status === "active") {
    return res.status(409).json({ error: "A game can be starred once it is over." });
  }
  if (!queries.isGameStarred.get(uid, game.id) && queries.countStars.get(uid).n >= STAR_LIMIT) {
    return res.status(409).json({ error: `You can star up to ${STAR_LIMIT} games. Take the star off one first.` });
  }
  queries.starGame.run(uid, game.id);
  res.json({ ok: true, starred: true });
});

// A Hand and Brain game's Brains for the pages: each side's { id, username,
// bot } (White and Black are its Hands).
function brainsOf(game) {
  const out = {};
  for (const [c, id] of Object.entries(handBrain.brainsOf(game.id))) {
    const u = queries.getUserById.get(id);
    out[c] = { id, username: u ? u.username : "?", bot: id === AI_ID };
  }
  return out;
}

// A four-player game's seats for the pages: each colour's { id, username,
// bot }, `bot` for LorFish's, which has no profile to link to. Free-for-all's
// add how the player went out (`eliminated`, null while in) and, once it is
// over, their `points` and `place`.
function seatsOf(game) {
  const seats = {};
  for (const [c, s] of Object.entries(fourGames.seatsOf(game.id))) {
    const u = queries.getUserById.get(s.userId);
    seats[c] = { id: s.userId, username: u ? u.username : "?", bot: s.userId === AI_ID };
    if (isFreeForAll(game.variant)) Object.assign(seats[c], { eliminated: s.eliminated, points: s.points, place: s.place });
  }
  return seats;
}

// A Bughouse board's match, for the replay: its outcome, both boards' players,
// and both boards' moves in the order they were made — a board can't be
// replayed alone, since its pockets fill from the other.
function matchOf(matchId) {
  const match = queries.getMatchById.get(matchId);
  const name = (id) => {
    const u = queries.getUserById.get(id);
    return u ? u.username : "?";
  };
  return {
    id: match.id,
    status: match.status,
    result: match.result,
    termination: match.termination,
    decidedOn: match.decided_on,
    boards: queries.getMatchBoards.all(matchId).map((g) => ({
      id: g.id, board: g.board, white_username: name(g.white_id), black_username: name(g.black_id), result: g.result,
    })),
    moves: queries.getMovesForMatch.all(matchId).map((m) => ({ board: m.board, uci: m.uci, san: m.san })),
  };
}

// POST /api/games/:id/moves — append one move and advance the position.
router.post("/:id/moves", (req, res) => {
  const game = loadOwnAiGame(req, res);
  if (!game) return;
  if (game.status !== "active") {
    return res.status(409).json({ error: "Game is not active." });
  }
  const { ply, san, uci, fenAfter, byColor, premove } = req.body || {};
  if (
    !Number.isInteger(ply) ||
    typeof san !== "string" ||
    typeof uci !== "string" ||
    typeof fenAfter !== "string" ||
    (byColor !== "w" && byColor !== "b")
  ) {
    return res.status(400).json({ error: "Invalid move payload." });
  }

  // Map the mover's color to a user id; the AI side records as NULL.
  const moverId = byColor === "w" ? game.white_id : game.black_id;
  const byUser = moverId === AI_ID ? null : moverId;

  try {
    queries.insertMove.run(game.id, ply, san, uci, fenAfter, byUser, premove === true ? 1 : 0);
  } catch (err) {
    if (String(err.message).includes("UNIQUE")) {
      return res.status(409).json({ error: "Move already recorded." });
    }
    throw err;
  }
  queries.updateGamePosition.run(fenAfter, turnOf(fenAfter), game.id);
  res.status(201).json({ ok: true, ply });
});

// POST /api/games/:id/end — finalize a finished game.
router.post("/:id/end", (req, res) => {
  const game = loadOwnAiGame(req, res);
  if (!game) return;
  if (game.status !== "active") {
    return res.status(409).json({ error: "Game is not active." });
  }
  const { result } = req.body || {};
  const termination = (req.body && req.body.termination) || null;
  if (!VALID_RESULTS.has(result)) {
    return res.status(400).json({ error: "Invalid result." });
  }
  if (termination !== null && !VALID_TERMINATIONS.has(termination)) {
    return res.status(400).json({ error: "Invalid termination." });
  }
  queries.finishGame.run(result, termination, game.id);
  const earned = achievements.onGameFinished(game.id);
  res.json({ ok: true, achievements: earned[req.session.userId] || [] });
});

// POST /api/games/:id/truncate — undo support: drop moves after `toPly` and
// reset the stored position to the (client-reported) current one.
router.post("/:id/truncate", (req, res) => {
  const game = loadOwnAiGame(req, res);
  if (!game) return;
  if (game.status !== "active") {
    return res.status(409).json({ error: "Game is not active." });
  }
  const { toPly, fen } = req.body || {};
  if (!Number.isInteger(toPly) || toPly < 0 || typeof fen !== "string") {
    return res.status(400).json({ error: "Invalid truncate payload." });
  }
  queries.deleteMovesAfter.run(game.id, toPly);
  queries.updateGamePosition.run(fen, turnOf(fen), game.id);
  res.json({ ok: true, toPly });
});

// POST /api/games/:id/abandon — the player walked away from an unfinished AI
// game (New Game, a colour change, Load FEN). A game with no moves is deleted:
// it was never played. One with moves is aborted, so the history shows it as
// given up rather than as "in progress" for ever.
router.post("/:id/abandon", (req, res) => {
  const game = loadOwnAiGame(req, res);
  if (!game) return;
  if (game.status !== "active") {
    return res.status(409).json({ error: "Game is not active." });
  }
  if (queries.getMovesForGame.all(game.id).length === 0) {
    queries.deleteGame.run(game.id);
    return res.json({ ok: true, deleted: true });
  }
  queries.abortGame.run("abandoned", game.id);
  res.json({ ok: true, deleted: false });
});

module.exports = router;
module.exports.STAR_LIMIT = STAR_LIMIT;
