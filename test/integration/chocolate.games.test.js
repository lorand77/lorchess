"use strict";

// Chocolate Chess over the socket and against LorFish: casual, from the
// standard setup; the server melts a piece that moved and then stood too long
// as part of the move that ran its timer out, leaves the pieces never moved
// whole, sends the melted position, and refuses a move onto a puddle.

const { test, before, after } = require("node:test");
const assert = require("node:assert/strict");
const { startServer, registerUser, connectSocket, emitAck, waitFor, quickMatch, db } = require("../helpers/server");
const { sq } = require("../helpers/board");
const { Chess, STANDARD_START } = require("../../src/shared/chess");

let srv, alice, bob;
before(async () => {
  srv = await startServer();
  alice = await registerUser(srv.baseUrl, "alice");
  bob = await registerUser(srv.baseUrl, "bob");
});
after(async () => { await srv.close(); });

test("a game between people: what stands still melts, and nothing lands on a puddle", async () => {
  const a = await connectSocket(srv.baseUrl, alice.c.cookie());
  const b = await connectSocket(srv.baseUrl, bob.c.cookie());
  const { gameId, white, black } = await quickMatch(a, b, { tc: "10+0", rated: true, variant: "chocolate" });
  const joined = await emitAck(white, "game:join", { gameId });
  await emitAck(black, "game:join", { gameId });
  assert.equal(joined.state.variant, "chocolate");
  assert.equal(joined.state.fen, STANDARD_START);
  assert.equal(db().prepare("SELECT rated FROM games WHERE id = ?").get(gameId).rated, 0, "casual");
  const move = (s, from, to) => emitAck(s, "move:make", { gameId, from: sq(from), to: sq(to) });

  // White's g1 knight moves once and then stands; after that only the b1
  // knight hops to and fro, as Black's g8 knight does. Everything else never
  // moves, and stays wrapped.
  assert.deepEqual(await move(white, "g1", "f3"), { ok: true });
  assert.deepEqual(await move(black, "g8", "f6"), { ok: true });
  const hops = [["b1", "c3"], ["c3", "b1"]], blackHops = [["f6", "g8"], ["g8", "f6"]];
  for (let i = 0; i < 7; i++) {
    assert.deepEqual(await move(white, ...hops[i % 2]), { ok: true });
    assert.deepEqual(await move(black, ...blackHops[i % 2]), { ok: true });
  }
  const seen = waitFor(black, "move:made");
  assert.deepEqual(await move(white, "c3", "b1"), { ok: true });
  const made = await seen;
  // White's eighth move since: the f3 knight melts away; nothing wrapped does.
  assert.equal(made.fen.split(" ")[0], "rnbqkbnr/pppppppp/8/8/8/8/PPPPPPPP/RNBQKB1R");
  assert.equal(made.fen.split(" ")[2], "KQkq", "the wrapped rooks keep their castling");
  assert.deepEqual(await move(black, "g8", "f6"), { ok: true });
  assert.deepEqual(await move(white, "f2", "f3"), { ok: false, error: "Illegal move." }, "f3 is a puddle");
  assert.deepEqual(await move(white, "e2", "e4"), { ok: true });
  a.close();
  b.close();
});

test("against LorFish: from the standard setup, its moves recorded as played", async () => {
  const created = await alice.c.post("/api/games", { humanColor: "w", level: "beginner", variant: "chocolate" });
  assert.equal(created.status, 201, JSON.stringify(created.body));
  const id = created.body.gameId;
  assert.equal((await alice.c.get(`/api/games/${id}`)).body.start_fen, STANDARD_START);
  const c = new Chess().setVariant("chocolate");
  c.reset();
  const m = c.findMove(sq("e2"), sq("e4"));
  const san = c.moveToSan(m);
  c.makeMove(m);
  const rec = await alice.c.post(`/api/games/${id}/moves`, { ply: 1, san, uci: "e2e4", fenAfter: c.fen(), byColor: "w" });
  assert.equal(rec.status, 201, JSON.stringify(rec.body));
  assert.equal(db().prepare("SELECT variant FROM games WHERE id = ?").get(id).variant, "chocolate");
});
