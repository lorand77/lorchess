-- LorChess database schema. Idempotent (IF NOT EXISTS) — safe to run on every
-- boot. Written to port cleanly to Postgres later (no SQLite-only types).

CREATE TABLE IF NOT EXISTS users (
  id            INTEGER PRIMARY KEY AUTOINCREMENT,
  username      TEXT    NOT NULL UNIQUE,
  password_hash TEXT,                       -- NULL for the reserved AI account
  rating        INTEGER NOT NULL DEFAULT 1200,
  created_at    TEXT    NOT NULL DEFAULT (datetime('now')),
  -- Set by `npm run user:deactivate`: no login, no leaderboard, no friends
  -- list, no profile. NULL = active. The row stays so game history keeps its
  -- names and reactivating restores everything.
  deactivated_at TEXT
);

-- Every game, AI or PvP, with its full move record in `moves`.
CREATE TABLE IF NOT EXISTS games (
  id          INTEGER PRIMARY KEY AUTOINCREMENT,
  white_id    INTEGER REFERENCES users(id),
  black_id    INTEGER REFERENCES users(id),
  mode        TEXT    NOT NULL CHECK (mode IN ('ai', 'pvp')),
  ai_color    TEXT    CHECK (ai_color IN ('w', 'b')),
  ai_depth    INTEGER,
  -- The LorFish level ('beginner' ... 'advanced', see src/shared/aiLevels.js).
  -- ai_depth is the depth that level searches. NULL on PvP games, and on AI
  -- games from before levels whose depth matched none.
  ai_level    TEXT,
  -- How fast LorFish moves in a team game's seats, 'normal' or 'quick'
  -- (BOT_PACES in aiLevels.js); NULL where it holds none, or from before
  -- paces, which is the normal pace.
  bot_pace    TEXT,
  status      TEXT    NOT NULL DEFAULT 'active'
                      CHECK (status IN ('active', 'finished', 'aborted')),
  result      TEXT,                         -- '1-0' | '0-1' | '1/2-1/2' | NULL
  termination TEXT,                         -- 'checkmate' | 'resign' | ...
  start_fen   TEXT,
  current_fen TEXT,
  turn        TEXT    NOT NULL DEFAULT 'w' CHECK (turn IN ('w', 'b')),
  -- Per-game time control, resolved from shared/timeControls.js at creation.
  -- NULL on 'ai' games, which are untimed.
  initial_ms   INTEGER,
  increment_ms INTEGER,
  -- Whether the result moves Elo. AI games are always unrated.
  rated        INTEGER NOT NULL DEFAULT 1,
  -- 'standard' or a variant key (see src/shared/variants.js). Chess960 only
  -- changes the start position, which is in start_fen; Atomic and Pawn Wars
  -- change the rules the engine plays by (Chess.setVariant).
  variant      TEXT NOT NULL DEFAULT 'standard',
  -- Remaining time per side, written on every move. This is what lets a game
  -- survive a server restart: the position comes from `moves`, the clocks from
  -- here. NULL means "never recorded", i.e. fall back to initial_ms.
  clock_w_ms   INTEGER,
  clock_b_ms   INTEGER,
  -- 1 once both players have joined and the clock has run (see socket.js).
  clock_started INTEGER NOT NULL DEFAULT 0,
  -- Bughouse: the match this board belongs to, and which board it is (see
  -- `matches` below). NULL on every other game. Its index is made in
  -- db/index.js, after an older database has had the column added.
  match_id    INTEGER REFERENCES matches(id),
  board       INTEGER CHECK (board IN (0, 1)),
  created_at  TEXT    NOT NULL DEFAULT (datetime('now')),
  finished_at TEXT
);

