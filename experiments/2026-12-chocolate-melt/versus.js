"use strict";

// LorFish against itself in Chocolate Chess, A with one setting and B with
// another, from the opening set tools/lorfish/openings.txt (8 plies each,
// every opening played twice, A once with each colour). Counts the pieces
// each side lets melt. Run from the repository root:
//
//   node experiments/2026-12-chocolate-melt/versus.js --a '{"MELT":50}' [--b '{}'] [--games N] [--depth D] [--first K]
//
// --first K starts from the K-th opening (0-based), so runs can be split
// across processes and added up.

const fs = require("node:fs");
const path = require("node:path");
const { Chess } = require("../../src/shared/chess");
const { LorFish } = require("../../src/shared/lorfish");

const args = process.argv.slice(2);
const arg = (name, dflt) => {
  const i = args.indexOf("--" + name);
  return i >= 0 ? args[i + 1] : dflt;
};
const games = Number(arg("games", 100)), depth = Number(arg("depth", 2)), first = Number(arg("first", 0));
const engine = (changes) => Object.assign(Object.create(LorFish), changes);
const A = engine(JSON.parse(arg("a", "{}"))), B = engine(JSON.parse(arg("b", "{}")));

const openings = fs.readFileSync(path.join(__dirname, "../../tools/lorfish/openings.txt"), "utf8")
  .split("\n").filter((l) => l.trim() && !l.startsWith("#")).map((l) => l.trim().split(/\s+/));

const quiet = console.log;
console.log = () => {};
console.warn = () => {};
const t0 = Date.now();
let won = 0, drawn = 0, lost = 0, plies = 0, capped = 0, meltA = 0, meltB = 0;
for (let g = 0; g < games; g++) {
  const aWhite = g % 2 === 0;
  const c = new Chess().setVariant("chocolate");
  c.reset();
  for (const u of openings[first + Math.floor(g / 2)]) {
    const sq = (s) => s.charCodeAt(0) - 97 + 8 * (Number(s[1]) - 1);
    c.makeMove(c.findMove(sq(u.slice(0, 2)), sq(u.slice(2, 4)), u[4]));
  }
  let n = 0;
  while (!c.isGameOver() && n < 300) {
    const a = (c.turn === "w") === aWhite;
    c.makeMove((a ? A : B).getBestMove(c, depth));
    const h = c.history[c.history.length - 1];
    if (h.melted) { if (a) meltA += h.melted.length; else meltB += h.melted.length; }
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
console.log = quiet;
console.log(`A ${arg("a", "{}")} vs B ${arg("b", "{}")} at depth ${depth}: ${games} games from opening ${first}`);
console.log(`A: +${won} =${drawn} -${lost}, score ${(score * 100).toFixed(1)}%`);
console.log(`melted: A ${meltA}, B ${meltB}`);
console.log(`average ${Math.round(plies / games)} plies, ${capped} stopped at 300, ${((Date.now() - t0) / 1000 / games).toFixed(1)} s per game`);
