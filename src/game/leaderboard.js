"use strict";

// GET /api/leaderboard?variant=<rated variant>&sort=<column>&dir=<asc|desc> —
// human accounts with their record in finished rated PvP games and,
// separately, in finished games against LorFish, top 100 by the chosen column.
// The Rating column is the chosen variant's rating (Standard by default, and
// for anything that isn't a rated variant); for a variant other than Standard
// only players with a rating in it are listed.
// Sorting happens in SQL (see queries.leaderboard), not in the browser, so the
// top 100 by puzzle rating really are the top 100, not a re-sort of the top 100
// by game rating. Unknown values fall back to the default: rating, descending.

const express = require("express");
const queries = require("../db/queries");
const { requireAuth } = require("../auth/middleware");
const config = require("../config");
const { RATED } = require("./ratings");
const { flairMap } = require("../achievements/flair");

const router = express.Router();

router.use(requireAuth);

router.get("/", (req, res) => {
  let sort = String(req.query.sort || "rating");
  if (!queries.leaderboard[`${sort}:desc`]) sort = "rating";
  // Names read A→Z first; every number reads biggest first.
  const dir = req.query.dir === "asc" || req.query.dir === "desc"
    ? req.query.dir
    : sort === "player" ? "asc" : "desc";
  const variant = RATED.includes(req.query.variant) ? req.query.variant : "standard";
  const flairs = flairMap();
  res.json(queries.leaderboard[`${sort}:${dir}`].all({ ai: config.AI_USERNAME, variant })
    .map((r) => ({ ...r, flair: flairs.get(r.id) || null })));
});

module.exports = router;
