"use strict";

// The live lobby: who is online, what games are on offer, and who is
// challenging whom. All state is in-memory and deliberately so — a seek or a
// challenge is only meaningful while both parties hold an open socket, so
// nothing here outlives a restart and nothing needs a table.
//
// Two kinds of offer, differing only in who may accept:
//   seek      — open to the room; the first taker gets the game.
//   challenge — addressed to one user; only that user may accept.
// And for the team games, which seat four, tables (below).
//
// A player in a live game is out of the market: they may neither offer nor
// accept, and the moment a match starts both players' other offers are
// withdrawn (the matchmaking hook at the bottom). Otherwise a stale offer
// accepted mid-game would pull its owner out of the game they are playing.
//
// The client is never trusted for the clock: `tc` is a key into the shared
// time-control allowlist, and the resolved milliseconds are what get stored.
//
// Each rated variant has its own rating (ratings.js). The player list shows
// Standard's; a seek, a challenge or a live game shows the one for its
// variant, so a Chess960 seek carries its owner's Chess960 rating.

const queries = require("../db/queries");
const log = require("../log");
const config = require("../config");
const { resolveAiLevel, resolveBotPace } = require("../shared/aiLevels");
const matchmaking = require("./matchmaking");
const rooms = require("./rooms");
const { resolveTimeControl } = require("../shared/timeControls");
const { randomInt } = require("crypto");
const { Chess } = require("../shared/chess");
const handicap = require("../shared/handicap");
const chess960 = require("../shared/chess960");
const { resolveVariant, variantLabel, usesStandardSetup, isRateable, isTeamGame, isFourPlayer, hasSeatBots } = require("../shared/variants");
const ratings = require("./ratings");
const { flairMap } = require("../achievements/flair");

const LOBBY_ROOM = "lobby";

// userId -> { userId, username, ratings: { <rated variant>: rating }, sockets: Map<socketId, socket> }
const presence = new Map();
// seekId -> { id, userId, username, rating, tc, rated, color, socketId }
const seeks = new Map();
// challengeId -> { id, fromId, fromName, fromRating, toId, toName, tc, rated, color }
const challenges = new Map();
// tableId -> { id, hostId, variant, tc, level, seats: { <seat>: player | null } } (see tables)
const tables = new Map();

let nextId = 1;
const genId = () => String(nextId++);

// A user may hold at most one open seek — creating a second replaces the first,
// so the list can't be flooded from one account.
function seekOf(userId) {
  for (const s of seeks.values()) if (s.userId === userId) return s;
  return null;
}

// ---- presence ----

// Presence follows the SOCKET, not the lobby page: someone who has walked into
// a game still belongs in the list, marked "playing", rather than blinking out
// of existence. Called for every authenticated connection.
function connected(io, socket) {
  if (socket.userId == null) return;

  let entry = presence.get(socket.userId);
  if (!entry) {
    entry = {
      userId: socket.userId,
      username: socket.username,
      ratings: ratingMap(socket.userId),
      sockets: new Map(),
    };
    presence.set(socket.userId, entry);
  }
  entry.sockets.set(socket.id, socket);

  broadcastState(io);
  pushChallenges(io, socket.userId);
}

// Subscribe to lobby broadcasts. Presence is already established by connected();
// this only controls who receives the pushes. There is no unsubscribe: a page
// that leaves the lobby drops its socket, and presence is what outlives that.
function enter(io, socket) {
  if (socket.userId == null) return;
  socket.join(LOBBY_ROOM);
  socket.emit("lobby:state", snapshot());
  pushChallenges(io, socket.userId);
}

function onDisconnect(io, socket) {
  removeSocket(io, socket);
}

function removeSocket(io, socket) {
  const entry = presence.get(socket.userId);
  if (!entry) return;
  entry.sockets.delete(socket.id);
  if (entry.sockets.size > 0) {
    broadcastState(io); // another tab is still here
    return;
  }
  // Last socket gone: the user is offline, so their offers die with them.
  presence.delete(socket.userId);
  dropOffersFor(io, socket.userId);
  broadcastState(io);
}

