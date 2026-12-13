"use strict";

// Shatranj over the socket and against LorFish: casual, always from its own
// start (no castling), a pawn's two-square step is refused, the queen moves
// as a ferz, and a game won by baring the king is recorded as "bare king".

const { test, before, after } = require("node:test");
const assert = require("node:assert/strict");
const { startServer, registerUser, connectSocket, emitAck, waitFor, quickMatch, db } = require("../helpers/server");
const { sq } = require("../helpers/board");
const { Chess, SHATRANJ_START } = require("../../src/shared/chess");

let srv, alice, bob;
before(async () => {
  srv = await startServer();
  alice = await registerUser(srv.baseUrl, "alice");
  bob = await registerUser(srv.baseUrl, "bob");
});
after(async () => { await srv.close(); });

test("a game between people opens from Shatranj's start, casual, by its rules", async () => {
  const a = await connectSocket(srv.baseUrl, alice.c.cookie());
  const b = await connectSocket(srv.baseUrl, bob.c.cookie());
  const { gameId, white, black } = await quickMatch(a, b, { tc: "10+0", rated: true, variant: "shatranj" });
  const joined = await emitAck(white, "game:join", { gameId });
  await emitAck(black, "game:join", { gameId });
  assert.equal(joined.state.variant, "shatranj");
  assert.equal(joined.state.fen, SHATRANJ_START);
  assert.equal(db().prepare("SELECT rated FROM games WHERE id = ?").get(gameId).rated, 0, "casual");
  const move = (s, from, to) => emitAck(s, "move:make", { gameId, from: sq(from), to: sq(to) });

  assert.deepEqual(await move(white, "e2", "e4"), { ok: false, error: "Illegal move." }, "no two-square step");
  assert.deepEqual(await move(white, "e2", "e3"), { ok: true });
  assert.deepEqual(await move(black, "e7", "e6"), { ok: true });
  assert.deepEqual(await move(white, "d1", "h5"), { ok: false, error: "Illegal move." }, "a ferz doesn't slide");
  const seen = waitFor(black, "move:made");
  assert.deepEqual(await move(white, "d1", "e2"), { ok: true });
  assert.equal((await seen).san, "Qe2");
  a.close();
  b.close();
});

test("against LorFish: only from its own start, and a win is recorded as 'bare king'", async () => {
  const other = await alice.c.post("/api/games", { humanColor: "w", level: "beginner", variant: "shatranj",
    startFen: "rnbqkbnr/pppppppp/8/8/8/8/PPPPPPPP/RNBQKBNR w KQkq - 0 1" });
  assert.equal(other.status, 400);

  const created = await alice.c.post("/api/games", { humanColor: "w", level: "beginner", variant: "shatranj" });
  assert.equal(created.status, 201, JSON.stringify(created.body));
  const id = created.body.gameId;
  assert.equal((await alice.c.get(`/api/games/${id}`)).body.start_fen, SHATRANJ_START);
  const c = new Chess().setVariant("shatranj");
  c.reset();
  const m = c.findMove(sq("e2"), sq("e3"));
  const san = c.moveToSan(m);
  c.makeMove(m);
  const rec = await alice.c.post(`/api/games/${id}/moves`, { ply: 1, san, uci: "e2e3", fenAfter: c.fen(), byColor: "w" });
  assert.equal(rec.status, 201, JSON.stringify(rec.body));
  const end = await alice.c.post(`/api/games/${id}/end`, { result: "1-0", termination: "bare king" });
  assert.equal(end.status, 200, JSON.stringify(end.body));
  assert.equal(db().prepare("SELECT termination FROM games WHERE id = ?").get(id).termination, "bare king");
});
