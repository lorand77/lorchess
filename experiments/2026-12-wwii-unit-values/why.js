"use strict";

// How the self-play games in match.js end: by what, after how many plies,
// and with how much each side has left (at the current prices). Run from
// the repository root:
//
//   node experiments/2026-12-wwii-unit-values/why.js [--games N] [--depth D] [--seed S]

const { Rifle10 } = require("../../src/shared/rifle10");
const { LorFish10 } = require("../../src/shared/lorfish10");

const args = process.argv.slice(2);
const opt = (name, dflt) => {
  const i = args.indexOf("--" + name);
  return i >= 0 ? Number(args[i + 1]) : dflt;
};
const games = opt("games", 40), depth = opt("depth", 2), seed = opt("seed", 1);

let a = seed >>> 0;
function rand() {
  a = (a + 0x6d2b79f5) >>> 0;
  let t = a;
  t = Math.imul(t ^ (t >>> 15), t | 1);
  t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
  return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
}
const pick = (n) => Math.floor(rand() * n);
function usual() {
  let first = true;
  return Rifle10.randomSetup((n) => (first ? ((first = false), 0) : pick(n)));
}
const worth = (c, side) => c.squares.reduce((n, p) => n + (p && p.c === side ? Rifle10.COST[p.t] || 0 : 0), 0);

const ends = {};
let lead = 0, behind = 0, even = 0;
const rows = [];
for (let g = 0; g < games; g++) {
  const c = new Rifle10();
  c.loadFen(Rifle10.setupFen(usual(), usual()));
  let n = 0, heavy = null;
  while (!c.isGameOver() && n < 300) {
    const m = LorFish10.getBestMove(c, depth, { rng: rand });
    const by = c.squares[m.from] && c.squares[m.from].t;
    c.makeMove(m);
    n++;
    if (c.isGameOver()) heavy = by;
  }
  const why = c.termination() || "300 plies";
  ends[why] = (ends[why] || 0) + 1;
  const r = c.isGameOver() ? c.result() : "1/2-1/2";
  const w = worth(c, "w"), b = worth(c, "b");
  if (r !== "1/2-1/2") {
    const diff = r === "1-0" ? w - b : b - w;
    if (diff > 0) lead++; else if (diff < 0) behind++; else even++;
  }
  rows.push(`${r.padEnd(7)} ${String(n).padStart(3)} plies  ${why.padEnd(14)} last move by ${heavy || "-"}  left: white ${w}, black ${b}`);
}
console.log(rows.join("\n"));
console.log(ends);
console.log(`winner ahead at the end ${lead}, behind ${behind}, level ${even}`);
