"use strict";

// Puzzle logic, kept free of HTTP so it's easy to test:
//   - picking a puzzle near a user's rating (never one they've attempted),
//     and holding it until they finish it — or, for members, skip it
//   - the shared puzzle of the day (same for everyone, chosen once per UTC day),
//     which is unrated — then and for good, and kept out of the rated stream
//   - verifying a player's moves against the stored solution, and the few
//     wrong moves a daily puzzle allows before it counts as failed
//   - the puzzle Elo update and the daily streak, which only a solve extends
//     and a streak freeze can carry over a missed day
//   - hints, for members: the piece to move, then its square, on one move of
//     a puzzle, which cut what solving it earns

const db = require("../db/index");
const queries = require("../db/queries");
const { Chess } = require("../shared/chess");
const { parseUci } = require("../shared/uci");

const DAILY_MIN = 1200;
const DAILY_MAX = 2000;
// New solvers move fast; the K factor settles once the rating has some history.
const K_NEW = 40;
const K_SETTLED = 20;
const SETTLED_AFTER = 30;
// Wrong moves a daily puzzle allows in all: the fifth ends the attempt.
const DAILY_TRIES = 5;
// Successive search windows around the user's rating when picking a puzzle.
const WINDOWS = [100, 200, 400, 800, 4000];

// ---- move helpers ----

// An exact match against legalMoves(), not Chess.findMove, which would also
// take castling spelled by the rook's square.
function findMove(chess, uci) {
  const p = parseUci(uci);
  if (!p) return null;
  const { from, to, promo } = p;
  return (
    chess.legalMoves().find(
      (m) => m.from === from && m.to === to && (promo ? m.promo === promo : !m.promo)
    ) || null
  );
}

function applyUci(chess, uci) {
  const m = findMove(chess, uci);
  if (!m) throw new Error("Illegal move in puzzle data: " + uci);
  chess.makeMove(m);
  return m;
}

// Position after the setup move, plus the solution the player must find.
function setup(puzzle) {
  const chess = new Chess();
  chess.loadFen(puzzle.fen);
  const all = puzzle.moves.trim().split(/\s+/);
  applyUci(chess, all[0]);
  return { chess, firstMove: all[0], solution: all.slice(1), playerColor: chess.turn };
}

const themesOf = (puzzle) => (puzzle.themes || "").split(" ").filter(Boolean);

// The puzzle as sent to a client: never includes the solution. `setupFen` is
// the position AFTER the opponent's setup move — what the solver is looking at —
// so a preview can be drawn without replaying moves itself. The themes go along
// too: the page shows them up front, as a hint.
function publicView(puzzle) {
  const { chess, firstMove, playerColor } = setup(puzzle);
  return {
    id: puzzle.id, fen: puzzle.fen, firstMove, playerColor, setupFen: chess.fen(),
    themes: themesOf(puzzle),
  };
}

// What a client may see once the puzzle is over.
function revealView(puzzle) {
  return {
    solution: setup(puzzle).solution,
    puzzleRating: puzzle.rating,
    themes: themesOf(puzzle),
    gameUrl: puzzle.game_url || null,
  };
}

// Verify the player's moves so far. Returns
//   { status: "ok",     reply }        prefix correct, here's the opponent's answer
//   { status: "solved" }               the last move completed the puzzle
//   { status: "wrong" }                a move was off the solution (or illegal)
// A move that isn't the stored one but delivers checkmate counts as solved,
// matching Lichess.
function check(puzzle, playerMoves) {
  const { chess, solution } = setup(puzzle);
  const expected = solution.filter((_, i) => i % 2 === 0); // player's moves
  if (!Array.isArray(playerMoves)) return { status: "wrong" };
  if (playerMoves.length === 0) return { status: "ok", reply: null };

  for (let i = 0; i < playerMoves.length; i++) {
    const uci = playerMoves[i];
    if (i >= expected.length) return { status: "wrong" };
    if (uci !== expected[i]) {
      const m = findMove(chess, uci);
      if (!m) return { status: "wrong" };
      chess.makeMove(m);
      return chess.isCheckmate() ? { status: "solved" } : { status: "wrong" };
    }
    applyUci(chess, uci);
    const reply = solution[2 * i + 1];
    if (reply === undefined) return { status: "solved" };
    if (i === playerMoves.length - 1) return { status: "ok", reply };
    applyUci(chess, reply);
  }
  return { status: "ok", reply: null };
}

