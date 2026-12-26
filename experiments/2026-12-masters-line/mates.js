"use strict";

// Real games to finish the database line with: walks the line of line.js
// --share P for several P, collects the White wins the explorer names at each
// position on the way (its 15 highest rated), and replays the ones that kept
// to a line longest, to find those that end in checkmate. Asks the explorer
// one question at a time. Run from the repository root:
//
//   node experiments/2026-12-masters-line/mates.js [--games 90]

const { Chess } = require("../../src/shared/chess");
const SHARES = [10, 5, 15, 20, 30];
const i = process.argv.indexOf("--games");
const LIMIT = i > 0 ? Number(process.argv[i + 1]) : 90;
const HOST = "https://explorer.lichess.ovh/masters";
const FROM_PLY = 8; // a game that left the line sooner has little to do with it

const total = (m) => m.white + m.draws + m.black;
const bare = (san) => san.replace(/[+#!?]/g, "");
async function get(url) {
  for (let n = 0; n < 4; n++) {
    await new Promise((r) => setTimeout(r, 400));
    const res = await fetch(url, { signal: AbortSignal.timeout(30000) });
    if (res.status === 429) { await new Promise((r) => setTimeout(r, 60000)); continue; }
    if (!res.ok) throw new Error(`${res.status} from ${url}`);
    return res.text();
  }
  throw new Error("still 429");
}
const step = (c, san) => {
  const m = c.legalMoves().find((x) => bare(c.moveToSan(x)) === bare(san));
  if (!m) throw new Error(`${san} is not legal in ${c.fen()}`);
  c.makeMove(m);
};

(async () => {
  const seen = new Map(), found = new Map();
  for (const share of SHARES) {
    const c = new Chess();
    c.reset();
    const line = [];
    for (;;) {
      const fen = c.fen();
      if (!seen.has(fen)) seen.set(fen, JSON.parse(await get(`${HOST}?${new URLSearchParams({ fen, moves: "100", topGames: "15" })}`)));
      const d = seen.get(fen), moves = d.moves.filter(total);
      if (line.length >= FROM_PLY) for (const g of d.topGames) {
        const was = found.get(g.id);
        if (g.winner === "white" && (!was || was.ply < line.length)) found.set(g.id, { ...g, ply: line.length, share });
      }
      const all = moves.reduce((s, m) => s + total(m), 0);
      if (all <= 1) break;
      const pick = c.turn === "w"
        ? moves.filter((m) => total(m) >= Math.max(1, Math.ceil((all * share) / 100))).sort((a, b) => b.white / total(b) - a.white / total(a) || total(b) - total(a))[0]
        : moves.sort((a, b) => total(b) - total(a))[0];
      const best = pick || moves.sort((a, b) => total(b) - total(a))[0];
      step(c, best.san);
      line.push(best.san);
    }
    console.log(`share ${share}: ${line.join(" ")}`);
  }
  const list = [...found.values()].sort((a, b) => b.ply - a.ply || b.white.rating + b.black.rating - a.white.rating - a.black.rating);
  console.log(`${list.length} White wins on the lines; replaying ${Math.min(LIMIT, list.length)}`);
  for (const g of list.slice(0, LIMIT)) {
    const pgn = await get(`${HOST}/pgn/${g.id}`);
    const sans = pgn.split(/\n\s*\n/)[1].replace(/\{[^}]*\}/g, " ").replace(/\d+\.+/g, " ").trim().split(/\s+/).filter((t) => !/^(1-0|0-1|1\/2-1\/2|\*)$/.test(t));
    const c = new Chess();
    c.reset();
    for (const s of sans) step(c, s);
    const mate = c.isCheckmate();
    console.log(`${mate ? "MATE" : "    "} on share ${g.share}'s line to ply ${g.ply}, ${Math.ceil(sans.length / 2)} moves, ${g.white.name} ${g.white.rating} - ${g.black.name} ${g.black.rating}, ${g.year} ${HOST}/pgn/${g.id}`);
    if (mate) console.log(pgn);
  }
})().catch((e) => { console.error(e.message); process.exitCode = 1; });
