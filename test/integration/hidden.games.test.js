"use strict";

// Hidden Armies over the socket: casual; the game opens in a setup phase in
// which each player sends their own army's setup once, checked, and hears
// only that the other is ready; the clocks wait for it. Then each player is
// sent their view alone: their army, and the other's as tokens until a piece
// captures. A move's SAN reaches the other side only if it captured. A
// restart rebuilds the views; one mid-setup starts setting up again. Taking
// the king wins, and the end shows everything, the start included.

const { describe, test, before, after } = require("node:test");
const assert = require("node:assert/strict");
const { startServer, registerUser, connectSocket, emitAck, waitFor, quickMatch, db } = require("../helpers/server");
const { sq } = require("../helpers/board");
const rooms = require("../../src/game/rooms");
const { Chess } = require("../../src/shared/chess");

const STANDARD = "rnbqkbnrpppppppp........";
// White's king forward on d2, among the pawns; the queen out on d3, a pawn on h3.
const WHITE = "rnb..bnrpppkpppp...q...p";
let srv;
const users = [];
before(async () => {
  srv = await startServer();
  for (const name of ["alice", "bob", "carol", "dave"]) users.push(await registerUser(srv.baseUrl, name));
});
after(async () => { await srv.close(); });

async function hiddenGame(i, j) {
  const a = await connectSocket(srv.baseUrl, users[i].c.cookie());
  const b = await connectSocket(srv.baseUrl, users[j].c.cookie());
  const g = await quickMatch(a, b, { tc: "10+0", rated: true, variant: "hidden" });
  const joined = await emitAck(g.white, "game:join", { gameId: g.gameId });
  const joinedB = await emitAck(g.black, "game:join", { gameId: g.gameId });
  return { ...g, joined, joinedB, close: () => { a.close(); b.close(); } };
}
const move = (g, s, from, to) => emitAck(s, "move:make", { gameId: g.gameId, from: sq(from), to: sq(to) });

