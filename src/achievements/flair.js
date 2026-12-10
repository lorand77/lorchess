"use strict";

// Flair: the icon of one achievement a player has earned, chosen by them to
// stand after their name wherever players are listed (with the member's 💎).
// Stored as the achievement's key (users.flair), never as an emoji, so only
// an earned one can be set (setFlair checks) and the icon follows the
// catalogue. Achievements are never taken away, so a flair stays good; one
// whose row has gone (an account deleted) simply shows nothing.
//
// What a page is sent for it is { icon, title }, the title the achievement's
// name and what it took at the tier earned ("Chain Reaction: Win 10 Atomic
// games."), so pages need no catalogue to show it. A hidden achievement's is
// only "Hidden achievement": its name mostly says what it takes.

const queries = require("../db/queries");
const { BY_KEY, describeAchievement } = require("../shared/achievements");

function view(key, tier) {
  const a = BY_KEY[key];
  if (!a || !tier) return null;
  return { icon: a.icon, title: a.hidden ? "Hidden achievement" : `${a.name}: ${describeAchievement(a, tier)}` };
}

// One player's flair, or null.
function flairOf(userId) {
  const row = userId == null ? null : queries.getFlair.get(userId);
  return row ? view(row.flair, row.tier) : null;
}

// Every flair there is, by user id: for the lists that name many players at
// once (the lobby, the leaderboard, a game list), one query rather than one
// a player.
function flairMap() {
  const out = new Map();
  for (const r of queries.listFlairs.all()) {
    const v = view(r.flair, r.tier);
    if (v) out.set(r.id, v);
  }
  return out;
}

// Set (or with null, clear) a player's flair. Returns null, or why not.
function setFlair(userId, key) {
  if (key === null) {
    queries.setFlair.run(null, userId);
    return null;
  }
  if (typeof key !== "string" || !Object.prototype.hasOwnProperty.call(BY_KEY, key)) return "No such achievement.";
  if (!queries.getUserAchievement.get(userId, key)) return "Earn that achievement first.";
  queries.setFlair.run(key, userId);
  return null;
}

module.exports = { flairOf, flairMap, setFlair };
