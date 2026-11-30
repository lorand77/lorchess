"use strict";

// Hand and Brain Duel over the socket: casual, from the standard setup, and
// a turn is the move and the type named for the opponent, checked whole. The
// opponent is sent it and may move only that type; a single type is named
// for the mover; a restart keeps the name, which the moves are stored
// without.

const { test, before, after } = require("node:test");
const assert = require("node:assert/strict");
const { startServer, registerUser, connectSocket, emitAck, waitFor, quickMatch, db } = require("../helpers/server");
const { sq } = require("../helpers/board");
const rooms = require("../../src/game/rooms");

let srv, alice, bob;
before(async () => {
  srv = await startServer();
  alice = await registerUser(srv.baseUrl, "alice");
  bob = await registerUser(srv.baseUrl, "bob");
});
after(async () => { await srv.close(); });

test("each names the other's piece; the name is checked, sent, kept, and obeyed", async () => {
  const a = await connectSocket(srv.baseUrl, alice.c.cookie());
  const b = await connectSocket(srv.baseUrl, bob.c.cookie());
  const { gameId, white, black } = await quickMatch(a, b, { tc: "10+0", rated: true, variant: "handbrainduel" });
  const joined = await emitAck(white, "game:join", { gameId });
  await emitAck(black, "game:join", { gameId });
  assert.equal(joined.state.variant, "handbrainduel");
  assert.equal(db().prepare("SELECT rated FROM games WHERE id = ?").get(gameId).rated, 0, "casual");
  const move = (s, from, to, name) => emitAck(s, "move:make", { gameId, from: sq(from), to: sq(to), name });
  const NAME_ERROR = { ok: false, error: "Name a kind of piece your opponent can move." };

  assert.deepEqual(await move(white, "e2", "e4"), NAME_ERROR, "no name");
  assert.deepEqual(await move(white, "e2", "e4", "q"), NAME_ERROR, "Black's queen can't move");
  const seen = waitFor(black, "move:made");
  assert.deepEqual(await move(white, "e2", "e4", "n"), { ok: true });
  const m = await seen;
  assert.deepEqual([m.san, m.dealt], ["e4", "n"]);
  assert.deepEqual(db().prepare("SELECT uci FROM moves WHERE game_id = ?").all(gameId), [{ uci: "e2e4" }], "stored without the name");

  assert.deepEqual(await move(black, "e7", "e5", "p"), { ok: false, error: "This turn you must move a knight." });
  assert.deepEqual(await move(black, "g8", "f6", "p"), { ok: true });

  // A restart keeps the name.
  rooms.clearTimers(rooms.getRoom(gameId));
  rooms.deleteRoom(gameId);
  const back = await emitAck(white, "game:join", { gameId });
  assert.equal(back.state.dealt, "p");
  await emitAck(black, "game:join", { gameId });
  assert.deepEqual(await move(white, "g1", "f3", "p"), { ok: false, error: "This turn you must move a pawn." });
  assert.deepEqual(await move(white, "d2", "d4", "k"), NAME_ERROR, "Black's king can't move yet");
  assert.deepEqual(await move(white, "d2", "d4", "r"), { ok: true }, "the rook: Rg8 is its one move");
  assert.equal(rooms.getRoom(gameId).chess.dealt, "r");
  a.close();
  b.close();
});