// ---- rating ----

function eloAfter(userRating, puzzleRating, solved, attemptsSoFar) {
  const k = attemptsSoFar < SETTLED_AFTER ? K_NEW : K_SETTLED;
  const expected = 1 / (1 + Math.pow(10, (puzzleRating - userRating) / 400));
  return Math.round(userRating + k * ((solved ? 1 : 0) - expected));
}

// Record the first attempt at a puzzle and, unless it is a daily puzzle, move
// the rating. Returns { rated, before, after, delta }; later attempts (retries)
// return null and change nothing. The wrong moves counted so far go with it.
function recordAttempt(userId, puzzle, solved) {
  if (queries.getAttempt.get(userId, puzzle.id)) return null;
  return db.transaction(() => {
    const user = queries.getPuzzleUser.get(userId);
    const rated = !isDaily(puzzle.id);
    const before = user.puzzle_rating;
    const hints = hintStep(userId, puzzle.id);
    let after = rated
      ? eloAfter(before, puzzle.rating, solved, queries.attemptStats.get(userId).rated)
      : before;
    // A hinted solve earns less (HINT_GAIN); a hinted failure costs as much as
    // any, so a hint never makes failing cheaper.
    if (solved && after > before) after = before + Math.round((after - before) * HINT_GAIN[hints]);
    const misses = missesOf(userId, puzzle.id);
    queries.insertAttempt.run(userId, puzzle.id, solved ? 1 : 0, before, after, rated ? 1 : 0, misses, hints);
    queries.deletePuzzleMisses.run(userId, puzzle.id);
    if (rated) queries.setPuzzleRating.run(after, userId);
    return { rated, before, after, delta: after - before, hints };
  })();
}

// ---- tries ----
// A daily puzzle gives DAILY_TRIES wrong moves before the attempt is over;
// each one is taken back and the player goes on from where they were. Only
// the first attempt has tries: a retry is unrecorded and ends at the first
// wrong move, and rated puzzles always do, since their rating is about getting
// it right first time. The server counts, so a reload cannot reset them.

function missesOf(userId, puzzleId) {
  const row = queries.getPuzzleMisses.get(userId, puzzleId);
  return row ? row.misses : 0;
}

// Tries left on this puzzle, or null when a wrong move simply ends it.
function triesLeft(userId, puzzleId) {
  if (!isDaily(puzzleId) || queries.getAttempt.get(userId, puzzleId)) return null;
  return DAILY_TRIES - missesOf(userId, puzzleId);
}

// Count a wrong move. Returns the tries left after it; at 0 the attempt is
// over and the caller records it as failed.
function miss(userId, puzzleId) {
  queries.addPuzzleMiss.run(userId, puzzleId);
  return Math.max(0, DAILY_TRIES - missesOf(userId, puzzleId));
}

// ---- picking ----

function randomInRange(lo, hi) {
  const { n } = queries.countPuzzlesInRange.get(lo, hi);
  if (!n) return null;
  return queries.puzzleInRangeAt.get(lo, hi, Math.floor(Math.random() * n));
}

// A puzzle near `rating` the user hasn't attempted, widening the window as
// needed. Falls back to a repeat (flagged) only when everything is used up.
// `avoid` is a puzzle id not to hand out (the one just skipped). Daily puzzles
// are never handed out: they are unrated, and their solutions are out there.
function pickForUser(userId, rating, avoid) {
  let fallback = null;
  for (const w of WINDOWS) {
    const lo = rating - w, hi = rating + w;
    if (!queries.countPuzzlesInRange.get(lo, hi).n) continue;
    for (let tries = 0; tries < 12; tries++) {
      const p = randomInRange(lo, hi);
      if (!p) break;
      if (p.id === avoid || isDaily(p.id)) continue;
      if (!queries.getAttempt.get(userId, p.id)) return { puzzle: p, repeat: false };
      fallback = fallback || p;
    }
  }
  return fallback ? { puzzle: fallback, repeat: true } : null;
}

