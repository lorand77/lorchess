"use strict";

// Flair (src/achievements/flair.js): a player wears the icon of one
// achievement they have earned after their name. Only an earned one can be
// set; it can be taken off; and it goes with the name wherever players are
// listed — the user bar, profiles, the leaderboard, friends, the game list,
// the lobby, a game and its chat.

const { test, before, after } = require("node:test");
const assert = require("node:assert/strict");
const { startServer, registerUser, connectSocket, emitAck, waitFor, quickMatch } = require("../helpers/server");
const achievements = require("../../src/achievements/service");
const { BY_KEY, describeAchievement } = require("../../src/shared/achievements");

let srv, alice, bob;
before(async () => {
  srv = await startServer();
  alice = await registerUser(srv.baseUrl, "alice");
  bob = await registerUser(srv.baseUrl, "bob");
});
after(async () => { await srv.close(); });

const wins = BY_KEY.wins;
const winsFlair = { icon: wins.icon, title: `${wins.name}: ${describeAchievement(wins, 2)}` };

test("only an earned achievement, and it can be taken off", async () => {
  const set = (key) => alice.c.put("/api/achievements/flair", { key });
  assert.equal((await alice.c.put("/api/achievements/flair", {})).status, 400);
  assert.match((await set("nope")).body.error, /No such achievement/);
  assert.match((await set("__proto__")).body.error, /No such achievement/);
  assert.match((await set(42)).body.error, /No such achievement/);
  assert.match((await set("wins")).body.error, /Earn that achievement first/);

  achievements.award(alice.user.id, "wins", 2);
  const ok = await set("wins");
  assert.equal(ok.status, 200);
  assert.deepEqual(ok.body, { flair: "wins", view: winsFlair });
  assert.equal((await alice.c.get("/api/achievements/me")).body.flair, "wins");
  assert.equal((await bob.c.get(`/api/achievements/user/${alice.user.id}`)).body.flair, "wins", "others see it");

  // A hidden achievement is fine to wear too, once earned, and its title is
  // its name alone: wearing it doesn't say how it was earned.
  achievements.award(alice.user.id, "oops", 1);
  const hidden = await set("oops");
  assert.equal(hidden.status, 200);
  assert.deepEqual(hidden.body.view, { icon: BY_KEY.oops.icon, title: BY_KEY.oops.name });
  assert.deepEqual((await set(null)).body, { flair: null, view: null });
  assert.equal((await alice.c.get("/api/me")).body.flair, null);
  await set("wins");
});

test("it goes with the name: user bar, profile, leaderboard, friends, game list", async () => {
  assert.deepEqual((await alice.c.get("/api/me")).body.flair, winsFlair);
  assert.deepEqual((await bob.c.get(`/api/stats/${alice.user.id}`)).body.user.flair, winsFlair);
  const board = (await bob.c.get("/api/leaderboard")).body;
  assert.deepEqual(board.find((r) => r.id === alice.user.id).flair, winsFlair);
  assert.equal(board.find((r) => r.id === bob.user.id).flair, null);
  assert.equal((await bob.c.post("/api/friends/requests", { toUserId: alice.user.id })).status < 300, true);
  const friends = (await bob.c.get("/api/friends")).body;
  assert.deepEqual(friends.outgoing[0].flair, winsFlair);
});

test("and in the lobby, a game, its chat and the game list", async () => {
  const a = await connectSocket(srv.baseUrl, alice.c.cookie());
  const b = await connectSocket(srv.baseUrl, bob.c.cookie());
  const state = waitFor(b, "lobby:state");
  b.emit("lobby:enter");
  const lobby = await state;
  assert.deepEqual(lobby.players.find((p) => p.userId === alice.user.id).flair, winsFlair);

  const { gameId, white, black } = await quickMatch(a, b, { tc: "5+0" });
  const joined = await emitAck(white, "game:join", { gameId });
  await emitAck(black, "game:join", { gameId });
  const aliceWhite = joined.state.whiteId === alice.user.id;
  assert.deepEqual(joined.state[aliceWhite ? "whiteFlair" : "blackFlair"], winsFlair);
  assert.equal(joined.state[aliceWhite ? "blackFlair" : "whiteFlair"], null);

  const heard = waitFor(black, "chat:message");
  await emitAck(a, "chat:send", { gameId, text: "good luck" });
  assert.deepEqual((await heard).flair, winsFlair);
  const again = await emitAck(black, "game:join", { gameId });
  assert.deepEqual(again.state.chat.find((m) => m.userId === alice.user.id).flair, winsFlair);

  const over = waitFor(black, "game:over");
  white.emit("game:resign", { gameId });
  await over;
  const game = (await bob.c.get("/api/games")).body.find((g) => g.id === gameId);
  assert.deepEqual(game[aliceWhite ? "white_flair" : "black_flair"], winsFlair);
  a.close();
  b.close();
});
