"use strict";

// Seasonal challenges: achievements (group 'seasonal' in the catalogue, each
// with its `season`) that can only be earned while their season or event is
// on (SEASONS, by UTC date), and are only shown then until earned. A game
// counts by the day it finished; a puzzle by the day it was solved.
//
// Each has three amounts, its tiers (Bronze, Silver, Gold), all to be reached
// within one season: 5, 15 or 30 bullet wins this summer. A tier reached is
// kept, and a later season may reach a higher one. Some are an amount over
// the season, read off the games and puzzles (AMOUNTS: wins in a row, games,
// bullet wins, days, captures, puzzles); the rest are a feat in one game
// (FEATS), and each game that does it is kept (season_hits, by game, so a
// game evaluated again counts once) to count how many did this season. The
// service calls onGame after every game and onPuzzle after every solve, and
// gets back what is newly earned, as from any achievement.

const queries = require("../db/queries");
const { ACHIEVEMENTS, BY_KEY, seasonWindow } = require("../shared/achievements");
const { speedOf } = require("../shared/timeControls");
const { parseUci } = require("../shared/uci");

const range = (w) => ({ from: `${w.start} 00:00:00`, to: `${w.end} 23:59:59` });

// One game's challenges, for player `ctx.me`. `ctx`: { userId, game, won,
// me ('w'/'b', or null in a four-player game), analysis (the replayed game,
// or null), startBalance, window }.

// Did this game do the feat?
const FEATS = {
  deep_freeze: (c) => c.won && c.game.variant === "elemental" &&
    c.moves().filter((m) => m.by_user === c.userId && /\/i/.test(m.uci)).length >= 2,
  under_the_tree: (c) => c.won,
  blossom: (c) => c.moves().filter((m) => {
    // (WWII Chess writes its moves on a board 10 files wide.)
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
  chess_day: (c) => {
    if (c.game.mode !== "pvp" || !c.me) return false;
    const opp = c.me === "w" ? c.game.black_id : c.game.white_id;
    const f = opp == null ? null : queries.findFriendship.get({ a: c.userId, b: opp });
    return !!f && f.status === "accepted";
  },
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

// How much of it this season, up to this game.
const AMOUNTS = {
  snowball: (c) => {
    if (!c.won) return 0;
    // The wins in a row up to this one, by when they ended (the backfill
    // evaluates old games after newer ones exist), this winter's only.
    const n = BY_KEY.snowball.tiers[BY_KEY.snowball.tiers.length - 1];
    const last = queries.seasonLastGames.all({ me: c.userId, n, at: c.game.finished_at });
    const won = (g) => (g.result === "1-0" && g.white_id === c.userId) || (g.result === "0-1" && g.black_id === c.userId);
    let run = 0;
    while (run < last.length && won(last[run]) && last[run].finished_at >= range(c.window).from) run++;
    return run;
  },
  countdown: (c) => queries.seasonGames.get({ me: c.userId, ...range(c.window) }).n,
  heatwave: (c) => queries.seasonWins.all({ me: c.userId, ...range(c.window) })
    .filter((g) => g.initial_ms != null && speedOf(g.initial_ms, g.increment_ms) === "bullet").length,
  long_days: (c) => queries.seasonGames.get({ me: c.userId, ...range(c.window) }).days,
  harvest: (c) => queries.seasonCaptures.get({ me: c.userId, ...range(c.window) }).n,
};

// The puzzle challenges' amounts, by key: { userId, window }.
const PUZZLE_AMOUNTS = {
  beach_read: (c) => queries.seasonPuzzles.get({ me: c.userId, ...range(c.window) }).n,
};

// Each challenge in season on `day` that `feats` or `amounts` judges: this
// season's amount, and the tier it reaches, awarded if higher than before.
// A feat done in this game (`ctx.game`) is kept first, then counted.
function run(award, { feats = {}, amounts = {} }, ctx, day, ref) {
  const earned = [];
  for (const a of ACHIEVEMENTS) {
    const feat = feats[a.key], amount = amounts[a.key];
    const window = (feat || amount) && seasonWindow(a.season, day);
    if (!window) continue;
    const c = { ...ctx, window };
    let n;
    if (feat) {
      if (feat(c)) queries.addSeasonHit.run({ me: ctx.userId, key: a.key, gameId: ctx.game.id, at: ref.at || `${day} 12:00:00` });
      n = queries.countSeasonHits.get({ me: ctx.userId, key: a.key, ...range(window) }).n;
    } else n = amount(c);
    const tier = a.tiers.filter((t) => n >= t).length;
    const got = tier ? award(ctx.userId, a.key, tier, ref) : null;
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
  return run(award, { feats: FEATS, amounts: AMOUNTS }, ctx, day, { gameId: game.id, at: (extra && extra.at) || game.finished_at || null });
}

// After a puzzle is solved (or attempted), on `day` (default today, UTC).
function onPuzzle(award, userId, puzzleId, day) {
  const ref = { puzzleId, at: day ? `${day} 12:00:00` : null };
  return run(award, { amounts: PUZZLE_AMOUNTS }, { userId }, day || new Date().toISOString().slice(0, 10), ref);
}

module.exports = { onGame, onPuzzle, FEATS, AMOUNTS, PUZZLE_AMOUNTS };