// Withdraw every seek and challenge involving a user who just went offline, so
// nobody can accept into a game the other side will never join.
function dropOffersFor(io, userId) {
  for (const [id, s] of seeks) if (s.userId === userId) seeks.delete(id);
  leaveSeat(userId);
  const touched = new Set();
  for (const [id, c] of challenges) {
    if (c.fromId !== userId && c.toId !== userId) continue;
    challenges.delete(id);
    touched.add(c.fromId === userId ? c.toId : c.fromId);
  }
  for (const other of touched) pushChallenges(io, other);
}

// { <rated variant>: rating } for a user, as a presence entry caches it.
function ratingMap(userId) {
  return Object.fromEntries(Object.entries(ratings.ratingsOf(userId)).map(([v, r]) => [v, r.rating]));
}

// A presence entry's rating for a game in `variant`.
function ratingIn(entry, variant) {
  return entry ? entry.ratings[ratings.ratedVariant(variant)] : ratings.START;
}

// Elo moved: keep the cached rating in step, so the player list and any offer
// made from now on carry the new number without waiting for a reconnect.
function ratingChanged(userId, variant, rating) {
  const entry = presence.get(userId);
  if (entry) entry.ratings[variant] = rating;
}

// Any socket belonging to a user (they may have several tabs open).
function socketFor(userId) {
  const entry = presence.get(userId);
  if (!entry) return null;
  for (const s of entry.sockets.values()) if (s.connected) return s;
  return null;
}

// Emit an event to every socket a user currently holds (any page, any tab).
// Used by REST handlers that change something the open pages display, e.g.
// a friend request, so they can refetch without polling. No-op if offline.
function notifyUser(userId, event, payload) {
  const entry = presence.get(userId);
  if (!entry) return;
  for (const s of entry.sockets.values()) s.emit(event, payload);
}

// ---- state broadcast ----

// The player list and the seek list are identical for everyone, so they go to
// the room as one payload. Challenges are per-user and travel separately.
function broadcastState(io) {
  io.to(LOBBY_ROOM).emit("lobby:state", snapshot());
}

// Squares of the most recent move, for highlighting on the lobby's previews.
function lastMoveOf(room) {
  const h = room.chess.history[room.chess.history.length - 1];
  return h && h.move ? { from: h.move.from, to: h.move.to } : null;
}

// Membership can be redeemed mid-session, so it is looked up per push rather
// than cached on the presence entry.
const memberIds = () => new Set(queries.listMemberIds.all().map((r) => r.id));

