"use strict";

// A player's game ratings: one per rated variant (`rateable` in variants.js),
// each starting at 1200. Standard's is users.rating, which is what everything
// showing "the" rating reads (the header, the lobby's player list, friends,
// the leaderboard's default view); the others are rows in user_ratings, and a
// variant without one has never been played rated. A casual-only variant has
// no rating of its own: wherever one of its games shows a rating, it is
// Standard's (ratedVariant).
//
// How many rated games a rating has seen is counted from rating_history,
// which tags every change with its variant. Every rating there is today was
// rebuilt from that history when the per-variant ratings came in
// (src/db/splitRatings.js).

const queries = require("../db/queries");
const config = require("../config");
const { VARIANTS, resolveVariant, isRateable } = require("../shared/variants");
const { elo } = require("./elo");

const START = 1200;
const RATED = VARIANTS.filter((v) => v.rateable).map((v) => v.key);

// The variant whose rating a game in `variant` shows and moves.
function ratedVariant(variant) {
  const v = resolveVariant(variant);
  return isRateable(v) ? v : "standard";
}

function ratingOf(userId, variant) {
  const v = ratedVariant(variant);
  const row = v === "standard" ? queries.getUserById.get(userId) : queries.getVariantRating.get(userId, v);
  return row ? row.rating : START;
}

// Every rated variant's rating, and how many rated games it has seen:
// { standard: { rating, games }, chess960: { ... }, ... }, in catalogue order.
function ratingsOf(userId) {
  const out = Object.fromEntries(RATED.map((v) => [v, { rating: START, games: 0 }]));
  const user = queries.getUserById.get(userId);
  if (user) out.standard.rating = user.rating;
  for (const r of queries.variantRatingsOf.all(userId)) if (out[r.variant]) out[r.variant].rating = r.rating;
  for (const r of queries.ratedGameCounts.all(userId)) if (out[r.variant]) out[r.variant].games = r.n;
  return out;
}

function setRating(userId, variant, rating) {
  if (variant === "standard") queries.updateRating.run(rating, userId);
  else queries.setVariantRating.run(userId, variant, rating);
}

// Rate a finished game: both players' ratings in its variant move, and
// rating_history records both changes. Returns
// { variant, w: { id, before, after, delta }, b: { ... } }.
function rateGame({ gameId, variant, whiteId, blackId, result }) {
  const v = ratedVariant(variant);
  const w = ratingOf(whiteId, v);
  const b = ratingOf(blackId, v);
  const scoreWhite = result === "1-0" ? 1 : result === "0-1" ? 0 : 0.5;
  const { newWhite, newBlack } = elo(w, b, scoreWhite, config.ELO_K);
  setRating(whiteId, v, newWhite);
  setRating(blackId, v, newBlack);
  queries.insertRatingHistory.run(whiteId, gameId, v, w, newWhite);
  queries.insertRatingHistory.run(blackId, gameId, v, b, newBlack);
  return {
    variant: v,
    w: { id: whiteId, before: w, after: newWhite, delta: newWhite - w },
    b: { id: blackId, before: b, after: newBlack, delta: newBlack - b },
  };
}

module.exports = { START, RATED, ratedVariant, ratingOf, ratingsOf, rateGame };
