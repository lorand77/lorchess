"use strict";

// WWII Chess over the socket: casual; the game opens in a setup phase
// in which each player buys and places their army once, checked, and hears
// only that the other is ready; the clocks wait for it. Then both are sent
// the whole start, as in any open game. Squares are the 10x10 engine's
// numbers, moves are stored on its board ("e9e7"), a shot leaves the shooter
// where it stands, a restart replays the stored moves, and shooting the king
// wins. Against LorFish the AI game route takes only a start made of two
// setups.

const { describe, test, before, after } = require("node:test");
const assert = require("node:assert/strict");
const { startServer, registerUser, connectSocket, emitAck, waitFor, quickMatch, db } = require("../helpers/server");
const rooms = require("../../src/game/rooms");
const { Rifle10 } = require("../../src/shared/rifle10");

const sq = (name) => Rifle10.squareOf(name);
// Each side's f-pawn gone, and Black's rook (a tank) on f8: the f-file is
// open from it to White's king on f1, seven squares, two of a tank's moves.
const WHITE = "rnbnqkbnbr" + "ppppp.pppp" + "..........";
const BLACK = "qnbnk.bnbr" + "ppppp.pppp" + ".....r....";

let srv;
const users = [];
before(async () => {
  srv = await startServer();
  for (const name of ["rifa", "rifb", "rifc"]) users.push(await registerUser(srv.baseUrl, name));
});
after(async () => { await srv.close(); });

const move = (g, s, from, to, extra) => emitAck(s, "move:make", { gameId: g.gameId, from: sq(from), to: sq(to), ...extra });

