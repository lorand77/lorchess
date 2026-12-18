"use strict";

// What a WWII Chess unit is worth: LorFish plays itself, each side the usual
// army placed at random and then changed, A by `mine` and B by `theirs`.
// A's score, and the Elo it comes to, say which change costs more: where
// taking a tank off one side and k infantry off the other comes out even, a
// tank is worth k infantry. Run from the repository root:
//
//   node experiments/2026-12-wwii-unit-values/match.js <mine> <theirs> [--games N] [--depth D] [--seed S]
//
// A change: "none"; "-" and the units taken off ("-r", "-pppp"); "+" and
// the units or barricades put on ("+**", "+qq"); or both ("-pp+**"). Colours
// alternate; a game is a draw at 300 plies. Seeded, so a run can be
// repeated. `--price P` tries the heavy tank at P points, with the budget
// raised or lowered by as much, so the usual army still costs exactly the
// budget.

const { Rifle10 } = require("../../src/shared/rifle10");
const { LorFish10 } = require("../../src/shared/lorfish10");

const args = process.argv.slice(2);
const mine = args[0] || "none", theirs = args[1] || "none";
const opt = (name, dflt) => {
  const i = args.indexOf("--" + name);
  return i >= 0 ? Number(args[i + 1]) : dflt;
};
const games = opt("games", 200), depth = opt("depth", 2), seed = opt("seed", 1);
const price = opt("price", Rifle10.COST.q);
const budget = Rifle10.BUDGET - Rifle10.COST.q + price;

// mulberry32: a small seeded generator.
function rng(s) {
  let a = s >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}
const rand = rng(seed);
const pick = (n) => Math.floor(rand() * n);

// The usual army, placed at random (randomSetup with its first army).
function usual() {
  let first = true;
  return Rifle10.randomSetup((n) => (first ? ((first = false), 0) : pick(n)));
}

// The usual army with `change` made: units taken off at random, then
// barricades put on empty squares of the front rank and units on empty
// squares of the back two ranks (infantry: the front two), or further up
// when those are full.
function changed(change) {
  const s = usual().split("");
  const m = /^(?:-([pnbrq]+))?(?:\+([pnbrq*]+))?$/.exec(change === "none" ? "" : change);
  if (!m) throw new Error(`no such change: ${change}`);
  for (const t of m[1] || "") {
    const at = s.map((ch, i) => (ch === t ? i : -1)).filter((i) => i >= 0);
    s[at[pick(at.length)]] = ".";
  }
  const empty = (from, to) => {
    const out = [];
    for (let i = from; i < to; i++) if (s[i] === ".") out.push(i);
    return out;
  };
  for (const ch of m[2] || "") {
    let at = ch === "*" ? empty(20, 30) : ch === "p" ? empty(10, 30) : empty(0, 20);
    if (!at.length) at = empty(ch === "p" ? 10 : 0, 30);
    s[at[pick(at.length)]] = ch;
  }
  // A setup the game would refuse (over the budget, say) isn't played.
  // The budget is checked here, at the heavy tank's price under trial.
  const error = Rifle10.setupError(s.join(""));
  if (error && !error.includes("costs more")) throw new Error(`${change}: ${error}`);
  const cost = Rifle10.setupCost(s.join("")) - Rifle10.COST.q * (s.join("").split("q").length - 1)
    + price * (s.join("").split("q").length - 1);
  if (cost > budget) throw new Error(`${change}: costs ${cost}, over ${budget}`);
  return s.join("");
}

const t0 = Date.now();
let won = 0, drawn = 0, lost = 0, plies = 0, capped = 0;
for (let g = 0; g < games; g++) {
  const a = changed(mine), b = changed(theirs);
  const white = g % 2 === 0;
  const c = new Rifle10();
  c.loadFen(white ? Rifle10.setupFen(a, b) : Rifle10.setupFen(b, a));
  let n = 0;
  while (!c.isGameOver() && n < 300) {
    c.makeMove(LorFish10.getBestMove(c, depth, { rng: rand }));
    n++;
  }
  plies += n;
  if (n === 300 && !c.isGameOver()) capped++;
  const r = c.isGameOver() ? c.result() : "1/2-1/2";
  if (r === "1/2-1/2") drawn++;
  else if ((r === "1-0") === white) won++;
  else lost++;
}
const score = (won + drawn / 2) / games;
// The score's spread, per game, for a 95% interval.
const sd = Math.sqrt((won * (1 - score) ** 2 + lost * score ** 2 + drawn * (0.5 - score) ** 2) / games / games);
const elo = (s) => (s <= 0 ? -Infinity : s >= 1 ? Infinity : -400 * Math.log10(1 / s - 1));
const lo = Math.max(0.0001, score - 1.96 * sd), hi = Math.min(0.9999, score + 1.96 * sd);
console.log(`${mine} vs ${theirs}: ${games} games at depth ${depth}, seed ${seed}, heavy tank ${price}, budget ${budget}`);
console.log(`${mine}: +${won} =${drawn} -${lost}, score ${(score * 100).toFixed(1)}% (95%: ${(lo * 100).toFixed(1)}%–${(hi * 100).toFixed(1)}%)`);
console.log(`Elo ${Math.round(elo(score))} (95%: ${Math.round(elo(lo))} to ${Math.round(elo(hi))})`);
console.log(`average ${Math.round(plies / games)} plies, ${capped} stopped at 300, ${((Date.now() - t0) / 1000 / games).toFixed(2)} s per game`);
