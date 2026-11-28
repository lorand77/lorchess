"use strict";

// Racing Kings over the socket and against LorFish: casual, always from its
// own start, a move that gives check is refused, and a king on the eighth
// rank ends the game, recorded as "race won".

const { test, before, after } = require("node:test");
const assert = require("node:assert/strict");
const { startServer, registerUser, connectSocket, emitAck, waitFor, quickMatch, db } = require("../helpers/server");
const { sq } = require("../helpers/board");
const { Chess, RACING_KINGS_START } = require("../../src/shared/chess");

let srv, alice, bob;
before(async () => {
  srv = await startServer();
  alice = await registerUser(srv.baseUrl, "alice");
  bob = await registerUser(srv.baseUrl, "bob");
});
after(async () => { await srv.close(); });

test("a game between people opens from the race's start, casual, with no check allowed", async () => {
  const a = await connectSocket(srv.baseUrl, alice.c.cookie());
  const b = await connectSocket(srv.baseUrl, bob.c.cookie());
  const { gameId, white, black } = await quickMatch(a, b, { tc: "10+0", rated: true, variant: "racingkings" });
  const joined = await emitAck(white, "game:join", { gameId });
  await emitAck(black, "game:join", { gameId });
  assert.equal(joined.state.variant, "racingkings");
  assert.equal(joined.state.fen, RACING_KINGS_START);
  assert.equal(db().prepare("SELECT rated FROM games WHERE id = ?").get(gameId).rated, 0, "casual");
  const move = (s, from, to) => emitAck(s, "move:make", { gameId, from: sq(from), to: sq(to) });

  // From c3 the knight on e2 would attack Black's king on a2.
  assert.deepEqual(await move(white, "e2", "c3"), { ok: false, error: "Illegal move." }, "Nc3 would check a2");
  const seen = waitFor(black, "move:made");
  assert.deepEqual(await move(white, "h2", "h3"), { ok: true });
  assert.equal((await seen).san, "Kh3");
  assert.deepEqual(await move(black, "a2", "a3"), { ok: true });
  a.close();
  b.close();
});

test("against LorFish: only from its own start, and a win is recorded as 'race won'", async () => {
  const other = await alice.c.post("/api/games", { humanColor: "w", level: "beginner", variant: "racingkings",
    startFen: "rnbqkbnr/pppppppp/8/8/8/8/PPPPPPPP/RNBQKBNR w KQkq - 0 1" });
  assert.equal(other.status, 400);

  const created = await alice.c.post("/api/games", { humanColor: "w", level: "beginner", variant: "racingkings" });
  assert.equal(created.status, 201, JSON.stringify(created.body));
  const id = created.body.gameId;
  assert.equal((await alice.c.get(`/api/games/${id}`)).body.start_fen, RACING_KINGS_START);
  const c = new Chess().setVariant("racingkings");
  c.reset();
  const m = c.findMove(sq("h2"), sq("h3"));
  const san = c.moveToSan(m);
  c.makeMove(m);
  const rec = await alice.c.post(`/api/games/${id}/moves`, { ply: 1, san, uci: "h2h3", fenAfter: c.fen(), byColor: "w" });
  assert.equal(rec.status, 201, JSON.stringify(rec.body));
  const end = await alice.c.post(`/api/games/${id}/end`, { result: "1-0", termination: "race won" });
  assert.equal(end.status, 200, JSON.stringify(end.body));
  assert.equal(db().prepare("SELECT termination FROM games WHERE id = ?").get(id).termination, "race won");
});