function snapshot() {
  const members = memberIds();
  // Each player's flair, beside the 💎 wherever a player is named.
  const flairs = flairMap();
  const flair = (id) => flairs.get(id) || null;
  // One query, not one per player: both sides of every live PvP game, with
  // the game id so a "playing" badge can double as a Watch link.
  const busy = new Map(); // userId -> gameId
  for (const row of queries.playersInLiveGames.all()) {
    busy.set(row.white_id, row.id);
    busy.set(row.black_id, row.id);
  }
  for (const row of queries.seatsInLiveGames.all()) busy.set(row.user_id, row.id);
  const players = [...presence.values()]
    .map((p) => ({
      userId: p.userId,
      username: p.username,
      rating: p.ratings.standard,
      member: members.has(p.userId),
      flair: flair(p.userId),
      playing: busy.has(p.userId),
      gameId: busy.get(p.userId) || null,
    }))
    .sort((a, b) => b.rating - a.rating || a.username.localeCompare(b.username));

  // Live games anyone may watch, each player with their rating in the game's
  // variant: from presence when they are connected (the usual case) and from
  // the DB otherwise.
  const ratingOf = (userId, variant) => {
    const p = presence.get(userId);
    return p ? ratingIn(p, variant) : ratings.ratingOf(userId, variant);
  };
  const ai = queries.getUserByUsername.get(config.AI_USERNAME).id;
  // A four-player game has its four `seats`, in turn order, where the others
  // have White and Black, and no preview: the lobby's little boards are 8x8.
  // A free-for-all seat adds its points so far and whether its player is out.
  const games = rooms
    .listRooms()
    .filter((r) => r.status === "active")
    .map((r) => (r.four ? {
      gameId: r.gameId,
      seats: r.colors.map((c) => Object.assign({
        color: c, userId: r.players[c], username: r.names[c], member: members.has(r.players[c]), flair: flair(r.players[c]),
        bot: r.players[c] === ai, rating: r.players[c] === ai ? null : ratingOf(r.players[c], r.variant),
      }, r.ffa ? { points: r.chess.points[c], out: !!r.chess.out[c] } : {})),
      tc: r.timeControl,
      rated: false,
      variant: r.variant,
      spectators: r.spectators.size,
      ply: r.sans.length,
    } : {
      gameId: r.gameId,
      white: {
        userId: r.players.w, username: r.names.w, rating: ratingOf(r.players.w, r.variant),
        member: members.has(r.players.w), flair: flair(r.players.w),
      },
      black: {
        userId: r.players.b, username: r.names.b, rating: ratingOf(r.players.b, r.variant),
        member: members.has(r.players.b), flair: flair(r.players.b),
      },
      tc: r.timeControl,
      rated: r.rated,
      variant: r.variant,
      // Bughouse: which of its match's two boards this is.
      board: r.matchId ? r.board : null,
      spectators: r.spectators.size,
      // For the lobby's board previews. Kept fresh by nudge() below rather
      // than by a broadcast on every single move. A Fog of War game has none:
      // its board is for each player to see only their side of.
      fen: r.chess.isFog || r.chess.isHidden ? null : r.chess.fen(),
      handicap: r.handicap,
      ply: r.sans.length,
      last: r.chess.isFog || r.chess.isHidden ? null : lastMoveOf(r),
    }))
    .sort((a, b) => b.gameId - a.gameId);

  const open = [...seeks.values()].map((s) => ({
    id: s.id,
    userId: s.userId,
    username: s.username,
    rating: s.rating,
    member: members.has(s.userId),
    flair: flair(s.userId),
    tc: s.tc,
    rated: s.rated,
    color: s.color,
    variant: s.variant || "standard",
    handicap: s.handicap ? s.handicap.label : null,
  }));
  const seated = (p) => (p ? { userId: p.userId, username: p.username, rating: p.rating, member: members.has(p.userId), flair: flair(p.userId) } : null);
  const open4 = [...tables.values()].map((t) => ({
    id: t.id,
    hostId: t.hostId,
    variant: t.variant,
    tc: t.tc,
    level: t.level,
    pace: t.pace,
    seating: t.seating,
    seats: Object.fromEntries(seatsAt(t).map((s) => [s, seated(t.seats[s])])),
  }));
  return { players, seeks: open, games, tables: open4 };
}

// Send a user their own incoming/outgoing challenges, on every socket they have.
function pushChallenges(io, userId) {
  const entry = presence.get(userId);
  if (!entry) return;
  const members = memberIds();
  const flairs = flairMap();
  const mine = { incoming: [], outgoing: [] };
  for (const c of challenges.values()) {
    const view = {
      id: c.id,
      tc: c.tc,
      rated: c.rated,
      color: c.color,
      variant: c.variant || "standard",
      handicap: c.handicap ? c.handicap.label : null,
      from: {
        userId: c.fromId, username: c.fromName, rating: c.fromRating,
        member: members.has(c.fromId), flair: flairs.get(c.fromId) || null,
      },
      to: { userId: c.toId, username: c.toName, member: members.has(c.toId), flair: flairs.get(c.toId) || null },
    };
    if (c.toId === userId) mine.incoming.push(view);
    else if (c.fromId === userId) mine.outgoing.push(view);
  }
  for (const s of entry.sockets.values()) s.emit("challenge:list", mine);
}

// ---- offer validation ----

// Turn a client's handicap request into a position WE built. The payload is a
// map of changes to the 32 starting squares, never a FEN, so the only thing
// anyone can express is a rearrangement of that setup — pieces removed or
// swapped for other pieces. Colour comes from the square, never the payload.
function resolveHandicap(request) {
  const check = handicap.validateSquares(request && request.squares);
  if (!check.ok) return { ok: false, error: check.error };

  const fen = handicap.buildFen(check.squares);
  const chess = new Chess();
  try {
    chess.loadFen(fen);
  } catch (e) {
    return { ok: false, error: "That position cannot be played." };
  }
  // Stripping too much leaves a dead draw (bare kings, king + lone minor).
  if (chess.isGameOver()) {
    return { ok: false, error: "That leaves too little material — the game would be drawn at once." };
  }
  // Now that pieces can be added, a start position can put someone in check
  // before a move is played. Legal chess, but not a sane way to begin a game.
  if (chess.inCheck("w") || chess.inCheck("b")) {
    return { ok: false, error: "That position starts with a king in check." };
  }
  return {
    ok: true,
    handicap: { squares: check.squares, fen, label: handicap.describe(check.squares) },
  };
}

