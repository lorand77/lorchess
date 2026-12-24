"use strict";

// Thin prepared-statement layer (no ORM). Statements are prepared once at load
// and reused — better-sqlite3 is synchronous, so callers use .get()/.run()/.all()
// directly. Keep all SQL here so the rest of the app stays SQL-free.

const db = require("./index");

// Leaderboard: every human account with a W/L/D record over finished rated PvP
// games (the only games that move Elo), and a second one over finished games
// against LorFish. Params: @ai, the reserved AI username to exclude, and
// @variant, whose rating the Rating column shows: Standard lists everyone,
// another rated variant only those who have a rating in it. ORDER BY can't
// be a bound parameter, so there is one statement per sortable column and
// direction, built from this allowlist — nothing from the request is ever
// spliced into SQL. Ties fall back to the default ranking.
const LEADERBOARD_SORTS = {
  player: "u.username COLLATE NOCASE",
  rating: "rating",
  puzzles: "u.puzzle_rating",
  games: "games",
  wins: "wins",
  losses: "losses",
  draws: "draws",
  ai_games: "ai_games",
  ai_wins: "ai_wins",
  ai_losses: "ai_losses",
  ai_draws: "ai_draws",
};

// Games, wins, losses and draws over the joined games matching `where`, as
// <prefix>games, <prefix>wins, ... The LEFT JOIN's empty row matches nothing,
// so a player with no games gets zeros, not NULLs.
function recordColumns(where, prefix) {
  const count = (cond, name) =>
    `SUM(CASE WHEN ${where} AND (${cond}) THEN 1 ELSE 0 END) AS ${prefix}${name}`;
  return [
    count("1", "games"),
    count(`(g.result = '1-0' AND g.white_id = u.id) OR (g.result = '0-1' AND g.black_id = u.id)`, "wins"),
    count(`(g.result = '0-1' AND g.white_id = u.id) OR (g.result = '1-0' AND g.black_id = u.id)`, "losses"),
    count(`g.result = '1/2-1/2'`, "draws"),
  ].join(",\n               ");
}

function leaderboardStatements() {
  const out = {};
  for (const [key, expr] of Object.entries(LEADERBOARD_SORTS)) {
    for (const dir of ["asc", "desc"]) {
      out[`${key}:${dir}`] = db.prepare(`
        SELECT u.id, u.username,
               CASE WHEN @variant = 'standard' THEN u.rating ELSE ur.rating END AS rating,
               u.puzzle_rating,
               u.member_since IS NOT NULL AS member,
               ${recordColumns("g.mode = 'pvp'", "")},
               ${recordColumns("g.mode = 'ai'", "ai_")}
        FROM users u
        LEFT JOIN user_ratings ur ON ur.user_id = u.id AND ur.variant = @variant
        LEFT JOIN games g
          ON (g.white_id = u.id OR g.black_id = u.id)
         AND g.status = 'finished'
         AND ((g.mode = 'pvp' AND g.rated = 1) OR g.mode = 'ai')
        WHERE u.username <> @ai AND u.deactivated_at IS NULL
          AND (@variant = 'standard' OR ur.rating IS NOT NULL)
        GROUP BY u.id
        ORDER BY ${expr} ${dir.toUpperCase()},
                 rating DESC, games DESC, u.username COLLATE NOCASE ASC
        LIMIT 100
      `);
    }
  }
  return out;
}