// The rated stream. A puzzle handed out stays the user's puzzle until it has
// an attempt (solved, or failed by a wrong move or giving up): asking again — a
// reload, closing the tab and coming back, the lobby's preview card — returns
// the same one, so walking away is no longer a free skip. `resumed` says the
// puzzle was already handed out before. Repeats are unrated, so none is held.
// The hold is checked against puzzle_attempts rather than cleared on finish,
// so an attempt made any way at all (e.g. via the pinned /:id route) ends it.
// A held puzzle that has since been picked as a daily is unrated, so let go.
function nextForUser(userId, rating, avoid) {
  const row = queries.getCurrentPuzzle.get(userId);
  const held = row && row.puzzle_current ? queries.getPuzzle.get(row.puzzle_current) : null;
  if (held && isHeld(userId, held.id)) {
    return { puzzle: held, repeat: false, resumed: true };
  }
  // With nothing else left, the avoided puzzle beats no puzzle at all.
  const pick = pickForUser(userId, rating, avoid) || pickForUser(userId, rating);
  if (!pick) return null;
  queries.setCurrentPuzzle.run(pick.repeat ? null : pick.puzzle.id, userId);
  return { ...pick, resumed: false };
}

// ---- skipping (a member perk; the route checks membership) ----

const SKIPS_PER_DAY = 10;

function skipsLeft(userId, today = todayUtc()) {
  return Math.max(0, SKIPS_PER_DAY - queries.countPuzzleSkipsSince.get(userId, today).n);
}

// Whether `puzzleId` is the rated puzzle the user is currently held to.
function isHeld(userId, puzzleId) {
  const row = queries.getCurrentPuzzle.get(userId);
  return !!row && row.puzzle_current === puzzleId &&
    !queries.getAttempt.get(userId, puzzleId) && !isDaily(puzzleId);
}

// Let go of the held puzzle without an attempt — no rating change — using up
// one of today's skips, and hand out the next one. Only the held puzzle can be
// skipped: anything else was never holding the user back. Returns
//   { error: "not-held" | "limit" }  or  { next }  (next as from nextForUser)
function skip(userId, puzzleId, rating) {
  return db.transaction(() => {
    if (!isHeld(userId, puzzleId)) return { error: "not-held" };
    if (skipsLeft(userId) <= 0) return { error: "limit" };
    queries.insertPuzzleSkip.run(userId, puzzleId);
    queries.setCurrentPuzzle.run(null, userId);
    return { next: nextForUser(userId, rating, puzzleId) };
  })();
}

// ---- hints (a member perk; the route checks membership) ----
// A puzzle allows one hint, on the move the solver is on when they ask: the
// first step shows the piece to move, the second where it goes, unless the
// puzzle is a single move, where that would be the whole answer. Not on a
// daily puzzle (the shared challenge, which has its tries) nor once a puzzle
// has its attempt. HINTS_PER_DAY puzzles a UTC day; the second step on a
// puzzle comes free with the first. A solve earns HINT_GAIN[step] of its
// rating gain. The server checks the moves played so far and remembers the
// hint, so neither a reload nor a crafted request gets another.

const HINTS_PER_DAY = 10;
const HINT_GAIN = [1, 0.5, 0.25];

function hintsLeft(userId, today = todayUtc()) {
  return Math.max(0, HINTS_PER_DAY - queries.countPuzzleHintsSince.get(userId, today).n);
}

// The step taken on a puzzle: 0 none, 1 the piece, 2 its square too.
function hintStep(userId, puzzleId) {
  const row = queries.getPuzzleHint.get(userId, puzzleId);
  return row ? row.step : 0;
}

// How many of their own moves a puzzle asks of the solver.
const solverMoves = (puzzle) => Math.ceil(setup(puzzle).solution.length / 2);

// What a hint shows, from the stored solution: the square the piece leaves,
// and at step 2 the square it goes to.
function hintView(puzzle, move, step) {
  const p = parseUci(setup(puzzle).solution[2 * move]);
  return step >= 2 ? { move, step, from: p.from, to: p.to } : { move, step, from: p.from };
}

// The hint as it stands on a puzzle, for a page coming back to it (null if
// none was taken).
function hintShown(userId, puzzle) {
  const row = queries.getPuzzleHint.get(userId, puzzle.id);
  return row ? hintView(puzzle, row.move, row.step) : null;
}