-- A Bughouse match: two boards played at once by two teams of two. Each board
-- is an ordinary games row (variant 'bughouse', its own players, moves and
-- clocks) pointing here by games.match_id, with games.board 0 or 1. Team A
-- plays White on board 0 and Black on board 1; team B the other two seats, so
-- partners always play opposite colours (src/shared/bughouse.js). The two
-- boards' moves interleave in moves.id order, which is how both are replayed.
-- Always casual: the boards are unrated.
CREATE TABLE IF NOT EXISTS matches (
  id          INTEGER PRIMARY KEY AUTOINCREMENT,
  kind        TEXT    NOT NULL DEFAULT 'bughouse' CHECK (kind IN ('bughouse')),
  status      TEXT    NOT NULL DEFAULT 'active'
                      CHECK (status IN ('active', 'finished', 'aborted')),
  result      TEXT    CHECK (result IN ('A', 'B', 'draw')),
  termination TEXT,                         -- how the deciding board ended
  decided_on  INTEGER CHECK (decided_on IN (0, 1)),   -- that board
  created_at  TEXT    NOT NULL DEFAULT (datetime('now')),
  finished_at TEXT
);

-- Four-player chess: who sits in each of a game's four seats, and the time
-- each has left (written on every move, as clock_w_ms / clock_b_ms are for two
-- players). The games row has no white or black for it (white_id and black_id
-- are NULL); its `turn` is the team to move, 'w' for Red and Yellow and 'b'
-- for Blue and Green, as its result is the team's ('1-0' for Red and Yellow).
-- The colour to move is in current_fen. Always casual.
-- Free-for-all (variant 'fourplayer_ffa') keeps no teams: its `result` is the
-- colours by place ('b,r=y,g', fourPlayer.js result()), and each seat says
-- how its player went out, as it happens (a player out is free to play again
-- while the others play on), and its points and place once the game is over.
CREATE TABLE IF NOT EXISTS game_seats (
  game_id    INTEGER NOT NULL REFERENCES games(id),
  color      TEXT    NOT NULL CHECK (color IN ('r', 'b', 'y', 'g')),
  user_id    INTEGER NOT NULL REFERENCES users(id),
  clock_ms   INTEGER,                       -- NULL: never recorded, initial_ms
  eliminated TEXT,                          -- free-for-all: how they went out, NULL while in
  points     INTEGER,                       -- free-for-all, once over
  place      INTEGER,                       -- free-for-all, once over: 1 is first, shared when level
  PRIMARY KEY (game_id, color)
);

CREATE INDEX IF NOT EXISTS idx_game_seats_user ON game_seats (user_id);

CREATE TABLE IF NOT EXISTS moves (
  id         INTEGER PRIMARY KEY AUTOINCREMENT,
  game_id    INTEGER NOT NULL REFERENCES games(id),
  ply        INTEGER NOT NULL,
  san        TEXT    NOT NULL,
  uci        TEXT    NOT NULL,
  fen_after  TEXT    NOT NULL,
  by_user    INTEGER REFERENCES users(id),  -- NULL = AI move
  created_at TEXT    NOT NULL DEFAULT (datetime('now')),
  UNIQUE (game_id, ply)
);

CREATE INDEX IF NOT EXISTS idx_moves_game_ply ON moves (game_id, ply);

-- Friendships. One row per pair: requester -> addressee, 'pending' until the
-- addressee accepts. Application code checks both directions before inserting
-- so a pair never has two rows.
CREATE TABLE IF NOT EXISTS friendships (
  id           INTEGER PRIMARY KEY AUTOINCREMENT,
  requester_id INTEGER NOT NULL REFERENCES users(id),
  addressee_id INTEGER NOT NULL REFERENCES users(id),
  status       TEXT    NOT NULL DEFAULT 'pending'
                       CHECK (status IN ('pending', 'accepted')),
  created_at   TEXT    NOT NULL DEFAULT (datetime('now')),
  responded_at TEXT,
  UNIQUE (requester_id, addressee_id),
  CHECK (requester_id <> addressee_id)
);

CREATE INDEX IF NOT EXISTS idx_friendships_addressee ON friendships (addressee_id);

