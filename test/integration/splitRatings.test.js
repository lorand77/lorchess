"use strict";

// The one-time move to a rating per variant (src/db/splitRatings.js): the
// history as one mixed rating left it is replayed game by game, each variant
// from 1200 (Standard from the rating before a player's first recorded game,
// where rated games older than the history moved it), and rewritten;
// users.rating becomes Standard's and user_ratings holds the rest; the old
// numbers are kept aside. Run again, it replays the same history and every
// game since to the same ratings. Each database runs it once, so the tests
// share one, in order.

require("../helpers/server"); // points the database at a temporary file
const { test } = require("node:test");
const assert = require("node:assert/strict");
const db = require("../../src/db/index");
const queries = require("../../src/db/queries");
const ratings = require("../../src/game/ratings");
const { splitRatings } = require("../../src/db/splitRatings");
const { makeUser, recordGame } = require("../helpers/games");

const C960 = "bqnbrkrn/pppppppp/8/8/8/8/PPPPPPPP/BQNBRKRN w - - 0 1";
const ann = makeUser("ann");
const bob = makeUser("bob");
const cat = makeUser("cat");
const dan = makeUser("dan");
const loner = makeUser("loner", 1450);   // rated games older than the history only: left alone
const game = (white, black, result, variant = "standard") =>
  recordGame({ white: white.id, black: black.id, result, termination: "resign", variant,
    start: variant === "chess960" ? C960 : undefined });
const history = (u) => db.prepare(
  "SELECT game_id, variant, rating_before, rating_after FROM rating_history WHERE user_id = ? ORDER BY id"
).all(u.id).map((r) => [r.game_id, r.variant, r.rating_before, r.rating_after]);
const rating = (u) => queries.getUserById.get(u.id).rating;
const variantRatings = () => db.prepare("SELECT user_id, variant, rating FROM user_ratings ORDER BY user_id").all();

test("replays the mixed history into one rating per variant, keeping the old", () => {
  // The history one rating wrote (K 32): Ann beats Bob at Standard, then Cat
  // at Chess960; a game of Bob's went with a deleted account (+10); Ann and
  // Bob draw at Standard; Dan, whose rated games before the history had
  // brought him to 1160, beats Bob.
  const g1 = game(ann, bob, "1-0");
  const g2 = game(ann, cat, "1-0", "chess960");
  const g3 = game(ann, bob, "1/2-1/2");
  const g4 = game(dan, bob, "1-0");
  const row = (u, g, before, after) => queries.insertRatingHistory.run(u.id, g, "standard", before, after);
  row(ann, g1, 1200, 1216); row(bob, g1, 1200, 1184);
  row(ann, g2, 1216, 1231); row(cat, g2, 1200, 1185);
  row(bob, null, 1184, 1194);
  row(ann, g3, 1231, 1226); row(bob, g3, 1194, 1199);
  row(dan, g4, 1160, 1178); row(bob, g4, 1199, 1181);
  for (const [u, r] of [[ann, 1226], [bob, 1181], [cat, 1185], [dan, 1178]]) queries.updateRating.run(r, u.id);

  assert.deepEqual(splitRatings(db, { k: 32 }), { games: 4, players: 4 });

  // 1200 v 1200 is ±16; Ann's Chess960 starts again from 1200; Ann's Standard
  // 1216 draws Bob's 1194 (1184 and the kept +10): Ann −1, Bob +1; Dan, from
  // 1160, beats Bob's 1195: +18 and −18.
  assert.deepEqual(history(ann), [[g1, "standard", 1200, 1216], [g2, "chess960", 1200, 1216], [g3, "standard", 1216, 1215]]);
  assert.deepEqual(history(bob), [[g1, "standard", 1200, 1184], [null, "standard", 1184, 1194],
    [g3, "standard", 1194, 1195], [g4, "standard", 1195, 1177]]);
  assert.deepEqual(history(cat), [[g2, "chess960", 1200, 1184]]);
  assert.deepEqual(history(dan), [[g4, "standard", 1160, 1178]], "from where the older games left him");

  assert.deepEqual([rating(ann), rating(bob), rating(cat), rating(dan), rating(loner)], [1215, 1177, 1200, 1178, 1450],
    "Standard's; Cat never played it, the loner has no history");
  assert.deepEqual(variantRatings(), [
    { user_id: ann.id, variant: "chess960", rating: 1216 },
    { user_id: cat.id, variant: "chess960", rating: 1184 },
  ]);

  // The numbers as they were, kept aside.
  assert.equal(db.prepare("SELECT COUNT(*) AS n FROM rating_history_mixed").get().n, 9);
  assert.deepEqual(db.prepare("SELECT rating_after FROM rating_history_mixed WHERE user_id = ? ORDER BY id").all(ann.id)
    .map((r) => r.rating_after), [1216, 1231, 1226]);
  assert.equal(db.prepare("SELECT rating FROM users_rating_mixed WHERE user_id = ?").get(ann.id).rating, 1226);
});

test("run again, with a game played since, it comes to the same ratings", () => {
  const g5 = game(cat, ann, "1-0", "chess960");
  ratings.rateGame({ gameId: g5, variant: "chess960", whiteId: cat.id, blackId: ann.id, result: "1-0" });
  const before = [ann, bob, cat, dan].map(history);
  const live = variantRatings();
  assert.deepEqual(live, [
    { user_id: ann.id, variant: "chess960", rating: 1199 },
    { user_id: cat.id, variant: "chess960", rating: 1201 },
  ]);

  assert.deepEqual(splitRatings(db, { k: 32 }), { games: 5, players: 4 });
  assert.deepEqual([ann, bob, cat, dan].map(history), before);
  assert.deepEqual(variantRatings(), live);
  assert.deepEqual([rating(ann), rating(bob), rating(dan)], [1215, 1177, 1178]);
  assert.equal(db.prepare("SELECT COUNT(*) AS n FROM rating_history_mixed").get().n, 9, "the copy is the first one");
});
