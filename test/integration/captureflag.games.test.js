"use strict";

// Capture the Flag over the socket and against LorFish: casual, from the
// standard setup without castling rights; the flag never moves; there is no
// check, and taking the flag ends the game, recorded as "flag captured". An
// AI game may record "out of moves", a side with no move having lost.

const { test, before, after } = require("node:test");
const assert = require("node:assert/strict");
const { startServer, registerUser, connectSocket, emitAck, waitFor, quickMatch, db } = require("../helpers/server");
const { sq } = require("../helpers/board");

let srv, alice, bob;
before(async () => {
  srv = await startServer();
  alice = await registerUser(srv.baseUrl, "alice");
  bob = await registerUser(srv.baseUrl, "bob");
});
after(async () => { await srv.close(); });

test("a game between people: casual, no castling, the flag never moves, and taking it wins", async () => {
  const a = await connectSocket(srv.baseUrl, alice.c.cookie());
  const b = await connectSocket(srv.baseUrl, bob.c.cookie());
  const { gameId, white, black } = await quickMatch(a, b, { tc: "10+0", rated: true, variant: "captureflag" });
  const joined = await emitAck(white, "game:join", { gameId });
  await emitAck(black, "game:join", { gameId });
  assert.equal(joined.state.variant, "captureflag");
  assert.equal(joined.state.fen, "rnbqkbnr/pppppppp/8/8/8/8/PPPPPPPP/RNBQKBNR w - - 0 1");
  assert.equal(db().prepare("SELECT rated FROM games WHERE id = ?").get(gameId).rated, 0, "casual");
  const move = (s, from, to) => emitAck(s, "move:make", { gameId, from: sq(from), to: sq(to) });

  assert.deepEqual(await move(white, "e2", "e4"), { ok: true });
  assert.deepEqual(await move(black, "f7", "f6"), { ok: true });
  assert.deepEqual(await move(white, "e1", "e2"), { ok: false, error: "Illegal move." }, "the flag stays put");
  assert.deepEqual(await move(white, "d1", "h5"), { ok: true });
  // No check: Black may ignore the queen on h5, aimed at e8 past g6.
  assert.deepEqual(await move(black, "a7", "a6"), { ok: true });
  const over = waitFor(black, "game:over");
  assert.deepEqual(await move(white, "h5", "e8"), { ok: true });
  const o = await over;
  assert.deepEqual([o.result, o.termination], ["1-0", "flag captured"]);
  assert.equal(db().prepare("SELECT termination FROM games WHERE id = ?").get(gameId).termination, "flag captured");
  a.close();
  b.close();
});

test("against LorFish: from the standard setup, and 'out of moves' is an ending the server records", async () => {
  const created = await alice.c.post("/api/games", { humanColor: "w", level: "beginner", variant: "captureflag" });
  assert.equal(created.status, 201, JSON.stringify(created.body));
  const id = created.body.gameId;
  const end = await alice.c.post(`/api/games/${id}/end`, { result: "0-1", termination: "out of moves" });
  assert.equal(end.status, 200, JSON.stringify(end.body));
  assert.equal(db().prepare("SELECT termination FROM games WHERE id = ?").get(id).termination, "out of moves");
});
