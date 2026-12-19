"use strict";

// LorFish for WWII Chess (src/shared/rifle10.js). LorFish itself
// reads a 64-square board, so this is its search over the 10x10 engine —
// negamax with alpha-beta, a capture search, killer moves, the pruned root,
// the jitter and the temperature that make the levels — with an evaluation of
// its own. Its scores mean what LorFish's do, and its searchRoot, getBestMove
// and analyse take and return the same things, so a caller need not know
// which of the two it holds. (It has no humanPick: its Novice is only the
// hotter sample, as for infinite and four-player chess.)
//
// What the rules change for a search:
//   - The game is won by shooting the king, so a side whose king is gone has
//     lost, and a side with no move has lost too. Both are scored as mate is
//     in LorFish, in plies from the root. There is no check: a king left
//     where it can be shot is simply shot by the reply, which the capture
//     search always looks at.
//   - A shot leaves the shooter where it stands, so a capture is not answered
//     by taking back on its square but by shooting the shooter where it is.
//     The capture search makes every shot, so it sees that.
//   - Artillery shoots over pieces from two or three squares away, so a king
//     walled in by its own pieces is not safe from it; the heavy tank (the
//     queen) moves two squares and shoots three; infantry shoots straight
//     ahead as well as diagonally; and a shot from infantry, a jeep or a
//     king only damages a tank, a second destroying it. The search gets all
//     that from the engine's moves; the evaluation counts artillery and
//     heavy tanks near a king, and a damaged unit for less.
//
// Loaded as a browser <script> or a worker's importScripts after rifle10.js
// and lorfish.js (it borrows LorFish's sampling, so a temperature means the
// same in both), and as a Node `require`.

