"use strict";

// Streak freezes (src/puzzles/service.js): a missed day of the daily puzzle is
// covered by itself, the streak kept but not grown; each month gives two
// (three for members) for its own days, and every 7 days of streak earn one
// more, kept with no limit; the month's go first. A failed daily is never
// covered, and too few freezes for the gap leave the streak broken and the
// freezes unspent. /api/puzzles/daily shows what is left and the days frozen.

const { describe, test, before, after } = require("node:test");
const assert = require("node:assert/strict");
const { startServer, registerUser } = require("../helpers/server");
const queries = require("../../src/db/queries");
const puzzles = require("../../src/puzzles/service");
const { makeUser } = require("../helpers/games");
const fixture = require("../fixtures/puzzles.json");

const user = (u) => queries.getPuzzleUser.get(u.id);
const frozen = (u) => queries.frozenDaysSince.all(u.id, "").map((r) => r.date);
// Solve the daily on each of these days.
const solve = (u, ...days) => days.map((d) => puzzles.bumpStreak(u.id, d));
// Days `from` .. `to`, inclusive.
const days = (from, to) => {
  const out = [];
  for (let d = from; d <= to; d = puzzles.addDays(d, 1)) out.push(d);
  return out;
};

let srv;
before(async () => {
  srv = await startServer();
  for (const p of fixture.oneMove.slice(0, 20)) {
    queries.insertPuzzle.run(p.id, p.fen, p.moves, p.rating, 75, 95, 1000, p.themes || "", "", "");
  }
});
after(async () => { await srv.close(); });

describe("monthly freezes", () => {
  test("a missed day is frozen: the streak stands, and the day adds nothing", () => {
    const me = makeUser("me");
    solve(me, "2026-03-01", "2026-03-02");
    assert.equal(puzzles.currentStreak(me.id, "2026-03-04"), 2, "the 3rd missed, and frozen");
    assert.deepEqual(frozen(me), ["2026-03-03"]);
    assert.equal(user(me).daily_last_date, "2026-03-03");
    assert.equal(puzzles.bumpStreak(me.id, "2026-03-04"), 3);
  });

  test("two a month, for that month's days; a third missed day breaks the streak and spends nothing", () => {
    const me = makeUser("me");
    solve(me, "2026-04-01");
    assert.equal(puzzles.bumpStreak(me.id, "2026-04-04"), 2, "the 2nd and 3rd frozen");
    assert.equal(puzzles.bumpStreak(me.id, "2026-04-06"), 1, "the 5th: April's two are gone");
    assert.deepEqual(frozen(me), ["2026-04-02", "2026-04-03"]);
    // The end of April and the start of May each take their own month's.
    solve(me, ...days("2026-04-07", "2026-04-29"));
    assert.equal(puzzles.bumpStreak(me.id, "2026-05-02") > 1, true);
    assert.deepEqual(frozen(me).slice(2), ["2026-04-30", "2026-05-01"]);
    assert.equal(queries.frozenDaysSince.all(me.id, "2026-05-01").length, 1);
  });

  test("members get a third", () => {
    const me = makeUser("member");
    queries.setMemberSince.run(me.id);
    solve(me, "2026-06-01");
    assert.equal(puzzles.bumpStreak(me.id, "2026-06-05"), 2, "three days frozen");
    assert.deepEqual(frozen(me), ["2026-06-02", "2026-06-03", "2026-06-04"]);
  });

  test("a failed daily is not covered: it ended the streak", () => {
    const me = makeUser("me");
    solve(me, "2026-07-01");
    puzzles.recordAttempt(me.id, puzzles.dailyFor("2026-07-02"), false);
    assert.equal(puzzles.currentStreak(me.id, "2026-07-03"), 0);
    assert.deepEqual(frozen(me), []);
    assert.equal(puzzles.bumpStreak(me.id, "2026-07-03"), 1);
  });

  test("no streak, nothing to freeze", () => {
    const me = makeUser("me");
    assert.equal(puzzles.currentStreak(me.id, "2026-07-10"), 0);
    assert.deepEqual(puzzles.settleFreezes(me.id, "2026-07-10"), []);
  });
});

describe("earned freezes", () => {
  test("every 7 days of streak earn one, with no limit, used once the month's are gone", () => {
    const me = makeUser("me");
    solve(me, ...days("2026-08-01", "2026-08-21"));
    assert.equal(user(me).streak_freezes, 3, "21 days: three");
    assert.equal(puzzles.bumpStreak(me.id, "2026-08-26"), 22, "four missed: August's two, then two earned");
    assert.equal(user(me).streak_freezes, 1);
    assert.deepEqual(frozen(me), ["2026-08-22", "2026-08-23", "2026-08-24", "2026-08-25"]);
    const view = puzzles.freezesView(me.id, "2026-08-26");
    assert.deepEqual(view, {
      held: 1, monthly: 0, earned: 1, perMonth: 2, perEarned: 7,
      frozenDays: ["2026-08-22", "2026-08-23", "2026-08-24", "2026-08-25"],
    });
    assert.equal(puzzles.freezesView(me.id, "2026-09-01").held, 3, "September's two as well");
  });

  test("frozen days of a broken streak are not shown with the next", () => {
    const me = makeUser("me");
    solve(me, "2026-10-01");
    solve(me, "2026-10-03");                     // the 2nd frozen
    solve(me, "2026-10-10");                     // too long: starts over
    assert.deepEqual(puzzles.freezesView(me.id, "2026-10-10").frozenDays, []);
    assert.deepEqual(frozen(me), ["2026-10-02"]);
  });
});

test("/api/puzzles/daily carries the freezes", async () => {
  const { c } = await registerUser(srv.baseUrl, "fz");
  const res = await c.get("/api/puzzles/daily");
  assert.equal(res.status, 200);
  assert.deepEqual(res.body.freezes, { held: 2, monthly: 2, earned: 0, perMonth: 2, perEarned: 7, frozenDays: [] });
});
