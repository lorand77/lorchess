"use strict";

// A rating per rated variant (src/game/ratings.js): a rated Chess960 game
// moves both players' Chess960 ratings and leaves Standard's alone; the lobby
// shows each offer with the rating for its variant; the leaderboard ranks by
// any rated variant; the profile lists every rating played with its history.

const { test, before, after } = require("node:test");
const assert = require("node:assert/strict");
const { startServer, registerUser, connectSocket, emitAck, waitFor, quickMatch, db } = require("../helpers/server");
const rooms = require("../../src/game/rooms");
const ratings = require("../../src/game/ratings");

let srv, alice, bob;
before(async () => {
  srv = await startServer();
  alice = await registerUser(srv.baseUrl, "alice");
  bob = await registerUser(srv.baseUrl, "bob");
});
after(async () => { await srv.close(); });

test("a rated Chess960 game moves the Chess960 ratings, and the lobby shows them on Chess960 offers", async () => {
  const a = await connectSocket(srv.baseUrl, alice.c.cookie());
  const b = await connectSocket(srv.baseUrl, bob.c.cookie());
  const { gameId, white, black } = await quickMatch(a, b, { tc: "3+2", rated: true, variant: "chess960" });
  assert.deepEqual(db().prepare("SELECT initial_ms, increment_ms, rated FROM games WHERE id = ?").get(gameId),
    { initial_ms: 180000, increment_ms: 2000, rated: 1 });
  await emitAck(white, "game:join", { gameId });
  await emitAck(black, "game:join", { gameId });
  const room = rooms.getRoom(gameId);
  for (const s of [white, black]) {
    const m = room.chess.legalMoves()[0];
    assert.deepEqual(await emitAck(s, "move:make", { gameId, from: m.from, to: m.to }), { ok: true });
  }
  const over = waitFor(black, "game:over");
  white.emit("game:resign", { gameId });
  const o = await over;
  const whiteId = room.players.w;
  const blackId = room.players.b;
  assert.deepEqual(o.ratings, {
    variant: "chess960",
    w: { id: whiteId, before: 1200, after: 1184, delta: -16 },
    b: { id: blackId, before: 1200, after: 1216, delta: 16 },
  });
  assert.equal(ratings.ratingOf(blackId, "chess960"), 1216);
  assert.equal(ratings.ratingOf(blackId, "standard"), 1200, "Standard's is untouched");
  assert.equal(ratings.ratingOf(blackId, "crazyhouse"), 1200, "a casual variant shows Standard's");
  assert.deepEqual(db().prepare("SELECT variant, rating_after FROM rating_history WHERE game_id = ? AND user_id = ?")
    .get(gameId, blackId), { variant: "chess960", rating_after: 1216 });

  // The winner's seeks: a Chess960 one carries 1216, a Standard one 1200; the
  // player list shows Standard's.
  const winner = black;
  const seen = async (variant) => {
    const state = waitFor(white, "lobby:state");
    winner.emit("seek:create", { tc: "5+3", variant });
    const st = await state;
    return [st.seeks.find((s) => s.userId === blackId).rating, st.players.find((p) => p.userId === blackId).rating];
  };
  white.emit("lobby:enter");
  await waitFor(white, "lobby:state");
  assert.deepEqual(await seen("chess960"), [1216, 1200]);
  assert.deepEqual(await seen("standard"), [1200, 1200]);
  winner.emit("seek:cancel", {});
  a.close();
  b.close();

  // The profile: both ratings, and a history for each.
  const stats = (await (blackId === alice.user.id ? alice : bob).c.get("/api/stats")).body;
  assert.deepEqual(stats.user.ratings, [
    { variant: "standard", label: "Standard", rating: 1200, games: 0 },
    { variant: "chess960", label: "Chess960", rating: 1216, games: 1 },
  ]);
  assert.deepEqual(stats.games.ratingHistory.standard, []);
  assert.deepEqual(stats.games.ratingHistory.chess960.map((p) => [p.value, p.delta]), [[1200, null], [1216, 16]]);
});

test("the leaderboard ranks by the chosen variant, listing only who has that rating", async () => {
  const ids = (body) => body.map((r) => r.id).filter((id) => [alice.user.id, bob.user.id].includes(id));
  const ratingIn = (body, id) => body.find((r) => r.id === id).rating;
  const c960 = (await alice.c.get("/api/leaderboard?variant=chess960")).body;
  const winner = ratings.ratingOf(alice.user.id, "chess960") > 1200 ? alice.user.id : bob.user.id;
  const loser = winner === alice.user.id ? bob.user.id : alice.user.id;
  assert.deepEqual(ids(c960), [winner, loser]);
  assert.deepEqual([ratingIn(c960, winner), ratingIn(c960, loser)], [1216, 1184]);
  assert.deepEqual((await alice.c.get("/api/leaderboard?variant=atomic")).body, [], "nobody has played it rated");
  for (const q of ["", "?variant=standard", "?variant=crazyhouse", "?variant=nonsense"]) {
    const std = (await alice.c.get("/api/leaderboard" + q)).body;
    assert.equal(ratingIn(std, winner), 1200, q);
  }
  assert.ok((await alice.c.get("/api/leaderboard?variant=chess960&sort=rating&dir=asc")).body
    .findIndex((r) => r.id === loser) === 0, "lowest first");
});