// Normalize whatever the client sent into something safe to store: the time
// control resolves against the allowlist, colour is one of three literals, and a
// handicap is rebuilt from scratch server-side. Returns { ok: false, error } if
// the handicap doesn't hold up, so the caller can tell the user why.
function normalizeOffer(payload) {
  const p = payload || {};
  const tc = resolveTimeControl(p.tc);
  const color = p.color === "w" || p.color === "b" ? p.color : "random";

  const variant = resolveVariant(p.variant);
  if (isTeamGame(variant)) {
    return { ok: false, error: `${variantLabel(variant)} is played by two teams of two, not offered one to one.` };
  }

  let odds = null;
  if (p.handicap) {
    // Handicaps are changes to the standard setup, so they mean nothing on a
    // shuffled back rank. Atomic keeps the standard setup, so it is fine there.
    if (!usesStandardSetup(variant)) {
      return { ok: false, error: "A handicap only applies to games that start from the standard setup." };
    }
    const resolved = resolveHandicap(p.handicap);
    if (!resolved.ok) return { ok: false, error: resolved.error };
    odds = resolved.handicap;
  }

  return {
    ok: true,
    offer: {
      tc: tc.key,
      // Material odds are never rated: they would poison both players' Elo.
      // Nor is a casual-only variant (see variants.js).
      rated: odds || !isRateable(variant) ? false : p.rated !== false,
      color,
      variant,
      handicap: odds,
    },
  };
}

// Turn the offering side's colour preference into concrete white/black sockets.
function assignColors(offerSocket, accepterSocket, color) {
  const offererIsWhite = color === "random" ? Math.random() < 0.5 : color === "w";
  return offererIsWhite
    ? { white: offerSocket, black: accepterSocket }
    : { white: accepterSocket, black: offerSocket };
}

function optsOf(offer) {
  const tc = resolveTimeControl(offer.tc);
  return {
    initialMs: tc.initialMs,
    incrementMs: tc.incrementMs,
    rated: offer.rated,
    variant: offer.variant || "standard",
    startFen: offer.handicap ? offer.handicap.fen : null,
  };
}

// ---- seeks ----

function createSeek(io, socket, payload) {
  if (socket.userId == null) return;
  if (rooms.liveGameOf(socket.userId)) {
    return socket.emit("lobby:error", { error: "Finish your current game first." });
  }
  const norm = normalizeOffer(payload);
  if (!norm.ok) return socket.emit("lobby:error", { error: norm.error });

  // One open seek per user: a new one replaces the old — but only once the
  // new one is known to be valid, so a rejected offer doesn't silently
  // withdraw the one everybody else can still see.
  const existing = seekOf(socket.userId);
  if (existing) seeks.delete(existing.id);

  const entry = presence.get(socket.userId);
  const seek = {
    id: genId(),
    userId: socket.userId,
    username: socket.username,
    rating: ratingIn(entry, norm.offer.variant),
    socketId: socket.id,
    ...norm.offer,
  };
  seeks.set(seek.id, seek);
  broadcastState(io);
}

function cancelSeek(io, socket, payload) {
  const id = payload && payload.id;
  const seek = id ? seeks.get(id) : seekOf(socket.userId);
  if (!seek || seek.userId !== socket.userId) return; // only your own
  seeks.delete(seek.id);
  broadcastState(io);
}

function acceptSeek(io, socket, payload) {
  const seek = seeks.get(payload && payload.id);
  if (!seek) return socket.emit("lobby:error", { error: "That challenge is no longer open." });
  if (seek.userId === socket.userId) {
    return socket.emit("lobby:error", { error: "You can't accept your own challenge." });
  }
  if (rooms.liveGameOf(socket.userId)) {
    return socket.emit("lobby:error", { error: "Finish your current game first." });
  }
  const offerer = socketFor(seek.userId);
  if (!offerer || rooms.liveGameOf(seek.userId)) {
    seeks.delete(seek.id);
    broadcastState(io);
    return socket.emit("lobby:error", {
      error: offerer ? "That player is already in a game." : "That player went offline.",
    });
  }

  // Consume the seek before starting, so a double-click can't produce two
  // games. Whatever else either player had on offer is withdrawn by the
  // match-start hook at the bottom of this file.
  seeks.delete(seek.id);
  const { white, black } = assignColors(offerer, socket, seek.color);
  matchmaking.startMatch(io, white, black, optsOf(seek));
}