-- In-game chat. Persisted so a reload (or a rematch lobby after the room is
-- gone) still shows the conversation. role is the sender's seat at send time.
CREATE TABLE IF NOT EXISTS chat_messages (
  id         INTEGER PRIMARY KEY AUTOINCREMENT,
  game_id    INTEGER NOT NULL REFERENCES games(id),
  user_id    INTEGER NOT NULL REFERENCES users(id),
  role       TEXT    NOT NULL CHECK (role IN ('w', 'b', 's')),  -- white | black | spectator
  body       TEXT    NOT NULL,
  created_at TEXT    NOT NULL DEFAULT (datetime('now'))
);

CREATE INDEX IF NOT EXISTS idx_chat_game ON chat_messages (game_id, id);

-- Per-user uploaded images for the customization panel: 'bg' (page
-- background) or a piece slot like 'wK' / 'bP'. One row per slot; re-uploading
-- replaces it. Colour preferences live in users.prefs (JSON, see db/index.js).
CREATE TABLE IF NOT EXISTS user_assets (
  user_id    INTEGER NOT NULL REFERENCES users(id),
  kind       TEXT    NOT NULL,
  mime       TEXT    NOT NULL,
  data       BLOB    NOT NULL,
  updated_at TEXT    NOT NULL,
  PRIMARY KEY (user_id, kind)
);

-- Tactics puzzles imported from the Lichess puzzle database (CC0) by
-- src/db/importPuzzles.js. `moves` is the Lichess convention: UCI, space
-- separated, the FIRST move is the opponent's move that sets up the puzzle and
-- the rest alternate player / opponent.
CREATE TABLE IF NOT EXISTS puzzles (
  id               TEXT    PRIMARY KEY,   -- Lichess PuzzleId
  fen              TEXT    NOT NULL,      -- position BEFORE the setup move
  moves            TEXT    NOT NULL,
  rating           INTEGER NOT NULL,
  rating_deviation INTEGER,
  popularity       INTEGER,
  nb_plays         INTEGER,
  themes           TEXT,                  -- space separated
  game_url         TEXT,
  opening_tags     TEXT
);
CREATE INDEX IF NOT EXISTS idx_puzzles_rating ON puzzles (rating);

-- One row per user per puzzle: the first attempt, which is the rating-affecting
-- one unless the puzzle is a daily. Retries are allowed but never recorded again.
CREATE TABLE IF NOT EXISTS puzzle_attempts (
  id            INTEGER PRIMARY KEY AUTOINCREMENT,
  user_id       INTEGER NOT NULL REFERENCES users(id),
  puzzle_id     TEXT    NOT NULL REFERENCES puzzles(id),
  solved        INTEGER NOT NULL,         -- 1 solved, 0 failed / gave up
  rating_before INTEGER NOT NULL,
  rating_after  INTEGER NOT NULL,         -- = rating_before when unrated
  rated         INTEGER NOT NULL DEFAULT 1, -- 0: a daily puzzle, rating untouched
  misses        INTEGER NOT NULL DEFAULT 0, -- wrong moves first (daily puzzles allow some)
  hints         INTEGER NOT NULL DEFAULT 0, -- 0 none, 1 the piece shown, 2 its square too
  created_at    TEXT    NOT NULL DEFAULT (datetime('now')),
  UNIQUE (user_id, puzzle_id)
);

-- Wrong moves on a daily puzzle whose first attempt is still going: a daily
-- allows a few before it counts as failed, and the count lives here so that a
-- reload cannot hand out fresh tries. The row goes when the attempt is
-- recorded, which keeps the final count in puzzle_attempts.misses.
CREATE TABLE IF NOT EXISTS puzzle_misses (
  user_id   INTEGER NOT NULL REFERENCES users(id),
  puzzle_id TEXT    NOT NULL REFERENCES puzzles(id),
  misses    INTEGER NOT NULL,
  PRIMARY KEY (user_id, puzzle_id)
);

