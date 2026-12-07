"use strict";

// The one-off repair of daily streaks that broke just before streak freezes
// came in (src/db/restoreStreaks.js): a player who missed a day and has
// solved since gets the old streak back, joined to the new, with the missed
// day frozen. A failed daily in the gap, a gap the month's freezes can't
// cover, an old gap, a solve made after its day, and a streak a freeze has
// already handled are all left as they are.

require("../helpers/server"); // points the database at a temporary file
const { test } = require("node:test");
const assert = require("node:assert/strict");
const db = require("../../src/db/index");
const queries = require("../../src/db/queries");
const { restoreStreaks } = require("../../src/db/restoreStreaks");
const { addDays } = require("../../src/puzzles/streakRules");
const { makeUser } = require("../helpers/games");
const fixture = require("../fixtures/puzzles.json");

const TODAY = "2026-12-07";
const day = (n) => addDays(TODAY, n);
// A daily for each of the last 20 days.
const puzzles = fixture.oneMove.slice(0, 21);
puzzles.forEach((p, i) => {
  queries.insertPuzzle.run(p.id, p.fen, p.moves, p.rating, 75, 95, 1000, "", "", "");
  queries.insertDaily.run(day(-i), p.id);
});
const dailyOf = (d) => queries.getDaily.get(d).puzzle_id;
// An attempt at day d's daily, made on `at` (that day unless said).
const attempt = (u, d, solved, at = d) => db.prepare(
  "INSERT INTO puzzle_attempts (user_id, puzzle_id, solved, rating_before, rating_after, rated, created_at) VALUES (?, ?, ?, 1500, 1500, 0, ?)"
).run(u.id, dailyOf(d), solved ? 1 : 0, at + " 12:00:00");
// A player who solved the dailies on these days (offsets from today), with
// the streak as the old rules left it.
function player(name, solvedDays, streak, last) {
  const u = makeUser(name);
  for (const n of solvedDays) attempt(u, day(n), true);
  queries.setDailyStreak.run(streak, day(last), u.id);
  return u;
}
const streak = (u) => queries.getPuzzleUser.get(u.id).daily_streak;
const frozen = (u) => queries.frozenDaysSince.all(u.id, "").map((r) => r.date);

test("restores the streak a freeze would have kept, and nothing else", () => {
  // Five days, yesterday missed, today solved: restarted at 1.
  const skipped = player("skipped", [-6, -5, -4, -3, -2, 0], 1, 0);
  // The same, two days missed, still in one month: two freezes.
  const two = player("two", [-7, -6, -5, -4, -3, 0], 1, 0);
  // Three days missed: more than December's two.
  const three = player("three", [-8, -7, -6, -5, -4, 0], 1, 0);
  // A member: three freezes cover three.
  const member = player("member", [-8, -7, -6, -5, -4, 0], 1, 0);
  queries.setMemberSince.run(member.id);
  // Yesterday's daily failed: that ended the streak.
  const failed = player("failed", [-4, -3, -2, 0], 1, 0);
  attempt(failed, day(-1), false);
  // The gap is more than a week back.
  const old = player("old", [-15, -14, -12, -11, -10, -9, -8, -7, -6, -5, -4, -3, -2, -1, 0], 13, 0);
  // The day before the gap was solved only later.
  const late = makeUser("late");
  attempt(late, day(-2), true, day(-1));
  attempt(late, day(0), true);
  queries.setDailyStreak.run(1, TODAY, late.id);
  // Not broken at all: solved yesterday, today still to come.
  const fine = player("fine", [-3, -2, -1], 3, -1);

  assert.equal(restoreStreaks(db, TODAY), 3);
  assert.equal(streak(skipped), 6);
  assert.deepEqual(frozen(skipped), [day(-1)]);
  assert.equal(streak(two), 6);
  assert.deepEqual(frozen(two), [day(-2), day(-1)]);
  assert.equal(streak(member), 6);
  assert.deepEqual(frozen(member), [day(-3), day(-2), day(-1)]);
  for (const [u, s] of [[three, 1], [failed, 1], [old, 13], [late, 1], [fine, 3]]) {
    assert.equal(streak(u), s, queries.getPuzzleUser.get(u.id).username);
    assert.deepEqual(frozen(u), []);
  }
  assert.equal(restoreStreaks(db, TODAY), 0, "a restored streak has its freezes: not again");
});