describe("a WWII Chess game", () => {
  let g, a, b;
  before(async () => {
    a = await connectSocket(srv.baseUrl, users[0].c.cookie());
    b = await connectSocket(srv.baseUrl, users[1].c.cookie());
    g = await quickMatch(a, b, { tc: "10+0", rated: true, variant: "rifle10" });
    g.joined = await emitAck(g.white, "game:join", { gameId: g.gameId });
    await emitAck(g.black, "game:join", { gameId: g.gameId });
  });
  after(() => { a.close(); b.close(); });

  test("opens casual, in setup: no position yet, the clocks waiting", () => {
    const s = g.joined.state;
    assert.equal(s.variant, "rifle10");
    assert.equal(s.rated, false);
    assert.equal(s.fen, null);
    assert.deepEqual(s.setup.ready, { w: false, b: false });
    assert.equal(rooms.getRoom(g.gameId).started, false);
  });

  test("a setup is checked against the budget and the rules, and sent once", async () => {
    const submit = (s, setup) => emitAck(s, "setup:submit", { gameId: g.gameId, setup });
    assert.match((await submit(g.white, "qqqqqkqqqq" + ".".repeat(20))).error, /more than 53 points/);
    assert.match((await submit(g.white, "p....k...." + ".".repeat(20))).error, /back rank/);
    assert.match((await submit(g.white, "rnbqkbnrpppppppp........")).error, /30 squares/);
    assert.match((await submit(g.white, ".".repeat(30))).error, /Place your HQ/);
    assert.equal((await move(g, g.white, "e2", "e4")).error, "Set up your army first.");
    const heard = waitFor(g.black, "setup:ready");
    assert.deepEqual(await submit(g.white, WHITE), { ok: true });
    assert.deepEqual(await heard, { gameId: g.gameId, color: "w" });
    assert.equal((await submit(g.white, Rifle10.standardSetup())).error, "Your army is set up already.");
    const back = await emitAck(g.black, "game:join", { gameId: g.gameId });
    assert.equal(JSON.stringify(back.state).includes(WHITE), false, "Black doesn't get White's setup");
  });

  test("both set up: both are sent the whole start, and the clocks start", async () => {
    const doneW = waitFor(g.white, "setup:done");
    const doneB = waitFor(g.black, "setup:done");
    assert.deepEqual(await emitAck(g.black, "setup:submit", { gameId: g.gameId, setup: BLACK }), { ok: true });
    const [w, bl] = await Promise.all([doneW, doneB]);
    const start = Rifle10.setupFen(WHITE, BLACK);
    assert.equal(w.startFen, start);
    assert.equal(bl.startFen, start);
    assert.equal(start, "qnbnk1bnbr/ppppp1pppp/5r4/10/10/10/10/10/PPPPP1PPPP/RNBNQKBNBR w - - 0 1");
    assert.equal(db().prepare("SELECT start_fen FROM games WHERE id = ?").get(g.gameId).start_fen, start);
    await new Promise((r) => setTimeout(r, 20));
    assert.equal(rooms.getRoom(g.gameId).started, true);
  });

  test("moves go by the 10x10 board's squares, and a shot leaves the shooter", async () => {
    assert.equal((await move(g, g.white, "e2", "e5")).error, "Illegal move.");
    assert.equal((await move(g, g.white, "e2", "e4", { drop: "n" })).error, "Illegal move.", "no drops here");
    assert.deepEqual(await move(g, g.white, "e2", "e4"), { ok: true });
    assert.deepEqual(await move(g, g.black, "d9", "d7"), { ok: true });
    assert.deepEqual(await move(g, g.white, "e4", "e5"), { ok: true });
    assert.deepEqual(await move(g, g.black, "d7", "d6"), { ok: true });
    const seen = waitFor(g.black, "move:made");
    assert.deepEqual(await move(g, g.white, "e5", "d6"), { ok: true });
    const m = await seen;
    assert.equal(m.san, "exd6");
    assert.match(m.fen, /^qnbnk1bnbr\/ppp1p1pppp\/5r4\/10\/10\/4P5\//, "the pawn shot d6 and stayed on e5");
    const stored = db().prepare("SELECT uci FROM moves WHERE game_id = ? ORDER BY ply").all(g.gameId).map((r) => r.uci);
    assert.deepEqual(stored, ["e2e4", "d9d7", "e4e5", "d7d6", "e5d6"]);
  });

  test("a restart replays the stored moves", async () => {
    const before = rooms.getRoom(g.gameId).chess.fen();
    rooms.clearTimers(rooms.getRoom(g.gameId));
    rooms.deleteRoom(g.gameId);
    const back = await emitAck(g.black, "game:join", { gameId: g.gameId });
    assert.equal(back.state.fen, before);
    assert.deepEqual(back.state.moves, ["e2e4", "d9d7", "e4e5", "d7d6", "e5d6"]);
    await emitAck(g.white, "game:join", { gameId: g.gameId });
  });

  test("shooting the king wins", async () => {
    assert.equal((await move(g, g.black, "f8", "f1")).error, "Illegal move.", "a tank shoots four squares at most");
    assert.deepEqual(await move(g, g.black, "f8", "f5"), { ok: true });
    assert.deepEqual(await move(g, g.white, "a2", "a3"), { ok: true });
    const over = waitFor(g.white, "game:over");
    assert.deepEqual(await move(g, g.black, "f5", "f1"), { ok: true });
    const o = await over;
    assert.deepEqual([o.result, o.termination], ["0-1", "king captured"]);
    const row = db().prepare("SELECT result, termination FROM games WHERE id = ?").get(g.gameId);
    assert.deepEqual(row, { result: "0-1", termination: "king captured" });
  });
});

test("against LorFish: only from two setups", async () => {
  const c = users[2].c;
  const bad = await c.post("/api/games", { humanColor: "w", level: "beginner", variant: "rifle10" });
  assert.equal(bad.status, 400);
  const over = await c.post("/api/games", {
    humanColor: "w", level: "beginner", variant: "rifle10",
    startFen: "rnbnkqbnbr/ppppp1pppp/10/10/10/10/10/10/PPPPP1PPPP/RNBQQKBNBR w - - 0 1",
  });
  assert.equal(over.status, 400, "a second queen is over the budget");
  const ok = await c.post("/api/games", {
    humanColor: "w", level: "beginner", variant: "rifle10", startFen: Rifle10.setupFen(WHITE, Rifle10.randomSetup()),
  });
  assert.equal(ok.status, 201, JSON.stringify(ok.body));
  assert.equal(ok.body.variant, "rifle10");
});