const LorFish10 = {
  // ---- evaluation ----
  //
  // From the side to move's point of view, in centipawns, like LorFish's.

  // The heavy tank (q) is a queen that moves two squares and shoots three,
  // armoured.
  // A barricade (x) is no one's: worth nothing to either side, though it
  // shelters a king beside it as a piece of its own would. Shooting one
  // down still pays when the search sees what the open line then hits.
  // At 1400, not chess's 800: in self-play a heavy tank is worth about three
  // tanks, and 1400 beat 800 by about 60-80 Elo
  // (experiments/2026-12-wwii-lorfish-values).
  pieceValues: { p: 100, n: 300, b: 330, r: 500, q: 1400, k: 0, x: 0 },
  // A damaged tank or heavy tank: one more hit from anything destroys it.
  HURT: 0.7,
  // A pawn is worth more the further it has come (per rank past its second),
  // more again with no enemy pawn ahead on its file or either beside it.
  PAWN_STEP: 6,
  PASSED: 12,
  // A knight or bishop is worth more nearer the middle, per step in from the
  // edge (0 on the edge, 4 in the middle four files or ranks).
  CENTRE: 5,
  // The king: each rank and file out of it with nothing within two squares
  // is a road for an enemy tank, which shoots four squares, counted when
  // the enemy has one; its own pieces beside it shelter it. Enemy
  // artillery within four squares is a step from shooting it over that
  // shelter, and an enemy heavy tank there a step from reaching it. A king
  // up the board is easier to reach.
  OPEN_LINE: 25,
  SHELTER: 10,
  NEAR: 30,
  // How near (in king steps) enemy artillery and heavy tanks count.
  NEAR_REACH: { b: 4, q: 4 },
  KING_ADVANCE: 12,
  // A barricade between a tank, heavy tank or infantry and an enemy unit it
  // would otherwise shoot can cost the shooter's side this much, to make
  // shooting the barricade down worth a move. Off: LorFish10 shoots
  // barricades down without it, and at 100 it played no better at depth 2
  // and worse at depth 3 with four barricades a side
  // (experiments/2026-12-wwii-barricade-shots).
  BLOCKED: 0,

  evaluate(chess) {
    const N = 10;
    const sq = chess.squares;
    const enemies = { w: { tanks: 0, near: [] }, b: { tanks: 0, near: [] } };
    const kings = { w: -1, b: -1 };
    const pawnFiles = { w: [], b: [] };
    const barricades = [];
    for (let i = 0; i < 100; i++) {
      const p = sq[i];
      if (!p) continue;
      if (p.t === 'x') barricades.push(i);
      else if (p.t === 'k') kings[p.c] = i;
      else if (p.t === 'r') enemies[p.c].tanks++;
      else if (p.t === 'b' || p.t === 'q') enemies[p.c].near.push(i);
      if (p.t === 'p') pawnFiles[p.c].push(i);
    }
    let score = 0;
    for (let i = 0; i < 100; i++) {
      const p = sq[i];
      if (!p || p.t === 'k') continue;
      const f = i % N, r = (i - f) / N;
      let v = this.pieceValues[p.t];
      if (p.hurt) v *= this.HURT;
      if (p.t === 'p') {
        const adv = p.c === 'w' ? r - 1 : N - 2 - r;
        v += this.PAWN_STEP * adv;
        const up = p.c === 'w' ? 1 : -1;
        const blocked = pawnFiles[p.c === 'w' ? 'b' : 'w'].some((j) => {
          const jf = j % N, jr = (j - jf) / N;
          return Math.abs(jf - f) <= 1 && (jr - r) * up > 0;
        });
        if (!blocked) v += this.PASSED * adv;
      } else if (p.t === 'n' || p.t === 'b') {
        v += this.CENTRE * (Math.min(f, N - 1 - f) + Math.min(r, N - 1 - r)) / 2;
      }
      score += p.c === 'w' ? v : -v;
    }
    score -= this.kingDanger(chess, kings.w, 'w', enemies.b);
    score += this.kingDanger(chess, kings.b, 'b', enemies.w);
    if (this.BLOCKED) for (const x of barricades) score -= this.BLOCKED * this.blocking(sq, x);
    return chess.turn === 'w' ? score : -score;
  },

  kingDanger(chess, k, c, enemy) {
    if (k < 0) return 0;
    const N = 10;
    const kf = k % N, kr = (k - kf) / N;
    let danger = 0;
    for (const [df, dr] of [[1, 0], [-1, 0], [0, 1], [0, -1], [1, 1], [1, -1], [-1, 1], [-1, -1]]) {
      const diag = df && dr;
      let f = kf + df, r = kr + dr, d = 1, near = false, edge = false;
      for (; d <= 2; d++, f += df, r += dr) {
        if (f < 0 || f >= N || r < 0 || r >= N) { edge = true; break; }
        if (chess.squares[r * N + f]) { near = true; break; }
      }
      if (!diag && !near && !edge && enemy.tanks) danger += this.OPEN_LINE * Math.min(2, enemy.tanks);
      const beside = d === 1 && near ? chess.squares[(kr + dr) * N + kf + df] : null;
      if (beside && (beside.c === c || beside.t === 'x')) danger -= this.SHELTER;
    }
    for (const g of enemy.near) {
      const gf = g % N, gr = (g - gf) / N;
      if (Math.max(Math.abs(gf - kf), Math.abs(gr - kr)) <= this.NEAR_REACH[chess.squares[g].t]) danger += this.NEAR;
    }
    const advanced = c === 'w' ? kr : N - 1 - kr;
    return danger + this.KING_ADVANCE * advanced;
  },

  // For the barricade on `x`: how many of White's shots it stands in, less
  // Black's. A shot is blocked when a tank (ranks and files, four squares),
  // a heavy tank (any line, three) or infantry (forward, two) has the
  // barricade first on its line, with an enemy unit behind it still in reach.
  blocking(sq, x) {
    const N = 10;
    const xf = x % N, xr = (x - xf) / N;
    let n = 0;
    for (const [df, dr] of [[1, 0], [-1, 0], [0, 1], [0, -1], [1, 1], [1, -1], [-1, 1], [-1, -1]]) {
      // The first piece behind the barricade, looking back along the line.
      let f = xf - df, r = xr - dr, a = 1, p = null;
      for (; a < 4 && f >= 0 && f < N && r >= 0 && r < N; a++, f -= df, r -= dr) {
        if ((p = sq[r * N + f])) break;
      }
      if (!p || p.t === 'x') continue;
      const reach = p.t === 'r' ? (df && dr ? 0 : 4) : p.t === 'q' ? 3
        : p.t === 'p' && dr === (p.c === 'w' ? 1 : -1) ? 2 : 0;
      // What it would shoot beyond, still within its reach.
      f = xf + df; r = xr + dr;
      for (let d = a + 1; d <= reach && f >= 0 && f < N && r >= 0 && r < N; d++, f += df, r += dr) {
        const q = sq[r * N + f];
        if (!q) continue;
        if (q.c !== p.c && q.t !== 'x') n += p.c === 'w' ? 1 : -1;
        break;
      }
    }
    return n;
  },

  MATE: 100000,
  MAX_DEPTH: 6,
  clampDepth(depth) {
    return Math.min(this.MAX_DEPTH, Math.max(1, Math.floor(Number(depth)) || 1));
  },

  // The side to move has lost (its king shot, or no move left), scored as
  // mate: sooner is worse for it.
  lostScore(chess) {
    return -(this.MATE - (chess.history.length - this.rootPly));
  },

  // A draw, with LorFish's contempt: a little worse than level for the side
  // it plays, so it plays on rather than repeat from a level position.
  CONTEMPT: 20,
  drawScore(chess) {
    return chess.turn === this.rootSide ? -this.CONTEMPT : this.CONTEMPT;
  },

  // Drawn whatever is played: repeated in the game and this line (one more
  // would make threefold), fifty moves, or the two bare kings.
  isDraw(chess) {
    const last = chess.history[chess.history.length - 1];
    if (last && last.key && (chess.positionCounts.get(last.key) || 0) >= 2) return true;
    return chess.halfmove >= 100 || chess.isInsufficientMaterial();
  },

  // Ordering: a shot at the king first, then shots by most valuable victim
  // (for one that only damages, what the damage takes off it) and least
  // valuable shooter, promotions, then the quiet moves that last cut the
  // search off at this ply.
  KILLER_BONUS: 950,
  moveKey(m) { return m.from * 100 + m.to + (m.promo || ''); },
  addKiller(ply, m) {
    const k = this.moveKey(m), slot = this.killers[ply] || (this.killers[ply] = []);
    if (slot[0] !== k) { slot[1] = slot[0]; slot[0] = k; }
  },
  orderMoves(chess, moves, killers) {
    const scored = moves.map((m) => {
      let s = 0;
      if (m.capture) {
        const victim = chess.squares[m.to].t;
        // A shot that only damages takes off what the damage costs.
        const worth = m.damage ? this.pieceValues[victim] * (1 - this.HURT) : this.pieceValues[victim];
        s += victim === 'k' ? 1e7 : worth * 10 - ((this.pieceValues[m.piece] / 100) | 0);
      } else if (killers) {
        const k = this.moveKey(m);
        if (k === killers[0] || k === killers[1]) s += this.KILLER_BONUS;
      }
      if (m.promo) s += m.promo === 'q' ? 8000 : 7000;
      return { m, s };
    });
    scored.sort((a, b) => b.s - a.s);
    return scored.map((x) => x.m);
  },

  // Shots only, with the stand-pat. A king that can be shot is shot: the
  // first shot tried, as ordered.
  QDEPTH: 8,
  quiescence(chess, alpha, beta, qdepth) {
    this.nodes++;
    if (chess.kingMissing(chess.turn)) return this.lostScore(chess);
    if (chess.halfmove >= 100 || chess.isInsufficientMaterial()) return this.drawScore(chess);
    const standPat = this.evaluate(chess);
    if (standPat >= beta) return beta;
    if (standPat > alpha) alpha = standPat;
    if (qdepth >= this.QDEPTH) return alpha;
    const shots = chess.captureMoves();
    for (const m of this.orderMoves(chess, shots)) {
      chess.makeMove(m, false);
      const score = -this.quiescence(chess, -beta, -alpha, qdepth + 1);
      chess.undoMove();
      if (score > alpha) alpha = score;
      if (alpha >= beta) break;
    }
    return alpha;
  },

  negamax(chess, depth, alpha, beta) {
    this.nodes++;
    if (chess.kingMissing(chess.turn)) return this.lostScore(chess);
    if (this.isDraw(chess)) return this.drawScore(chess);
    if (depth <= 0) return this.quiescence(chess, alpha, beta, 0);
    const moves = chess.legalMoves();
    if (!moves.length) return this.lostScore(chess);
    const ply = chess.history.length - this.rootPly;
    let best = -Infinity;
    for (const m of this.orderMoves(chess, moves, this.killers[ply])) {
      chess.makeMove(m);
      const v = -this.negamax(chess, depth - 1, -beta, -alpha);
      chess.undoMove();
      if (v > best) best = v;
      if (best > alpha) alpha = best;
      if (alpha >= beta) {
        if (!m.capture) this.addKiller(ply, m);
        break;
      }
    }
    return best;
  },

  // As LorFish.searchRoot: every move scored (exactly, unless `prune` lets
  // one that can't be picked fail low early), then the best taken, with the
  // jitter or the temperature's sampling.
  searchRoot(chess, depth, opts) {
    const o = opts || {};
    const rng = o.rng || Math.random;
    const hot = o.temperature > 0;
    const noise = !!o.noise && !hot;
    const prune = !!o.prune && !hot;
    const reach = noise ? 20 : 0;
    this.nodes = 0;
    this.rootPly = chess.history.length;
    this.rootSide = chess.turn;
    this.killers = [];
    const effDepth = this.clampDepth(depth);
    const evals = [];
    let best = null, top = -Infinity;
    for (const m of this.orderMoves(chess, chess.legalMoves())) {
      const san = chess.moveToSan(m);
      chess.makeMove(m);
      const floor = prune ? top - reach - 1 : -Infinity;
      const raw = -this.negamax(chess, effDepth - 1, -Infinity, -floor);
      chess.undoMove();
      if (raw > top) top = raw;
      const jitter = (noise && raw < 99000) ? Math.floor(rng() * 21) - 10 : 0;
      const v = raw + jitter;
      if (!best || v > best.v) best = { move: m, san, raw, v };
      evals.push({ move: m, san, raw, v });
    }
    if (hot && evals.length) best = LorFish.sample(evals, o.temperature, rng);
    return { evals, best, effDepth };
  },

  getBestMove(chess, depth, opts) {
    const { best } = this.searchRoot(chess, depth, Object.assign({ noise: true, prune: true }, opts));
    return best ? best.move : null;
  },

  analyse(chess, depth) {
    const { best, effDepth } = this.searchRoot(chess, depth, { noise: false });
    if (!best) return null;
    return { score: best.raw, depth: effDepth, san: best.san, move: best.move };
  },
};

if (typeof module !== 'undefined' && module.exports) {
  globalThis.LorFish = require('./lorfish.js').LorFish;
  module.exports = { LorFish10 };
}