// Take step `step` (1 or 2) of the hint, with the solver's moves so far.
// Returns { hint, left } or { error }:
//   "daily" | "done"   no hints on a daily puzzle or after the attempt
//   "off"              the moves are not on the solution
//   "used"             this puzzle's hint went on an earlier move
//   "first"            step 2 before step 1
//   "single"           step 2 on a one-move puzzle
//   "limit"            no hints left today
// Asking again for a step already taken shows it again and costs nothing.
function takeHint(userId, puzzle, moves, step) {
  return db.transaction(() => {
    if (isDaily(puzzle.id)) return { error: "daily" };
    if (queries.getAttempt.get(userId, puzzle.id)) return { error: "done" };
    if (check(puzzle, moves).status !== "ok" || moves.length >= solverMoves(puzzle)) return { error: "off" };
    const move = moves.length;
    const row = queries.getPuzzleHint.get(userId, puzzle.id);
    if (row && row.move !== move) return { error: "used" };
    if (step === 2) {
      if (!row) return { error: "first" };
      if (solverMoves(puzzle) === 1) return { error: "single" };
      if (row.step < 2) queries.setPuzzleHintStep.run(2, userId, puzzle.id);
      return { hint: hintView(puzzle, move, 2), left: hintsLeft(userId) };
    }
    if (!row) {
      if (hintsLeft(userId) <= 0) return { error: "limit" };
      queries.insertPuzzleHint.run(userId, puzzle.id, move);
    }
    return { hint: hintView(puzzle, move, row ? row.step : 1), left: hintsLeft(userId) };
  })();
}

// ---- daily ----

const todayUtc = () => new Date().toISOString().slice(0, 10);

function addDays(dateStr, n) {
  const d = new Date(dateStr + "T00:00:00Z");
  d.setUTCDate(d.getUTCDate() + n);
  return d.toISOString().slice(0, 10);
}

function pickDaily() {
  // Prefer well-established puzzles; relax if the imported set is small.
  for (const [pop, rd] of [[80, 90], [50, 120], [-100, 1000]]) {
    const { n } = queries.countDailyCandidates.get(DAILY_MIN, DAILY_MAX, pop, rd);
    if (n) return queries.dailyCandidateAt.get(DAILY_MIN, DAILY_MAX, pop, rd, Math.floor(Math.random() * n)).id;
  }
  return null;
}

// Whether a puzzle has been the daily on any date. Such a puzzle is unrated
// wherever it is played: finishing today's just after midnight UTC, or an old
// one through a link, never moves the rating.
const isDaily = (puzzleId) => !!queries.isDailyPuzzle.get(puzzleId);

// The puzzle for a date, choosing (and pinning) one on first request.
function dailyFor(date) {
  let row = queries.getDaily.get(date);
  if (!row) {
    const id = pickDaily();
    if (!id) return null;
    queries.insertDaily.run(date, id); // OR IGNORE: a concurrent pick wins harmlessly
    row = queries.getDaily.get(date);
  }
  return queries.getPuzzle.get(row.puzzle_id);
}

// ---- streak freezes ----
//
// A day without the daily puzzle breaks the streak, unless a freeze covers
// it. Freezes are used by themselves, one per missed day, and only if there
// are enough for every missed day: a frozen day keeps the streak alive but
// adds nothing to it. A failed daily is not a missed day: it ended the streak
// there and then, and no freeze brings it back. Each calendar month gives
// MONTHLY_FREEZES (one more for members), for days of that month only; the
// streak earns one more every DAYS_PER_FREEZE days, kept until used, with no
// limit. A missed day takes the month's first. Nothing is decided by the
// client: the missed days are settled whenever the server next looks at the
// streak (settleFreezes, from currentStreak and bumpStreak).
const MONTHLY_FREEZES = 2;
const MEMBER_EXTRA_FREEZES = 1;
const DAYS_PER_FREEZE = 7;

const monthlyAllowance = (userId) => {
  const row = queries.getMembership.get(userId);
  return MONTHLY_FREEZES + (row && row.member_since ? MEMBER_EXTRA_FREEZES : 0);
};
const monthlyLeft = (userId, month, allowance = monthlyAllowance(userId)) =>
  Math.max(0, allowance - queries.countMonthlyFreezes.get(userId, month + "-%").n);

// A daily puzzle the user attempted on its day and failed.
function failedDaily(userId, date) {
  const daily = queries.getDaily.get(date);
  const attempt = daily && queries.getAttempt.get(userId, daily.puzzle_id);
  return !!attempt && !attempt.solved;
}

