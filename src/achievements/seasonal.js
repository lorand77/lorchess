"use strict";

// Seasonal challenges: achievements (group 'seasonal' in the catalogue, each
// with its `season`) that can only be earned while their season or event is
// on (SEASONS, by UTC date), and are only shown then until earned. A game
// counts by the day it finished; a puzzle by the day it was solved.
//
// Each can be earned once a season, its tier the years it was earned in:
// the first season Bronze, a second Silver, a third Gold. Whether this
// season has counted already is read off when it was last earned (the
// award's earned_at, which moves with every new tier), so nothing more is
// stored. The checks are below, one per key; the service calls onGame after
// every game and onPuzzle after every solve, and gets back what is newly
// earned, as from any achievement.

const queries = require("../db/queries");
const { ACHIEVEMENTS, BY_KEY, seasonWindow } = require("../shared/achievements");
const { speedOf } = require("../shared/timeControls");
const { parseUci } = require("../shared/uci");

const range = (w) => ({ from: `${w.start} 00:00:00`, to: `${w.end} 23:59:59` });

// One game's challenges, for player `ctx.me`. `ctx`: { userId, game, won,
// me ('w'/'b', or null in a four-player game), analysis (the replayed game,
// or null), startBalance, window }.
const CHECKS = {
  snowball: (c) => {
    if (!c.won) return false;
    // The last three up to this one, by when they ended (the backfill
    // evaluates old games after newer ones exist).
    const last = queries.seasonLastGames.all({ me: c.userId, n: 3, at: c.game.finished_at });
    const won = (g) => (g.result === "1-0" && g.white_id === c.userId) || (g.result === "0-1" && g.black_id === c.userId);
    return last.length === 3 && last.every((g) => won(g) && g.finished_at >= range(c.window).from);
  },
  deep_freeze: (c) => c.won && c.game.variant === "elemental" &&
    c.moves().filter((m) => m.by_user === c.userId && /\/i/.test(m.uci)).length >= 2,
  under_the_tree: (c) => c.won,
  countdown: (c) => queries.seasonGames.get({ me: c.userId, ...range(c.window) }).n >= 12,
  blossom: (c) => c.moves().filter((m) => {
    // (Rifle Chess 10x10 writes its moves on a board 10 files wide.)
    const p = m.by_user === c.userId ? parseUci(m.uci, c.game.variant === "rifle10" ? 10 : 8) : null;
    return !!(p && p.promo);
  }).length >= 3,
  spring_cleaning: (c) => {
    if (!c.won || !c.analysis) return false;
    const opp = c.me === "w" ? "b" : "w";
    const left = c.analysis.chess.squares.some((p) => p && p.c === opp && p.t === "p");
    return !left && c.analysis.plies.some((p) => p.color === c.me && p.captured === "p");
  },
  pi_day: (c) => c.won && [31, 41].includes(Math.ceil(c.moves().length / 2)),
  fools_gold: (c) => c.won && ["antichess", "gambling", "duck"].includes(c.game.variant),
  heatwave: (c) => queries.seasonWins.all({ me: c.userId, ...range(c.window) })
    .filter((g) => g.initial_ms != null && speedOf(g.initial_ms, g.increment_ms) === "bullet").length >= 5,
  long_days: (c) => queries.seasonGames.get({ me: c.userId, ...range(c.window) }).days >= 30,
  chess_day: (c) => {
    if (c.game.mode !== "pvp" || !c.me) return false;
    const opp = c.me === "w" ? c.game.black_id : c.game.white_id;
    const f = opp == null ? null : queries.findFriendship.get({ a: c.userId, b: opp });
    return !!f && f.status === "accepted";
  },
  harvest: (c) => queries.seasonCaptures.get({ me: c.userId, ...range(c.window) }).n >= 100,
  falling_leaves: (c) => {
    if (!c.won || !c.analysis || !c.analysis.checkmate) return false;
    const last = c.analysis.plies[c.analysis.plies.length - 1];
    return last.color === c.me && last.pieces[c.me === "w" ? "b" : "w"] === "k";
  },
  haunted: (c) => c.won && ["fog", "hidden", "fortress", "shadow"].includes(c.game.variant),
  trick_or_treat: (c) => {
    if (!c.won || !c.analysis) return false;
    // Still a queen down after your own move, or when the game ended: a queen
    // taken and taken back straight away (a trade) isn't one.
    const sign = c.me === "w" ? 1 : -1;
    const plies = c.analysis.plies;
    return plies.some((p, i) => (p.color === c.me || i === plies.length - 1) &&
      (p.material.w - p.material.b) * sign - c.startBalance <= -9);
  },
};

// The puzzle challenges, by key: { userId, window }.
const PUZZLE_CHECKS = {
  beach_read: (c) => queries.seasonPuzzles.get({ me: c.userId, ...range(c.window) }).n >= 50,
};

// Award `key` for this season if it hasn't counted yet: one tier more than
// before, up to the last. Last earned this season or a later one (an old game
// evaluated again by the backfill) is counted already.
function awardSeason(award, userId, key, window, ref) {
  const before = queries.achievementEarned.get(userId, key);
  if (before && before.earned_at >= range(window).from) return null;
  return award(userId, key, Math.min((before ? before.tier : 0) + 1, BY_KEY[key].tiers.length), ref);
}

function run(award, checks, ctx, day, ref) {
  const earned = [];
  for (const a of ACHIEVEMENTS) {
    const check = checks[a.key];
    const window = check && seasonWindow(a.season, day);
    if (!window || !check({ ...ctx, window })) continue;
    const got = awardSeason(award, ctx.userId, a.key, window, ref);
    if (got) earned.push(got);
  }
  return earned;
}

// After a game, for one human player. `award` is the service's.
// `trusted`: its moves may be read (not a pasted position against LorFish).
function onGame(award, { userId, game, analysis, startBalance, extra, trusted = true }) {
  const me = game.white_id === userId ? "w" : game.black_id === userId ? "b" : null;
  const won = !!me && game.result === (me === "w" ? "1-0" : "0-1");
  let moves = null;
  const ctx = {
    userId, game, me, won, analysis, startBalance: startBalance || 0,
    moves: () => moves || (moves = trusted ? queries.getMovesForGame.all(game.id) : []),
  };
  const day = (game.finished_at || new Date().toISOString()).slice(0, 10);
  // Earned when the game ended (which says, next time, whether this season
  // has counted), also when an old game is evaluated later (the backfill).
  return run(award, CHECKS, ctx, day, { gameId: game.id, at: (extra && extra.at) || game.finished_at || null });
}

// After a puzzle is solved (or attempted), on `day` (default today, UTC).
function onPuzzle(award, userId, puzzleId, day) {
  const ref = { puzzleId, at: day ? `${day} 12:00:00` : null };
  return run(award, PUZZLE_CHECKS, { userId }, day || new Date().toISOString().slice(0, 10), ref);
}

module.exports = { onGame, onPuzzle, CHECKS, PUZZLE_CHECKS };
