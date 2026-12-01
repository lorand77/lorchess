"use strict";

// Quick-match: FIFO queues of waiting sockets, one per (time control, rated,
// variant) triple — pooling by clock matters, since someone waiting for a 1+0
// bullet game should not be handed a 30-minute classical one. When two DISTINCT
// users are available in the same pool, pair them: randomize colors, create the
// games row + room, and emit game:start so their clients navigate to
// game.html?id=<id>.
//
// For a specific opponent or a published offer, see lobby.js — this is only the
// "just find me a game" path.

const queries = require("../db/queries");
const log = require("../log");
const rooms = require("./rooms");
const { resolveTimeControl, DEFAULT_TC } = require("../shared/timeControls");
const chess960 = require("../shared/chess960");
const { resolveVariant, startOf, isRateable, isTeamGame, variantLabel } = require("../shared/variants");
const matches = require("./matches");
const { Bughouse } = require("../shared/bughouse");
const fourGames = require("./fourGames");
const { FourPlayer } = require("../shared/fourPlayer");
const handBrain = require("./handBrain");

// Every authenticated socket joins its user's room (see socket.js), so a game
// can be announced to the PERSON rather than to one guessed socket. A user
// often holds several: a tab they left open, or a socket from a page they have
// already navigated away from whose transport has not timed out yet. Emitting
// to a single one of those loses the announcement and strands them.
const userRoom = (userId) => `user:${userId}`;

// poolKey -> sockets currently seeking a match in that pool
const pools = new Map();

// Called whenever a match starts, with the game id and its players' user ids
// (two, or a four-player game's four).
// The lobby uses it to withdraw the players' open seeks and challenges (an offer
// from someone who has just sat down to a game must not be acceptable any
// more); socket.js to start the clock against players who never turn up. Hooks
// rather than requires, because lobby.js already depends on this module.
const startHooks = [];
function onMatchStarted(fn) {
  startHooks.push(fn);
}

const poolKey = (tcKey, rated, variant) => `${tcKey}|${rated ? 1 : 0}|${variant}`;

function poolFor(key) {
  let pool = pools.get(key);
  if (!pool) {
    pool = [];
    pools.set(key, pool);
  }
  return pool;
}

function join(io, socket, payload) {
  if (socket.userId == null) return;
  leave(socket); // never queued in two pools at once
  // One game at a time: pairing someone who is already playing would pull them
  // out of that game.
  if (rooms.liveGameOf(socket.userId)) {
    return socket.emit("lobby:error", { error: "Finish your current game first." });
  }

  const tc = resolveTimeControl((payload && payload.tc) || DEFAULT_TC);
  const variant = resolveVariant(payload && payload.variant);
  if (isTeamGame(variant)) {
    return socket.emit("lobby:error", { error: `${variantLabel(variant)} is played by two teams of two, not matched one to one.` });
  }
  // A casual-only variant pools with everyone who asked for it, rated or not.
  const rated = (!payload || payload.rated !== false) && isRateable(variant);
  const key = poolKey(tc.key, rated, variant);
  const pool = poolFor(key);

  // Pair with the first waiter who is a different user, still connected, and
  // not meanwhile in a game.
  const idx = pool.findIndex(
    (s) => s.userId !== socket.userId && s.connected && !rooms.liveGameOf(s.userId)
  );
  if (idx === -1) {
    socket.matchPool = key;
    pool.push(socket);
    socket.emit("lobby:waiting", { tc: tc.key, rated, variant });
    return;
  }
  const opponent = pool.splice(idx, 1)[0];
  opponent.matchPool = null;
  // Randomize who plays White.
  const oppIsWhite = Math.random() < 0.5;
  startMatch(
    io,
    oppIsWhite ? opponent : socket,
    oppIsWhite ? socket : opponent,
    { initialMs: tc.initialMs, incrementMs: tc.incrementMs, rated, variant }
  );
}

function leave(socket) {
  // Sweep every pool: a socket's recorded pool can be stale if it reconnected.
  for (const [key, pool] of pools) {
    const i = pool.findIndex((s) => s.id === socket.id);
    if (i !== -1) pool.splice(i, 1);
    if (pool.length === 0) pools.delete(key);
  }
  socket.matchPool = null;
}

// Every socket of a user, out of every pool: when their game starts, a queue
// entry left from another tab must not pair them a second time.
function leaveUser(userId) {
  for (const [key, pool] of pools) {
    for (let i = pool.length - 1; i >= 0; i--) {
      if (pool[i].userId !== userId) continue;
      pool[i].matchPool = null;
      pool.splice(i, 1);
    }
    if (pool.length === 0) pools.delete(key);
  }
}

