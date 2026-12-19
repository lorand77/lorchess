"use strict";

// How long LorFish10 takes a move at a depth: it plays itself from the
// usual WWII Chess armies, placed at random, and the time of every move is
// kept. `--q V` values the heavy tank at V instead. Run from the
// repository root:
//
//   node experiments/2026-12-wwii-lorfish-values/speed.js [--games N] [--depth D] [--plies P] [--seed S] [--q V]

const { Rifle10 } = require("../../src/shared/rifle10");
const { LorFish10 } = require("../../src/shared/lorfish10");

const args = process.argv.slice(2);
const arg = (name, dflt) => {
  const i = args.indexOf("--" + name);
  return i >= 0 ? Number(args[i + 1]) : dflt;
};
const games = arg("games", 4), depth = arg("depth", 4), maxPlies = arg("plies", 120), seed = arg("seed", 1);
LorFish10.pieceValues = { ...LorFish10.pieceValues, q: arg("q", LorFish10.pieceValues.q) };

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

const times = [];
for (let g = 0; g < games; g++) {
  const c = new Rifle10();
  c.loadFen(Rifle10.setupFen(usual(), usual()));
  for (let n = 0; n < maxPlies && !c.isGameOver(); n++) {
    const t0 = process.hrtime.bigint();
    const m = LorFish10.getBestMove(c, depth, { rng: rand });
    times.push(Number(process.hrtime.bigint() - t0) / 1e9);
    c.makeMove(m);
  }
}
times.sort((a, b) => a - b);
const avg = times.reduce((a, b) => a + b, 0) / times.length;
const q = (p) => times[Math.min(times.length - 1, Math.floor(p * times.length))];
console.log(`depth ${depth}, heavy tank ${LorFish10.pieceValues.q}: ${times.length} moves in ${games} games, seed ${seed}`);
console.log(`average ${avg.toFixed(3)} s, median ${q(0.5).toFixed(3)} s, 90% ${q(0.9).toFixed(3)} s, slowest ${times[times.length - 1].toFixed(3)} s`);
