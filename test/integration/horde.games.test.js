"use strict";

// Horde over the socket and against LorFish: casual, always from its own
// start (36 white pawns, no white king), and "horde captured", Black's win
// by taking every white piece, is an ending the server records.

const { test, before, after } = require("node:test");
const assert = require("node:assert/strict");
const { startServer, registerUser, connectSocket, emitAck, waitFor, quickMatch, db } = require("../helpers/server");
const { sq } = require("../helpers/board");
const { Chess, HORDE_START } = require("../../src/shared/chess");

let srv, alice, bob;
before(async () => {
  srv = await startServer();
  alice = await registerUser(srv.baseUrl, "alice");
  bob = await registerUser(srv.baseUrl, "bob");
});
after(async () => { await srv.close(); });

test("a game between people opens from the horde, casual, and plays by its rules", async () => {
  const a = await connectSocket(srv.baseUrl, alice.c.cookie());
  const b = await connectSocket(srv.baseUrl, bob.c.cookie());
  const { gameId, white, black } = await quickMatch(a, b, { tc: "10+0", rated: true, variant: "horde" });
  const joined = await emitAck(white, "game:join", { gameId });
  await emitAck(black, "game:join", { gameId });
  assert.equal(joined.state.variant, "horde");
  assert.equal(joined.state.fen, HORDE_START);
  assert.equal(db().prepare("SELECT rated FROM games WHERE id = ?").get(gameId).rated, 0, "casual");
  const move = (s, from, to) => emitAck(s, "move:make", { gameId, from: sq(from), to: sq(to) });

  assert.deepEqual(await move(white, "a4", "a6"), { ok: false, error: "Illegal move." }, "the fourth rank is no start");
  const seen = waitFor(black, "move:made");
  assert.deepEqual(await move(white, "b5", "b6"), { ok: true });
  assert.equal((await seen).san, "b6");
  assert.deepEqual(await move(black, "a7", "b6"), { ok: true });
  assert.deepEqual(await move(white, "a4", "a5"), { ok: true });
  assert.deepEqual(await move(black, "b6", "a5"), { ok: true });
  a.close();
  b.close();
});

test("against LorFish: only from its own start, and Black's win is recorded as 'horde captured'", async () => {
  const other = await alice.c.post("/api/games", { humanColor: "b", level: "beginner", variant: "horde",
    startFen: "rnbqkbnr/pppppppp/8/8/8/8/PPPPPPPP/RNBQKBNR w KQkq - 0 1" });
  assert.equal(other.status, 400);
  assert.match(other.body.error, /its own position/);

  const created = await alice.c.post("/api/games", { humanColor: "b", level: "beginner", variant: "horde" });
  assert.equal(created.status, 201, JSON.stringify(created.body));
  const id = created.body.gameId;
  const game = (await alice.c.get(`/api/games/${id}`)).body;
  assert.deepEqual([game.variant, game.start_fen], ["horde", HORDE_START]);

  const c = new Chess().setVariant("horde");
  c.reset();
  const m = c.findMove(sq("f5"), sq("f6"));
  const san = c.moveToSan(m);
  c.makeMove(m);
  const rec = await alice.c.post(`/api/games/${id}/moves`, { ply: 1, san, uci: "f5f6", fenAfter: c.fen(), byColor: "w" });
  assert.equal(rec.status, 201, JSON.stringify(rec.body));
  const end = await alice.c.post(`/api/games/${id}/end`, { result: "0-1", termination: "horde captured" });
  assert.equal(end.status, 200, JSON.stringify(end.body));
  assert.equal(db().prepare("SELECT termination FROM games WHERE id = ?").get(id).termination, "horde captured");
});