// Cover the days missed since the streak's last day, up to yesterday (today
// can still be solved), if there are freezes for all of them. Returns the
// days it froze.
function settleFreezes(userId, today) {
  const user = queries.getPuzzleUser.get(userId);
  const yesterday = addDays(today, -1);
  if (!user.daily_last_date || user.daily_streak < 1 || user.daily_last_date >= yesterday) return [];
  const allowance = monthlyAllowance(userId);
  const left = new Map(); // month -> monthly freezes left
  let earned = user.streak_freezes;
  const plan = [];
  for (let d = addDays(user.daily_last_date, 1); d <= yesterday; d = addDays(d, 1)) {
    if (failedDaily(userId, d)) return [];
    const month = d.slice(0, 7);
    if (!left.has(month)) left.set(month, monthlyLeft(userId, month, allowance));
    if (left.get(month) > 0) {
      left.set(month, left.get(month) - 1);
      plan.push([d, "month"]);
    } else if (earned > 0) {
      earned--;
      plan.push([d, "earned"]);
    } else {
      return []; // not enough: the streak is broken, and the freezes kept
    }
  }
  db.transaction(() => {
    for (const [d, source] of plan) queries.insertFrozenDay.run(userId, d, source);
    queries.freezeStreakTo.run(yesterday, earned, userId);
  })();
  return plan.map(([d]) => d);
}

// What the puzzle page shows: the freezes left (this month's and the earned
// ones) and the days frozen in the current streak.
function freezesView(userId, today) {
  const user = queries.getPuzzleUser.get(userId);
  const allowance = monthlyAllowance(userId);
  const monthly = monthlyLeft(userId, today.slice(0, 7), allowance);
  const live = currentStreak(userId, today) > 0;
  return {
    held: monthly + user.streak_freezes,
    monthly,
    earned: user.streak_freezes,
    perMonth: allowance,
    perEarned: DAYS_PER_FREEZE,
    frozenDays: live ? queries.frozenDaysSince.all(userId, user.daily_streak_since || "").map((r) => r.date) : [],
  };
}

// Consecutive days the user has completed the daily puzzle, as of `today`.
function streakOf(user, today) {
  if (!user.daily_last_date) return 0;
  if (user.daily_last_date === today || user.daily_last_date === addDays(today, -1)) {
    return user.daily_streak;
  }
  return 0; // a day was skipped
}

// The streak as the user sees it today. Failing today's daily ends it at once:
// the day can no longer be solved, so there is no point showing a number that
// will be gone tomorrow. A day already credited (under the old rule, before
// only solving counted) keeps its streak.
function currentStreak(userId, today) {
  settleFreezes(userId, today);
  const user = queries.getPuzzleUser.get(userId);
  const daily = queries.getDaily.get(today);
  const attempt = daily && queries.getAttempt.get(userId, daily.puzzle_id);
  if (attempt && !attempt.solved && user.daily_last_date !== today) return 0;
  return streakOf(user, today);
}

// Called when the user solves today's daily puzzle. Only a solve extends the
// streak; failing or giving up leaves it to break tomorrow. Every
// DAYS_PER_FREEZE days of streak earn a freeze.
function bumpStreak(userId, today) {
  const counted = queries.getPuzzleUser.get(userId);
  if (counted.daily_last_date === today) return counted.daily_streak; // already counted
  settleFreezes(userId, today);
  const user = queries.getPuzzleUser.get(userId);
  const streak = user.daily_last_date === addDays(today, -1) ? user.daily_streak + 1 : 1;
  if (streak === 1) queries.startDailyStreak.run(today, today, userId);
  else queries.setDailyStreak.run(streak, today, userId);
  if (streak % DAYS_PER_FREEZE === 0) queries.earnStreakFreeze.run(userId);
  return streak;
}

module.exports = {
  DAILY_MIN, DAILY_MAX,
  setup, check, publicView, revealView, eloAfter, recordAttempt,
  DAILY_TRIES, missesOf, triesLeft, miss,
  pickForUser, nextForUser, SKIPS_PER_DAY, skipsLeft, isHeld, skip, isDaily, dailyFor, todayUtc, addDays,
  HINTS_PER_DAY, HINT_GAIN, hintsLeft, hintStep, hintShown, takeHint, solverMoves,
  streakOf, currentStreak, bumpStreak,
  MONTHLY_FREEZES, MEMBER_EXTRA_FREEZES, DAYS_PER_FREEZE, settleFreezes, freezesView,
};
