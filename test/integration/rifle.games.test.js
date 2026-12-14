"use strict";

// Rifle Chess over the socket and against LorFish: casual, from the standard
// setup, and a capture leaves the shooter on its square, in the room and in
// the position the other player is sent.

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

test("a game between people: casual, and a shot leaves the shooter where it stood", async () => {
  const a = await connectSocket(srv.baseUrl, alice.c.cookie());
  const b = await connectSocket(srv.baseUrl, bob.c.cookie());
  const { gameId, white, black } = await quickMatch(a, b, { tc: "10+0", rated: true, variant: "rifle" });
  const joined = await emitAck(white, "game:join", { gameId });
  await emitAck(black, "game:join", { gameId });
  assert.equal(joined.state.variant, "rifle");
  assert.equal(joined.state.fen, STANDARD_START);
  assert.equal(db().prepare("SELECT rated FROM games WHERE id = ?").get(gameId).rated, 0, "casual");
  const move = (s, from, to) => emitAck(s, "move:make", { gameId, from: sq(from), to: sq(to) });

  assert.deepEqual(await move(white, "e2", "e4"), { ok: true });
  assert.deepEqual(await move(black, "d7", "d5"), { ok: true });
  const seen = waitFor(black, "move:made");
  assert.deepEqual(await move(white, "e4", "d5"), { ok: true });
  const made = await seen;
  assert.equal(made.san, "exd5");
  assert.equal(made.fen.split(" ")[0], "rnbqkbnr/ppp1pppp/8/8/4P3/8/PPPP1PPP/RNBQKBNR", "the pawn still on e4, d5 empty");
  a.close();
  b.close();
});

test("against LorFish: from the standard setup, its moves recorded as played", async () => {
  const created = await alice.c.post("/api/games", { humanColor: "w", level: "beginner", variant: "rifle" });
  assert.equal(created.status, 201, JSON.stringify(created.body));
  const id = created.body.gameId;
  assert.equal((await alice.c.get(`/api/games/${id}`)).body.start_fen, STANDARD_START);
  const c = new Chess().setVariant("rifle");
  c.reset();
  const m = c.findMove(sq("e2"), sq("e4"));
  const san = c.moveToSan(m);
  c.makeMove(m);
  const rec = await alice.c.post(`/api/games/${id}/moves`, { ply: 1, san, uci: "e2e4", fenAfter: c.fen(), byColor: "w" });
  assert.equal(rec.status, 201, JSON.stringify(rec.body));
  assert.equal(db().prepare("SELECT variant FROM games WHERE id = ?").get(id).variant, "rifle");
});
