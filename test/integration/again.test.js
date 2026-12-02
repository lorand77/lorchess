"use strict";

// "Play again" after a team game (src/game/again.js), and random seats at a
// team game's table (lobby.js). Every person at the table says yes, and the
// next game starts with the seats turned round: four-player Teams swap
// colours, free-for-all moves everyone on a seat, Bughouse partners swap
// boards. A no calls it off, and those who said yes find the table in the
// lobby, seated as they would have been. A host may ask for random seats.

process.env.GRACE_MS = "400";
process.env.BOT_MAX_DEPTH = "1";
const { describe, test, before, after } = require("node:test");
const assert = require("node:assert/strict");
const { startServer, registerUser, connectSocket, emitAck, waitFor, db } = require("../helpers/server");
const matchmaking = require("../../src/game/matchmaking");
const rooms = require("../../src/game/rooms");

let srv;
const users = [];
before(async () => {
  srv = await startServer();
  for (const name of ["ann", "ben", "cat", "dan", "eve"]) users.push(await registerUser(srv.baseUrl, name));
});
after(async () => {
  await srv.close();
  await require("../../src/game/bots").shutdown();
});

const id = (i) => users[i].user.id;
const seat = (i) => ({ userId: id(i), username: users[i].user.username });
// A lobby socket for user i (so the lobby counts them online).
async function online(i) {
  const s = await connectSocket(srv.baseUrl, users[i].c.cookie());
  s.state = null;
  s.on("lobby:state", (st) => { s.state = st; });
  const first = waitFor(s, "lobby:state");
  s.emit("lobby:enter");
  await first;
  return s;
}
const seatsOf = (gameId) => Object.fromEntries(db().prepare("SELECT color, user_id FROM game_seats WHERE game_id = ?").all(gameId).map((r) => [r.color, r.user_id]));
// End a live game at once, as a resignation would, without playing it out.
function finish(gameId, result) {
  const room = rooms.getRoom(gameId);
  rooms.clearTimers(room);
  rooms.deleteRoom(gameId);
  db().prepare("UPDATE games SET status = 'finished', result = ?, termination = 'resign' WHERE id = ?").run(result, gameId);
}