// Create a game between two connected sockets with the colours given by the
// caller. Used by quick-match (random colours), by the lobby's seeks and
// challenges (offerer's preference), and by rematch (colours swapped).
function startMatch(io, white, black, opts) {
  const variant = resolveVariant(opts && opts.variant);
  // A team game is two boards and four players: startBughouse.
  if (isTeamGame(variant)) throw new Error(`startMatch: ${variant} is a team game`);
  // The catalogue says where a variant opens; only the shuffled kind needs a
  // generator. A handicap offer carries its own start position, built from the
  // standard setup. Everything downstream just sees a start position, except
  // Hidden Armies', which has none until the players have set up (room.setup).
  const opening = startOf(variant);
  const start =
    opening === "shuffled"
      ? chess960.randomFen()
      : opening === "setup" ? null
        : opening || (opts && opts.startFen) || rooms.STANDARD_START;
  const tc = resolveTimeControl(DEFAULT_TC);
  const initialMs = opts && opts.initialMs != null ? opts.initialMs : tc.initialMs;
  const incrementMs = opts && opts.incrementMs != null ? opts.incrementMs : tc.incrementMs;
  // Checked again here, where every game is created: whatever the caller
  // asked for, a casual-only variant is never rated.
  const rated = (!opts || opts.rated !== false) && isRateable(variant);

  const info = queries.createGame.run(
    white.userId, black.userId, "pvp", null, null, null, start, start, "w",
    initialMs, incrementMs, rated ? 1 : 0, variant
  );
  const gameId = Number(info.lastInsertRowid);

  const room = rooms.createRoom(gameId, {
    whiteId: white.userId,
    blackId: black.userId,
    whiteName: white.username,
    blackName: black.username,
    startFen: start,
    variant,
    initialMs,
    incrementMs,
    rated,
  });
  if (opening === "setup") room.setup = rooms.newSetup();
  // Gambling Madness: White's first turn is dealt now, and stored with the
  // position so a restart keeps it.
  if (rooms.dealTurn(room)) queries.updateGamePosition.run(room.chess.fen(), room.chess.turn, gameId);

  // Both players are spoken for now: out of the queues, and every other offer
  // they had open is withdrawn by the lobby.
  leaveUser(white.userId);
  leaveUser(black.userId);
  for (const fn of startHooks) fn(io, gameId, white.userId, black.userId);

  io.to(userRoom(white.userId)).emit("game:start", {
    gameId, color: "w", opponent: { username: black.username },
  });
  io.to(userRoom(black.userId)).emit("game:start", {
    gameId, color: "b", opponent: { username: white.username },
  });
  log.info("game.start", {
    game: gameId,
    white: white.userId,
    white_name: white.username,
    black: black.userId,
    black_name: black.username,
    tc: `${initialMs / 60000}+${incrementMs / 1000}`,
    rated,
    variant,
  });
  return gameId;
}

// Start a Bughouse match between two teams of connected sockets, each
// [player on board 0, player on board 1] (team A plays White on board 0 and
// Black on board 1). A seat may be LorFish ({ userId: its account's, username,
// as the bughouse:bots handler builds it}), played by the server at
// `opts.botLevel` and `opts.botPace`. Two boards, two rooms that know each other, both casual;
// each player is sent their own board. The start hooks run once per board, so
// the lobby withdraws everyone's offers and socket.js starts the absence clock
// against every seat a person holds. Returns { matchId, boards }.
function startBughouse(io, { teamA, teamB }, opts) {
  const tc = resolveTimeControl(DEFAULT_TC);
  const initialMs = opts && opts.initialMs != null ? opts.initialMs : tc.initialMs;
  const incrementMs = opts && opts.incrementMs != null ? opts.incrementMs : tc.incrementMs;
  const { matchId, boards } = matches.createMatch({
    teamA: teamA.map((s) => s.userId), teamB: teamB.map((s) => s.userId), initialMs, incrementMs,
    botLevel: opts && opts.botLevel, botPace: opts && opts.botPace,
  });
  const seat = (board, color) => (Bughouse.teamOf(board, color) === "A" ? teamA : teamB)[board];
  for (const board of [0, 1]) {
    const white = seat(board, "w"), black = seat(board, "b");
    rooms.createRoom(boards[board], {
      whiteId: white.userId, blackId: black.userId, whiteName: white.username, blackName: black.username,
      startFen: rooms.STANDARD_START, variant: "bughouse", initialMs, incrementMs, rated: false,
      matchId, board, boardIds: boards, botLevel: opts && opts.botLevel, botPace: opts && opts.botPace,
    });
  }
  for (const s of [...teamA, ...teamB]) leaveUser(s.userId);
  for (const board of [0, 1]) {
    for (const fn of startHooks) fn(io, boards[board], seat(board, "w").userId, seat(board, "b").userId);
  }
  for (const board of [0, 1]) {
    for (const color of ["w", "b"]) {
      const me = seat(board, color);
      const partner = Bughouse.partnerOf(board, color);
      io.to(userRoom(me.userId)).emit("game:start", {
        gameId: boards[board], color, matchId, board,
        opponent: { username: seat(board, color === "w" ? "b" : "w").username },
        partner: { username: seat(partner.board, partner.color).username },
      });
    }
  }
  log.info("match.start", {
    match: matchId, boards: boards.join(","),
    team_a: teamA.map((s) => s.userId).join(","), team_b: teamB.map((s) => s.userId).join(","),
    tc: `${initialMs / 60000}+${incrementMs / 1000}`,
  });
  return { matchId, boards };
}

