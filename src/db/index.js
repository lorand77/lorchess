"use strict";

const fs = require("fs");
const path = require("path");
const Database = require("better-sqlite3");
const config = require("../config");
const log = require("../log");
const { aiLevelForDepth } = require("../shared/aiLevels");
const { splitRatings } = require("./splitRatings");
const { restoreStreaks } = require("./restoreStreaks");

// Ensure the data/ directory exists before opening the file.
fs.mkdirSync(path.dirname(config.DB_PATH), { recursive: true });

const db = new Database(config.DB_PATH);

// WAL persists with the file (better concurrent reads); foreign_keys is a
// per-connection pragma, so it must be set on every open.
db.pragma("journal_mode = WAL");
db.pragma("foreign_keys = ON");

// Apply the (idempotent) schema.
db.exec(fs.readFileSync(path.join(__dirname, "schema.sql"), "utf8"));

// Names that differ only in case are one name. Registration checks this too,
// but only an index closes the race between two simultaneous registrations. An
// older database may already hold such pairs; then the index cannot be built,
// registration's own check still stands, and the log says so.
try {
  db.exec(
    "CREATE UNIQUE INDEX IF NOT EXISTS idx_users_username_nocase ON users (username COLLATE NOCASE)"
  );
} catch (err) {
  const dupes = db
    .prepare("SELECT username FROM users GROUP BY username COLLATE NOCASE HAVING COUNT(*) > 1")
    .all()
    .map((r) => r.username);
  // The index is skipped until one name of each pair is renamed.
  log.warn("db.case_duplicates", { names: dupes.join(",") });
}

// --- migrations ---
// schema.sql only ever CREATEs, which is idempotent; adding a column to a table
// that already exists needs ALTER, which is not. Apply those here instead, so a
// database created before a column existed picks it up on the next boot.
// Returns true when it actually added the column, so a caller can run a
// one-time backfill alongside it.
function addColumnIfMissing(table, column, definition) {
  const cols = db.prepare(`PRAGMA table_info(${table})`).all();
  if (cols.some((c) => c.name === column)) return false;
  db.exec(`ALTER TABLE ${table} ADD COLUMN ${column} ${definition}`);
  log.info("db.migrated", { added: `${table}.${column}` });
  return true;
}
addColumnIfMissing("games", "initial_ms", "INTEGER");
addColumnIfMissing("games", "increment_ms", "INTEGER");
addColumnIfMissing("games", "rated", "INTEGER NOT NULL DEFAULT 1");
// Remaining clock per side, so an in-progress game survives a restart.
addColumnIfMissing("games", "clock_w_ms", "INTEGER");
addColumnIfMissing("games", "clock_b_ms", "INTEGER");
// Lifetime count of chat messages sent. Kept on the user because old messages
// are swept (see src/db/retention.js) and the "Chatty" achievement must not go
// backwards when they are — only the tally needs to be permanent, not the text.
if (addColumnIfMissing("users", "chat_count", "INTEGER NOT NULL DEFAULT 0")) {
  db.exec(
    "UPDATE users SET chat_count = (SELECT COUNT(*) FROM chat_messages WHERE user_id = users.id)"
  );
  log.info("db.migrated", { backfilled: "users.chat_count" });
}
// When the user became a member, or NULL if they never redeemed a code.
addColumnIfMissing("users", "member_since", "TEXT");
// The achievement whose icon the user shows after their name (its key), or
// NULL for none (src/achievements/flair.js).
addColumnIfMissing("users", "flair", "TEXT");
// Chess variants. Only the starting position differs, so existing games are
// correctly labelled 'standard' by the default.
addColumnIfMissing("games", "variant", "TEXT NOT NULL DEFAULT 'standard'");
addColumnIfMissing("games", "clock_started", "INTEGER NOT NULL DEFAULT 0");
// Look & feel preferences (board colours, background colour) as a JSON blob.
addColumnIfMissing("users", "prefs", "TEXT");
// Puzzle Elo (separate from the game rating) and the daily-puzzle streak.
addColumnIfMissing("users", "puzzle_rating", `INTEGER NOT NULL DEFAULT ${config.PUZZLE_START_RATING}`);
addColumnIfMissing("users", "daily_streak", "INTEGER NOT NULL DEFAULT 0");
addColumnIfMissing("users", "daily_last_date", "TEXT");
// Streak freezes earned by the streak and not yet used (no limit), and the
// day the current streak began (NULL: before this column; see
// src/puzzles/service.js).
addColumnIfMissing("users", "streak_freezes", "INTEGER NOT NULL DEFAULT 0");
addColumnIfMissing("users", "daily_streak_since", "TEXT");
// Wrong moves made before a puzzle was finished (daily puzzles allow some).
addColumnIfMissing("puzzle_attempts", "misses", "INTEGER NOT NULL DEFAULT 0");
// The rated puzzle /api/puzzles/next last handed out. It stays the user's
// puzzle until it has an attempt, so leaving the page is not a free skip.
addColumnIfMissing("users", "puzzle_current", "TEXT");
// 0 on a first attempt at a daily puzzle: recorded (done, streak, badges) but
// unrated. Older rows were all rated.
addColumnIfMissing("puzzle_attempts", "rated", "INTEGER NOT NULL DEFAULT 1");
// The hint used before the attempt (0 none, 1 the piece, 2 its square too).
addColumnIfMissing("puzzle_attempts", "hints", "INTEGER NOT NULL DEFAULT 0");
// Time the mover spent on a PvP move, in ms (NULL for AI games and for moves
// recorded before this column existed). Achievements read it.
addColumnIfMissing("moves", "think_ms", "INTEGER");
// 1 when the move was queued as a premove (see the Clairvoyant achievement).
addColumnIfMissing("moves", "premove", "INTEGER NOT NULL DEFAULT 0");
// When the account was deactivated (src/db/deactivate.js); NULL = active.
addColumnIfMissing("users", "deactivated_at", "TEXT");
// The player's confirmed email, only for resetting the password; NULL = none
// (src/account/). Never shown to anyone else, never logged.
addColumnIfMissing("users", "email", "TEXT");
// Bughouse: a board belongs to a match (see `matches` in schema.sql). The index
// is made here, not in schema.sql, because there it would run before an older
// database had the column.
addColumnIfMissing("games", "match_id", "INTEGER REFERENCES matches(id)");
addColumnIfMissing("games", "board", "INTEGER CHECK (board IN (0, 1))");
db.exec("CREATE INDEX IF NOT EXISTS idx_games_match ON games (match_id)");