describe("play again after four-player chess", () => {
  let socks, gameId;
  before(async () => {
    socks = await Promise.all([0, 1, 2, 3].map(online));
    gameId = matchmaking.startFourPlayer(srv.io, { r: seat(0), b: seat(1), y: seat(2), g: seat(3) }, { initialMs: 60000, incrementMs: 0 });
    finish(gameId, "1-0");
  });
  after(() => socks.forEach((s) => s.close()));

  test("each yes is heard by all; the last one starts the next game, the teams' colours swapped", async () => {
    const status = waitFor(socks[3], "again:status");
    assert.deepEqual(await emitAck(socks[0], "again:request", { gameId }), { ok: true });
    const st = await status;
    assert.deepEqual(st.accepted, [users[0].user.username]);
    assert.equal(st.waiting.length, 3);
    await emitAck(socks[1], "again:request", { gameId });
    await emitAck(socks[2], "again:request", { gameId });
    const started = socks.map((s) => waitFor(s, "game:start"));
    assert.deepEqual(await emitAck(socks[3], "again:request", { gameId }), { ok: true });
    const starts = await Promise.all(started);
    const next = starts[0].gameId;
    assert.notEqual(next, gameId);
    assert.deepEqual(starts.map((x) => x.color), ["b", "r", "g", "y"], "Red and Blue swap, Yellow and Green swap");
    assert.deepEqual(seatsOf(next), { r: id(1), b: id(0), y: id(3), g: id(2) });
    const row = db().prepare("SELECT initial_ms, increment_ms, variant FROM games WHERE id = ?").get(next);
    assert.deepEqual(row, { initial_ms: 60000, increment_ms: 0, variant: "fourplayer" });
    finish(next, "0-1");
  });

  test("an outsider can't ask, and a game still on has nothing to play again", async () => {
    const outsider = await online(4);
    assert.equal((await emitAck(outsider, "again:request", { gameId })).error, "You didn't play in this game.");
    outsider.close();
    const live = matchmaking.startFourPlayer(srv.io, { r: seat(0), b: seat(1), y: seat(2), g: seat(3) }, { initialMs: 60000, incrementMs: 0 });
    assert.match((await emitAck(socks[0], "again:request", { gameId: live })).error, /no team game/);
    finish(live, "1-0");
  });

  test("a no calls it off: those who said yes get the table, in their new seats", async () => {
    const off = waitFor(socks[0], "again:off");
    await emitAck(socks[0], "again:request", { gameId });
    await emitAck(socks[2], "again:request", { gameId });
    assert.deepEqual(await emitAck(socks[1], "again:decline", { gameId }), { ok: true });
    const o = await off;
    assert.match(o.reason, /doesn't want to play again/);
    assert.equal(o.table, true);
    const end = Date.now() + 3000;
    let t = null;
    while (!(t = (socks[0].state.tables || []).find((x) => x.variant === "fourplayer")) && Date.now() < end) {
      await new Promise((r) => setTimeout(r, 20));
    }
    assert.deepEqual([t.seats.b && t.seats.b.userId, t.seats.g && t.seats.g.userId, t.seats.r, t.seats.y], [id(0), id(2), null, null]);
    socks[0].emit("table:leave");
  });
});

test("play again after Bughouse against LorFish starts at once, partners on the other boards", async () => {
  const s = await online(4);
  const started = waitFor(s, "game:start");
  const res = await emitAck(s, "bughouse:bots", { level: "novice", pace: "quick" });
  assert.equal(res.ok, true);
  const first = await started;
  assert.deepEqual([first.board, first.color], [0, "w"]);
  const boards = db().prepare("SELECT id FROM games WHERE match_id = ? ORDER BY board").all(res.matchId).map((r) => r.id);
  for (const b of boards) { rooms.clearTimers(rooms.getRoom(b)); rooms.deleteRoom(b); }
  db().prepare("UPDATE games SET status = 'finished', result = '1-0', termination = 'resign' WHERE match_id = ?").run(res.matchId);
  const again = waitFor(s, "game:start");
  assert.deepEqual(await emitAck(s, "again:request", { gameId: boards[1] }), { ok: true });
  const next = await again;
  assert.deepEqual([next.board, next.color], [1, "b"], "the player swaps to board 2, with Black");
  for (const b of db().prepare("SELECT id FROM games WHERE match_id = ?").all(next.matchId)) {
    const room = rooms.getRoom(b.id);
    if (room) { rooms.clearTimers(room); rooms.deleteRoom(b.id); }
  }
  db().prepare("UPDATE games SET status = 'aborted' WHERE match_id = ?").run(next.matchId);
  s.close();
});

test("random seats: a table shuffles everyone at the start; Play the computer can draw your seat", async () => {
  const socks = await Promise.all([0, 1].map(online));
  socks[0].emit("table:create", { variant: "fourplayer", tc: "5+0", level: "novice", pace: "quick", seating: "random" });
  await new Promise((r) => setTimeout(r, 100));
  const table = socks[1].state.tables.find((t) => t.hostId === id(0));
  assert.equal(table.seating, "random");
  socks[1].emit("table:sit", { id: table.id, seat: "y" });
  await new Promise((r) => setTimeout(r, 50));
  const started = waitFor(socks[0], "game:start");
  socks[0].emit("table:start", { id: table.id });
  const g = await started;
  const placed = seatsOf(g.gameId);
  assert.deepEqual(Object.keys(placed).sort(), ["b", "g", "r", "y"]);
  assert.ok(Object.values(placed).includes(id(0)) && Object.values(placed).includes(id(1)));
  finish(g.gameId, "1-0");

  // Play the computer, Bughouse, random: over a few tries the player lands
  // somewhere other than White on board 1.
  const seen = new Set();
  for (let i = 0; i < 12 && seen.size < 2; i++) {
    const start = waitFor(socks[1], "game:start");
    const res = await emitAck(socks[1], "bughouse:bots", { level: "novice", pace: "quick", seating: "random" });
    const st = await start;
    seen.add(`${st.board}${st.color}`);
    for (const b of db().prepare("SELECT id FROM games WHERE match_id = ?").all(res.matchId)) {
      const room = rooms.getRoom(b.id);
      if (room) { rooms.clearTimers(room); rooms.deleteRoom(b.id); }
    }
    db().prepare("UPDATE games SET status = 'aborted' WHERE match_id = ?").run(res.matchId);
  }
  assert.ok(seen.size > 1, [...seen].join(" "));
  socks.forEach((s) => s.close());
});
