"use strict";

// One game played out of a database of real games: White plays the move that
// won most often in the position, Black the move most people played. The
// database is Lichess's opening explorer, masters by default (about 3 million
// games of strong players; no login). Run from the repository root:
//
//   node experiments/2026-12-masters-line/line.js --min 100 [--db masters]
//
// --min N: White's move must have been played in at least N games, or a move
// tried once and won would count as 100%. When no move has N, the floor drops
// to a tenth, and again, down to 1, so the line runs until the games run out.
// --share P instead: at least P% of the games that reached the position.
// --by wins instead: the move with the most wins, not the best win rate.
// --db lichess (ordinary players) needs a token of your own in LICHESS_TOKEN.
//
// Every answer is kept in explorer-<db>.json beside this file, so a rerun
// gives the same line and asks the server nothing.

const fs = require("node:fs");
const path = require("node:path");
const { Chess } = require("../../src/shared/chess");

const args = process.argv.slice(2);
const arg = (name, dflt) => {
  const i = args.indexOf("--" + name);
  return i >= 0 ? args[i + 1] : dflt;
};
const min = Number(arg("min", 100)), db = arg("db", "masters");
const share = Number(arg("share", 0)), byWins = arg("by", "rate") === "wins";
if (!(min >= 1) || !["masters", "lichess"].includes(db)) throw new Error("Usage: line.js [--min N] [--db masters|lichess]");

const cacheFile = path.join(__dirname, `explorer-${db}.json`);
const cache = fs.existsSync(cacheFile) ? JSON.parse(fs.readFileSync(cacheFile, "utf8")) : {};
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

async function ask(fen) {
  if (cache[fen]) return cache[fen];
  const q = new URLSearchParams({ variant: "standard", fen, moves: "100", topGames: "1" });
  const headers = process.env.LICHESS_TOKEN ? { Authorization: "Bearer " + process.env.LICHESS_TOKEN } : {};
  for (let tries = 0; tries < 5; tries++) {
    await sleep(1000);
    const res = await fetch(`https://explorer.lichess.ovh/${db}?${q}`, { headers, signal: AbortSignal.timeout(30000) });
    if (res.status === 429) { await sleep(60000); continue; }
    if (!res.ok) throw new Error(`The explorer answered ${res.status}`);
    const d = await res.json();
    const g = d.topGames && d.topGames[0];
    cache[fen] = {
      white: d.white, draws: d.draws, black: d.black, opening: d.opening && d.opening.name,
      moves: d.moves.map((m) => ({ san: m.san, white: m.white, draws: m.draws, black: m.black })),
      top: g && { id: g.id, white: g.white.name, black: g.black.name, year: g.year, winner: g.winner },
    };
    fs.writeFileSync(cacheFile, JSON.stringify(cache, null, 1) + "\n");
    return cache[fen];
  }
  throw new Error("The explorer kept answering 429");
}

const total = (m) => m.white + m.draws + m.black;
const rate = (m) => m.white / total(m);
const pct = (x) => (100 * x).toFixed(1) + "%";
const bare = (san) => san.replace(/[+#]/g, "");

(async () => {
  const c = new Chess();
  c.reset();
  let floor = min, opening = null, last = null;
  const sans = [];
  console.log(`# ${db}, White's move ` + (byWins ? "with the most wins"
    : share ? `with the best win rate, from at least ${share}% of the position's games` : `with the best win rate, from at least ${min} games`));
  for (;;) {
    const d = await ask(c.fen());
    if (d.opening) opening = d.opening;
    if (d.top) last = d.top;
    const moves = d.moves.filter((m) => total(m) > 0);
    if (!moves.length || c.isGameOver()) {
      console.log(`end: ${c.isCheckmate() ? "checkmate" : "no more games"}; this position: ${d.white} won, ${d.draws} drawn, ${d.black} lost by White`);
      break;
    }
    let pick;
    const white = c.turn === "w";
    const all = moves.reduce((s, x) => s + total(x), 0);
    if (white && byWins) {
      floor = 1;
      pick = moves.slice().sort((a, b) => b.white - a.white || rate(b) - rate(a))[0];
    } else if (white) {
      if (share) floor = Math.max(1, Math.ceil((all * share) / 100));
      while (!moves.some((m) => total(m) >= floor)) floor = Math.max(1, Math.floor(floor / 10));
      pick = moves.filter((m) => total(m) >= floor).sort((a, b) => rate(b) - rate(a) || total(b) - total(a))[0];
    } else {
      pick = moves.slice().sort((a, b) => total(b) - total(a))[0];
    }
    const m = c.legalMoves().find((x) => bare(c.moveToSan(x)) === bare(pick.san));
    if (!m) throw new Error(`${pick.san} is not legal in ${c.fen()}`);
    const n = Math.floor(sans.length / 2) + 1;
    console.log(`${String(n).padStart(2)}${white ? ". " : "..."}${pick.san.padEnd(7)} `
      + (white ? `White won ${pct(rate(pick))} of ${total(pick)} games (floor ${floor})` : `played in ${total(pick)} of ${all} games (${pct(total(pick) / all)})`));
    sans.push(white ? `${n}.${pick.san}` : pick.san);
    c.makeMove(m);
  }
  console.log(`line: ${sans.join(" ")}`);
  console.log(`opening: ${opening}`);
  console.log(`fen: ${c.fen()}`);
  // A masters game has no page at lichess.org/<id>; the explorer serves its moves.
  const url = last && (db === "masters" ? "https://explorer.lichess.ovh/masters/pgn/" : "https://lichess.org/") + last.id;
  if (last) console.log(`last game: ${last.white} - ${last.black}, ${last.year}, winner ${last.winner || "none"}, ${url}`);
})().catch((e) => { console.error(e.message); process.exitCode = 1; });
