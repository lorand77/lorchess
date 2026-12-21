"use strict";

// ====================================================================
// LorFish engine — port of lorfish.py
// ====================================================================
const LorFish = {
  // Same piece values and PSTs as the Python (sunfish-derived).
  pieceValues: { p: 100, n: 280, b: 320, r: 479, q: 929, k: 0 },
  // Shatranj: the same letters for weaker pieces. A ferz (q) steps one square
  // diagonally and an alfil (b) reaches only 8 squares all game, so each is
  // worth little more than a pawn; the rook is king of that board.
  shatranjValues: { p: 100, n: 280, b: 110, r: 479, q: 150, k: 0 },
  valuesOf(chess) { return chess.isShatranj ? this.shatranjValues : this.pieceValues; },
  pst: {
    p: [
        0,   0,   0,   0,   0,   0,   0,   0,
      -31,   8,  -7, -37, -36, -14,   3, -31,
      -22,   9,   5, -11, -10,  -2,   3, -19,
      -26,   3,  10,   9,   6,   1,   0, -23,
      -17,  16,  -2,  15,  14,   0,  15, -13,
        7,  29,  21,  44,  40,  31,  44,   7,
       78,  83,  86,  73, 102,  82,  85,  90,
        0,   0,   0,   0,   0,   0,   0,   0
    ],
    n: [
      -74, -23, -26, -24, -19, -35, -22, -69,
      -23, -15,   2,   0,   2,   0, -23, -20,
      -18,  10,  13,  22,  18,  15,  11, -14,
       -1,   5,  31,  21,  22,  35,   2,   0,
       24,  24,  45,  37,  33,  41,  25,  17,
       10,  67,   1,  74,  73,  27,  62,  -2,
       -3,  -6, 100, -36,   4,  62,  -4, -14,
      -66, -53, -75, -75, -10, -55, -58, -70
    ],
    b: [
       -7,   2, -15, -12, -14, -15, -10, -10,
       19,  20,  11,   6,   7,   6,  20,  16,
       14,  25,  24,  15,   8,  25,  20,  15,
       13,  10,  17,  23,  17,  16,   0,   7,
       25,  17,  20,  34,  26,  25,  15,  10,
       -9,  39, -32,  41,  52, -10,  28, -14,
      -11,  20,  35, -42, -39,  31,   2, -22,
      -59, -78, -82, -76, -23,-107, -37, -50
    ],
    r: [
      -30, -24, -18,   5,  -2, -18, -31, -32,
      -53, -38, -31, -26, -29, -43, -44, -53,
      -42, -28, -42, -25, -25, -35, -26, -46,
      -28, -35, -16, -21, -13, -29, -46, -30,
        0,   5,  16,  13,  18,  -4,  -9,  -6,
       19,  35,  28,  33,  45,  27,  25,  15,
       55,  29,  56,  67,  55,  62,  34,  60,
       35,  29,  33,   4,  37,  33,  56,  50
    ],
    q: [
      -39, -30, -31, -13, -31, -36, -34, -42,
      -36, -18,   0, -19, -15, -15, -21, -38,
      -30,  -6, -13, -11, -16, -11, -16, -27,
      -14, -15,  -2,  -5,  -1, -10, -20, -22,
        1, -16,  22,  17,  25,  20, -13,  -6,
       -2,  43,  32,  60,  72,  63,  43,   2,
       14,  32,  60, -10,  20,  76,  57,  24,
        6,   1,  -8,-104,  69,  24,  88,  26
    ],
    k: [
       17,  30,  -3, -14,   6,  -1,  40,  18,
       -4,   3, -14, -50, -57, -18,  13,   4,
      -47, -42, -43, -79, -64, -32, -29, -32,
      -55, -43, -52, -28, -51, -47,  -8, -50,
      -55,  50,  11,  -4, -19,  13,   0, -49,
      -62,  12, -57,  44, -67,  28,  37, -31,
      -32,  10,  55,  56,  56,  55,  10,   3,
        4,  54,  47, -99, -99,  60,  83, -62
    ],
  },

  // Endgame piece-square tables, blended with `pst` by gamePhase() in
  // evaluate(). Only `k` and `p` are defined: in pawn endgames the
  // middlegame king PST punishes centralization and the pawn PST under-
  // rewards advanced pawns. Other pieces fall back to the middlegame PST.
  pstEnd: {
    p: [
        0,   0,   0,   0,   0,   0,   0,   0,
       10,  10,  10,  10,  10,  10,  10,  10,
       12,  12,  12,  12,  12,  12,  12,  12,
       20,  20,  20,  25,  25,  20,  20,  20,
       30,  30,  35,  40,  40,  35,  30,  30,
       50,  50,  50,  55,  55,  50,  50,  50,
       80,  80,  80,  85,  85,  80,  80,  80,
        0,   0,   0,   0,   0,   0,   0,   0,
    ],
    k: [
      -50, -30, -30, -30, -30, -30, -30, -50,
      -30, -10,   0,   0,   0,   0, -10, -30,
      -30,   0,  20,  30,  30,  20,   0, -30,
      -30,   0,  30,  40,  40,  30,   0, -30,
      -30,   0,  30,  40,  40,  30,   0, -30,
      -30,   0,  20,  30,  30,  20,   0, -30,
      -30, -10,   0,   0,   0,   0, -10, -30,
      -50, -30, -30, -30, -30, -30, -30, -50,
    ],
  },

  // Passed-pawn bonus indexed by advancement from the owner's perspective.
  // 0 = home rank, 6 = one square from promotion. Endgame-weighted in
  // evaluate(): full value when phase==0, 25% when phase==24.
  passedPawnBonus: [0, 0, 10, 20, 40, 70, 120, 0],

  // True when the pawn at `sq` has no opposing pawn on its file or either
  // adjacent file, on any rank between it and promotion.
  isPassedPawn(chess, sq, color) {
    const f = sq & 7;
    const r = sq >> 3;
    const step = color === W ? 1 : -1;
    const last = color === W ? 7 : 0;
    for (let nr = r + step; nr !== last + step; nr += step) {
      for (let df = -1; df <= 1; df++) {
        const nf = f + df;
        if (nf < 0 || nf > 7) continue;
        const p = chess.squares[nr * 8 + nf];
        if (p && p.t === 'p' && p.c !== color) return false;
      }
    }
    return true;
  },

  // Sum of non-pawn piece weights across both sides.
  // 24 at the starting position; 0 in a pure pawn endgame. A Crazyhouse
  // pocket counts: a captured piece is still in play, a drop away.
  PHASE_WEIGHTS: { n: 1, b: 1, r: 2, q: 4 },
  gamePhase(chess) {
    let phase = 0;
    for (let i = 0; i < 64; i++) {
      const p = chess.squares[i];
      if (p) phase += this.PHASE_WEIGHTS[p.t] || 0;
    }
    if (chess.pockets) {
      for (const c of [W, B]) for (const t in chess.pockets[c]) phase += (this.PHASE_WEIGHTS[t] || 0) * chess.pockets[c][t];
    }
    return phase;
  },

  // Detect "win by mating a lone king" endgames: weaker side has only its
  // king, stronger side has K + at least one major piece and no pawns.
  // Returns { winner, loser } colors or null. Gates the lone-king eval term
  // and the depth bump below — by construction, never fires in the middlegame.
  isLoneKingMate(chess) {
    // Horde: White has no king to herd with, or to herd. Racing Kings and
    // Capture the Flag have no mate to drive at, nor Shatranj, where a bare
    // king has already lost.
    if (chess.isHorde || chess.isRacingKings || chess.isCaptureFlag || chess.isHidden || chess.isShatranj) return null;
    let wPieces = 0, bPieces = 0;
    let wMajor = 0, bMajor = 0;
    let wPawns = 0, bPawns = 0;
    for (let i = 0; i < 64; i++) {
      const p = chess.squares[i];
      if (!p || p.t === 's') continue;   // (Elemental Chess: a stone is nobody's)
      if (p.c === W) {
        wPieces++;
        if (p.t === 'r' || p.t === 'q') wMajor++;
        else if (p.t === 'p') wPawns++;
      } else {
        bPieces++;
        if (p.t === 'r' || p.t === 'q') bMajor++;
        else if (p.t === 'p') bPawns++;
      }
    }
    if (wPieces === 1 && bPieces > 1 && bMajor >= 1 && bPawns === 0) {
      return { winner: B, loser: W };
    }
    if (bPieces === 1 && wPieces > 1 && wMajor >= 1 && wPawns === 0) {
      return { winner: W, loser: B };
    }
    return null;
  },

  // White-positive eval contribution that herds the lone king to the edge/
  // corner, brings the winning king close, and rewards the opposition. Caller
  // adds this into `score` before the side-to-move flip in evaluate(). Sized
  // to dominate rook-PST jitter (~30 cp swings) so the engine consistently
  // makes progress instead of shuffling.
  loneKingMateTerm(chess, lk) {
    let wKsq = -1, bKsq = -1;
    for (let i = 0; i < 64; i++) {
      const p = chess.squares[i];
      if (p && p.t === 'k') {
        if (p.c === W) wKsq = i; else bKsq = i;
      }
    }
    const winSq = lk.winner === W ? wKsq : bKsq;
    const losSq = lk.loser  === W ? wKsq : bKsq;
    const wf = winSq & 7, wr = winSq >> 3;
    const lf = losSq & 7, lr = losSq >> 3;

    // Edge push of loser king: 0 in central 4x4, up to 120 in a corner.
    const edgeF = Math.max(3 - lf, lf - 4, 0);
    const edgeR = Math.max(3 - lr, lr - 4, 0);
    const edge = 20 * (edgeF + edgeR);

    // Corner bonus — only the four corners mate with a lone rook.
    const corner = (losSq === 0 || losSq === 7 || losSq === 56 || losSq === 63) ? 30 : 0;

    // Strong-king proximity by Chebyshev distance (king-tempo metric).
    const cheb = Math.max(Math.abs(wf - lf), Math.abs(wr - lr));
    const prox = 16 * (7 - cheb);

    // Opposition: kings on same file/rank with exactly one square between.
    const opposition = (cheb === 2 && (wf === lf || wr === lr)) ? 24 : 0;

    const total = edge + corner + prox + opposition;
    return lk.winner === W ? total : -total;
  },

  // Boost search depth as the position simplifies, so endgame mates fall
  // within the horizon without slowing middlegame play.
  adaptiveDepth(chess, baseDepth) {
    const phase = this.gamePhase(chess);
    if (phase <= 6)  return baseDepth + 2;
    if (phase <= 12) return baseDepth + 1;
    return baseDepth;
  },

  // Killer moves: the quiet moves that last cut the search off at each ply,
  // two per ply, tried right after the captures. A move that refuted one
  // line often refutes its siblings, so cutoffs come sooner. Ordering never
  // changes a score that counts, only how soon it is found.
  KILLER_BONUS: 950,   // after any capture of a pawn or more (MVV-LVA >= 991)
  moveKey(m) {
    return m.drop ? m.drop + '@' + m.to : m.from * 64 + m.to + (m.promo || '');
  },
  addKiller(ply, m) {
    const k = this.moveKey(m), slot = this.killers[ply] || (this.killers[ply] = []);
    if (slot[0] !== k) { slot[1] = slot[0]; slot[0] = k; }
  },

  orderMoves(chess, moves, killers) {
    // MVV-LVA + promotion bonus. Skipping gives_check bonus for performance.
    const scored = new Array(moves.length);
    for (let i = 0; i < moves.length; i++) {
      const m = moves[i];
      let s = 0;
      if (killers && !m.capture && !m.enpassant) {
        const k = this.moveKey(m);
        if (k === killers[0] || k === killers[1]) s += this.KILLER_BONUS;
      }
      const victim = m.enpassant ? { t: 'p' } : chess.squares[m.to];
      const attacker = chess.squares[m.from];
      // Atomic: a capture costs the capturer, so it ranks by its blast.
      if (chess.isAtomic && victim) s += this.blastGain(chess, m) * 10;
      else if (victim && attacker) {
        const values = this.valuesOf(chess);
        s += (values[victim.t] || 0) * 10;
        s -= (values[attacker.t] || 0) / 100 | 0;
      }
      if (m.promo) s += 8000;
      // Fog of War and Capture the Flag: taking the king wins, so it is
      // tried before anything.
      if ((chess.isFog || chess.isCaptureFlag || chess.isHidden) && victim && victim.t === 'k') s += this.MATE;
      scored[i] = { m, s };
    }
    scored.sort((a, b) => b.s - a.s);
    return scored.map(x => x.m);
  },

  // Atomic: what a capture is worth is everything it blows up — the piece
  // taken and every non-pawn next to it, enemy or not — less the capturer,
  // which always goes too. Taking the enemy king is worth a mate.
  blastGain(chess, m) {
    const mover = chess.squares[m.from];
    let gain = -this.pieceValues[mover.t] + (m.enpassant ? this.pieceValues.p : 0);
    for (const sq of chess.explosionSquares(m.to)) {
      const p = chess.squares[sq];
      if (!p || sq === m.from || (sq !== m.to && p.t === 'p')) continue;
      const v = p.t === 'k' ? this.MATE : this.pieceValues[p.t];
      gain += p.c === mover.c ? -v : v;
    }
    return gain;
  },

  // Atomic: a piece next to its own king that the enemy can take is a bomb
  // under that king — the blast would take the king too. One can often be
  // moved or shielded; two at once seldom both. Only the side to move needs
  // counting: for the other side the capture search finds the blast.
  ATOMIC_DANGER: 150,
  blastThreats(chess, c) {
    const king = chess.findKing(c);
    if (king === -1 || chess.kingsConnected()) return 0;
    const enemy = c === W ? B : W;
    let n = 0;
    for (const sq of chess.explosionSquares(king)) {
      const p = chess.squares[sq];
      if (sq !== king && p && p.c === c && chess.isAttacked(sq, enemy, true)) n++;
    }
    return n;
  },

  // Crazyhouse: a king is as safe as the squares around it. Each one the
  // enemy attacks is a way in — an empty one doubly, as a piece can be
  // dropped there with support — and each counts for more the more the enemy
  // holds in hand. White-positive danger to `c`'s king.
  KING_ZONE_BASE: 10,
  kingZoneDanger(chess, c) {
    const king = chess.findKing(c);
    if (king === -1) return 0;
    const enemy = c === W ? B : W;
    let hand = 0;
    for (const t in chess.pockets[enemy]) hand += this.pieceValues[t] * chess.pockets[enemy][t];
    let doors = 0;
    for (const sq of chess.explosionSquares(king)) {
      if (sq !== king && chess.isAttacked(sq, enemy)) doors += chess.squares[sq] ? 1 : 2;
    }
    return doors * (this.KING_ZONE_BASE + hand / 25);
  },

  CRAZYHOUSE_QDEPTH: 8,

  // Crazyhouse: below the root, a drop is searched only where it can hurt a
  // king — within two squares of the enemy's, or beside the dropper's own to
  // shield it. The rest (most of a hundred-odd) are left to the root, which
  // searches every move. Out of check every drop is a block, and all stay.
  searchableDrops(chess, moves) {
    if (chess.inCheck()) return moves;
    const mine = chess.findKing(chess.turn), theirs = chess.findKing(chess.turn === W ? B : W);
    const dist = (a, b) => Math.max(Math.abs((a & 7) - (b & 7)), Math.abs((a >> 3) - (b >> 3)));
    return moves.filter(m => !m.drop || dist(m.to, theirs) <= 2 || dist(m.to, mine) <= 1);
  },

  // Pawn Wars: nothing but pawns at the start, no kings, and the side left
  // without a pawn has lost. A pawn is material and a life at once: each
  // counts for its value and its advance (a passed one most, racing to become
  // a queen, the best pawn-hunter there is), and a side running short of
  // pawns is in growing danger, since every one taken brings defeat closer.
  // A promoted piece is worth its usual value; promoting spends a life, and
  // the search sees promoting the last one lose (endScore).
  pawnWarsLives: [0, 300, 120, 40],
  evaluatePawnWars(chess) {
    let score = 0;
    const lives = { [W]: 0, [B]: 0 };
    for (let sq = 0; sq < 64; sq++) {
      const p = chess.squares[sq];
      if (!p) continue;
      let v;
      if (p.t === 'p') {
        lives[p.c]++;
        const adv = p.c === W ? (sq >> 3) : 7 - (sq >> 3);
        v = this.pieceValues.p + 8 * adv;
        if (this.isPassedPawn(chess, sq, p.c)) v += this.passedPawnBonus[adv];
      } else {
        v = this.pieceValues[p.t];
      }
      score += p.c === W ? v : -v;
    }
    const danger = (n) => this.pawnWarsLives[n] || 0;
    score += danger(lives[B]) - danger(lives[W]);
    return chess.turn === W ? score : -score;
  },

  // King of the Hill: a king one, two or three steps from the centre is that
  // close to winning, worth half as much with the board full (a king walked
  // out early can be mated on the way) and the whole of it in an endgame.
  // The search sees a king actually reaching the centre (endScore); this
  // gives it a reason to set out. White-positive.
  HILL_BONUS: [0, 200, 75, 25],
  hillTerm(chess, eg) {
    let score = 0;
    for (const sq of [chess.findKing(W), chess.findKing(B)]) {
      const f = sq & 7, r = sq >> 3;
      const d = Math.max(Math.max(3 - f, f - 4, 0), Math.max(3 - r, r - 4, 0));
      const v = (((this.HILL_BONUS[d] || 0) * (24 + eg)) / 48) | 0;
      score += chess.squares[sq].c === W ? v : -v;
    }
    return score;
  },

  // Horde: Black wins by taking White's last piece, so a horde down to its
  // last few is in growing danger, as in Pawn Wars. White-positive.
  hordeTerm(chess) {
    return -(this.pawnWarsLives[chess.pieceCount(W)] || 0);
  },

  // Racing Kings: both kings race up the board, so each rank a king has
  // climbed is worth more than the last. The search sees a king arriving
  // (endScore); this gives it a reason to set out. White-positive.
  RACE_BONUS: [0, 0, 180, 390, 660, 1020, 1500, 0],
  raceTerm(chess) {
    let score = 0;
    for (const c of [W, B]) {
      const v = this.RACE_BONUS[chess.findKing(c) >> 3] || 0;
      score += c === W ? v : -v;
    }
    return score;
  },

  // Capture the Flag: a flag can't run, so each square around it the enemy
  // attacks is a way in, and each of the flag's own pieces beside it a
  // guard. The search sees a flag actually taken (endScore); this keeps it
  // from letting the attackers gather. White-positive.
  FLAG_DOOR: 30,
  FLAG_GUARD: 10,
  flagTerm(chess) {
    let score = 0;
    for (const c of [W, B]) {
      const flag = chess.findKing(c);
      if (flag === -1) continue;
      const enemy = c === W ? B : W;
      let v = 0;
      for (const sq of chess.explosionSquares(flag)) {
        if (sq === flag) continue;
        if (chess.isAttacked(sq, enemy, true)) v -= this.FLAG_DOOR;
        const p = chess.squares[sq];
        if (p && p.c === c) v += this.FLAG_GUARD;
      }
      score += c === W ? v : -v;
    }
    return score;
  },

  // Three-check: each check given is a step towards winning, the second most
  // of all — one more and the game is over. White-positive.
  CHECKS_BONUS: [0, 240, 700],
  checksTerm(chess) {
    return (this.CHECKS_BONUS[chess.checks[W]] || 0) - (this.CHECKS_BONUS[chess.checks[B]] || 0);
  },

  // Antichess: the side that loses all its pieces (or runs out of moves)
  // wins, so every piece still on the board counts against its owner, a
  // queen no more than a pawn: each is one more thing to be rid of.
  evaluateAntichess(chess) {
    let score = 0;
    for (const p of chess.squares) if (p) score += p.c === W ? -100 : 100;
    return chess.turn === W ? score : -score;
  },

  // How many captures deep the Antichess capture search may go: a capture is
  // compulsory there, so a chain runs until a side has none, and could run
  // for most of the pieces on the board.
  ANTICHESS_QDEPTH: 10,

  evaluate(chess) {
    if (chess.isPawnWars) return this.evaluatePawnWars(chess);
    if (chess.isAntichess) return this.evaluateAntichess(chess);
    const lk = this.isLoneKingMate(chess);
    const phase = this.gamePhase(chess);   // 0..24
    const eg = 24 - phase;
    const values = this.valuesOf(chess);
    let score = 0;
    for (let sq = 0; sq < 64; sq++) {
      const p = chess.squares[sq];
      if (!p) continue;
      // Skip the king PST in lone-king-mate endgames — its middlegame bias
      // (rewards corners, penalizes center) actively fights the mate drive.
      // Racing Kings: a king's place is the race's, raceTerm below.
      if ((lk || chess.isRacingKings) && p.t === 'k') continue;
      // Hidden Fortress: a mine is worth nothing in itself; what it does to
      // a piece that takes it, the search sees. Elemental Chess: nor is a
      // stone, which belongs to nobody.
      if (p.t === 'm' || p.t === 's') continue;
      const idx = p.c === W ? sq : (sq ^ 56);
      const mgPst = this.pst[p.t][idx];
      const egTable = this.pstEnd[p.t];
      const egPst = egTable ? egTable[idx] : mgPst;
      const pstVal = ((mgPst * phase + egPst * eg) / 24) | 0;
      let v = values[p.t] + pstVal;
      if (p.t === 'p' && this.isPassedPawn(chess, sq, p.c)) {
        const adv = p.c === W ? (sq >> 3) : 7 - (sq >> 3);
        const base = this.passedPawnBonus[adv];
        // Full bonus in pure endgame, 25% at the starting position.
        v += ((base * eg + (base >> 2) * phase) / 24) | 0;
      }
      score += p.c === W ? v : -v;
    }
    if (lk) score += this.loneKingMateTerm(chess, lk);
    if (chess.isKingOfTheHill) score += this.hillTerm(chess, eg);
    if (chess.isThreeCheck) score += this.checksTerm(chess);
    if (chess.isHorde) score += this.hordeTerm(chess);
    if (chess.isRacingKings) score += this.raceTerm(chess);
    if (chess.isCaptureFlag) score += this.flagTerm(chess);
    if (chess.melt && this.MELT) score += this.meltTerm(chess, values);
    // Crazyhouse: a piece in hand is material like any other, and a king
    // with ways in around it is in danger.
    if (chess.pockets) {
      for (const t in chess.pockets[W]) {
        score += this.pieceValues[t] * (chess.pockets[W][t] - chess.pockets[B][t]);
      }
      score += Math.round(this.kingZoneDanger(chess, B) - this.kingZoneDanger(chess, W));
    }
    if (chess.isAtomic) {
      const danger = this.ATOMIC_DANGER * this.blastThreats(chess, chess.turn);
      score += chess.turn === W ? -danger : danger;
    }
    return chess.turn === W ? score : -score;
  },

  // Chocolate Chess: a piece close to melting is worth less by part of its
  // value (a melt takes the whole piece), MELT% of it with one move left, a
  // quarter of that with two, a ninth with three. The search sees a melt
  // coming only as far as it looks, and only one piece can be saved a move:
  // this tells it to keep the timers apart before they all run out at once.
  // White-positive. Under the first rules (a melt a step down, every piece
  // melting from the start) 25, 50 and 100 scored 62-63% over 100 depth-2
  // games each against none (experiments/2026-12-chocolate-melt), and 50
  // scored 65% over 48 at depth 3. Not yet measured under the present rules
  // (wrapped until moved, a melt all the way).
  MELT: 50,
  meltTerm(chess, values) {
    let score = 0;
    for (let sq = 0; sq < 64; sq++) {
      const t = chess.melt[sq];
      if (t == null || t > 3) continue;
      const p = chess.squares[sq];
      const v = (values[p.t] * this.MELT) / 100 / (t * t);
      score += p.c === W ? -v : v;
    }
    return Math.round(score);
  },

  // A mate's score says how far off it is: MATE minus the plies from the root
  // position, so a quicker mate scores higher and the review reads the distance
  // straight back as MATE - |score|, wherever in the search it was found.
  MATE: 100000,
  mateScore(chess) {
    return this.MATE - (chess.history.length - this.rootPly);
  },

  // A position with no move left, scored for the side to move. The rules
  // engine says who has won (chess.result()), so every variant reads right:
  // mate or stalemate here, but also a king blown up (Atomic), the last pawn
  // gone (Pawn Wars), or no move left as a win (Antichess). A win scores as a
  // mate would, the nearer the better.
  endScore(chess) {
    const r = chess.result();
    if (r !== '1-0' && r !== '0-1') return 0;
    const moverWins = (r === '1-0') === (chess.turn === W);
    return moverWins ? this.mateScore(chess) : -this.mateScore(chess);
  },

  // Searches deeper than this would not come back in a browser's lifetime; a
  // depth below 1 would never bottom out (negamax stops at 0 and the root
  // searches one less). Anything unusable searches at 1.
  MAX_DEPTH: 8,
  clampDepth(depth) {
    return Math.min(this.MAX_DEPTH, Math.max(1, Math.floor(Number(depth)) || 1));
  },

  quiescence(chess, alpha, beta, qdepth) {
    this.nodes++;
    if (qdepth > this.maxQ) this.maxQ = qdepth;

    if ((chess.positionCounts.get(chess.positionKey()) || 0) >= 2) return 0;
    // Crazyhouse (and Bughouse) offers a hundred-odd drops in most positions,
    // none of them a capture. Out of check only captures are searched here, so only they
    // are generated; a side out of check with a drop in hand always has a
    // move, so no mate or stalemate goes unseen that way.
    const capturesOnly = chess.hasPockets && !chess.inCheck();
    const moves = capturesOnly ? null : chess.legalMoves();
    if (moves && moves.length === 0) return this.endScore(chess);
    if (chess.isInsufficientMaterial()) return 0;

    // Antichess: a capture on the board must be made, so there is no standing
    // pat while there is one — every capture is searched, and a quiet position
    // is simply evaluated.
    if (chess.isAntichess) {
      if (!moves[0].capture || qdepth >= this.ANTICHESS_QDEPTH) return this.evaluate(chess);
      let best = -Infinity;
      for (const m of this.orderMoves(chess, moves)) {
        chess.makeMove(m);
        const score = -this.quiescence(chess, -beta, -alpha, qdepth + 1);
        chess.undoMove();
        if (score > best) best = score;
        if (best > alpha) alpha = best;
        if (alpha >= beta) break;
      }
      return best;
    }

    // Three-check: with two checks given, any check wins on the spot, quiet or
    // not; a capture search that only looked at captures would stand still.
    if (chess.isThreeCheck && chess.checks[chess.turn] === 2) {
      for (const m of moves) {
        chess.makeMove(m);
        const won = chess.threeCheckWinner() ? this.mateScore(chess) : 0;
        chess.undoMove();
        if (won) return won;
      }
    }

    const standPat = this.evaluate(chess);
    if (standPat >= beta) return beta;
    if (standPat > alpha) alpha = standPat;

    let captures = this.orderMoves(chess, capturesOnly
      ? chess.legalCaptures()
      : moves.filter(m => m.capture || m.enpassant));
    // Crazyhouse: no capture ever takes a piece out of the game, it only
    // changes hands, so recaptures run on and on (in Bughouse it goes to the
    // other board, and the same cut serves). Chains stop at a depth, and
    // a capture that plainly loses — a bigger piece taking a smaller one on a
    // defended square — is not followed at all.
    if (chess.hasPockets) {
      if (qdepth >= this.CRAZYHOUSE_QDEPTH) return alpha;
      const enemy = chess.turn === W ? B : W;
      captures = captures.filter(m => {
        const victim = m.enpassant ? 'p' : chess.squares[m.to].t;
        return this.pieceValues[chess.squares[m.from].t] <= this.pieceValues[victim] || !chess.isAttacked(m.to, enemy);
      });
    }
    for (const m of captures) {
      chess.makeMove(m);
      const score = -this.quiescence(chess, -beta, -alpha, qdepth + 1);
      chess.undoMove();
      if (score >= beta) return beta;
      if (score > alpha) alpha = score;
    }
    return alpha;
  },

  negamax(chess, depth, alpha, beta) {
    this.nodes++;
    // Repetition draw: count >= 2 means the position appears in the actual
    // game history plus the current search line ≥ 2 times — i.e. one more
    // pass through it forces 3-fold. Treat as draw so a winning side avoids
    // it and a losing side can seek it.
    if ((chess.positionCounts.get(chess.positionKey()) || 0) >= 2) return 0;
    const moves = chess.legalMoves();
    if (moves.length === 0) return this.endScore(chess);
    if (chess.isInsufficientMaterial()) return 0;
    // Check extension: at the horizon, give the side in check one more ply
    // so short forcing mates and quiet replies to checks fall in the window.
    if (depth === 0) {
      if (chess.inCheck()) depth = 1;
      else return this.quiescence(chess, alpha, beta, 0);
    }

    const ply = chess.history.length - this.rootPly;
    const ordered = this.orderMoves(chess, chess.hasPockets ? this.searchableDrops(chess, moves) : moves,
      this.killers[ply]);
    let best = -Infinity;
    for (const m of ordered) {
      chess.makeMove(m);
      const v = -this.negamax(chess, depth - 1, -beta, -alpha);
      chess.undoMove();
      if (v > best) best = v;
      if (best > alpha) alpha = best;
      if (alpha >= beta) {
        if (!m.capture && !m.enpassant) this.addKiller(ply, m);
        break;
      }
    }
    return best;
  },

  // The root search, shared by getBestMove (playing) and analyse (assessing).
  // Every root move is searched with a full window, so the scores that come back
  // are exact values rather than pruning bounds. `noise` adds the tiebreaker
  // jitter that keeps play varied; analyse turns it off so the same position
  // always yields the same verdict. `temperature` (centipawns) replaces the
  // jitter with sample() below, for the weaker levels. `rng` stands in for
  // Math.random so tests and calibration runs can be replayed.
  //
  // `prune` (play without a temperature) gives up the exact scores, not the
  // choice. Only a move that can still come out on top — within the jitter's
  // reach of the best score so far — needs its exact score; any other is
  // searched in a window it fails low out of quickly, and its `raw` is then
  // only a bound above its score. It could never have been picked, so the
  // move played is the same, found much sooner, most of all where moves are
  // many (Crazyhouse's drops).
  searchRoot(chess, depth, opts) {
    const o = opts || {};
    const rng = o.rng || Math.random;
    const hot = o.temperature > 0;
    const noise = !!o.noise && !hot;
    const prune = !!o.prune && !hot;
    const reach = noise ? 20 : 0;   // the jitter is -10..+10
    let top = -Infinity;
    this.nodes = 0;
    this.rootPly = chess.history.length;
    this.killers = [];
    this.maxQ = 0;
    // `exact`: the depth asked for, not deepened in a simple position.
    const effDepth = o.exact ? this.clampDepth(depth) : this.adaptiveDepth(chess, this.clampDepth(depth));
    const moves = this.orderMoves(chess, chess.legalMoves());
    const evals = [];
    let best = null;
    for (const m of moves) {
      // SAN must be built BEFORE makeMove (needs pre-move state).
      const san = chess.moveToSan(m);
      chess.makeMove(m);
      const floor = prune ? top - reach - 1 : -Infinity;
      const raw = -this.negamax(chess, effDepth - 1, -Infinity, -floor);
      chess.undoMove();
      if (raw > top) top = raw;
      // Skip the jitter on mate scores so the fastest mate is always chosen.
      const jitter = (noise && raw < 99000) ? Math.floor(rng() * 21) - 10 : 0;
      const v = raw + jitter;
      if (!best || v > best.v) best = { move: m, san, raw, v };
      evals.push({ move: m, san, raw, v });
    }
    if (hot && evals.length) best = o.grab || o.missMate || o.missThreat ? this.humanPick(chess, evals, o, rng) : this.sample(evals, o.temperature, rng);
    return { evals, best, effDepth };
  },

  // A weak level's pick with three of a beginner's habits on top of sample():
  // `missMate`, the chance a mate it sees is overlooked this turn (any move
  // that mates is then left out); `missThreat`, the chance a mate in one it
  // sees coming is overlooked this turn (each move that allows one is then
  // judged by the board it leaves, as if the reply weren't there); and
  // `grab`, the chance that, with a piece (a knight or more) to take for
  // free, it takes it. A capture is free when
  // it scores at least FREE_SHARE of the piece's value above the best move
  // that captures nothing, so the piece isn't won back. sample() alone treats
  // a free queen as one good move among thirty, and often leaves it.
  FREE_SHARE: 0.75,
  humanPick(chess, evals, o, rng) {
    let pool = evals;
    if (o.missThreat && rng() < o.missThreat) {
      pool = pool.map((e) => {
        if (e.raw !== -(this.MATE - 2)) return e;
        chess.makeMove(e.move);
        const raw = -this.evaluate(chess);
        chess.undoMove();
        return { ...e, raw, v: raw };
      });
    }
    if (o.missMate && rng() < o.missMate) {
      const unseen = pool.filter((e) => e.raw < 99000);
      if (unseen.length) pool = unseen;
    }
    if (pool.some((e) => e.raw >= 99000)) return this.sample(pool, o.temperature, rng);
    if (o.grab) {
      const quiet = pool.filter((e) => !e.move.capture);
      const bar = quiet.length ? Math.max(...quiet.map((e) => e.raw)) : -Infinity;
      const free = pool.filter((e) => {
        const victim = e.move.capture && !e.move.enpassant ? chess.squares[e.move.to] : null;
        const values = this.valuesOf(chess);
        const value = victim ? values[victim.t] : 0;
        return value >= values.n && e.raw - bar >= value * this.FREE_SHARE;
      });
      if (free.length && rng() < o.grab) return free.reduce((a, b) => (b.raw > a.raw ? b : a));
    }
    return this.sample(pool, o.temperature, rng);
  },

  // Weaker play: every root move is a candidate, weighted exp(-loss / T) where
  // loss is how far its score falls short of the best. A move T centipawns
  // worse is e (about 2.7) times less likely than the best one, so small slips
  // are common and big blunders rare. Mate scores are left as they are, so a
  // mate the search sees is always taken and one it sees coming always dodged;
  // at these levels the depth decides which mates get missed (humanPick's
  // `missMate` and `missThreat` miss some of the others).
  sample(evals, temperature, rng) {
    let top = -Infinity;
    for (const e of evals) if (e.raw > top) top = e.raw;
    const weights = evals.map(e => Math.exp((e.raw - top) / temperature));
    let r = rng() * weights.reduce((a, b) => a + b, 0);
    for (let i = 0; i < evals.length; i++) {
      r -= weights[i];
      if (r < 0) return evals[i];
    }
    return evals[evals.length - 1];  // rounding left r at exactly 0
  },

  getBestMove(chess, depth, opts) {
    // Hidden Armies: LorFish plays from what it sees. It searches a board on
    // which each token is its best guess (hiddenGuess), and plays the move
    // found there, which is legal on the real board too: its own pieces and
    // the squares taken are the same.
    if (chess.isHidden && !chess.hiddenSeen && !chess.guessed) {
      const m = this.getBestMove(this.hiddenGuess(chess, chess.turn), depth, opts);
      return m && chess.findMove(m.from, m.to, m.promo);
    }
    const t0 = performance.now();
    const { evals, best, effDepth } = this.searchRoot(chess, depth, Object.assign({ noise: true, prune: true }, opts));
    const dt = ((performance.now() - t0) / 1000).toFixed(3);
    const sorted = evals.slice().sort((a, b) => b.v - a.v);
    const side = chess.turn === W ? 'White' : 'Black';
    const depthStr = effDepth === depth ? `depth=${depth}` : `depth=${depth} → ${effDepth}`;
    const hotStr = opts && opts.temperature > 0 ? `, T=${opts.temperature}` : '';
    console.log(`LorFish evals (${side} to move, ${depthStr}${hotStr}):`);
    for (const e of sorted) console.log(`  ${e.san.padEnd(8)} ${e.v}  [raw=${e.raw}]`);
    console.log(`played=${best ? best.san : '-'} nodes=${this.nodes} time=${dt}s maxQ=${this.maxQ}`);
    // Elemental Chess: with no move at all, an ability may still open one
    // (a check only a Wind or a Stone answers); the plain move then scores
    // as no move.
    if (!best) return chess.isElemental ? this.pickAbility(chess, depth, { raw: -Infinity }) : null;
    // Duck Chess: the move, then the duck (none after taking the king).
    if (chess.isDuck) {
      const target = chess.squares[best.move.to];
      if (!(target && target.t === 'k')) return { ...best.move, duck: this.placeDuck(chess, best.move) };
    }
    // Hand and Brain Duel: the move, then the type the other side must move.
    if (chess.isHandBrainDuel) return chess.withName(best.move, this.pickName(chess, best.move, opts));
    // Elemental Chess: the move, or an ability and a move if that is better.
    if (chess.isElemental) return this.pickAbility(chess, depth, best) || best.move;
    return best.move;
  },

  // Elemental Chess: whether to use an ability before moving, and which. The
  // search itself never uses one (abilities a ply would multiply the tree by
  // the targets), so they are weighed here, at the root: each target of each
  // ability LorFish can pay for is tried with a one-ply look, the two best
  // are searched as deeply as the plain move was, and one is used only if
  // its score, less ABILITY_COST_CP for each point of energy it costs, beats
  // the plain move's (-Infinity when there is no plain move: then any turn
  // found wins). Returns the turn, or null to play `plain` as it is.
  // Shadow changes nothing on the board, so the search can't see what it
  // does: it is worth the dearest ability it stops the other side paying for
  // on its next turn, at the same rate, and nothing if it stops none (drained
  // energy for its own sake had LorFish drain every chance it got).
  ABILITY_COST_CP: 15,
  pickAbility(chess, depth, plain) {
    const tries = [];
    const them = chess.turn === W ? B : W;
    for (const e of chess.abilitiesOf(chess.turn)) {
      for (const sq of chess.abilityTargets(e.type)) {
        const ability = { type: e.type, sq };
        const before = chess.energy[them];
        const rec = chess.applyAbility(ability);
        const cost = (e.cost - this.denied(chess, them, before)) * this.ABILITY_COST_CP;
        // One ply only: deepened in an endgame like any search, the look at
        // each of a Stone's forty-odd squares took a move to 18 s.
        const quick = this.searchRoot(chess, 1, { exact: true }).best;
        chess.revertAbility(rec);
        if (quick) tries.push({ ability, cost, quick: quick.raw - cost });
      }
    }
    tries.sort((a, b) => b.quick - a.quick);
    let best = null, bestScore = plain.raw;
    for (const t of tries.slice(0, 2)) {
      const rec = chess.applyAbility(t.ability);
      const found = this.searchRoot(chess, depth, { prune: true }).best;
      chess.revertAbility(rec);
      if (found && found.raw - t.cost > bestScore) {
        bestScore = found.raw - t.cost;
        best = { ...found.move, ability: t.ability };
      }
    }
    return best;
  },

  // The cost of the dearest of `them`'s abilities it could pay for on its next
  // turn with `before` energy but can't with what it has now, or 0.
  denied(chess, them, before) {
    let most = 0;
    for (const e of chess.abilitiesOf(them)) {
      if (before + 1 >= e.cost && chess.energy[them] + 1 < e.cost) most = Math.max(most, e.cost);
    }
    return most;
  },

  // Hidden Armies: the board as `side` might guess it, from what it has seen
  // of the real one (`chess`): its own pieces, the other side's revealed ones
  // and where every token stands, what each token's moves allow it to be
  // (`could`), how often it has moved, and every piece taken (a capture shows
  // the victim). Never a token's type. What the other side has left to place
  // is its sixteen less what is gone and what is shown. The king goes to a
  // token that could be one and has moved least, deepest in its own ranks
  // and nearest the centre; then the pawns to the tokens that could be pawns,
  // the most advanced first; then the rest, strongest first, to the tokens
  // with the fewest possibilities first. The result is a Chess of its own,
  // marked `guessed`.
  hiddenGuess(chess, side) {
    const enemy = side === W ? B : W;
    const pool = { p: 8, n: 2, b: 2, r: 2, q: 1, k: 1 };
    for (const h of chess.history) if (h.captured && h.captured.c === enemy && pool[h.captured.t] > 0) pool[h.captured.t]--;
    const tokens = [];
    for (let sq = 0; sq < 64; sq++) {
      const p = chess.squares[sq];
      if (!p || p.c !== enemy) continue;
      if (p.revealed) { if (pool[p.t] > 0) pool[p.t]--; continue; }
      tokens.push({ sq, could: p.could || 'pnbrqk', moves: p.moves || 0, depth: enemy === W ? sq >> 3 : 7 - (sq >> 3) });
    }
    const guess = new Map();
    const give = (tok, t) => { guess.set(tok.sq, t); pool[t]--; };
    const open = () => tokens.filter((tok) => !guess.has(tok.sq));
    if (chess.isFortress) this.fortressGuess(chess, enemy, tokens, guess);
    else if (pool.k > 0) {
      const kings = open().filter((tok) => tok.could.includes('k'))
        .sort((a, b) => a.moves - b.moves || a.depth - b.depth || Math.abs((a.sq & 7) - 3.5) - Math.abs((b.sq & 7) - 3.5));
      if (kings.length) give(kings[0], 'k');
    }
    for (const tok of chess.isFortress ? [] : open().filter((x) => x.could.includes('p')).sort((a, b) => b.depth - a.depth)) {
      if (pool.p > 0) give(tok, 'p');
    }
    for (const tok of chess.isFortress ? [] : open().sort((a, b) => a.could.length - b.could.length)) {
      const t = ['q', 'r', 'b', 'n', 'k', 'p'].find((x) => pool[x] > 0 && tok.could.includes(x))
        || ['q', 'r', 'b', 'n'].find((x) => pool[x] > 0) || 'n';
      guess.set(tok.sq, t);
      if (pool[t] > 0) pool[t]--;
    }
    let board = '';
    for (let r = 7; r >= 0; r--) {
      let empty = 0;
      for (let f = 0; f < 8; f++) {
        const sq = r * 8 + f, p = chess.squares[sq];
        if (!p) { empty++; continue; }
        if (empty) { board += empty; empty = 0; }
        const t = guess.has(sq) ? guess.get(sq) : p.t;
        board += p.c === W ? t.toUpperCase() : t;
      }
      if (empty) board += empty;
      if (r > 0) board += '/';
    }
    // Hidden Fortress: `side`'s own mines are on it, as pieces; the other's
    // are among the tokens, guessed as pieces. (Charging a capture of an
    // unmoved token for the chance of a mine made LorFish weaker: one of
    // those tokens is the flag. See design.md.)
    const out = new Chess().setVariant(chess.variant);
    out.loadFen(`${board} ${chess.turn === W ? 'w' : 'b'} - - ${chess.halfmove} ${chess.fullmove}`);
    out.guessed = true;
    return out;
  },

  // Hidden Fortress: the army was bought, so there is no list of sixteen to
  // share out, only the budget: 39 less what the other side has lost and what
  // it has shown. The flag never moves, so it is a token that hasn't, the
  // deepest and most central. The rest, those its moves narrow down most
  // first: pawns for tokens that could be pawns, off the back rank, while
  // what is left to spend is under 3.5 a token; otherwise the cheapest piece
  // its moves allow.
  FORTRESS_COST: { p: 1, n: 3, b: 3, r: 5, q: 9, k: 0 },
  fortressGuess(chess, enemy, tokens, guess) {
    const cost = this.FORTRESS_COST;
    let budget = 39;
    for (const h of chess.history) {
      if (h.captured && h.captured.c === enemy) budget -= cost[h.captured.t] || 0;
      if (h.mineBlast && h.mineBlast.piece.c === enemy) budget -= cost[h.mineBlast.piece.t] || 0;
    }
    for (const p of chess.squares) if (p && p.c === enemy && p.revealed) budget -= cost[p.t] || 0;
    const flag = tokens.filter((tok) => tok.moves === 0 && tok.could.includes('k'))
      .sort((a, b) => a.depth - b.depth || Math.abs((a.sq & 7) - 3.5) - Math.abs((b.sq & 7) - 3.5))[0];
    if (flag) guess.set(flag.sq, 'k');
    const rest = tokens.filter((tok) => !guess.has(tok.sq))
      .sort((a, b) => a.could.length - b.could.length || b.depth - a.depth);
    rest.forEach((tok, i) => {
      const per = Math.max(0, budget) / (rest.length - i);
      const t = tok.could.length === 1 ? tok.could
        : tok.could.includes('p') && tok.depth > 0 && per < 3.5 ? 'p'
          : ['n', 'b', 'r', 'q', 'p'].find((x) => tok.could.includes(x)) || 'n';
      guess.set(tok.sq, t === 'k' || t === 'm' ? 'n' : t);
      budget -= cost[t] || 0;
    });
  },

  // Hand and Brain Duel: which type to name for the other side after `move`.
  // The search plays on as if nothing were named (a name a ply would multiply
  // the tree sixfold), so it is chosen here, a ply deep: for each type, the
  // other side's best move of it, each answered by our capture search, and
  // the type whose best is worst for them; between equals the one with the
  // fewest moves. A reply that repeats the position counts a little in their
  // favour (NAME_CONTEMPT): naming a piece with a single move back and forth
  // would otherwise freeze both sides into a threefold draw from an even
  // position. A level that plays with a temperature names with it too
  // (`opts.temperature`, `opts.rng`, as `sample` picks moves), so the weaker
  // levels name less well as well as move less well. Null when there is
  // nothing to name (withName fills in a single type).
  NAME_CONTEMPT: 150,
  pickName(chess, move, opts) {
    const types = chess.nameTypes(move);
    if (types.length < 2) return null;
    chess.makeMove(move);
    let best = types[0], bestScore = Infinity;
    const scored = [];
    try {
      for (const t of types) {
        chess.dealt = t;
        const replies = chess.legalMoves();
        let theirs = -Infinity;
        for (const m of replies) {
          chess.makeMove(m);
          const repeated = (chess.positionCounts.get(chess.positionKey()) || 0) >= 2;
          const v = repeated ? this.NAME_CONTEMPT : -this.quiescence(chess, -Infinity, Infinity, 0);
          chess.undoMove();
          if (v > theirs) theirs = v;
        }
        const score = theirs * 100 + replies.length;
        scored.push({ t, raw: -theirs });
        if (score < bestScore) { bestScore = score; best = t; }
      }
    } finally {
      chess.undoMove();   // the name goes back with the move
    }
    if (opts && opts.temperature > 0) return this.sample(scored, opts.temperature, opts.rng || Math.random).t;
    return best;
  },

  // Duck Chess: where to put the duck after `move`. The search keeps the duck
  // where it is (a duck move a ply would multiply the tree sixtyfold), so it
  // is placed here, on the square that leaves the other side's best answer
  // worst, judged by the capture search: it blocks a threat to the king or a
  // piece first. Ties go to the first square, a1 onwards.
  placeDuck(chess, move) {
    const squares = chess.duckSquares(move);
    chess.makeMove(move, false);
    let best = squares[0], bestScore = Infinity;
    try {
      for (const sq of squares) {
        chess.duck = sq;
        const score = this.quiescence(chess, -Infinity, Infinity, 0);   // the other side's view
        if (score < bestScore) { bestScore = score; best = sq; }
      }
    } finally {
      chess.undoMove();   // the duck goes back with the move
    }
    return best;
  },

  // Deterministic assessment of one position, used by the test suite and its
  // puzzle runs (game review moved to Stockfish). `score` is in
  // centipawns from the SIDE TO MOVE's point of view (negamax convention);
  // magnitudes near 99000 are mate. Returns null when there is nothing to
  // search — the game is already over in this position. Silent: callers run it
  // over many positions and getBestMove's logging would drown the console.
  analyse(chess, depth) {
    const { best, effDepth } = this.searchRoot(chess, depth, { noise: false });
    if (!best) return null;
    return {
      score: best.raw,
      depth: effDepth,
      san: best.san,
      // Castling carries its rook square, so callers can spell the move the
      // way the server and the game records do (see Chess.findMove).
      move: {
        from: best.move.from,
        to: best.move.to,
        promo: best.move.promo || null,
        castle: best.move.castle || null,
        rookFrom: best.move.rookFrom != null ? best.move.rookFrom : null,
      },
    };
  },
};

// --- UMD export. In the browser/worker, W/B/Chess resolve lexically from
// chess.js (same global scope). Under Node `require`, module scopes are
// isolated, so surface chess.js's globals on globalThis before any search runs
// (LorFish references bare W/B; callers do `new Chess`). ---
if (typeof module !== 'undefined' && module.exports) {
  const chessModule = require('./chess.js');
  globalThis.W = chessModule.W;
  globalThis.B = chessModule.B;
  globalThis.Chess = chessModule.Chess;
  module.exports = { LorFish };
}
