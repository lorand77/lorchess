"use strict";

// A live Hand and Brain game over the socket: one board, four seats, White's
// Hand and Brain against Black's. Each person is sent their side and role;
// the clocks wait for all four. Each turn the side's Brain names a piece type
// (brain:pick), everyone hears it, and only then may its Hand move, and only
// a piece of that type. The players can't chat while it is on. A restart
// keeps a named piece. LorFish plays either role, from "Play the computer" or
// in a table's empty seats. Casual; a win is the Brain's too.

process.env.GRACE_MS = "400";
const { describe, test, before, after } = require("node:test");
const assert = require("node:assert/strict");
const {
  startServer, registerUser, connectSocket, emitAck, waitFor, db,
} = require("../helpers/server");
const { sq } = require("../helpers/board");
const rooms = require("../../src/game/rooms");
const matchmaking = require("../../src/game/matchmaking");
const bots = require("../../src/game/bots");

const SEATS = ["w", "W", "b", "B"];
let srv;
const users = [];
before(async () => {
  srv = await startServer();
  for (const name of ["whand", "wbrain", "bhand", "bbrain", "solo", "solo2"]) users.push(await registerUser(srv.baseUrl, name));
});
after(async () => {
  await srv.close();
  await bots.shutdown();
});

const gameRow = (id) => db().prepare("SELECT * FROM games WHERE id = ?").get(id);
const lorfish = () => db().prepare("SELECT id FROM users WHERE username = 'LorFish'").get().id;

async function until(check, what, timeoutMs = 8000) {
  const end = Date.now() + timeoutMs;
  while (!check()) {
    if (Date.now() > end) throw new Error(`timed out waiting for ${what}`);
    await new Promise((r) => setTimeout(r, 25));
  }
}

// Start a game with users 0-3 in SEATS order, every one joined.
async function start() {
  const sockets = await Promise.all(users.slice(0, 4).map((u) => connectSocket(srv.baseUrl, u.c.cookie())));
  const starts = sockets.map((s) => waitFor(s, "game:start"));
  const seats = Object.fromEntries(SEATS.map((s, i) => [s, { userId: users[i].user.id, username: users[i].user.username }]));
  const gameId = matchmaking.startHandBrain(srv.io, seats, { initialMs: 60000, incrementMs: 0 });
  const g = { gameId, started: await Promise.all(starts), by: {}, states: {}, sockets };
  for (const [i, s] of SEATS.entries()) {
    g.by[s] = sockets[i];
    const joined = await emitAck(sockets[i], "game:join", { gameId });
    assert.equal(joined.ok, true, joined.error);
    g.states[s] = joined.state;
  }
  return g;
}
const pick = (g, seat, type) => emitAck(g.by[seat], "brain:pick", { gameId: g.gameId, type });
const move = (g, seat, from, to) => emitAck(g.by[seat], "move:make", { gameId: g.gameId, from: sq(from), to: sq(to) });
const close = (g) => g.sockets.forEach((s) => s.close());

