"use strict";

// "Play again" after a team game: a Bughouse match or a four-player game,
// Teams or free-for-all. Any of its players may ask (again:request); everyone
// else who played hears who is in and who is still to answer (again:status).
// Once every person at the table has said yes, the next game starts at once
// with the same time control and LorFish level and pace, LorFish keeping its
// seats, and the seats turned round as a rematch swaps colours:
//
// - Bughouse: partners stay together and swap boards, so everyone plays the
//   other colour, against the other opponent.
// - Four-player Teams: the teams swap colours, Red & Yellow taking Blue &
//   Green's seats and the other way round.
// - Free-for-all: everyone moves one seat on in turn order, Red to Blue,
//   Blue to Yellow, Yellow to Green, Green to Red.
//
// If anyone says no (again:decline), or hasn't answered within ASK_MS, or is
// busy elsewhere when the rest are in, the offer is off: those who said yes
// find the same table open in the lobby, in their new seats, the others'
// seats free for anyone (or LorFish, when the host starts it), and hear so
// (again:off). Like the lobby's tables, nothing here outlives a restart.

const queries = require("../db/queries");
const config = require("../config");
const log = require("../log");
const lobby = require("./lobby");
const matchmaking = require("./matchmaking");
const rooms = require("./rooms");
const fourGames = require("./fourGames");
const { isFourPlayer, isTeamGame } = require("../shared/variants");

const ASK_MS = 60000;
const offers = new Map(); // "match:<id>" or "game:<id>" -> offer

const aiId = () => queries.getUserByUsername.get(config.AI_USERNAME).id;
const nameOf = (id) => {
  const u = queries.getUserById.get(id);
  return u ? u.username : "?";
};

// The finished team game `gameId` belongs to, as the next game's seating:
// { key, variant, initialMs, incrementMs, level, pace, seats: seat -> user
// id, gameIds }, or null for anything else (or a game not over).
function nextSeating(gameId) {
  const game = queries.getGameById.get(gameId);
  if (!game || game.mode !== "pvp" || game.status === "active" || !isTeamGame(game.variant)) return null;
  const base = { initialMs: game.initial_ms, incrementMs: game.increment_ms, level: game.ai_level, pace: game.bot_pace };
  if (game.match_id) {
    const [b0, b1] = queries.getMatchBoards.all(game.match_id);
    if (!b0 || !b1) return null;
    // A0 White on board 0, A1 Black on board 1; B0 Black on board 0, B1 White
    // on board 1. Partners swap boards: A0's player becomes A1, and so on.
    return {
      ...base, key: `match:${game.match_id}`, variant: "bughouse", gameIds: [b0.id, b1.id],
      seats: { A0: b1.black_id, A1: b0.white_id, B0: b1.white_id, B1: b0.black_id },
    };
  }
  if (isFourPlayer(game.variant)) {
    const was = fourGames.seatsOf(gameId);
    const id = (c) => was[c] && was[c].userId;
    const seats = game.variant === fourGames.FFA
      ? { b: id("r"), y: id("b"), g: id("y"), r: id("g") }
      : { r: id("b"), b: id("r"), y: id("g"), g: id("y") };
    return { ...base, key: `game:${gameId}`, variant: game.variant, gameIds: [gameId], seats };
  }
  return null;
}

const people = (offer) => [...new Set(Object.values(offer.seats))].filter((id) => id !== aiId());

// Tell everyone who played where things stand.
function tell(io, offer, event, extra) {
  const accepted = people(offer).filter((id) => offer.accepted.has(id));
  const waiting = people(offer).filter((id) => !offer.accepted.has(id));
  for (const id of people(offer)) {
    io.to(matchmaking.userRoom(id)).emit(event, {
      gameIds: offer.gameIds, accepted: accepted.map(nameOf), waiting: waiting.map(nameOf), ...extra,
    });
  }
}

// A player asks to play again. Replies { ok } or { ok: false, error }.
function request(io, socket, gameId) {
  const next = nextSeating(gameId);
  if (!next) return { ok: false, error: "There is no team game to play again." };
  let offer = offers.get(next.key);
  if (!offer) {
    offer = { ...next, accepted: new Set(), timer: null };
    if (!people(offer).includes(socket.userId)) return { ok: false, error: "You didn't play in this game." };
    offer.timer = setTimeout(() => {
      try {
        callOff(io, offer, "Not everyone answered in time.");
      } catch (err) {
        log.error("again.timer_failed", { err });
      }
    }, ASK_MS);
    offer.timer.unref();
    offers.set(offer.key, offer);
  }
  if (!people(offer).includes(socket.userId)) return { ok: false, error: "You didn't play in this game." };
  if (rooms.liveGameOf(socket.userId)) return { ok: false, error: "Finish your current game first." };
  offer.accepted.add(socket.userId);
  if (people(offer).every((id) => offer.accepted.has(id))) start(io, offer);
  else tell(io, offer, "again:status");
  return { ok: true };
}

// A player says no: the offer is off, and the table opens for the rest.
function decline(io, socket, gameId) {
  const next = nextSeating(gameId);
  const offer = next && offers.get(next.key);
  if (!offer || !people(offer).includes(socket.userId)) return { ok: false, error: "Nothing to decline." };
  offer.accepted.delete(socket.userId);
  callOff(io, offer, `${socket.username} doesn't want to play again.`);
  return { ok: true };
}

function start(io, offer) {
  const busy = people(offer).filter((id) => rooms.liveGameOf(id));
  if (busy.length) {
    for (const id of busy) offer.accepted.delete(id);
    return callOff(io, offer, `${busy.map(nameOf).join(", ")} is already in another game.`);
  }
  end(offer);
  const sit = (id) => ({ userId: id, username: nameOf(id) });
  const opts = { initialMs: offer.initialMs, incrementMs: offer.incrementMs, botLevel: offer.level, botPace: offer.pace };
  const s = offer.seats;
  if (offer.variant === "bughouse") {
    matchmaking.startBughouse(io, { teamA: [sit(s.A0), sit(s.A1)], teamB: [sit(s.B0), sit(s.B1)] }, opts);
  } else {
    matchmaking.startFourPlayer(io, Object.fromEntries(Object.entries(s).map(([c, id]) => [c, sit(id)])),
      { ...opts, variant: offer.variant });
  }
  log.info("game.play_again", { from: offer.key, variant: offer.variant });
}

// Off: those who said yes get the table in the lobby, seated as they would
// have been; everyone hears why.
function callOff(io, offer, reason) {
  if (offers.get(offer.key) !== offer) return;
  end(offer);
  const seats = Object.fromEntries(Object.entries(offer.seats).map(([s, id]) => [s, offer.accepted.has(id) ? id : null]));
  const tc = `${offer.initialMs / 60000}+${offer.incrementMs / 1000}`;
  const table = offer.accepted.size
    ? lobby.openTable(io, { variant: offer.variant, tc, level: offer.level, pace: offer.pace, seats })
    : null;
  tell(io, offer, "again:off", { reason, table: !!table });
}

function end(offer) {
  clearTimeout(offer.timer);
  offers.delete(offer.key);
}

module.exports = { request, decline, nextSeating, ASK_MS };