module.exports = {
  // --- users ---
  createUser: db.prepare(
    "INSERT INTO users (username, password_hash, puzzle_rating) VALUES (?, ?, ?)"
  ),
  // Registration refuses a name that exists in any casing; login matches exactly.
  getUserByUsernameNoCase: db.prepare(
    "SELECT * FROM users WHERE username = ? COLLATE NOCASE"
  ),
  // Full row incl. password_hash — for login verification only.
  getUserByUsername: db.prepare("SELECT * FROM users WHERE username = ?"),
  // Safe public view (no hash) — for /api/me and general lookups.
  getUserById: db.prepare(
    "SELECT id, username, rating, created_at, member_since FROM users WHERE id = ?"
  ),
  // The same, but only while the account is active: what anyone other than
  // the user sees (profiles, friend requests). Deactivated users are a 404.
  getActiveUserById: db.prepare(
    "SELECT id, username, rating, created_at, member_since FROM users WHERE id = ? AND deactivated_at IS NULL"
  ),
  isDeactivated: db.prepare(
    "SELECT 1 FROM users WHERE id = ? AND deactivated_at IS NOT NULL"
  ),
  deactivateUser: db.prepare(
    "UPDATE users SET deactivated_at = datetime('now') WHERE id = ? AND deactivated_at IS NULL"
  ),
  reactivateUser: db.prepare(
    "UPDATE users SET deactivated_at = NULL WHERE id = ? AND deactivated_at IS NOT NULL"
  ),

  // --- account deletion (src/db/deleteUser.js) ---
  // What deleting the account touches, shown before the confirmation prompt.
  deletionSummary: db.prepare(`
    SELECT
      (SELECT COUNT(*) FROM games WHERE mode = 'pvp' AND (white_id = @id OR black_id = @id
         OR id IN (SELECT game_id FROM game_seats WHERE user_id = @id))) AS pvpGames,
      (SELECT COUNT(*) FROM games WHERE mode = 'ai' AND (white_id = @id OR black_id = @id)) AS aiGames,
      (SELECT COUNT(*) FROM chat_messages WHERE user_id = @id) AS chat,
      (SELECT COUNT(*) FROM friendships WHERE requester_id = @id OR addressee_id = @id) AS friendships,
      (SELECT COUNT(*) FROM user_assets WHERE user_id = @id) AS images,
      (SELECT COUNT(*) FROM puzzle_attempts WHERE user_id = @id)
        + (SELECT COUNT(*) FROM puzzle_skips WHERE user_id = @id)
        + (SELECT COUNT(*) FROM puzzle_misses WHERE user_id = @id)
        + (SELECT COUNT(*) FROM puzzle_hints WHERE user_id = @id)
        + (SELECT COUNT(*) FROM streak_freeze_days WHERE user_id = @id) AS puzzles,
      (SELECT COUNT(*) FROM user_achievements WHERE user_id = @id) AS achievements,
      (SELECT COUNT(*) FROM rating_history WHERE user_id = @id) AS ratingChanges,
      (SELECT COUNT(*) FROM game_stars WHERE user_id = @id) AS stars
  `),
  // Run in this order, in one transaction, each with { id }. Rows that belong to
  // the user go first; then their games against LorFish, which are in nobody
  // else's history. Anything else pointing at those games is unlinked rather
  // than left to fail the foreign key.
  deleteAccountRows: [
    "DELETE FROM chat_messages WHERE user_id = @id",
    "DELETE FROM friendships WHERE requester_id = @id OR addressee_id = @id",
    "DELETE FROM user_assets WHERE user_id = @id",
    "DELETE FROM puzzle_attempts WHERE user_id = @id",
    "DELETE FROM puzzle_skips WHERE user_id = @id",
    "DELETE FROM puzzle_misses WHERE user_id = @id",
    "DELETE FROM puzzle_hints WHERE user_id = @id",
    "DELETE FROM streak_freeze_days WHERE user_id = @id",
    "DELETE FROM game_stars WHERE user_id = @id",
    "DELETE FROM user_achievements WHERE user_id = @id",
    "DELETE FROM season_hits WHERE user_id = @id",
    "DELETE FROM rating_history WHERE user_id = @id",
    "DELETE FROM email_tokens WHERE user_id = @id",
    ...[
      "DELETE FROM chat_messages WHERE game_id IN",
      "DELETE FROM moves WHERE game_id IN",
      "DELETE FROM game_stars WHERE game_id IN",
      "UPDATE user_achievements SET game_id = NULL WHERE game_id IN",
      "DELETE FROM season_hits WHERE game_id IN",
      "UPDATE rating_history SET game_id = NULL WHERE game_id IN",
      "DELETE FROM games WHERE id IN",
    ].map((head) => `${head} (SELECT id FROM games WHERE mode = 'ai' AND (white_id = @id OR black_id = @id))`),
  ].map((sql) => db.prepare(sql)),
  // The row itself stays, because PvP games, their moves and the opponents'
  // rating history point at it. It keeps only the ratings, which say nothing
  // about anyone once the name is gone. Registration allows only [A-Za-z0-9_],
  // so nobody can ever register a `deleted-<id>` name.
  scrubDeletedUser: db.prepare(`
    UPDATE users
       SET username = 'deleted-' || id, password_hash = NULL, prefs = NULL, email = NULL,
           member_since = NULL, flair = NULL, chat_count = 0, puzzle_current = NULL,
           daily_streak = 0, daily_last_date = NULL, daily_streak_since = NULL, streak_freezes = 0,
           deactivated_at = COALESCE(deactivated_at, datetime('now'))
     WHERE id = @id
  `),
  updateRating: db.prepare("UPDATE users SET rating = ? WHERE id = ?"),
  // Ratings in the rated variants but Standard (src/game/ratings.js).
  getVariantRating: db.prepare("SELECT rating FROM user_ratings WHERE user_id = ? AND variant = ?"),
  variantRatingsOf: db.prepare("SELECT variant, rating FROM user_ratings WHERE user_id = ?"),
  setVariantRating: db.prepare(`
    INSERT INTO user_ratings (user_id, variant, rating) VALUES (?, ?, ?)
    ON CONFLICT (user_id, variant) DO UPDATE SET rating = excluded.rating
  `),
  // How many rated games each of a user's ratings has seen.
  ratedGameCounts: db.prepare(
    "SELECT variant, COUNT(*) AS n FROM rating_history WHERE user_id = ? GROUP BY variant"
  ),
  // Ops-only (src/db/setPassword.js); there is no self-service change flow.
  updatePassword: db.prepare("UPDATE users SET password_hash = ? WHERE id = ?"),

  // Leaderboard, keyed "<column>:<asc|desc>" (see leaderboardStatements).
  leaderboard: leaderboardStatements(),

  // --- membership ---
  getMembership: db.prepare("SELECT member_since FROM users WHERE id = ?"),
  // Every member at once, so a list (lobby, game) can badge them in one query.
  listMemberIds: db.prepare("SELECT id FROM users WHERE member_since IS NOT NULL"),
  // Only ever sets it once: re-redeeming must not move the join date.
  setMemberSince: db.prepare(
    "UPDATE users SET member_since = datetime('now') WHERE id = ? AND member_since IS NULL"
  ),
  getPromoCode: db.prepare("SELECT * FROM promo_codes WHERE code = ?"),
  // The whole one-time-use rule lives in this WHERE clause. .changes is 1 for
  // the caller who claimed it and 0 for everyone after.
  claimPromoCode: db.prepare(`
    UPDATE promo_codes
    SET redeemed_by = ?, redeemed_at = datetime('now')
    WHERE code = ? AND redeemed_by IS NULL
  `),
  insertPromoCode: db.prepare("INSERT OR IGNORE INTO promo_codes (code) VALUES (?)"),
  listPromoCodes: db.prepare(`
    SELECT p.code, p.redeemed_at, u.username AS redeemed_by
    FROM promo_codes p LEFT JOIN users u ON u.id = p.redeemed_by
    ORDER BY p.created_at, p.code
  `),

  // --- games ---
  createGame: db.prepare(`
    INSERT INTO games (white_id, black_id, mode, ai_color, ai_depth, ai_level,
                       start_fen, current_fen, turn,
                       initial_ms, increment_ms, rated, variant)
    VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
  `),
  getGameById: db.prepare("SELECT * FROM games WHERE id = ?"),
  // LorFish's pace in a team game it holds seats in (BOT_PACES).
  setBotPace: db.prepare("UPDATE games SET bot_pace = ? WHERE id = ?"),
  // A user's games, newest first (they may be on either side, or in one of a
  // four-player game's seats, named by `seat`), with both players' usernames
  // resolved for display.
  listGamesForUser: db.prepare(`
    SELECT g.*,
           wu.username AS white_username,
           bu.username AS black_username,
           (SELECT COUNT(*) FROM moves m WHERE m.game_id = g.id) AS move_count,
           s.color AS seat,
           EXISTS (SELECT 1 FROM game_stars st WHERE st.user_id = @viewer AND st.game_id = g.id) AS starred
    FROM games g
    LEFT JOIN users wu ON wu.id = g.white_id
    LEFT JOIN users bu ON bu.id = g.black_id
    LEFT JOIN game_seats s ON s.game_id = g.id AND s.user_id = @me
    WHERE g.white_id = @me OR g.black_id = @me OR s.user_id = @me
    ORDER BY g.id DESC
  `),
  // --- starred games (src/game/routes.js) ---
  // The games @me has starred, newest game first, laid out as listGamesForUser
  // lays out @me's own: `seat` is @me's colour in a four-player game, or null
  // in one @me didn't play.
  listStarredGames: db.prepare(`
    SELECT g.*,
           wu.username AS white_username,
           bu.username AS black_username,
           (SELECT COUNT(*) FROM moves m WHERE m.game_id = g.id) AS move_count,
           s.color AS seat,
           1 AS starred
    FROM game_stars st
    JOIN games g ON g.id = st.game_id
    LEFT JOIN users wu ON wu.id = g.white_id
    LEFT JOIN users bu ON bu.id = g.black_id
    LEFT JOIN game_seats s ON s.game_id = g.id AND s.user_id = @me
    WHERE st.user_id = @me
    ORDER BY g.id DESC
  `),
  isGameStarred: db.prepare("SELECT 1 FROM game_stars WHERE user_id = ? AND game_id = ?"),
  countStars: db.prepare("SELECT COUNT(*) AS n FROM game_stars WHERE user_id = ?"),
  starGame: db.prepare("INSERT OR IGNORE INTO game_stars (user_id, game_id) VALUES (?, ?)"),
  unstarGame: db.prepare("DELETE FROM game_stars WHERE user_id = ? AND game_id = ?"),
  // Hidden Armies: the start, once both players have set up (until then
  // start_fen and current_fen are NULL).
  updateGameStart: db.prepare("UPDATE games SET start_fen = ?, current_fen = ? WHERE id = ?"),
  updateGamePosition: db.prepare(
    "UPDATE games SET current_fen = ?, turn = ? WHERE id = ?"
  ),
  finishGame: db.prepare(`
    UPDATE games
    SET status = 'finished', result = ?, termination = ?,
        finished_at = datetime('now')
    WHERE id = ?
  `),
  // Aborted = ended without a result (early disconnect, etc.).
  abortGame: db.prepare(`
    UPDATE games
    SET status = 'aborted', termination = ?, finished_at = datetime('now')
    WHERE id = ?
  `),
  // Clocks are written on every move so a restart can restore them. Kept
  // Both players have taken their seats and the clock has run. Read back by
  // loadRoomFromDb, so a game rebuilt after a restart still knows a no-show
  // from a player who left.
  markClockStarted: db.prepare("UPDATE games SET clock_started = 1 WHERE id = ?"),
  // separate from updateGamePosition because AI games are untimed.
  updateGameClocks: db.prepare(
    "UPDATE games SET clock_w_ms = ?, clock_b_ms = ? WHERE id = ?"
  ),
  // PvP games still 'active' — after a restart these are the ones waiting to
  // be resumed. AI games are deliberately excluded: they hold no server-side
  // state, so a restart never interrupts them.
  // With match_id, so the restart sweep aborts a Bughouse board's match whole.
  listActivePvpGames: db.prepare(
    "SELECT id, match_id FROM games WHERE status = 'active' AND mode = 'pvp'"
  ),

  // Both sides of every live PvP game; the lobby marks these users as busy.
  playersInLiveGames: db.prepare(
    "SELECT id, white_id, black_id FROM games WHERE status = 'active' AND mode = 'pvp'"
  ),
  // The live PvP game one user is in, if any. The lobby keeps it to one at a
  // time, hence LIMIT 1. Both params are the user id.
  // Any seat counts, a four-player game's too — but not a free-for-all
  // player's who is out: they are free while the others play on.
  liveGameForUser: db.prepare(`
    SELECT id FROM games
     WHERE status = 'active' AND mode = 'pvp'
       AND (white_id = @user OR black_id = @user
            OR id IN (SELECT game_id FROM game_seats WHERE user_id = @user AND eliminated IS NULL))
     LIMIT 1
  `),
  // The seats of every live four-player game still in play; the lobby marks
  // these users as busy, as it does playersInLiveGames' white and black.
  seatsInLiveGames: db.prepare(`
    SELECT g.id, s.user_id FROM game_seats s JOIN games g ON g.id = s.game_id
     WHERE g.status = 'active' AND g.mode = 'pvp' AND s.eliminated IS NULL
  `),

  // --- four-player seats (src/game/fourGames.js) ---
  insertSeat: db.prepare("INSERT INTO game_seats (game_id, color, user_id) VALUES (?, ?, ?)"),
  getSeats: db.prepare("SELECT color, user_id, clock_ms, eliminated, points, place FROM game_seats WHERE game_id = ?"),
  updateSeatClock: db.prepare("UPDATE game_seats SET clock_ms = ? WHERE game_id = ? AND color = ?"),
  // Free-for-all: a seat's player out (written once, as it happens), and every
  // seat's points and place at the end.
  updateSeatOut: db.prepare("UPDATE game_seats SET eliminated = ? WHERE game_id = ? AND color = ? AND eliminated IS NULL"),
  updateSeatResult: db.prepare("UPDATE game_seats SET points = ?, place = ? WHERE game_id = ? AND color = ?"),
  isSeated: db.prepare("SELECT color FROM game_seats WHERE game_id = ? AND user_id = ?"),

  // --- friendships ---
  // The one row (if any) linking two users, in either direction.
  findFriendship: db.prepare(`
    SELECT * FROM friendships
    WHERE (requester_id = @a AND addressee_id = @b)
       OR (requester_id = @b AND addressee_id = @a)
  `),
  getFriendshipById: db.prepare("SELECT * FROM friendships WHERE id = ?"),
  createFriendRequest: db.prepare(
    "INSERT INTO friendships (requester_id, addressee_id) VALUES (?, ?)"
  ),
  acceptFriendRequest: db.prepare(`
    UPDATE friendships
    SET status = 'accepted', responded_at = datetime('now')
    WHERE id = ? AND status = 'pending'
  `),
  deleteFriendship: db.prepare("DELETE FROM friendships WHERE id = ?"),
  // Everything involving a user, with the OTHER party resolved for display.
  // Deactivated users drop out; the rows stay, so reactivating restores them.
  listFriendshipsForUser: db.prepare(`
    SELECT f.id, f.status, f.created_at, f.responded_at,
           f.requester_id, f.addressee_id,
           u.id AS other_id, u.username AS other_username, u.rating AS other_rating,
           u.member_since IS NOT NULL AS other_member
    FROM friendships f
    JOIN users u ON u.id = CASE WHEN f.requester_id = @me THEN f.addressee_id
                                ELSE f.requester_id END
    WHERE (f.requester_id = @me OR f.addressee_id = @me) AND u.deactivated_at IS NULL
    ORDER BY f.status DESC, u.rating DESC, u.username COLLATE NOCASE
  `),

  // --- puzzles (see src/puzzles/service.js) ---
  getPuzzle: db.prepare("SELECT * FROM puzzles WHERE id = ?"),
  countPuzzles: db.prepare("SELECT COUNT(*) AS n FROM puzzles"),
  countPuzzlesInRange: db.prepare(
    "SELECT COUNT(*) AS n FROM puzzles WHERE rating BETWEEN ? AND ?"
  ),
  // Random pick = count the range (index only), then jump to a random offset.
  puzzleInRangeAt: db.prepare(
    "SELECT * FROM puzzles WHERE rating BETWEEN ? AND ? ORDER BY rating, id LIMIT 1 OFFSET ?"
  ),
  countDailyCandidates: db.prepare(`
    SELECT COUNT(*) AS n FROM puzzles
    WHERE rating BETWEEN ? AND ? AND popularity >= ? AND rating_deviation <= ?
  `),
  dailyCandidateAt: db.prepare(`
    SELECT id FROM puzzles
    WHERE rating BETWEEN ? AND ? AND popularity >= ? AND rating_deviation <= ?
    ORDER BY rating, id LIMIT 1 OFFSET ?
  `),
  insertPuzzle: db.prepare(`
    INSERT OR REPLACE INTO puzzles
      (id, fen, moves, rating, rating_deviation, popularity, nb_plays, themes, game_url, opening_tags)
    VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
  `),
  // Clearing the table before a re-import. Attempts, skips, misses, daily picks
  // and badges all point at puzzle rows (foreign keys are on), so only the
  // puzzles nothing refers to can go; the rest are refreshed in place by
  // insertPuzzle's INSERT OR REPLACE.
  wipeUnreferencedPuzzles: db.prepare(`
    DELETE FROM puzzles WHERE id NOT IN (
      SELECT puzzle_id FROM puzzle_attempts
      UNION SELECT puzzle_id FROM puzzle_skips
      UNION SELECT puzzle_id FROM puzzle_misses
      UNION SELECT puzzle_id FROM daily_puzzles
      UNION SELECT puzzle_id FROM user_achievements WHERE puzzle_id IS NOT NULL
    )
  `),
  countReferencedPuzzles: db.prepare(`
    SELECT COUNT(*) AS n FROM puzzles WHERE id IN (
      SELECT puzzle_id FROM puzzle_attempts
      UNION SELECT puzzle_id FROM puzzle_skips
      UNION SELECT puzzle_id FROM puzzle_misses
      UNION SELECT puzzle_id FROM daily_puzzles
      UNION SELECT puzzle_id FROM user_achievements WHERE puzzle_id IS NOT NULL
    )
  `),
  // Rating histogram in 400-point bands, for the importer's summary line.
  puzzleRatingBuckets: db.prepare(
    "SELECT (rating / 400) * 400 AS lo, COUNT(*) AS n FROM puzzles GROUP BY lo ORDER BY lo"
  ),

  getPuzzleUser: db.prepare(
    `SELECT id, username, puzzle_rating, daily_streak, daily_last_date, daily_streak_since, streak_freezes
     FROM users WHERE id = ?`
  ),
  setPuzzleRating: db.prepare("UPDATE users SET puzzle_rating = ? WHERE id = ?"),
  getCurrentPuzzle: db.prepare("SELECT puzzle_current FROM users WHERE id = ?"),
  setCurrentPuzzle: db.prepare("UPDATE users SET puzzle_current = ? WHERE id = ?"),
  insertPuzzleSkip: db.prepare("INSERT INTO puzzle_skips (user_id, puzzle_id) VALUES (?, ?)"),
  // Skips on or after a UTC date ('YYYY-MM-DD' sorts before any time that day).
  countPuzzleSkipsSince: db.prepare(
    "SELECT COUNT(*) AS n FROM puzzle_skips WHERE user_id = ? AND created_at >= ?"
  ),
  setDailyStreak: db.prepare(
    "UPDATE users SET daily_streak = ?, daily_last_date = ? WHERE id = ?"
  ),
  // A streak's first day.
  startDailyStreak: db.prepare(
    "UPDATE users SET daily_streak = 1, daily_last_date = ?, daily_streak_since = ? WHERE id = ?"
  ),
  // --- streak freezes (src/puzzles/service.js) ---
  earnStreakFreeze: db.prepare("UPDATE users SET streak_freezes = streak_freezes + 1 WHERE id = ?"),
  // Missed days frozen: the streak stands as of `date` (yesterday), its count
  // unchanged, with `freezes` earned ones left.
  freezeStreakTo: db.prepare("UPDATE users SET daily_last_date = ?, streak_freezes = ? WHERE id = ?"),
  insertFrozenDay: db.prepare("INSERT INTO streak_freeze_days (user_id, date, source) VALUES (?, ?, ?)"),
  // Monthly freezes used on days of one month (`month` as 'YYYY-MM-%').
  countMonthlyFreezes: db.prepare(
    "SELECT COUNT(*) AS n FROM streak_freeze_days WHERE user_id = ? AND source = 'month' AND date LIKE ?"
  ),
  frozenDaysSince: db.prepare(
    "SELECT date FROM streak_freeze_days WHERE user_id = ? AND date >= ? ORDER BY date"
  ),
  getAttempt: db.prepare(
    "SELECT * FROM puzzle_attempts WHERE user_id = ? AND puzzle_id = ?"
  ),
  insertAttempt: db.prepare(`
    INSERT INTO puzzle_attempts (user_id, puzzle_id, solved, rating_before, rating_after, rated, misses, hints)
    VALUES (?, ?, ?, ?, ?, ?, ?, ?)
  `),
  // --- puzzle hints (src/puzzles/service.js) ---
  getPuzzleHint: db.prepare("SELECT move, step FROM puzzle_hints WHERE user_id = ? AND puzzle_id = ?"),
  insertPuzzleHint: db.prepare("INSERT INTO puzzle_hints (user_id, puzzle_id, move, step) VALUES (?, ?, ?, 1)"),
  setPuzzleHintStep: db.prepare("UPDATE puzzle_hints SET step = ? WHERE user_id = ? AND puzzle_id = ?"),
  // Hinted puzzles since a UTC date ("YYYY-MM-DD"), for the day's allowance.
  countPuzzleHintsSince: db.prepare(
    "SELECT COUNT(*) AS n FROM puzzle_hints WHERE user_id = ? AND created_at >= ?"
  ),
  getPuzzleMisses: db.prepare(
    "SELECT misses FROM puzzle_misses WHERE user_id = ? AND puzzle_id = ?"
  ),
  addPuzzleMiss: db.prepare(`
    INSERT INTO puzzle_misses (user_id, puzzle_id, misses) VALUES (?, ?, 1)
    ON CONFLICT (user_id, puzzle_id) DO UPDATE SET misses = misses + 1
  `),
  deletePuzzleMisses: db.prepare("DELETE FROM puzzle_misses WHERE user_id = ? AND puzzle_id = ?"),
  // `unaided`: solved without a hint, what the puzzle achievements count.
  attemptStats: db.prepare(`
    SELECT COUNT(*) AS attempts, COALESCE(SUM(solved), 0) AS solved,
           COALESCE(SUM(rated), 0) AS rated,
           COALESCE(SUM(solved = 1 AND hints = 0), 0) AS unaided
    FROM puzzle_attempts WHERE user_id = ?
  `),
  getDaily: db.prepare("SELECT puzzle_id FROM daily_puzzles WHERE date = ?"),
  // Whether a puzzle has been the daily on any date.
  isDailyPuzzle: db.prepare("SELECT 1 FROM daily_puzzles WHERE puzzle_id = ? LIMIT 1"),
  insertDaily: db.prepare("INSERT OR IGNORE INTO daily_puzzles (date, puzzle_id) VALUES (?, ?)"),

  // --- customization (see src/settings/routes.js) ---
  getUserPrefs: db.prepare("SELECT prefs FROM users WHERE id = ?"),
  setUserPrefs: db.prepare("UPDATE users SET prefs = ? WHERE id = ?"),
  upsertUserAsset: db.prepare(`
    INSERT INTO user_assets (user_id, kind, mime, data, updated_at)
    VALUES (?, ?, ?, ?, strftime('%Y-%m-%dT%H:%M:%fZ', 'now'))
    ON CONFLICT (user_id, kind) DO UPDATE
      SET mime = excluded.mime, data = excluded.data, updated_at = excluded.updated_at
  `),
  getUserAsset: db.prepare(
    "SELECT mime, data, updated_at FROM user_assets WHERE user_id = ? AND kind = ?"
  ),
  listUserAssets: db.prepare(
    "SELECT kind, updated_at FROM user_assets WHERE user_id = ?"
  ),
  deleteUserAsset: db.prepare("DELETE FROM user_assets WHERE user_id = ? AND kind = ?"),
  deleteAllUserAssets: db.prepare("DELETE FROM user_assets WHERE user_id = ?"),

  // --- chat ---
  insertChat: db.prepare(
    "INSERT INTO chat_messages (game_id, user_id, role, body) VALUES (?, ?, ?, ?)"
  ),
  bumpChatCount: db.prepare("UPDATE users SET chat_count = chat_count + 1 WHERE id = ?"),
  // Retention: drop the conversation once a game has been over long enough.
  // Live games have finished_at IS NULL, so they are never touched.
  deleteChatForOldGames: db.prepare(`
    DELETE FROM chat_messages
    WHERE game_id IN (
      SELECT id FROM games
      WHERE finished_at IS NOT NULL AND finished_at < datetime('now', ?)
    )
  `),
  getChatById: db.prepare(`
    SELECT c.id, c.user_id AS userId, u.username, u.member_since IS NOT NULL AS member,
           c.role, c.body AS text, c.created_at AS at
    FROM chat_messages c JOIN users u ON u.id = c.user_id
    WHERE c.id = ?
  `),
  // Player chat and spectator chat are two separate conversations: a spectator
  // must never be able to feed a move to a player (see socket.js handleChat).
  // Both are "most recent N, oldest first". There is deliberately NO query that
  // returns both, so no caller can leak one audience into the other by accident.
  listPlayerChat: db.prepare(`
    SELECT * FROM (
      SELECT c.id, c.user_id AS userId, u.username, u.member_since IS NOT NULL AS member,
           c.role, c.body AS text, c.created_at AS at
      FROM chat_messages c JOIN users u ON u.id = c.user_id
      WHERE c.game_id = ? AND c.role IN ('w', 'b')
      ORDER BY c.id DESC
      LIMIT ?
    ) ORDER BY id ASC
  `),
  listSpectatorChat: db.prepare(`
    SELECT * FROM (
      SELECT c.id, c.user_id AS userId, u.username, u.member_since IS NOT NULL AS member,
           c.role, c.body AS text, c.created_at AS at
      FROM chat_messages c JOIN users u ON u.id = c.user_id
      WHERE c.game_id = ? AND c.role = 's'
      ORDER BY c.id DESC
      LIMIT ?
    ) ORDER BY id ASC
  `),

  // --- stats ---
  // Every finished game a user played, oldest first. The stats page computes its
  // own totals from these rather than running a query per statistic, and needs
  // the ordered list for the performance chart anyway.
  statsGames: db.prepare(`
    SELECT id, white_id, black_id, mode, ai_level, result, rated, finished_at
    FROM games
    WHERE status = 'finished' AND (white_id = ? OR black_id = ?)
    ORDER BY COALESCE(finished_at, created_at), id
  `),
  // Game rating after each rated game, for the stats page's rating chart.
  // rating_history is written by applyElo (src/game/socket.js), so it covers
  // every rated PvP game since that was added — and nothing before it.
  statsRatingHistory: db.prepare(`
    SELECT game_id, variant, rating_before, rating_after, created_at
    FROM rating_history WHERE user_id = ? ORDER BY id
  `),
  // Every first attempt; the puzzle chart plots the rated ones.
  statsPuzzleHistory: db.prepare(`
    SELECT rating_after, solved, rated, created_at
    FROM puzzle_attempts WHERE user_id = ? ORDER BY id
  `),

  // --- Bughouse matches (src/game/matches.js) ---
  createMatch: db.prepare("INSERT INTO matches (kind) VALUES ('bughouse')"),
  getMatchById: db.prepare("SELECT * FROM matches WHERE id = ?"),
  setGameMatch: db.prepare("UPDATE games SET match_id = ?, board = ? WHERE id = ?"),
  getMatchBoards: db.prepare("SELECT * FROM games WHERE match_id = ? ORDER BY board"),
  // Both boards' moves in the order they were made: moves.id only ever grows,
  // and one server process records them as they happen.
  getMovesForMatch: db.prepare(`
    SELECT g.board, m.ply, m.san, m.uci, m.fen_after, m.by_user, m.think_ms, m.premove, m.created_at
    FROM moves m JOIN games g ON g.id = m.game_id
    WHERE g.match_id = ?
    ORDER BY m.id
  `),
  finishMatch: db.prepare(`
    UPDATE matches
    SET status = 'finished', result = ?, termination = ?, decided_on = ?, finished_at = datetime('now')
    WHERE id = ? AND status = 'active'
  `),
  abortMatch: db.prepare(`
    UPDATE matches SET status = 'aborted', termination = ?, finished_at = datetime('now')
    WHERE id = ? AND status = 'active'
  `),

  // --- moves ---
  insertMove: db.prepare(`
    INSERT INTO moves (game_id, ply, san, uci, fen_after, by_user, premove)
    VALUES (?, ?, ?, ?, ?, ?, ?)
  `),
  // PvP variant: also records how long the mover thought (server-measured).
  insertMoveTimed: db.prepare(`
    INSERT INTO moves (game_id, ply, san, uci, fen_after, by_user, think_ms, premove)
    VALUES (?, ?, ?, ?, ?, ?, ?, ?)
  `),
  getMovesForGame: db.prepare(
    "SELECT ply, san, uci, fen_after, by_user, think_ms, premove, created_at FROM moves WHERE game_id = ? ORDER BY ply"
  ),
  // Used by undo: drop everything after the new last ply.
  deleteMovesAfter: db.prepare(
    "DELETE FROM moves WHERE game_id = ? AND ply > ?"
  ),
  // Only for an AI game nobody has moved in (see /abandon in game/routes.js):
  // nothing else can refer to it yet.
  deleteGame: db.prepare("DELETE FROM games WHERE id = ?"),

  // --- rating history ---
  insertRatingHistory: db.prepare(`
    INSERT INTO rating_history (user_id, game_id, variant, rating_before, rating_after)
    VALUES (?, ?, ?, ?, ?)
  `),
  ratingHistoryForGame: db.prepare(
    "SELECT user_id, rating_before, rating_after FROM rating_history WHERE game_id = ?"
  ),
  // Today's rating changes (UTC), oldest first.
  ratingHistorySince: db.prepare(`
    SELECT variant, rating_before, rating_after FROM rating_history
    WHERE user_id = ? AND created_at >= ? ORDER BY id
  `),

  // --- achievements (see src/achievements/service.js) ---
  // Insert or raise the tier. The WHERE on the upsert makes a lower or equal
  // tier a no-op, so `changes` tells the caller whether anything was earned.
  getUserAchievement: db.prepare(
    "SELECT tier FROM user_achievements WHERE user_id = ? AND key = ?"
  ),
  // --- seasonal challenges (src/achievements/seasonal.js): @me's games and
  // puzzles between two UTC times (@from, @to), both included ---
  achievementEarned: db.prepare(
    "SELECT tier, earned_at FROM user_achievements WHERE user_id = ? AND key = ?"
  ),
  seasonLastGames: db.prepare(`
    SELECT result, white_id, black_id, finished_at FROM games
    WHERE (white_id = @me OR black_id = @me) AND status = 'finished' AND finished_at <= @at
    ORDER BY finished_at DESC, id DESC LIMIT @n
  `),
  seasonGames: db.prepare(`
    SELECT COUNT(*) AS n, COUNT(DISTINCT date(finished_at)) AS days FROM games
    WHERE status = 'finished' AND finished_at BETWEEN @from AND @to
      AND (white_id = @me OR black_id = @me OR id IN (SELECT game_id FROM game_seats WHERE user_id = @me))
  `),
  seasonWins: db.prepare(`
    SELECT initial_ms, increment_ms FROM games
    WHERE status = 'finished' AND finished_at BETWEEN @from AND @to
      AND ((result = '1-0' AND white_id = @me) OR (result = '0-1' AND black_id = @me))
  `),
  seasonCaptures: db.prepare(`
    SELECT COUNT(*) AS n FROM moves m JOIN games g ON g.id = m.game_id
    WHERE m.by_user = @me AND instr(m.san, 'x') > 0
      AND g.status = 'finished' AND g.finished_at BETWEEN @from AND @to
  `),
  // A game that met a challenge judged game by game, once; and how many did
  // between @from and @to.
  addSeasonHit: db.prepare(
    "INSERT OR IGNORE INTO season_hits (user_id, key, game_id, at) VALUES (@me, @key, @gameId, @at)"
  ),
  countSeasonHits: db.prepare(
    "SELECT COUNT(*) AS n FROM season_hits WHERE user_id = @me AND key = @key AND at BETWEEN @from AND @to"
  ),
  seasonPuzzles: db.prepare(`
    SELECT COUNT(*) AS n FROM puzzle_attempts
    WHERE user_id = @me AND solved = 1 AND created_at BETWEEN @from AND @to
  `),
  // --- email and password resets (src/account/) ---
  getUserEmail: db.prepare("SELECT email FROM users WHERE id = ?"),
  setUserEmail: db.prepare("UPDATE users SET email = ? WHERE id = ?"),
  setPasswordHash: db.prepare("UPDATE users SET password_hash = ? WHERE id = ?"),
  insertEmailToken: db.prepare(`
    INSERT INTO email_tokens (token_hash, user_id, kind, email, expires_at)
    VALUES (@hash, @user, @kind, @email, datetime('now', @ttl))
  `),
  // A link that still works: unspent and unexpired.
  liveEmailToken: db.prepare(`
    SELECT user_id, email FROM email_tokens
    WHERE token_hash = @hash AND kind = @kind AND spent_at IS NULL AND expires_at > datetime('now')
  `),
  // The address a confirmation link is out for, if one still works.
  pendingEmail: db.prepare(`
    SELECT email FROM email_tokens
    WHERE user_id = ? AND kind = 'confirm' AND spent_at IS NULL AND expires_at > datetime('now')
    ORDER BY created_at DESC, rowid DESC LIMIT 1
  `),
  spendEmailTokens: db.prepare(
    "UPDATE email_tokens SET spent_at = datetime('now') WHERE user_id = @user AND kind = @kind AND spent_at IS NULL"
  ),
  // Links sent within @since (an SQLite modifier, '-15 minutes'): for one
  // account and kind, and for everyone.
  countEmailTokens: db.prepare(
    "SELECT COUNT(*) AS n FROM email_tokens WHERE user_id = @user AND kind = @kind AND created_at > datetime('now', @since)"
  ),
  countAllEmailTokens: db.prepare(
    "SELECT COUNT(*) AS n FROM email_tokens WHERE created_at > datetime('now', @since)"
  ),
  purgeEmailTokens: db.prepare("DELETE FROM email_tokens WHERE created_at < datetime('now', '-2 days')"),

  // --- flair (src/achievements/flair.js): the key and the tier earned ---
  setFlair: db.prepare("UPDATE users SET flair = ? WHERE id = ?"),
  getFlair: db.prepare(`
    SELECT u.flair, a.tier FROM users u
    JOIN user_achievements a ON a.user_id = u.id AND a.key = u.flair
    WHERE u.id = ?
  `),
  listFlairs: db.prepare(`
    SELECT u.id, u.flair, a.tier FROM users u
    JOIN user_achievements a ON a.user_id = u.id AND a.key = u.flair
    WHERE u.flair IS NOT NULL AND u.deactivated_at IS NULL
  `),
  awardAchievement: db.prepare(`
    INSERT INTO user_achievements (user_id, key, tier, earned_at, game_id, puzzle_id)
    VALUES (@userId, @key, @tier, COALESCE(@at, datetime('now')), @gameId, @puzzleId)
    ON CONFLICT (user_id, key) DO UPDATE SET
      tier = excluded.tier, earned_at = excluded.earned_at,
      game_id = excluded.game_id, puzzle_id = excluded.puzzle_id
    WHERE excluded.tier > user_achievements.tier
  `),
  // Rarity (src/achievements/rarity.js), over the players it is measured
  // against: active, not LorFish (`?`), with a finished game (they hold Games
  // Played). How many there are; how many of them hold each achievement at
  // each tier; and how many hold one achievement at a tier or above.
  rarityPlayers: db.prepare(`
    SELECT COUNT(*) AS n FROM user_achievements a JOIN users u ON u.id = a.user_id
     WHERE a.key = 'games_played' AND u.deactivated_at IS NULL AND u.id <> ?
  `),
  rarityHolders: db.prepare(`
    SELECT a.key, a.tier, COUNT(*) AS n
      FROM user_achievements a
      JOIN user_achievements p ON p.user_id = a.user_id AND p.key = 'games_played'
      JOIN users u ON u.id = a.user_id
     WHERE u.deactivated_at IS NULL AND u.id <> ?
     GROUP BY a.key, a.tier
  `),
  rarityHoldersOf: db.prepare(`
    SELECT COUNT(*) AS n
      FROM user_achievements a
      JOIN user_achievements p ON p.user_id = a.user_id AND p.key = 'games_played'
      JOIN users u ON u.id = a.user_id
     WHERE a.key = @key AND a.tier >= @tier AND u.deactivated_at IS NULL AND u.id <> @ai
  `),
  listAchievements: db.prepare(
    "SELECT key, tier, earned_at, game_id, puzzle_id FROM user_achievements WHERE user_id = ? ORDER BY earned_at DESC, key"
  ),
  countAchievements: db.prepare(
    "SELECT COUNT(*) AS n FROM user_achievements WHERE user_id = ?"
  ),
  // Aggregate record over finished games, from one user's point of view.
  achievementGameStats: db.prepare(`
    SELECT COUNT(*) AS finished,
           COALESCE(SUM(win), 0) AS wins,
           COALESCE(SUM(win AND termination = 'checkmate'), 0) AS checkmates,
           COALESCE(SUM(win AND white), 0) AS wins_white,
           COALESCE(SUM(win AND NOT white), 0) AS wins_black
    FROM (
      SELECT g.termination,
             (g.white_id = @me) AS white,
             ((g.result = '1-0' AND g.white_id = @me) OR (g.result = '0-1' AND g.black_id = @me)) AS win
      FROM games g
      WHERE (g.white_id = @me OR g.black_id = @me) AND g.status = 'finished'
    )
  `),
  // PvP wins per time control (initial_ms), for the format badges.
  achievementWinsByClock: db.prepare(`
    SELECT initial_ms, increment_ms, COUNT(*) AS n FROM games
    WHERE mode = 'pvp' AND status = 'finished'
      AND ((result = '1-0' AND white_id = @me) OR (result = '0-1' AND black_id = @me))
    GROUP BY initial_ms, increment_ms
  `),
  // Wins per variant, for the variant badges. Every mode counts; AI games are
  // always standard, so the other variants are PvP wins anyway.
  // A four-player win is a seat on the winning team: Red or Yellow for 1-0;
  // in free-for-all, a seat placed first (shared or not).
  achievementWinsByVariant: db.prepare(`
    SELECT variant, COUNT(*) AS n FROM (
      SELECT variant FROM games
      WHERE status = 'finished'
        AND ((result = '1-0' AND white_id = @me) OR (result = '0-1' AND black_id = @me))
      UNION ALL
      SELECT g.variant FROM games g JOIN game_seats s ON s.game_id = g.id
      WHERE g.status = 'finished' AND s.user_id = @me
        AND ((g.result = '1-0' AND s.color IN ('r', 'y')) OR (g.result = '0-1' AND s.color IN ('b', 'g'))
             OR s.place = 1)
    )
    GROUP BY variant
  `),
  achievementMoveStats: db.prepare(`
    SELECT COUNT(*) AS moves,
           COALESCE(SUM(san LIKE 'O-O-O%'), 0) AS long_castles,
           COALESCE(SUM(san LIKE 'O-O%' AND san NOT LIKE 'O-O-O%'), 0) AS short_castles
    FROM moves WHERE by_user = ?
  `),
  achievementRecentResults: db.prepare(`
    SELECT result FROM games
    WHERE (white_id = ? OR black_id = ?) AND status = 'finished'
    ORDER BY id DESC LIMIT 10
  `),
  // A solve with a hint is no first-try solve: it ends the run.
  achievementRecentAttempts: db.prepare(
    "SELECT solved = 1 AND hints = 0 AS solved FROM puzzle_attempts WHERE user_id = ? ORDER BY id DESC LIMIT 60"
  ),
  // The stored tally, not COUNT(*): messages are swept after a while, the
  // count is for ever.
  achievementChatCount: db.prepare("SELECT chat_count AS n FROM users WHERE id = ?"),
  achievementUser: db.prepare(
    "SELECT id, username, rating, puzzle_rating, daily_streak, daily_last_date, created_at FROM users WHERE id = ?"
  ),
  listFinishedGameIds: db.prepare(
    "SELECT id FROM games WHERE status = 'finished' ORDER BY id"
  ),
  listHumanUserIds: db.prepare(
    "SELECT id FROM users WHERE password_hash IS NOT NULL ORDER BY id"
  ),
};
