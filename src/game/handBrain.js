"use strict";

// Storing Hand and Brain games (variant 'handbrain'): ordinary chess for two
// teams of two, each side's Brain naming the piece type its Hand must move. A
// game is one ordinary PvP games row whose White and Black are the Hands —
// they make the moves, so the moves, the history, the replay and the move
// badges are theirs as in any game — and two `game_brains` rows for the
// Brains. A Brain's pick is no row of its own: the piece its Hand then moved
// says what was named, and the pick still waiting is the seventh field of the
// stored position (Chess.dealtIn), so a restart keeps it. LorFish may hold
// any of the four seats but all four, played by the server at the level and
// pace kept on the row (games.ai_level, games.bot_pace). Always casual.
//
// Seats are named by role and side: 'w' and 'b' are the Hands, 'W' and 'B'
// the Brains (SEATS, sideOf). The live game is the room's business (rooms.js,
// socket.js); this is only what it reads and writes.

const queries = require("../db/queries");
const db = require("../db/index");
const config = require("../config");
const { STANDARD_START } = require("../shared/chess");
const { resolveBotPace } = require("../shared/aiLevels");

const VARIANT = "handbrain";
// White's Hand and Brain, then Black's.
const SEATS = ["w", "W", "b", "B"];
// The side a seat plays for: 'w' or 'b'.
const sideOf = (seat) => seat.toLowerCase();
const isBrainSeat = (seat) => seat === "W" || seat === "B";
const brainSeat = (side) => side.toUpperCase();

// A new game: `seats` maps each of SEATS to a user id. The reserved LorFish
// account may hold any number of seats short of four, at `botLevel` and
// `botPace`; every other player sits once. Returns the game id.
const createGame = db.transaction(({ seats, initialMs, incrementMs, botLevel, botPace }) => {
  const ids = SEATS.map((s) => seats && seats[s]);
  const ai = queries.getUserByUsername.get(config.AI_USERNAME).id;
  const people = ids.filter((id) => id !== ai);
  if (!ids.every(Number.isInteger) || new Set(people).size !== people.length || !people.length) {
    throw new Error("A Hand and Brain game needs four different players, or LorFish in some seats");
  }
  const bot = people.length < 4;
  const info = queries.createGame.run(
    seats.w, seats.b, "pvp", null, null, bot ? botLevel || null : null, STANDARD_START, STANDARD_START, "w",
    initialMs, incrementMs, 0, VARIANT
  );
  const gameId = Number(info.lastInsertRowid);
  queries.insertBrain.run(gameId, "w", seats.W);
  queries.insertBrain.run(gameId, "b", seats.B);
  if (bot) queries.setBotPace.run(resolveBotPace(botPace), gameId);
  return gameId;
});

// A game's Brains: { w: userId, b: userId }.
function brainsOf(gameId) {
  const out = {};
  for (const row of queries.getBrains.all(gameId)) out[row.color] = row.user_id;
  return out;
}

// The side a user is the Brain of in a game, 'w' or 'b', or null.
function brainIn(gameId, userId) {
  const row = queries.isBrain.get(gameId, userId);
  return row ? row.color : null;
}

module.exports = { VARIANT, SEATS, sideOf, isBrainSeat, brainSeat, createGame, brainsOf, brainIn };
