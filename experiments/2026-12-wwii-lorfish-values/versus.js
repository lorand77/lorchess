"use strict";

// LorFish10 against itself with other settings: A plays with `--a`'s
// changes to its settings, B with `--b`'s (both JSON, merged into a copy of
// LorFish10; pieceValues and NEAR_REACH merge key by key). Both sides get
// the usual WWII Chess army, placed at random; colours alternate, a game is
// a draw at 300 plies, and the run is seeded. A's score, and the Elo it
// comes to, say which settings play better. `--bdepth` lets B search to
// another depth than A's. Run from the repository root:
//
//   node experiments/2026-12-wwii-lorfish-values/versus.js --a '{"pieceValues":{"q":1400}}' [--b '{}'] [--games N] [--depth D] [--bdepth D] [--seed S]

const { Rifle10 } = require("../../src/shared/rifle10");
const { LorFish10 } = require("../../src/shared/lorfish10");

const args = process.argv.slice(2);
const arg = (name, dflt) => {
  const i = args.indexOf("--" + name);
  return i >= 0 ? args[i + 1] : dflt;
};
const games = Number(arg("games", 200)), depth = Number(arg("depth", 2)), seed = Number(arg("seed", 1));
const bdepth = Number(arg("bdepth", depth));

// A copy of LorFish10 with `changes` made.
function engine(changes) {
  const e = Object.create(LorFish10);
  for (const [k, v] of Object.entries(changes)) {
    e[k] = v && typeof v === "object" && !Array.isArray(v) ? { ...LorFish10[k], ...v } : v;
  }
  return e;
}
const A = engine(JSON.parse(arg("a", "{}"))), B = engine(JSON.parse(arg("b", "{}")));

// mulberry32: a small seeded generator.
let state = seed >>> 0;
function rand() {
  state = (state + 0x6d2b79f5) >>> 0;
  let t = state;
  t = Math.imul(t ^ (t >>> 15), t | 1);
  t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
  return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
}
const pick = (n) => Math.floor(rand() * n);
function usual() {
  let first = true;
  return Rifle10.randomSetup((n) => (first ? ((first = false), 0) : pick(n)));
}

const t0 = Date.now();
let won = 0, drawn = 0, lost = 0, plies = 0, capped = 0;
for (let g = 0; g < games; g++) {
  const aWhite = g % 2 === 0;
  const c = new Rifle10();
  c.loadFen(Rifle10.setupFen(usual(), usual()));
  let n = 0;
  while (!c.isGameOver() && n < 300) {
    const a = (c.turn === "w") === aWhite;
    c.makeMove((a ? A : B).getBestMove(c, a ? depth : bdepth, { rng: rand }));
    n++;
  }
  plies += n;
  if (n === 300 && !c.isGameOver()) capped++;
  const r = c.isGameOver() ? c.result() : "1/2-1/2";
  if (r === "1/2-1/2") drawn++;
  else if ((r === "1-0") === aWhite) won++;
  else lost++;
}
const score = (won + drawn / 2) / games;
const sd = Math.sqrt((won * (1 - score) ** 2 + lost * score ** 2 + drawn * (0.5 - score) ** 2) / games / games);
const elo = (s) => (s <= 0 ? -Infinity : s >= 1 ? Infinity : -400 * Math.log10(1 / s - 1));
const lo = Math.max(0.0001, score - 1.96 * sd), hi = Math.min(0.9999, score + 1.96 * sd);
console.log(`A ${arg("a", "{}")} at depth ${depth} vs B ${arg("b", "{}")} at depth ${bdepth}: ${games} games, seed ${seed}`);
console.log(`A: +${won} =${drawn} -${lost}, score ${(score * 100).toFixed(1)}% (95%: ${(lo * 100).toFixed(1)}%–${(hi * 100).toFixed(1)}%)`);
console.log(`Elo ${Math.round(elo(score))} (95%: ${Math.round(elo(lo))} to ${Math.round(elo(hi))})`);
console.log(`average ${Math.round(plies / games)} plies, ${capped} stopped at 300, ${((Date.now() - t0) / 1000 / games).toFixed(2)} s per game`);