// The LorFish level an AI game was played at (src/shared/aiLevels.js). Older
// games stored only a depth; give them the level that depth stood for, so the
// strength achievements keep counting them. A depth no level matches stays NULL.
if (addColumnIfMissing("games", "ai_level", "TEXT")) {
  const setLevel = db.prepare("UPDATE games SET ai_level = ? WHERE mode = 'ai' AND ai_depth = ?");
  for (const { ai_depth } of db.prepare("SELECT DISTINCT ai_depth FROM games WHERE mode = 'ai'").all()) {
    const level = aiLevelForDepth(ai_depth);
    if (level) setLevel.run(level, ai_depth);
  }
  log.info("db.migrated", { backfilled: "games.ai_level" });
}

// LorFish's pace in a team game's seats (src/shared/aiLevels.js BOT_PACES);
// NULL, as on older games, is the normal pace.
addColumnIfMissing("games", "bot_pace", "TEXT");

// Four-player free-for-all: how a seat's player went out, and its points and
// place once the game is over (schema.sql, game_seats).
addColumnIfMissing("game_seats", "eliminated", "TEXT");
addColumnIfMissing("game_seats", "points", "INTEGER");
addColumnIfMissing("game_seats", "place", "INTEGER");

// A rating per rated variant (src/game/ratings.js). A database from before
// had one rating for them all: rebuild every rating from the history, once,
// in the same transaction as the column, so a failure leaves both for the
// next boot to try again. The first version of the rebuild started every
// Standard rating at 1200, losing rated games older than the history; a
// database it ran on (it left rating_history_mixed) is rebuilt again, with
// them. The `migrations` row says it is done.
db.transaction(() => {
  const added = addColumnIfMissing("rating_history", "variant", "TEXT NOT NULL DEFAULT 'standard'");
  const firstRun = db.prepare(
    "SELECT 1 FROM sqlite_master WHERE type = 'table' AND name = 'rating_history_mixed'"
  ).get();
  if (!added && !firstRun) return;
  if (db.prepare("SELECT 1 FROM migrations WHERE name = 'ratings-per-variant'").get()) return;
  const n = splitRatings(db, { k: config.ELO_K });
  db.prepare("INSERT INTO migrations (name) VALUES ('ratings-per-variant')").run();
  log.info("db.migrated", { rebuilt: "ratings", ...n });
})();

// Daily streaks broken just before streak freezes came in, that a freeze
// would have kept (src/db/restoreStreaks.js). Once.
db.transaction(() => {
  if (db.prepare("SELECT 1 FROM migrations WHERE name = 'restore-streaks'").get()) return;
  const restored = restoreStreaks(db, new Date().toISOString().slice(0, 10));
  db.prepare("INSERT INTO migrations (name) VALUES ('restore-streaks')").run();
  if (restored) log.info("db.migrated", { restored: "streaks", players: restored });
})();

// The puzzle rating used to start at 1500. Move anyone who never attempted a
// puzzle to the current starting value; the column default on an existing
// database can't be altered, so createUser also sets it explicitly.
db.prepare(`
  UPDATE users SET puzzle_rating = ?
  WHERE puzzle_rating = 1500
    AND id NOT IN (SELECT user_id FROM puzzle_attempts)
`).run(config.PUZZLE_START_RATING);

// Seed the reserved AI account. password_hash NULL means it can never log in;
// it exists only to own the AI side of games via a real FK (uniform queries).
db.prepare(
  "INSERT OR IGNORE INTO users (username, password_hash) VALUES (?, NULL)"
).run(config.AI_USERNAME);

module.exports = db;
