"use strict";

// Achievements API.
//   GET /api/achievements/me          my earned list (evaluating time-based ones first)
//   GET /api/achievements/user/:id    someone else's earned list
//   PUT /api/achievements/flair       { key } — show that earned achievement's
//                                     icon after my name; { key: null } clears it
// Both lists carry `flair`, the key of the achievement worn as flair, or null,
// and `rarity`: how many players there are and how many of them hold each
// achievement at each tier (src/achievements/rarity.js).
// The catalogue itself is static and served at /js/achievements.js.

const express = require("express");
const queries = require("../db/queries");
const { requireAuth } = require("../auth/middleware");
const config = require("../config");
const svc = require("./service");
const flair = require("./flair");
const rarity = require("./rarity");

const router = express.Router();
router.use(requireAuth);

// LorFish is not a player: no page, no list — as every per-user route answers.
const AI_ID = queries.getUserByUsername.get(config.AI_USERNAME).id;

function listFor(userId) {
  const user = queries.getUserById.get(userId);
  if (!user) return null;
  const worn = queries.getFlair.get(userId);
  return {
    user: { id: user.id, username: user.username, created_at: user.created_at },
    earned: queries.listAchievements.all(userId),
    flair: worn ? worn.flair : null,
    rarity: rarity.table(),
  };
}

router.put("/flair", (req, res) => {
  const key = req.body && "key" in req.body ? req.body.key : undefined;
  if (key === undefined) return res.status(400).json({ error: "Say which achievement, or null for none." });
  const error = flair.setFlair(req.session.userId, key);
  if (error) return res.status(400).json({ error });
  res.json({ flair: key, view: flair.flairOf(req.session.userId) });
});

router.get("/me", (req, res) => {
  const uid = req.session.userId;
  const fresh = svc.onVisit(uid);
  const out = listFor(uid);
  if (!out) return res.status(401).json({ error: "Authentication required." });
  out.fresh = fresh;
  res.json(out);
});

router.get("/user/:id", (req, res) => {
  const id = Number(req.params.id);
  if (!Number.isInteger(id) || id <= 0) return res.status(400).json({ error: "Bad user id." });
  const out = id === AI_ID || !queries.getActiveUserById.get(id) ? null : listFor(id);
  if (!out) return res.status(404).json({ error: "No such user." });
  // Time-based badges (an anniversary, say) are earned by the calendar, not by
  // logging in. Evaluate them for the person being looked at too, so their
  // public tab is never behind what they would see themselves.
  try {
    svc.onVisit(id);
    out.earned = queries.listAchievements.all(id);
    out.rarity = rarity.table();
  } catch (e) {
    req.log.error("achievements.visit_failed", { user: id, err: e });
  }
  res.json(out);
});

module.exports = router;