// ---- direct challenges ----

function createChallenge(io, socket, payload) {
  const toId = Number(payload && payload.toUserId);
  if (!toId || toId === socket.userId) return;
  const target = presence.get(toId);
  if (!target) return socket.emit("lobby:error", { error: "That player is offline." });
  if (rooms.liveGameOf(socket.userId)) {
    return socket.emit("lobby:error", { error: "Finish your current game first." });
  }
  if (rooms.liveGameOf(toId)) {
    return socket.emit("lobby:error", { error: "That player is in a game right now." });
  }

  // One pending challenge per direction per pair — re-challenging replaces it.
  for (const [id, c] of challenges) {
    if (c.fromId === socket.userId && c.toId === toId) challenges.delete(id);
  }

  const norm = normalizeOffer(payload);
  if (!norm.ok) return socket.emit("lobby:error", { error: norm.error });

  const entry = presence.get(socket.userId);
  const challenge = {
    id: genId(),
    fromId: socket.userId,
    fromName: socket.username,
    fromRating: ratingIn(entry, norm.offer.variant),
    toId,
    toName: target.username,
    ...norm.offer,
  };
  challenges.set(challenge.id, challenge);
  pushChallenges(io, challenge.fromId);
  pushChallenges(io, challenge.toId);
}

function acceptChallenge(io, socket, payload) {
  const c = challenges.get(payload && payload.id);
  if (!c) return socket.emit("lobby:error", { error: "That challenge has expired." });
  if (c.toId !== socket.userId) return; // only the addressee may accept
  if (rooms.liveGameOf(socket.userId)) {
    return socket.emit("lobby:error", { error: "Finish your current game first." });
  }
  const challenger = socketFor(c.fromId);
  if (!challenger || rooms.liveGameOf(c.fromId)) {
    challenges.delete(c.id);
    pushChallenges(io, c.fromId);
    pushChallenges(io, c.toId);
    return socket.emit("lobby:error", {
      error: challenger ? "That player is already in a game." : "That player went offline.",
    });
  }
  challenges.delete(c.id);

  const { white, black } = assignColors(challenger, socket, c.color);
  matchmaking.startMatch(io, white, black, optsOf(c));
}

function declineChallenge(io, socket, payload) {
  const c = challenges.get(payload && payload.id);
  if (!c || c.toId !== socket.userId) return;
  challenges.delete(c.id);
  const from = socketFor(c.fromId);
  if (from) from.emit("challenge:declined", { username: socket.username });
  pushChallenges(io, c.fromId);
  pushChallenges(io, c.toId);
}

function cancelChallenge(io, socket, payload) {
  const c = challenges.get(payload && payload.id);
  if (!c || c.fromId !== socket.userId) return; // only the sender may withdraw
  challenges.delete(c.id);
  pushChallenges(io, c.fromId);
  pushChallenges(io, c.toId);
}

// ---- tables ----
// A table seats four for a team game: a Bughouse match, or a four-player game
// (Teams or free-for-all). Bughouse seats are named by team and board: A0 is
// White on board 0 and A1 Black on board 1 (team A); B0 is Black on board 0
// and B1 White on board 1 (team B) — Bughouse.teamOf. Four-player seats are
// the colours, r, b, y and g, Red and Yellow one team in Teams and nobody's
// in free-for-all. Whoever opens a table sits in its first seat
// and hosts it; anyone else picks a seat, and sitting in the host's team is
// how a friend partners you. The fourth person to sit starts the game. Where
// LorFish can take a seat (hasSeatBots: every team game), the host may start
// it sooner, LorFish in the empty seats at the table's level; elsewhere a
// table waits for four people. The host may ask for random seats (`seating`
// 'random'): then where people sit is only their place at the table, and the
// start shuffles everyone, LorFish's seats too, into the seats at random —
// in Bughouse that mixes the teams as well as the boards and colours. A
// player holds one seat anywhere (sitting elsewhere
// gives up the old one), loses it on going offline or starting another game,
// and a table closes when its host leaves it. Like seeks, nothing here
// outlives a restart.
const SEATS = { bughouse: ["A0", "A1", "B0", "B1"], fourplayer: ["r", "b", "y", "g"], fourplayer_ffa: ["r", "b", "y", "g"] };
const seatsAt = (table) => SEATS[table.variant];

