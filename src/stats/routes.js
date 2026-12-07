"use strict";

// Player stats: the numbers behind a username, plus the two series the page
// charts. Public to any signed-in user — the leaderboard already shows ratings
// and records, so there is nothing here that wasn't already on display.
//
//   GET /api/stats        your own
//   GET /api/stats/:id    anyone's (LorFish is not a player, so it has none)
//
// Both carry `you: true|false`, so the page can word things for the viewer.

const express = require("express");
const queries = require("../db/queries");
const { requireAuth } = require("../auth/middleware");
const config = require("../config");
const { AI_LEVELS } = require("../shared/aiLevels");
const { variantLabel } = require("../shared/variants");
const ratings = require("../game/ratings");
const { flairOf } = require("../achievements/flair");

const router = express.Router();
router.use(requireAuth);

const AI_ID = queries.getUserByUsername.get(config.AI_USERNAME).id;

const emptyRecord = () => ({ played: 0, wins: 0, losses: 0, draws: 0 });

function rate(r) {
  // Draws count as half, the way a chess score does — otherwise a drawish
  // player looks identical to a losing one.
  return r.played ? ((r.wins + r.draws / 2) / r.played) * 100 : null;
}

function withRate(r) {
  return { ...r, winRate: r.played ? (r.wins / r.played) * 100 : null, score: rate(r) };
}

function buildStats(userId) {
  const rows = queries.statsGames.all(userId, userId);

  const modes = { pvp: emptyRecord(), ai: emptyRecord() };
  const colours = { w: emptyRecord(), b: emptyRecord() };
  // Games against LorFish per level; "" collects games stored without one
  // (from before levels, at a depth that matched none).
  const levels = new Map();

  for (const g of rows) {
    const asWhite = g.white_id === userId;
    // A game against LorFish has the reserved AI account on the other side.
    const mode = g.mode === "ai" || g.white_id === AI_ID || g.black_id === AI_ID ? "ai" : "pvp";
    let outcome;
    if (g.result === "1/2-1/2") outcome = "draw";
    else if (g.result === "1-0") outcome = asWhite ? "win" : "loss";
    else if (g.result === "0-1") outcome = asWhite ? "loss" : "win";
    else continue; // finished with no result recorded

    const bump = (rec) => {
      rec.played++;
      if (outcome === "win") rec.wins++;
      else if (outcome === "loss") rec.losses++;
      else rec.draws++;
    };
    bump(modes[mode]);
    if (mode === "pvp") bump(colours[asWhite ? "w" : "b"]);
    else {
      const key = g.ai_level || "";
      if (!levels.has(key)) levels.set(key, emptyRecord());
      bump(levels.get(key));
    }
  }

  // Weakest level first, as the lobby lists them; only levels played.
  const order = [...AI_LEVELS.map((l) => l.key), ""];
  const aiByLevel = [...levels]
    .sort(([a], [b]) => order.indexOf(a) - order.indexOf(b))
    .map(([key, rec]) => ({ level: key || null, ...withRate(rec) }));

  return {
    pvp: withRate(modes.pvp),
    ai: withRate(modes.ai),
    aiByLevel,
    white: withRate(colours.w),
    black: withRate(colours.b),
  };
}

// Each rating after every rated game that moved it, from the rating_history
// rows applyElo writes: { <variant>: points }, Standard's always (perhaps
// empty), another variant's once it has one. Prepending the starting point
// makes a first game render as a line rather than a lone dot with nothing to
// compare it to.
function buildRatingHistory(userId) {
  const out = { standard: [] };
  for (const r of queries.statsRatingHistory.all(userId)) {
    if (!out[r.variant] || !out[r.variant].length) {
      out[r.variant] = [{ at: r.created_at, value: r.rating_before, delta: null }];
    }
    out[r.variant].push({
      at: r.created_at,
      value: r.rating_after,
      delta: r.rating_after - r.rating_before,
    });
  }
  return out;
}

// The player's ratings: Standard's, and each other rated variant they have
// played rated, with how many rated games it rests on.
function ratingList(userId) {
  return Object.entries(ratings.ratingsOf(userId))
    .filter(([v, r]) => v === "standard" || r.games > 0)
    .map(([variant, r]) => ({ variant, label: variantLabel(variant), rating: r.rating, games: r.games }));
}

function buildPuzzles(userId) {
  const rows = queries.statsPuzzleHistory.all(userId);
  const solved = rows.filter((r) => r.solved).length;
  return {
    attempted: rows.length,
    solved,
    failed: rows.length - solved,
    successRate: rows.length ? (solved / rows.length) * 100 : null,
    // Daily puzzles count as attempts but never moved the rating.
    history: rows.filter((r) => r.rated)
      .map((r) => ({ at: r.created_at, value: r.rating_after, solved: !!r.solved })),
  };
}

function statsFor(userId) {
  const user = queries.getUserById.get(userId);
  if (!user) return null;
  const extra = queries.getPuzzleUser.get(userId);
  return {
    user: {
      id: user.id,
      username: user.username,
      rating: user.rating,
      ratings: ratingList(userId),
      puzzleRating: extra ? extra.puzzle_rating : null,
      createdAt: user.created_at,
      member: !!user.member_since,
      flair: flairOf(user.id),
    },
    games: { ...buildStats(userId), ratingHistory: buildRatingHistory(userId) },
    puzzles: buildPuzzles(userId),
  };
}

router.get("/", (req, res) => res.json({ ...statsFor(req.session.userId), you: true }));

router.get("/:id", (req, res) => {
  const id = Number(req.params.id);
  if (!Number.isInteger(id) || id <= 0) return res.status(400).json({ error: "Bad user id." });
  const out = id === AI_ID || !queries.getActiveUserById.get(id) ? null : statsFor(id);
  if (!out) return res.status(404).json({ error: "No such player." });
  res.json({ ...out, you: id === req.session.userId });
});

module.exports = router;