describe("a Hidden Armies game", () => {
  let g;
  before(async () => { g = await hiddenGame(0, 1); });
  after(() => g.close());

  test("opens casual, in setup: no position, no start, the clocks waiting", () => {
    const s = g.joined.state;
    assert.equal(s.variant, "hidden");
    assert.equal(s.rated, false);
    assert.equal(s.fen, null);
    assert.deepEqual(s.setup.ready, { w: false, b: false });
    assert.equal(s.setup.mine, null);
    assert.ok(s.setup.msLeft > 100000 && s.setup.msLeft <= rooms.SETUP_MS);
    assert.equal(rooms.getRoom(g.gameId).started, false);
    const row = db().prepare("SELECT start_fen, current_fen FROM games WHERE id = ?").get(g.gameId);
    assert.deepEqual(row, { start_fen: null, current_fen: null });
  });

  test("a setup is checked, sent once, and only its readiness is heard", async () => {
    assert.match((await emitAck(g.white, "setup:submit", { gameId: g.gameId, setup: "pnbqkbnrrppppppp........" })).error, /back rank/);
    assert.match((await emitAck(g.white, "setup:submit", { gameId: g.gameId, setup: "rnbqkbnr" })).error, /24 squares/);
    assert.equal((await move(g, g.white, "e2", "e4")).error, "Set up your army first.");
    const heard = waitFor(g.black, "setup:ready");
    assert.deepEqual(await emitAck(g.white, "setup:submit", { gameId: g.gameId, setup: WHITE }), { ok: true });
    assert.deepEqual(await heard, { gameId: g.gameId, color: "w" });
    assert.equal((await emitAck(g.white, "setup:submit", { gameId: g.gameId, setup: STANDARD })).error, "Your army is set up already.");
    const back = await emitAck(g.black, "game:join", { gameId: g.gameId });
    assert.equal(back.state.setup.mine, null, "Black doesn't get White's setup");
    assert.equal(JSON.stringify(back.state).includes(WHITE), false);
  });

  test("both set up: each is sent its own view, and the clocks start", async () => {
    const doneW = waitFor(g.white, "setup:done");
    const doneB = waitFor(g.black, "setup:done");
    assert.deepEqual(await emitAck(g.black, "setup:submit", { gameId: g.gameId, setup: STANDARD }), { ok: true });
    const [w, b] = await Promise.all([doneW, doneB]);
    assert.equal(w.view.fen, "uuuuuuuu/uuuuuuuu/8/8/8/3Q3P/PPPKPPPP/RNB2BNR w - - 0 1",
      "White sees its own army and Black's as tokens");
    assert.match(b.view.fen, /^rnbqkbnr\/pppppppp\/8\/8\/8\/3U3U\/UUUUUUUU\/UUU2UUU w /);
    assert.equal(db().prepare("SELECT start_fen FROM games WHERE id = ?").get(g.gameId).start_fen, Chess.hiddenSetupFen(WHITE, STANDARD));
    await new Promise((r) => setTimeout(r, 20));
    assert.equal(rooms.getRoom(g.gameId).started, true);
  });

  test("a quiet move's SAN stays with its mover; a capture shows the piece", async () => {
    const theirs = waitFor(g.black, "move:made");
    assert.deepEqual(await move(g, g.white, "d3", "g6"), { ok: true });
    const m = await theirs;
    assert.equal(m.san, null);
    assert.deepEqual([m.from, m.to], [sq("d3"), sq("g6")]);
    assert.equal(m.view.fen.split(" ")[0].split("/")[2], "6U1", "a token on g6");
    // Black takes the queen with the h-pawn: White now sees the pawn, Black the queen gone.
    const seen = waitFor(g.white, "move:made");
    assert.deepEqual(await move(g, g.black, "h7", "g6"), { ok: true });
    const t = await seen;
    assert.equal(t.san, "hxg6");
    assert.equal(t.view.fen.split(" ")[0].split("/")[2], "6p1", "the taker shown");
    assert.deepEqual(t.view.taken, { w: ["q"], b: [] });
  });

  test("a restart rebuilds each side's view", async () => {
    rooms.clearTimers(rooms.getRoom(g.gameId));
    rooms.deleteRoom(g.gameId);
    const back = await emitAck(g.black, "game:join", { gameId: g.gameId });
    assert.equal(back.state.moves, null);
    assert.equal(back.state.startFen, null);
    assert.match(back.state.fen, /^rnbqkbnr\/ppppppp1\/6p1\//);
    assert.deepEqual(back.state.sans, [null, "hxg6"]);
    await emitAck(g.white, "game:join", { gameId: g.gameId });
  });

  test("the list and the game's page hide the other army while it is on", async () => {
    const blackId = db().prepare("SELECT black_id FROM games WHERE id = ?").get(g.gameId).black_id;
    const black = users.find((u) => u.user.id === blackId);
    const list = (await black.c.get("/api/games")).body.find((x) => x.id === g.gameId);
    assert.deepEqual([list.start_fen, list.current_fen], [null, null]);
    const one = (await black.c.get(`/api/games/${g.gameId}`)).body;
    assert.equal(one.start_fen, null);
    assert.deepEqual(one.moves, []);
    assert.match(one.hidden_view.fen, /^rnbqkbnr\/ppppppp1\/6p1\/8\/8\/7U\/UUUUUUUU\/UUU2UUU /);
  });

  test("taking the king wins, and the end shows the whole game", async () => {
    // White's king on d2: Black's queen comes out by g5 and takes it.
    assert.deepEqual(await move(g, g.white, "a2", "a3"), { ok: true });
    assert.deepEqual(await move(g, g.black, "e7", "e5"), { ok: true });
    assert.deepEqual(await move(g, g.white, "a3", "a4"), { ok: true });
    assert.deepEqual(await move(g, g.black, "d8", "g5"), { ok: true });
    assert.deepEqual(await move(g, g.white, "a4", "a5"), { ok: true });
    const over = waitFor(g.white, "game:over");
    assert.deepEqual(await move(g, g.black, "g5", "d2"), { ok: true });
    const o = await over;
    assert.deepEqual([o.result, o.termination], ["0-1", "king captured"]);
    assert.equal(o.final.startFen, Chess.hiddenSetupFen(WHITE, STANDARD));
    assert.equal(o.final.sans.length, 8);
  });
});

test("setup time running out sets up the usual army for whoever hasn't", async () => {
  const g = await hiddenGame(2, 3);
  const room = rooms.getRoom(g.gameId);
  await emitAck(g.white, "setup:submit", { gameId: g.gameId, setup: WHITE });
  rooms.clearTimers(room);
  room.setup.endsAt = Date.now() - 4000;
  const done = waitFor(g.black, "setup:done");
  // Rejoining arms the timer afresh, now already due.
  await emitAck(g.black, "game:join", { gameId: g.gameId });
  await done;
  assert.equal(db().prepare("SELECT start_fen FROM games WHERE id = ?").get(g.gameId).start_fen, Chess.hiddenSetupFen(WHITE, STANDARD));
  g.close();
});
