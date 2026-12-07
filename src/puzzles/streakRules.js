"use strict";

// The daily streak's freeze allowances and its date arithmetic, on their own
// so the puzzle service (src/puzzles/service.js, which has the rules in full)
// and the one-off repair that applies them to older streaks
// (src/db/restoreStreaks.js, which runs before the queries exist) share one copy.

// Freezes each calendar month gives, for its own days; members get one more.
const MONTHLY_FREEZES = 2;
const MEMBER_EXTRA_FREEZES = 1;
// Days of streak that earn a freeze.
const DAYS_PER_FREEZE = 7;

// A UTC 'YYYY-MM-DD' date `n` days on (or back).
function addDays(dateStr, n) {
  const d = new Date(dateStr + "T00:00:00Z");
  d.setUTCDate(d.getUTCDate() + n);
  return d.toISOString().slice(0, 10);
}

module.exports = { MONTHLY_FREEZES, MEMBER_EXTRA_FREEZES, DAYS_PER_FREEZE, addDays };