function seatOf(userId) {
  for (const table of tables.values()) {
    for (const seat of seatsAt(table)) if (table.seats[seat] && table.seats[seat].userId === userId) return { table, seat };
  }
  return null;
}

// Give up a user's seat, wherever it is; a host's table closes. True if they had one.
function leaveSeat(userId) {
  const at = seatOf(userId);
  if (!at) return false;
  if (at.table.hostId === userId) tables.delete(at.table.id);
  else at.table.seats[at.seat] = null;
  return true;
}

function seatFor(socket) {
  const entry = presence.get(socket.userId);
  return { userId: socket.userId, username: socket.username, rating: ratingIn(entry, "standard") };
}

function createTable(io, socket, payload) {
  if (socket.userId == null) return;
  if (rooms.liveGameOf(socket.userId)) {
    return socket.emit("lobby:error", { error: "Finish your current game first." });
  }
  // A team game from the catalogue; anything else (an old page sends none)
  // is Bughouse.
  const asked = resolveVariant(payload && payload.variant);
  const variant = isTeamGame(asked) ? asked : "bughouse";
  leaveSeat(socket.userId);
  const seats = Object.fromEntries(SEATS[variant].map((s) => [s, null]));
  seats[SEATS[variant][0]] = seatFor(socket);
  const table = {
    id: genId(),
    hostId: socket.userId,
    variant,
    tc: resolveTimeControl(payload && payload.tc).key,
    // LorFish's level and pace for the empty seats, where it may take them.
    level: hasSeatBots(variant) ? resolveAiLevel(payload && payload.level) : null,
    pace: hasSeatBots(variant) ? resolveBotPace(payload && payload.pace) : null,
    seating: payload && payload.seating === "random" ? "random" : "chosen",
    seats,
  };
  tables.set(table.id, table);
  broadcastState(io);
}

// A table opened for people rather than by one: "Play again" after a team
// game that not everyone wanted (again.js). `seats` maps each seat to the
// user id sitting there, or null; the first seated is the host. Whoever is
// offline or already in a game is left out, and loses any seat they held
// elsewhere. Returns the table, or null if nobody is left to sit.
function openTable(io, { variant, tc, level, pace, seats }) {
  const placed = Object.fromEntries(SEATS[variant].map((s) => [s, null]));
  for (const s of SEATS[variant]) {
    const id = seats[s];
    if (id == null || !socketFor(id) || rooms.liveGameOf(id)) continue;
    leaveSeat(id);
    const entry = presence.get(id);
    placed[s] = { userId: id, username: entry.username, rating: entry.ratings.standard };
  }
  const host = SEATS[variant].map((s) => placed[s]).find(Boolean);
  if (!host) return null;
  const table = {
    id: genId(), hostId: host.userId, variant, tc: resolveTimeControl(tc).key,
    level: hasSeatBots(variant) ? resolveAiLevel(level) : null,
    pace: hasSeatBots(variant) ? resolveBotPace(pace) : null,
    seating: "chosen",
    seats: placed,
  };
  tables.set(table.id, table);
  broadcastState(io);
  return table;
}

function sitAtTable(io, socket, payload) {
  const table = tables.get(payload && payload.id);
  if (!table) return socket.emit("lobby:error", { error: "That table is gone." });
  const seat = payload && payload.seat;
  if (!seatsAt(table).includes(seat)) return;
  if (rooms.liveGameOf(socket.userId)) {
    return socket.emit("lobby:error", { error: "Finish your current game first." });
  }
  if (table.seats[seat]) return socket.emit("lobby:error", { error: "That seat is taken." });
  // One seat anywhere. Moving round this table keeps it open, even for its host.
  const at = seatOf(socket.userId);
  if (at && at.table === table) table.seats[at.seat] = null;
  else if (at) leaveSeat(socket.userId);   // a host sitting elsewhere closes their own table
  table.seats[seat] = seatFor(socket);
  if (seatsAt(table).every((s) => table.seats[s])) return startTable(io, table);
  broadcastState(io);
}

function leaveTable(io, socket) {
  if (leaveSeat(socket.userId)) broadcastState(io);
}