describe("a Hand and Brain game between four people", () => {
  let g;
  before(async () => { g = await start(); });
  after(() => close(g));

  test("each person is told their side and role, and the game is casual, from the standard setup", () => {
    assert.deepEqual(g.started.map((s) => [s.color, s.role]), [["w", "hand"], ["w", "brain"], ["b", "hand"], ["b", "brain"]]);
    const row = gameRow(g.gameId);
    assert.deepEqual([row.variant, row.rated, row.white_id, row.black_id], ["handbrain", 0, users[0].user.id, users[2].user.id]);
    const brains = db().prepare("SELECT color, user_id FROM game_brains WHERE game_id = ? ORDER BY color").all(g.gameId);
    assert.deepEqual(brains, [{ color: "b", user_id: users[3].user.id }, { color: "w", user_id: users[1].user.id }]);
    const s = g.states.W;
    assert.deepEqual([s.yourColor, s.role, s.dealt, s.seats.W.name, s.seats.b.name],
      ["w", "brain", null, users[1].user.username, users[2].user.username]);
    assert.equal(g.states.b.role, "hand");
    assert.equal(rooms.getRoom(g.gameId).started, true, "the clocks run once all four are in");
  });

  test("the Hand waits for its Brain; only the Brain of the side to move names, and only a type that can move", async () => {
    assert.deepEqual(await move(g, "w", "e2", "e4"), { ok: false, error: "Wait for your Brain to name a piece." });
    assert.deepEqual(await pick(g, "w", "p"), { ok: false, error: "Only a Brain names the piece." });
    assert.deepEqual(await pick(g, "B", "p"), { ok: false, error: "Not your turn." });
    assert.deepEqual(await pick(g, "W", "q"), { ok: false, error: "Name a kind of piece that can move." });
    assert.deepEqual(await pick(g, "W", "x"), { ok: false, error: "Name a kind of piece that can move." });
    assert.deepEqual(await move(g, "W", "e2", "e4"), { ok: false, error: "You're the Brain: name a piece, and your Hand moves it." });
  });

  test("a piece named is heard by everyone and stored; the Hand moves that type only", async () => {
    const heard = waitFor(g.by.b, "brain:picked");
    assert.deepEqual(await pick(g, "W", "n"), { ok: true });
    assert.deepEqual(await heard, { gameId: g.gameId, side: "w", type: "n", ply: 0 });
    assert.match(gameRow(g.gameId).current_fen, / n$/);
    assert.deepEqual(await pick(g, "W", "p"), { ok: false, error: "You've named the piece for this move." });
    assert.deepEqual(await move(g, "w", "e2", "e4"), { ok: false, error: "This turn you must move a knight." });
    const seen = waitFor(g.by.B, "move:made");
    assert.deepEqual(await move(g, "w", "g1", "f3"), { ok: true });
    const m = await seen;
    assert.deepEqual([m.san, m.dealt], ["Nf3", null], "Black's Brain names next");
  });

  test("the players can't chat while it is on; spectators can", async () => {
    for (const seat of ["W", "w"]) {
      const res = await emitAck(g.by[seat], "chat:send", { gameId: g.gameId, text: "pawn!" });
      assert.equal(res.ok, false);
      assert.match(res.error, /No talking/);
    }
  });

  test("no draw offers in a team game", async () => {
    g.by.w.emit("draw:offer", { gameId: g.gameId });
    await new Promise((r) => setTimeout(r, 50));
    assert.equal(rooms.getRoom(g.gameId).drawOffer, null);
  });

  test("a restart keeps the piece named", async () => {
    assert.deepEqual(await pick(g, "B", "p"), { ok: true });
    const before = rooms.getRoom(g.gameId).chess.fen();
    rooms.clearTimers(rooms.getRoom(g.gameId));
    rooms.deleteRoom(g.gameId);
    const back = await emitAck(g.by.B, "game:join", { gameId: g.gameId });
    assert.equal(back.ok, true, back.error);
    assert.equal(back.state.fen, before);
    assert.equal(back.state.dealt, "p");
    assert.equal(back.state.role, "brain");
    for (const s of ["w", "W", "b"]) await emitAck(g.by[s], "game:join", { gameId: g.gameId });
    assert.deepEqual(await move(g, "b", "g8", "f6"), { ok: false, error: "This turn you must move a pawn." });
    assert.deepEqual(await move(g, "b", "e7", "e5"), { ok: true });
  });

  test("a resignation by either of a side loses for the side, and the win is both partners'", async () => {
    const over = waitFor(g.by.w, "game:over");
    g.by.B.emit("game:resign", { gameId: g.gameId });
    const o = await over;
    assert.deepEqual([o.result, o.termination], ["1-0", "resign"]);
    const n = (uid) => db().prepare("SELECT tier FROM user_achievements WHERE user_id = ? AND key = 'handbrain_wins'").get(uid);
    await until(() => n(users[1].user.id), "the Brain's badge");
    assert.ok(n(users[0].user.id), "the Hand's too");
    assert.equal(n(users[3].user.id), undefined);
    // Now that it is over they may talk.
    const res = await emitAck(g.by.W, "chat:send", { gameId: g.gameId, text: "gg" });
    assert.equal(res.ok, true, res.error);
    // And the game is in each Brain's list, marked as theirs.
    const list = (await users[1].c.get("/api/games")).body;
    const mine = list.find((x) => x.id === g.gameId);
    assert.equal(mine.brain, "w");
    assert.deepEqual([mine.brains.w.username, mine.brains.b.username], [users[1].user.username, users[3].user.username]);
  });
});

describe("Hand and Brain against LorFish", () => {
  for (const role of ["hand", "brain"]) {
    test(`as ${role}: LorFish names or moves for White, and plays Black's both seats`, async () => {
      const me = users[role === "hand" ? 4 : 5];
      const socket = await connectSocket(srv.baseUrl, me.c.cookie());
      const started = waitFor(socket, "game:start");
      const res = await emitAck(socket, "handbrain:bots", { role, level: "novice", pace: "quick" });
      assert.equal(res.ok, true, res.error);
      assert.deepEqual([(await started).role, (await started).color], [role, "w"]);
      const joined = await emitAck(socket, "game:join", { gameId: res.gameId });
      const room = rooms.getRoom(res.gameId);
      const ai = lorfish();
      assert.deepEqual([room.players.w, room.players.W, room.players.b, room.players.B],
        role === "hand" ? [me.user.id, ai, ai, ai] : [ai, me.user.id, ai, ai]);
      assert.equal(joined.state.role, role);
      if (role === "hand") {
        // LorFish names for White; the player moves that type.
        await until(() => room.chess.dealt, "LorFish's pick");
        const m = room.chess.legalMoves()[0];
        assert.deepEqual(await emitAck(socket, "move:make", { gameId: res.gameId, from: m.from, to: m.to, promo: m.promo }), { ok: true });
      } else {
        assert.deepEqual(await emitAck(socket, "brain:pick", { gameId: res.gameId, type: "p" }), { ok: true });
        await until(() => room.chess.history.length >= 1, "LorFish's move as Hand");
        assert.match(room.sans[0], /^[a-h]/, "a pawn move");
      }
      // Black's Brain and Hand are both LorFish: Black moves by itself.
      await until(() => room.chess.history.length >= 2, "Black's move");
      socket.emit("game:resign", { gameId: res.gameId });
      await until(() => gameRow(res.gameId).status !== "active", "the end");
      socket.close();
    });
  }
});
