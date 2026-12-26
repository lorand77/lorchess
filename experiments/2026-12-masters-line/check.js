"use strict";

// Replays games/<id>.pgn with the vendored Stockfish: White's evaluation after
// every move (0.35 s each), the final position, and how Stockfish would play
// it on to mate. Run from the repository root:
//
//   node experiments/2026-12-masters-line/check.js pphANvfm

const { spawn } = require("node:child_process");
const fs = require("node:fs"), path = require("node:path"), R = path.join(__dirname, "../../");
const { Chess } = require(R + "src/shared/chess");
const bare = (s) => s.replace(/[+#!?]/g, "");
const p = spawn("node", [R + "public/js/vendor/stockfish/stockfish-19-lite-single.js"], { cwd: R + "public/js/vendor/stockfish" });
let buf = "", on = () => {};
p.stdout.on("data", (d) => { buf += d; let i; while ((i = buf.indexOf("\n")) >= 0) { on(buf.slice(0, i).trim()); buf = buf.slice(i + 1); } });
p.stderr.on("data", (d) => process.stderr.write(d));
const go = (fen, ms) => new Promise((res) => { let s = "";
  on = (l) => { if (/ score /.test(l) && !/bound/.test(l)) s = l; if (l.startsWith("bestmove")) res({ best: l.split(" ")[1], cp: (/score (cp|mate) (-?\d+)/.exec(s) || []).slice(1), depth: (/depth (\d+)/.exec(s) || [])[1] }); };
  p.stdin.write(`position fen ${fen}\ngo movetime ${ms}\n`); });
const val = (r, turn) => { const n = Number(r.cp[1]) * (turn === "w" ? 1 : -1); return r.cp[0] === "mate" ? `mate ${n}` : (n / 100).toFixed(1); };
(async () => {
  p.stdin.write("uci\nisready\n");
  const id = process.argv[2], pgn = fs.readFileSync(`${__dirname}/games/${id}.pgn`, "utf8");
  const sans = pgn.split(/\n\s*\n/)[1].replace(/\d+\.+/g, " ").trim().split(/\s+/).filter((t) => !/^(1-0|0-1|1\/2-1\/2)$/.test(t));
  const c = new Chess(); c.reset(); const ev = [];
  for (const s of sans) { c.makeMove(c.legalMoves().find((x) => bare(c.moveToSan(x)) === bare(s))); ev.push(val(await go(c.fen(), 350), c.turn)); }
  console.log(id, "evals for White after each move:"); console.log(sans.map((s, i) => (i % 2 ? "" : i / 2 + 1 + ".") + s + "(" + ev[i] + ")").join(" "));
  const r = await go(c.fen(), 4000); console.log("final:", c.fen(), "check", c.inCheck(), "mate", c.isCheckmate(), "eval", val(r, c.turn), "depth", r.depth);
  const more = []; while (!c.isGameOver() && more.length < 60) { const b = (await go(c.fen(), 500)).best; const q = (x) => (Number(b[x + 1]) - 1) * 8 + b.charCodeAt(x) - 97; const m = c.findMove(q(0), q(2), b[4]); more.push(c.moveToSan(m)); c.makeMove(m); }
  console.log("Stockfish both sides from there:", more.join(" "), c.isCheckmate() ? "CHECKMATE" : "not mate");
  p.kill();
})();