-- Puzzles a member skipped: let go of without an attempt, so no rating change.
-- Only here to count skips per UTC day against the daily allowance.
CREATE TABLE IF NOT EXISTS puzzle_skips (
  id         INTEGER PRIMARY KEY AUTOINCREMENT,
  user_id    INTEGER NOT NULL REFERENCES users(id),
  puzzle_id  TEXT    NOT NULL REFERENCES puzzles(id),
  created_at TEXT    NOT NULL DEFAULT (datetime('now'))
);
CREATE INDEX IF NOT EXISTS idx_puzzle_skips_user ON puzzle_skips (user_id, created_at);

-- Hints (a member perk, src/puzzles/service.js): one per user and puzzle, for
-- the move (`move`, the index among the solver's own moves) the solver was on
-- when they asked; `step` 1 showed the piece to move, 2 its square as well.
-- Kept after the attempt, like skips, so they count against the day's
-- allowance; the step is copied to puzzle_attempts.hints when it is recorded.
CREATE TABLE IF NOT EXISTS puzzle_hints (
  user_id    INTEGER NOT NULL REFERENCES users(id),
  puzzle_id  TEXT    NOT NULL REFERENCES puzzles(id),
  move       INTEGER NOT NULL,
  step       INTEGER NOT NULL,
  created_at TEXT    NOT NULL DEFAULT (datetime('now')),
  PRIMARY KEY (user_id, puzzle_id)
);
CREATE INDEX IF NOT EXISTS idx_puzzle_hints_user ON puzzle_hints (user_id, created_at);

-- Days a streak freeze covered (src/puzzles/service.js): a missed daily puzzle
-- that did not break the streak. `source` is which freeze it took: the
-- month's allowance ('month', counted per calendar month of `date`) or one
-- earned by the streak ('earned', users.streak_freezes).
CREATE TABLE IF NOT EXISTS streak_freeze_days (
  user_id INTEGER NOT NULL REFERENCES users(id),
  date    TEXT    NOT NULL,                -- UTC 'YYYY-MM-DD'
  source  TEXT    NOT NULL CHECK (source IN ('month', 'earned')),
  PRIMARY KEY (user_id, date)
);

-- The puzzle of the day, one row per UTC date, chosen on first request.
-- A puzzle that has ever been a daily is unrated everywhere (see
-- src/puzzles/service.js), hence the lookup by puzzle.
CREATE TABLE IF NOT EXISTS daily_puzzles (
  date      TEXT PRIMARY KEY,             -- 'YYYY-MM-DD' (UTC)
  puzzle_id TEXT NOT NULL REFERENCES puzzles(id)
);
CREATE INDEX IF NOT EXISTS idx_daily_puzzles_puzzle ON daily_puzzles (puzzle_id);

-- Achievements. One row per user per achievement; tiered achievements keep
-- only the highest tier reached (earned_at is when that tier was reached).
-- game_id / puzzle_id point at whatever earned it, so a stats page can link to it.
CREATE TABLE IF NOT EXISTS user_achievements (
  user_id    INTEGER NOT NULL REFERENCES users(id),
  key        TEXT    NOT NULL,
  tier       INTEGER NOT NULL DEFAULT 1,
  earned_at  TEXT    NOT NULL DEFAULT (datetime('now')),
  game_id    INTEGER REFERENCES games(id),
  puzzle_id  TEXT    REFERENCES puzzles(id),
  PRIMARY KEY (user_id, key)
);
-- How many players hold an achievement (src/achievements/rarity.js).
CREATE INDEX IF NOT EXISTS idx_user_achievements_key ON user_achievements (key, tier);

-- Seasonal challenges judged one game at a time (src/achievements/seasonal.js):
-- each game that met one, so its tier can count how many did this season.
-- Keyed by the game, so evaluating a game again counts it once; `at` is when
-- the game ended, which says which season it counted in.
CREATE TABLE IF NOT EXISTS season_hits (
  user_id  INTEGER NOT NULL REFERENCES users(id),
  key      TEXT    NOT NULL,
  game_id  INTEGER NOT NULL REFERENCES games(id),
  at       TEXT    NOT NULL,
  PRIMARY KEY (user_id, key, game_id)
);
CREATE INDEX IF NOT EXISTS idx_season_hits_at ON season_hits (user_id, key, at);

-- Every rated-game rating change, so "what was my rating before this game" and
-- "how did my rating move today" have an answer. Written alongside the Elo
-- update; achievements read it. `variant` is the rating it moved (each rated
-- variant has its own, see user_ratings), and counting a user's rows in one
-- variant says how many rated games that rating has seen.
CREATE TABLE IF NOT EXISTS rating_history (
  id            INTEGER PRIMARY KEY AUTOINCREMENT,
  user_id       INTEGER NOT NULL REFERENCES users(id),
  game_id       INTEGER REFERENCES games(id),
  variant       TEXT    NOT NULL DEFAULT 'standard',
  rating_before INTEGER NOT NULL,
  rating_after  INTEGER NOT NULL,
  created_at    TEXT    NOT NULL DEFAULT (datetime('now'))
);
CREATE INDEX IF NOT EXISTS idx_rating_history_user ON rating_history (user_id, id);

-- One-off data migrations that have run (src/db/index.js), so each runs once.
CREATE TABLE IF NOT EXISTS migrations (
  name   TEXT PRIMARY KEY,
  ran_at TEXT NOT NULL DEFAULT (datetime('now'))
);

-- A player's rating in each rated variant but Standard, whose rating is
-- users.rating (src/game/ratings.js). No row: never played that variant
-- rated, so the starting 1200.
CREATE TABLE IF NOT EXISTS user_ratings (
  user_id INTEGER NOT NULL REFERENCES users(id),
  variant TEXT    NOT NULL,
  rating  INTEGER NOT NULL,
  PRIMARY KEY (user_id, variant)
);

-- Games a user has starred, to find them again: theirs or anyone's, once the
-- game is over. Private to that user; nothing else reads them.
CREATE TABLE IF NOT EXISTS game_stars (
  user_id    INTEGER NOT NULL REFERENCES users(id),
  game_id    INTEGER NOT NULL REFERENCES games(id),
  starred_at TEXT    NOT NULL DEFAULT (datetime('now')),
  PRIMARY KEY (user_id, game_id)
);
CREATE INDEX IF NOT EXISTS idx_game_stars_game ON game_stars (game_id);

-- Membership promo codes. A code is available while redeemed_by IS NULL, and
-- claiming it is a single conditional UPDATE — so two people submitting the same
-- code at the same instant can never both win it. Generated by
-- `npm run promo:new` (src/db/promoCodes.js); none are seeded automatically.
CREATE TABLE IF NOT EXISTS promo_codes (
  code        TEXT PRIMARY KEY,
  redeemed_by INTEGER REFERENCES users(id),
  redeemed_at TEXT,
  created_at  TEXT NOT NULL DEFAULT (datetime('now'))
);

-- Links sent by email (src/account/): 'confirm' an address (`email`, which
-- becomes users.email when the link is opened) or 'reset' the password (sent
-- to `email`, which must still be the account's then). Only a SHA-256 of the
-- link's token is kept, so a copy of the database opens nothing. A link works
-- once, before expires_at, and while spent_at is NULL; spent rows stay a day
-- or two, as the count the sending limits read.
CREATE TABLE IF NOT EXISTS email_tokens (
  token_hash TEXT    PRIMARY KEY,
  user_id    INTEGER NOT NULL REFERENCES users(id),
  kind       TEXT    NOT NULL CHECK (kind IN ('confirm', 'reset')),
  email      TEXT    NOT NULL,
  created_at TEXT    NOT NULL DEFAULT (datetime('now')),
  expires_at TEXT    NOT NULL,
  spent_at   TEXT
);
CREATE INDEX IF NOT EXISTS idx_email_tokens_user ON email_tokens (user_id, kind);
CREATE INDEX IF NOT EXISTS idx_email_tokens_created ON email_tokens (created_at);