// Only where LorFish can fill the empty seats.
function startTableNow(io, socket, payload) {
  const table = tables.get(payload && payload.id);
  if (!table || table.hostId !== socket.userId || !hasSeatBots(table.variant)) return;
  startTable(io, table);
}

// Start the game: every seated player must still be online and free (anyone
// who isn't loses their seat, and the host hears why); LorFish takes what is
// empty.
function startTable(io, table) {
  const gone = seatsAt(table).map((s) => table.seats[s]).filter((p) => p && (!socketFor(p.userId) || rooms.liveGameOf(p.userId)));
  if (gone.length) {
    for (const p of gone) leaveSeat(p.userId);
    const host = socketFor(table.hostId);
    if (host && tables.has(table.id)) {
      host.emit("lobby:error", { error: `${gone.map((p) => p.username).join(", ")} can't play now: the seat is free again.` });
    }
    return broadcastState(io);
  }
  tables.delete(table.id);
  const ai = queries.getUserByUsername.get(config.AI_USERNAME);
  const placed = (s) => (table.seats[s]
    ? { userId: table.seats[s].userId, username: table.seats[s].username }
    : { userId: ai.id, username: ai.username });
  // Random seats: everyone, LorFish too, shuffled into the seats.
  const order = seatsAt(table).map(placed);
  if (table.seating === "random") shuffle(order);
  const sit = (s) => order[seatsAt(table).indexOf(s)];
  const tc = resolveTimeControl(table.tc);
  if (isFourPlayer(table.variant)) {
    const seats = Object.fromEntries(seatsAt(table).map((s) => [s, sit(s)]));
    matchmaking.startFourPlayer(io, seats, {
      initialMs: tc.initialMs, incrementMs: tc.incrementMs, botLevel: table.level, botPace: table.pace, variant: table.variant,
    });
    return;
  }
  matchmaking.startBughouse(io, { teamA: [sit("A0"), sit("A1")], teamB: [sit("B0"), sit("B1")] },
    { initialMs: tc.initialMs, incrementMs: tc.incrementMs, botLevel: table.level, botPace: table.pace });
}

// Shuffle a list in place with crypto's numbers: seats are drawn on the
// server, where nobody can steer them.
function shuffle(list) {
  for (let i = list.length - 1; i > 0; i--) {
    const j = randomInt(i + 1);
    [list[i], list[j]] = [list[j], list[i]];
  }
  return list;
}

// Called when a game starts or ends so the lobby's "playing" badges refresh
// without waiting for someone to reconnect.
function refresh(io) {
  broadcastState(io);
}

// A position changed somewhere. The lobby shows board previews of live games,
// so it wants to know — but a full re-broadcast on every move of every game is
// far more than those little boards are worth. Coalesce into at most one update
// per NUDGE_MS, and skip entirely when nobody is looking at the lobby.
const NUDGE_MS = 1500;
let nudgeTimer = null;
let lastNudge = 0;

function nudge(io) {
  if (nudgeTimer) return; // one already queued
  const viewers = io.sockets.adapter.rooms.get(LOBBY_ROOM);
  if (!viewers || viewers.size === 0) return;
  const wait = Math.max(0, NUDGE_MS - (Date.now() - lastNudge));
  nudgeTimer = setTimeout(() => {
    nudgeTimer = null;
    lastNudge = Date.now();
    // A timer, so outside the socket handlers' try/catch: same rule, log and
    // carry on rather than take the process down over a preview.
    try {
      broadcastState(io);
    } catch (err) {
      log.error("lobby.broadcast_failed", { err });
    }
  }, wait);
}

// The moment a match starts, its players' other offers are withdrawn: their
// open seeks and every challenge to or from them. None can be seated in a
// second game, so an offer of theirs is something nobody may accept.
matchmaking.onMatchStarted((io, gameId, ...userIds) => {
  for (const id of userIds) dropOffersFor(io, id);
  for (const id of userIds) pushChallenges(io, id);
  broadcastState(io);
});

module.exports = {
  connected,
  enter,
  onDisconnect,
  createSeek,
  cancelSeek,
  acceptSeek,
  createChallenge,
  acceptChallenge,
  declineChallenge,
  cancelChallenge,
  createTable,
  openTable,
  sitAtTable,
  leaveTable,
  startTableNow,
  refresh,
  nudge,
  shuffle,
  notifyUser,
  ratingChanged,
};
