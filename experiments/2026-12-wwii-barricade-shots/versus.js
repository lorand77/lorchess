"use strict";

// LorFish10 against itself with other settings, as
// experiments/2026-12-wwii-lorfish-values/versus.js, but from armies with
// barricades, and counting the barricades each side shoots down. `--army`
// names the army both sides get (default two infantry for two barricades,
// the random setups' fifth army), placed as a random setup places one:
// the king on the back rank behind three infantry, the other infantry off
// the back rank, the barricades on the front rank, the rest at random.
// Barricades are written "x" on the command line, not "*", which a shell
// and the VMware share both dislike. Run from the repository root:
//
//   node experiments/2026-12-wwii-barricade-shots/versus.js --a '{"BLOCKED":60}' [--b '{}'] [--army ppppppppnnnbbbrrqxx] [--games N] [--depth D] [--seed S]

const { Rifle10 } = require("../../src/shared/rifle10");
const { LorFish10 } = require("../../src/shared/lorfish10");

const args = process.argv.slice(2);
const arg = (name, dflt) => {
  const i = args.indexOf("--" + name);
  return i >= 0 ? args[i + 1] : dflt;
};
const games = Number(arg("games", 200)), depth = Number(arg("depth", 2)), seed = Number(arg("seed", 1));
const army = arg("army", "ppppppppnnnbbbrrqxx").replace(/x/g, "*");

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

// Rifle10.randomSetup's placement, for the army given.
const N = 10;
function place() {
  const shuffle = (list) => {
    for (let i = list.length - 1; i > 0; i--) {
      const j = pick(i + 1);
      [list[i], list[j]] = [list[j], list[i]];
    }
    return list;
  };
  const out = new Array(3 * N).fill(".");
  const king = 1 + pick(N - 2);
  out[king] = "k";
  let pawns = [...army].filter((t) => t === "p").length;
  for (const f of [king, king - 1, king + 1]) {
    if (!pawns) break;
    out[N + f] = "p";
    pawns--;
  }
  const front = shuffle([...Array(2 * N).keys()].map((i) => i + N).filter((i) => out[i] === "."));
  for (let i = 0; i < pawns; i++) out[front[i]] = "p";
  const ahead = shuffle([...Array(N).keys()].map((i) => i + 2 * N).filter((i) => out[i] === "."));
  [...army].filter((t) => t === "*").forEach((t, i) => { out[ahead[i]] = "*"; });
  const rest = shuffle([...Array(2 * N).keys()].filter((i) => out[i] === "."))
    .concat(shuffle([...Array(N).keys()].map((i) => i + 2 * N).filter((i) => out[i] === ".")));
  [...army].filter((t) => t !== "p" && t !== "*").forEach((t, i) => { out[rest[i]] = t; });
  return out.join("");
}
const err = Rifle10.setupError(place());
if (err) throw new Error(`army ${army}: ${err}`);

const t0 = Date.now();
let won = 0, drawn = 0, lost = 0, plies = 0, capped = 0, shotA = 0, shotB = 0, gamesShot = 0;
for (let g = 0; g < games; g++) {
  const aWhite = g % 2 === 0;
  const c = new Rifle10();
  c.loadFen(Rifle10.setupFen(place(), place()));
  let n = 0, any = false;
  while (!c.isGameOver() && n < 300) {
    const a = (c.turn === "w") === aWhite;
    const m = (a ? A : B).getBestMove(c, depth, { rng: rand });
    if (m.capture && c.squares[m.to].t === "x") {
      any = true;
      if (a) shotA++; else shotB++;
    }
    c.makeMove(m);
    n++;
  }
  if (any) gamesShot++;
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
console.log(`A ${arg("a", "{}")} vs B ${arg("b", "{}")} at depth ${depth}, army ${army}: ${games} games, seed ${seed}`);
console.log(`A: +${won} =${drawn} -${lost}, score ${(score * 100).toFixed(1)}% (95%: ${(lo * 100).toFixed(1)}%–${(hi * 100).toFixed(1)}%)`);
console.log(`Elo ${Math.round(elo(score))} (95%: ${Math.round(elo(lo))} to ${Math.round(elo(hi))})`);
console.log(`barricades shot: A ${shotA}, B ${shotB}, in ${gamesShot} games`);
console.log(`average ${Math.round(plies / games)} plies, ${capped} stopped at 300, ${((Date.now() - t0) / 1000 / games).toFixed(2)} s per game`);
