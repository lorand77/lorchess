"use strict";

// Chocolate Chess over the socket and against LorFish: casual, from the
// standard setup; the server melts what was left standing as part of the
// move that ran its timer out, sends the melted position, and refuses a move
// onto a puddle.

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

  // Both knights on the king's side hop out and back; everything else on
  // the back ranks stands for eight moves.
  const hops = [["g1", "f3"], ["f3", "g1"]], blackHops = [["g8", "f6"], ["f6", "g8"]];
  for (let i = 0; i < 7; i++) {
    assert.deepEqual(await move(white, ...hops[i % 2]), { ok: true });
    assert.deepEqual(await move(black, ...blackHops[i % 2]), { ok: true });
  }
  const seen = waitFor(black, "move:made");
  assert.deepEqual(await move(white, "f3", "g1"), { ok: true });
  const made = await seen;
  // White's eighth move: the rooks into bishops, the queen into a rook, the
  // knight and bishops on the first rank into puddles.
  assert.equal(made.fen.split(" ")[0], "rnbqkb1r/pppppppp/5n2/8/8/8/PPPPPPPP/B2RK1NB");
  assert.equal(made.fen.split(" ")[2], "kq", "White's rooks are gone, and its castling with them");
  assert.deepEqual(await move(black, "f6", "g8"), { ok: true });
  assert.deepEqual(await move(white, "e1", "f1"), { ok: false, error: "Illegal move." }, "f1 is a puddle");
  assert.deepEqual(await move(white, "e2", "e3"), { ok: true });
  assert.deepEqual(await move(black, "g8", "f6"), { ok: true });
  assert.deepEqual(await move(white, "e1", "e2"), { ok: true });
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
