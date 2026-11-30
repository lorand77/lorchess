"use strict";

// Hand and Brain tables in the lobby (src/game/lobby.js): a table of its four
// seats, White's Hand and Brain (w, W) and Black's (b, B), its host as White's
// Hand. The fourth to sit starts the game, each person in the seat they sat
// in; the host may start sooner, LorFish taking the empty seats. A live game
// lists each side's Brain, and its Brains are busy like its Hands.

process.env.GRACE_MS = "400";
process.env.BOT_MAX_DEPTH = "1";   // quick LorFish moves
const { describe, test, before, after } = require("node:test");
const assert = require("node:assert/strict");
const {
  startServer, registerUser, connectSocket, waitFor, db,
} = require("../helpers/server");
const rooms = require("../../src/game/rooms");

let srv;
const users = [];
before(async () => {
  srv = await startServer();
  for (const name of ["host", "p1", "p2", "p3", "solo"]) users.push(await registerUser(srv.baseUrl, name));
});
after(async () => {
  await srv.close();
  await require("../../src/game/bots").shutdown();
});

async function lobbySocket(i) {
  const s = await connectSocket(srv.baseUrl, users[i].c.cookie());
  s.state = null;
  s.on("lobby:state", (st) => { s.state = st; });
  const first = waitFor(s, "lobby:state");
  s.emit("lobby:enter");
  await first;
  return s;
}
const id = (i) => users[i].user.id;
function stateWhere(s, check, timeoutMs = 3000) {
  return new Promise((resolve, reject) => {
    if (s.state && check(s.state)) return resolve(s.state);
    const timer = setTimeout(() => { s.off("lobby:state", on); reject(new Error("timed out waiting for lobby state")); }, timeoutMs);
    function on(st) {
      if (!check(st)) return;
      clearTimeout(timer);
      s.off("lobby:state", on);
      resolve(st);
    }
    s.on("lobby:state", on);
  });
}
const tableOf = (st, hostId) => st.tables.find((t) => t.hostId === hostId);

describe("a Hand and Brain table", () => {
  let socks;
  before(async () => { socks = await Promise.all([0, 1, 2, 3].map(lobbySocket)); });
  after(() => socks.forEach((s) => s.close()));

  test("opens with its host as White's Hand and the other seats free", async () => {
    socks[0].emit("table:create", { variant: "handbrain", tc: "5+0", level: "beginner" });
    const t = tableOf(await stateWhere(socks[1], (x) => tableOf(x, id(0))), id(0));
    assert.equal(t.variant, "handbrain");
    assert.deepEqual(Object.keys(t.seats), ["w", "W", "b", "B"]);
    assert.deepEqual([t.seats.w.userId, t.seats.W, t.seats.b, t.seats.B], [id(0), null, null, null]);
  });

  test("the fourth to sit starts it, everyone in their seat; the live game lists the Brains", async () => {
    const tableId = tableOf(socks[0].state, id(0)).id;
    const starts = socks.map((s) => waitFor(s, "game:start"));
    socks[1].emit("table:sit", { id: tableId, seat: "W" });
    socks[2].emit("table:sit", { id: tableId, seat: "B" });
    await stateWhere(socks[0], (x) => { const t = tableOf(x, id(0)); return t && t.seats.B; });
    socks[3].emit("table:sit", { id: tableId, seat: "b" });
    const got = await Promise.all(starts);
    assert.deepEqual(got.map((g) => [g.color, g.role]), [["w", "hand"], ["w", "brain"], ["b", "brain"], ["b", "hand"]]);
    const gameId = got[0].gameId;
    const row = db().prepare("SELECT white_id, black_id, variant FROM games WHERE id = ?").get(gameId);
    assert.deepEqual(row, { white_id: id(0), black_id: id(3), variant: "handbrain" });
    const live = await stateWhere(socks[0], (x) => x.games.some((g) => g.gameId === gameId));
    const game = live.games.find((g) => g.gameId === gameId);
    assert.deepEqual([game.white.userId, game.brains.w.userId, game.black.userId, game.brains.b.userId], [id(0), id(1), id(3), id(2)]);
    const busy = (i) => live.players.find((p) => p.userId === id(i));
    assert.ok([0, 1, 2, 3].every((i) => busy(i).playing), "all four are busy, the Brains too");
    assert.equal(rooms.liveGameOf(id(1)), gameId);
    rooms.clearTimers(rooms.getRoom(gameId));
  });
});

test("the host may start it early, LorFish in the empty seats", async () => {
  const s = await lobbySocket(4);
  s.emit("table:create", { variant: "handbrain", tc: "5+0", level: "novice", pace: "quick" });
  const t = tableOf(await stateWhere(s, (x) => tableOf(x, id(4))), id(4));
  const started = waitFor(s, "game:start");
  s.emit("table:start", { id: t.id });
  const g = await started;
  const room = rooms.getRoom(g.gameId);
  const ai = db().prepare("SELECT id FROM users WHERE username = 'LorFish'").get().id;
  assert.deepEqual([room.players.w, room.players.W, room.players.b, room.players.B], [id(4), ai, ai, ai]);
  assert.deepEqual(room.bots, { w: false, W: true, b: true, B: true });
  rooms.clearTimers(room);
  s.close();
});
