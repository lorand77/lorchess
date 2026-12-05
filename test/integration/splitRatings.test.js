"use strict";

// The one-time move to a rating per variant (src/db/splitRatings.js): the
// history as one mixed rating left it is replayed game by game, each variant
// from 1200, and rewritten; users.rating becomes Standard's and user_ratings
// holds the rest; the old numbers are kept aside. A database runs it once, so this file has one test.

require("../helpers/server"); // points the database at a temporary file
const { test } = require("node:test");
const assert = require("node:assert/strict");
const db = require("../../src/db/index");
const queries = require("../../src/db/queries");
const { splitRatings } = require("../../src/db/splitRatings");
const { makeUser, recordGame } = require("../helpers/games");

test("replays the mixed history into one rating per variant, keeping the old", () => {
  const ann = makeUser("ann");
  const bob = makeUser("bob");
  const cat = makeUser("cat");
  const loner = makeUser("loner", 1450);   // no history: left alone
  const game = (white, black, result, variant = "standard") =>
    recordGame({ white: white.id, black: black.id, result, termination: "resign", variant,
      start: variant === "chess960" ? "bqnbrkrn/pppppppp/8/8/8/8/PPPPPPPP/BQNBRKRN w - - 0 1" : undefined });
  // The history one rating wrote (K 32): Ann beats Bob at Standard, then Cat
  // at Chess960; a game of Bob's went with a deleted account (+10); Ann and
  // Bob draw at Standard.
  const g1 = game(ann, bob, "1-0");
  const g2 = game(ann, cat, "1-0", "chess960");
  const g3 = game(ann, bob, "1/2-1/2");
  const row = (u, g, before, after) => queries.insertRatingHistory.run(u.id, g, "standard", before, after);
  row(ann, g1, 1200, 1216); row(bob, g1, 1200, 1184);
  row(ann, g2, 1216, 1231); row(cat, g2, 1200, 1185);
  row(bob, null, 1184, 1194);
  row(ann, g3, 1231, 1226); row(bob, g3, 1194, 1199);
  for (const [u, r] of [[ann, 1226], [bob, 1199], [cat, 1185]]) queries.updateRating.run(r, u.id);

  assert.deepEqual(splitRatings(db, { k: 32 }), { games: 3, players: 3 });

  const history = (u) => db.prepare(
    "SELECT game_id, variant, rating_before, rating_after FROM rating_history WHERE user_id = ? ORDER BY id"
  ).all(u.id).map((r) => [r.game_id, r.variant, r.rating_before, r.rating_after]);
  // 1200 v 1200 is ±16; Ann's Chess960 starts again from 1200; then Ann's
  // Standard 1216 draws Bob's 1194 (1184 and the kept +10): Ann −1, Bob +1.
  assert.deepEqual(history(ann), [[g1, "standard", 1200, 1216], [g2, "chess960", 1200, 1216], [g3, "standard", 1216, 1215]]);
  assert.deepEqual(history(bob), [[g1, "standard", 1200, 1184], [null, "standard", 1184, 1194], [g3, "standard", 1194, 1195]]);
  assert.deepEqual(history(cat), [[g2, "chess960", 1200, 1184]]);

  const rating = (u) => queries.getUserById.get(u.id).rating;
  assert.deepEqual([rating(ann), rating(bob), rating(cat), rating(loner)], [1215, 1195, 1200, 1450],
    "Standard's; Cat never played it, the loner has no history");
  const variants = db.prepare("SELECT user_id, variant, rating FROM user_ratings ORDER BY user_id").all();
  assert.deepEqual(variants, [
    { user_id: ann.id, variant: "chess960", rating: 1216 },
    { user_id: cat.id, variant: "chess960", rating: 1184 },
  ]);

  // The numbers as they were, kept aside.
  assert.equal(db.prepare("SELECT COUNT(*) AS n FROM rating_history_mixed").get().n, 7);
  assert.deepEqual(db.prepare("SELECT rating_after FROM rating_history_mixed WHERE user_id = ? ORDER BY id").all(ann.id)
    .map((r) => r.rating_after), [1216, 1231, 1226]);
  assert.equal(db.prepare("SELECT rating FROM users_rating_mixed WHERE user_id = ?").get(ann.id).rating, 1226);
});