// Start a four-player game, `seats` mapping each colour to { userId,
// username }: Teams, Red and Yellow against Blue and Green, or free-for-all
// when `opts.variant` is 'fourplayer_ffa'. A seat may be LorFish (its
// account's id and name), played by the server at `opts.botLevel` and
// `opts.botPace`. One room, casual; each person is sent their colour and the
// others' names. The start hooks run once with all four user ids, so the
// lobby withdraws everyone's offers and socket.js starts the absence clock
// against every seat a person holds. Returns the game id.
function startFourPlayer(io, seats, opts) {
  const tc = resolveTimeControl(DEFAULT_TC);
  const initialMs = opts && opts.initialMs != null ? opts.initialMs : tc.initialMs;
  const incrementMs = opts && opts.incrementMs != null ? opts.incrementMs : tc.incrementMs;
  const each = (fn) => Object.fromEntries(FourPlayer.COLORS.map((c) => [c, fn(seats[c])]));
  const botLevel = opts && opts.botLevel;
  const botPace = opts && opts.botPace;
  const variant = opts && opts.variant === fourGames.FFA ? fourGames.FFA : fourGames.VARIANT;
  const gameId = fourGames.createGame({ seats: each((s) => s.userId), initialMs, incrementMs, botLevel, botPace, variant });
  rooms.createRoom(gameId, {
    seats: each((s) => s.userId),
    seatNames: each((s) => s.username),
    startFen: fourGames.START,
    variant,
    initialMs,
    incrementMs,
    rated: false,
    botLevel,
    botPace,
  });
  const ids = FourPlayer.COLORS.map((c) => seats[c].userId);
  for (const id of ids) leaveUser(id);
  for (const fn of startHooks) fn(io, gameId, ...ids);
  const names = each((s) => s.username);
  for (const color of FourPlayer.COLORS) {
    io.to(userRoom(seats[color].userId)).emit("game:start", { gameId, color, players: names });
  }
  log.info("game.start", {
    game: gameId,
    seats: ids.join(","),
    tc: `${initialMs / 60000}+${incrementMs / 1000}`,
    rated: false,
    variant,
  });
  return gameId;
}

// Start a Hand and Brain game, `seats` mapping each of its seats (handBrain.js
// SEATS: 'w' and 'b' the Hands, 'W' and 'B' the Brains) to { userId,
// username }. A seat may be LorFish, played by the server at `opts.botLevel`
// and `opts.botPace`. One room, casual, from the standard setup; each person
// is sent their side, their role and everyone's names. The start hooks run
// once with all four user ids, as for four-player chess. Returns the game id.
function startHandBrain(io, seats, opts) {
  const tc = resolveTimeControl(DEFAULT_TC);
  const initialMs = opts && opts.initialMs != null ? opts.initialMs : tc.initialMs;
  const incrementMs = opts && opts.incrementMs != null ? opts.incrementMs : tc.incrementMs;
  const each = (fn) => Object.fromEntries(handBrain.SEATS.map((s) => [s, fn(seats[s])]));
  const botLevel = opts && opts.botLevel;
  const botPace = opts && opts.botPace;
  const gameId = handBrain.createGame({ seats: each((s) => s.userId), initialMs, incrementMs, botLevel, botPace });
  rooms.createRoom(gameId, {
    seats: each((s) => s.userId),
    seatNames: each((s) => s.username),
    startFen: rooms.STANDARD_START,
    variant: handBrain.VARIANT,
    initialMs,
    incrementMs,
    rated: false,
    botLevel,
    botPace,
  });
  const ids = handBrain.SEATS.map((s) => seats[s].userId);
  for (const id of ids) leaveUser(id);
  for (const fn of startHooks) fn(io, gameId, ...ids);
  const names = each((s) => s.username);
  for (const seat of handBrain.SEATS) {
    io.to(userRoom(seats[seat].userId)).emit("game:start", {
      gameId, color: handBrain.sideOf(seat), role: handBrain.isBrainSeat(seat) ? "brain" : "hand", players: names,
    });
  }
  log.info("game.start", {
    game: gameId,
    seats: ids.join(","),
    tc: `${initialMs / 60000}+${incrementMs / 1000}`,
    rated: false,
    variant: handBrain.VARIANT,
  });
  return gameId;
}

module.exports = { join, leave, startMatch, startBughouse, startFourPlayer, startHandBrain, onMatchStarted, userRoom };
