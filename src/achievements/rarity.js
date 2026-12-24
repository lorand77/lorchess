"use strict";

// How rare each achievement is: the share of players who hold it, tier by
// tier, for the Achievements tab and the unlock toast. The players it is
// measured against are the active accounts that have finished a game (they
// hold Games Played), LorFish left out. A holder outside them (an account
// that only solves puzzles) is not counted either, so no share can pass 100%.
//
// The whole table, for the tab, is two grouped queries, kept until an award
// changes it or ten minutes pass (a closed account changes it too, and is
// not worth a hook). One achievement's share, for the toast, is counted fresh
// on the index, so the player who just earned it is in it: an award can come
// many at a time (the backfill), and must not recount the whole table each.

const queries = require("../db/queries");
const config = require("../config");
const { BY_KEY } = require("../shared/achievements");

const MAX_AGE_MS = 10 * 60 * 1000;

let cached = null;
let cachedAt = 0;
let aiId;

function ai() {
  if (aiId === undefined) {
    const row = queries.getUserByUsername.get(config.AI_USERNAME);
    aiId = row ? row.id : -1;
  }
  return aiId;
}

// { players, held: { key: [holders at tier 1 or above, at 2 or above, ...] } };
// an achievement nobody holds is left out.
function table() {
  if (cached && Date.now() - cachedAt < MAX_AGE_MS) return cached;
  const players = queries.rarityPlayers.get(ai()).n;
  const held = {};
  for (const r of queries.rarityHolders.all(ai())) {
    const def = BY_KEY[r.key];
    if (!def) continue;
    const row = held[r.key] || (held[r.key] = new Array(def.tiers ? def.tiers.length : 1).fill(0));
    // Holding a tier is holding every tier below it.
    for (let t = 0; t < Math.min(r.tier, row.length); t++) row[t] += r.n;
  }
  cached = { players, held };
  cachedAt = Date.now();
  return cached;
}

// The table is out of date: something was awarded.
function invalidate() {
  cached = null;
}

// The percent of players who hold `key` at `tier` or above, or null while
// no one has finished a game.
function shareOf(key, tier) {
  const players = queries.rarityPlayers.get(ai()).n;
  if (!players) return null;
  const n = queries.rarityHoldersOf.get({ key, tier: Math.max(1, tier || 1), ai: ai() }).n;
  return (100 * n) / players;
}

module.exports = { table, invalidate, shareOf };
