"use strict";

// One-off repair for daily streaks that broke just before streak freezes
// came in, and that a freeze would have kept. Freezes settle a missed day the
// next time the server looks at a streak (src/puzzles/service.js), which
// covers anyone who has not been back since. But someone who missed a day
// and then solved a daily before the freezes were deployed had already
// restarted at 1, and the old count was gone.
//
// For each such player — a live streak (last solved today or yesterday)
// never touched by a freeze — this finds where the streak began, and the
// days missed before it. If those are at most a week back, none was a failed
// daily, and the month's freezes would cover them, it counts back through the
// dailies solved on their own day to the previous streak, joins the two, and
// records the missed days as frozen with the month's freezes. One gap only,
// the recent one: older breaks stay broken. Freezes the joined streak would
// have earned are not added; its next multiple of 7 earns as usual.
//
// "Solved on its day" is a solved attempt at that day's daily made no later
// than the day. A daily solved before it was the daily counted only if the
// player opened it that day, which nothing recorded; it counts here.
// src/db/index.js runs this once (the `migrations` table). Returns the
// number of streaks restored.

const { MONTHLY_FREEZES, MEMBER_EXTRA_FREEZES, addDays } = require("../puzzles/streakRules");

const MAX_GAP = 6;

function restoreStreaks(db, today) {
  const attemptOn = db.prepare(`
    SELECT a.solved FROM daily_puzzles d
    JOIN puzzle_attempts a ON a.puzzle_id = d.puzzle_id AND a.user_id = ?
    WHERE d.date = ? AND date(a.created_at) <= d.date
  `);
  const solvedOn = (userId, day) => {
    const row = attemptOn.get(userId, day);
    return !!row && !!row.solved;
  };
  const failedOn = (userId, day) => {
    const row = attemptOn.get(userId, day);
    return !!row && !row.solved;
  };
  const usedIn = db.prepare(
    "SELECT COUNT(*) AS n FROM streak_freeze_days WHERE user_id = ? AND source = 'month' AND date LIKE ?"
  );
  const freeze = db.prepare("INSERT INTO streak_freeze_days (user_id, date, source) VALUES (?, ?, 'month')");
  const setStreak = db.prepare("UPDATE users SET daily_streak = ? WHERE id = ?");
  const candidates = db.prepare(`
    SELECT id, daily_streak, daily_last_date, member_since FROM users
    WHERE daily_last_date >= ? AND daily_streak > 0 AND daily_streak_since IS NULL
      AND id NOT IN (SELECT user_id FROM streak_freeze_days)
  `).all(addDays(today, -1));

  let restored = 0;
  for (const u of candidates) {
    const start = addDays(u.daily_last_date, -(u.daily_streak - 1));
    if (start < addDays(today, -7)) continue; // the gap is too old
    const gap = [];
    let day = addDays(start, -1);
    while (!solvedOn(u.id, day)) {
      if (failedOn(u.id, day) || gap.length === MAX_GAP) break;
      gap.push(day);
      day = addDays(day, -1);
    }
    if (!gap.length || !solvedOn(u.id, day)) continue;
    const allowance = MONTHLY_FREEZES + (u.member_since ? MEMBER_EXTRA_FREEZES : 0);
    const need = new Map();
    for (const d of gap) need.set(d.slice(0, 7), (need.get(d.slice(0, 7)) || 0) + 1);
    if ([...need].some(([m, n]) => usedIn.get(u.id, m + "-%").n + n > allowance)) continue;
    let before = 0;
    for (let d = day; solvedOn(u.id, d); d = addDays(d, -1)) before++;
    for (const d of gap) freeze.run(u.id, d);
    setStreak.run(before + u.daily_streak, u.id);
    restored++;
  }
  return restored;
}

module.exports = { restoreStreaks };
