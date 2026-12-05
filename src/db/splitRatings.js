"use strict";

// The one-time move to a rating per rated variant (src/game/ratings.js).
// Before it, every rated game moved the one users.rating, whatever its
// variant. This replays every rating_history row in the order the changes
// were made, as if each rated variant had always had its own rating: a game
// moves its two players' ratings in its variant at config.ELO_K. Every row's
// before and after are rewritten and tagged with the variant; users.rating
// becomes the Standard rating and user_ratings holds the others. A row whose
// game went with a deleted account (game_id NULL) has no opponent or result
// left to replay, so it keeps its own change and counts as Standard. Only
// players with history are touched.
//
// A variant's rating starts at 1200, and so does Standard's, except for a
// player whose first recorded change started elsewhere: rated games from
// before rating_history existed (Elo came in June 2026, the history in
// September) moved the one rating without leaving a row. Their effect is in
// the rating before that first row, so Standard starts from it; which
// variants they were nothing says, so they count as Standard.
//
// Nothing is thrown away: the history and the ratings as they were are copied
// first into rating_history_mixed and users_rating_mixed, which nothing else
// reads. The seeds come from that copy, so running this again (src/db/index.js
// did, once, when the seeds were added after a first run without them)
// replays the same history, with every game played since, to the same
// ratings. Returns { games, players } for the log.

const { elo } = require("../game/elo");
const { isRateable } = require("../shared/variants");

const SCORE = { "1-0": 1, "0-1": 0, "1/2-1/2": 0.5 };

function splitRatings(db, { k, start = 1200 }) {
  return db.transaction(() => {
    db.exec(`
      CREATE TABLE IF NOT EXISTS rating_history_mixed AS SELECT * FROM rating_history;
      CREATE TABLE IF NOT EXISTS users_rating_mixed AS SELECT id AS user_id, rating FROM users;
    `);
    // Each player's rating before their first recorded change.
    const seeds = new Map(db.prepare(`
      SELECT user_id, rating_before FROM rating_history_mixed h
      WHERE id = (SELECT MIN(id) FROM rating_history_mixed WHERE user_id = h.user_id)
    `).all().map((r) => [r.user_id, r.rating_before]));
    const rows = db.prepare(`
      SELECT h.id, h.user_id, h.game_id, h.rating_before, h.rating_after,
             g.variant, g.result, g.white_id, g.black_id
      FROM rating_history h LEFT JOIN games g ON g.id = h.game_id
      ORDER BY h.id
    `).all();
    const rowsOf = new Map(); // game id -> its rows
    for (const r of rows) {
      if (r.game_id == null) continue;
      if (!rowsOf.has(r.game_id)) rowsOf.set(r.game_id, []);
      rowsOf.get(r.game_id).push(r);
    }

    const ratings = new Map(); // "<user id> <variant>" -> { rating }
    const at = (userId, variant) => {
      const key = `${userId} ${variant}`;
      const seed = variant === "standard" && seeds.has(userId) ? seeds.get(userId) : start;
      if (!ratings.has(key)) ratings.set(key, { rating: seed });
      return ratings.get(key);
    };
    const rewrite = db.prepare(
      "UPDATE rating_history SET variant = ?, rating_before = ?, rating_after = ? WHERE id = ?"
    );
    const replayed = new Set();
    for (const r of rows) {
      const score = SCORE[r.result];
      if (r.game_id == null || score === undefined) {
        const s = at(r.user_id, "standard");
        const after = s.rating + r.rating_after - r.rating_before;
        rewrite.run("standard", s.rating, after, r.id);
        s.rating = after;
        continue;
      }
      if (replayed.has(r.game_id)) continue;
      replayed.add(r.game_id);
      const variant = isRateable(r.variant) ? r.variant : "standard";
      const w = at(r.white_id, variant);
      const b = at(r.black_id, variant);
      const { newWhite, newBlack } = elo(w.rating, b.rating, score, k);
      for (const h of rowsOf.get(r.game_id)) {
        if (h.user_id === r.white_id) rewrite.run(variant, w.rating, newWhite, h.id);
        else if (h.user_id === r.black_id) rewrite.run(variant, b.rating, newBlack, h.id);
      }
      w.rating = newWhite;
      b.rating = newBlack;
    }

    const players = new Set(rows.map((r) => r.user_id));
    db.exec("DELETE FROM user_ratings WHERE user_id IN (SELECT user_id FROM rating_history)");
    const setStandard = db.prepare("UPDATE users SET rating = ? WHERE id = ?");
    const setVariant = db.prepare(`
      INSERT INTO user_ratings (user_id, variant, rating) VALUES (?, ?, ?)
      ON CONFLICT (user_id, variant) DO UPDATE SET rating = excluded.rating
    `);
    for (const id of players) setStandard.run(at(id, "standard").rating, id);
    for (const [key, s] of ratings) {
      const [id, variant] = key.split(" ");
      if (variant !== "standard" && players.has(Number(id))) setVariant.run(Number(id), variant, s.rating);
    }
    return { games: replayed.size, players: players.size };
  })();
}

module.exports = { splitRatings };
