"use strict";

// How rare an achievement is (src/achievements/rarity.js): the share of
// players who hold it, tier by tier, where the players are the active
// accounts that have finished a game (they hold Games Played), LorFish left
// out. The unlock record carries its share and whether it is a hard one; the
// Achievements lists carry the whole table.

const { test, before, after } = require("node:test");
const assert = require("node:assert/strict");
const { startServer, registerUser } = require("../helpers/server");
const achievements = require("../../src/achievements/service");
const rarity = require("../../src/achievements/rarity");
const queries = require("../../src/db/queries");
const config = require("../../src/config");

let srv, alice, bob, carol, dave;
before(async () => {
  srv = await startServer();
  alice = await registerUser(srv.baseUrl, "alice");
  bob = await registerUser(srv.baseUrl, "bob");
  carol = await registerUser(srv.baseUrl, "carol");
  dave = await registerUser(srv.baseUrl, "dave");
});
after(async () => { await srv.close(); });

const award = (u, key, tier) => achievements.award(u.user.id, key, tier);

test("no share before anyone has finished a game", async () => {
  const rec = award(alice, "wins", 1);
  assert.equal(rec.share, null);
  assert.equal(rec.hard, false);
  assert.deepEqual((await alice.c.get("/api/achievements/me")).body.rarity, { players: 0, held: {} });
});

test("the share of players who finished a game, tier by tier, the earner counted", async () => {
  assert.equal(award(alice, "games_played", 1).share, 100, "one player, and she has it");
  assert.equal(award(bob, "games_played", 2).share, 50, "of two, one has Silver");
  const slayer = award(dave, "fish_slayer", 1);
  assert.equal(slayer.share, 0, "dave hasn't finished a game: not one of the players");
  assert.equal(slayer.hard, true);
  award(dave, "games_played", 1);
  assert.equal(rarity.shareOf("fish_slayer", 1), 100 / 3);
  assert.equal(award(carol, "puzzles_solved", 2).share, 0, "puzzles only: carol isn't counted");

  // LorFish is no player, whatever it holds.
  const ai = queries.getUserByUsername.get(config.AI_USERNAME).id;
  achievements.award(ai, "games_played", 4);
  assert.equal(award(bob, "wins", 4).hard, true, "Diamond Victorious is a hard one");

  const me = (await alice.c.get("/api/achievements/me")).body;
  assert.deepEqual(me.rarity, {
    players: 3,
    held: {
      games_played: [3, 1, 0, 0],
      wins: [2, 1, 1, 1],
      fish_slayer: [1],
    },
  });
  const theirs = (await alice.c.get(`/api/achievements/user/${bob.user.id}`)).body;
  assert.deepEqual(theirs.rarity, me.rarity, "the same table on anyone's tab");
});

test("a closed account is not counted", () => {
  queries.deactivateUser.run(dave.user.id);
  assert.equal(rarity.shareOf("fish_slayer", 1), 0);
  rarity.invalidate();
  const t = rarity.table();
  assert.equal(t.players, 2);
  assert.equal(t.held.fish_slayer, undefined);
});
