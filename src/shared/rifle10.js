"use strict";

// The engine for WWII Chess (variant 'rifle10'), ours: Rifle Chess on a
// board of ten files (a–j) and ten ranks, with armies bought and set up as
// in Hidden Fortress, and played by Hidden Armies' rules, in the open.
//
//   - A capture is a shot: the piece that captures stays where it stands and
//     its target is removed. A pawn shoots diagonally forward, as it
//     captures; one that shoots onto the last rank stays a pawn.
//   - Shooting the king wins ("king captured"). There is no check, so every
//     move is legal, a king's included; no castling and no en passant. A
//     pawn steps two from its own second rank only, and promotes on the
//     last rank (to a queen, rook, bishop or knight). A side with no legal
//     move has lost ("out of moves"). Threefold repetition, fifty moves
//     without a pawn move or a shot, and two bare kings draw.
//   - Each player buys an army on 47 points (pawn 1, knight and bishop 3,
//     rook 5, queen 9; the king is free), which is what the usual army here
//     costs: ten pawns, three knights, three bishops, two rooks and a queen.
//     It goes anywhere on the player's three nearest ranks, no pawn on the
//     back rank. A setup is those 30 squares, the back rank first, files a
//     to j: a type, or "." for empty. The players set up in secret (the
//     catalogue's `freeSetup`); then both armies are on show.
//   - The armies are WWII's (UNIT_NAMES): the king is the HQ, the queen a
//     heavy tank, a rook a tank, a bishop an artillery gun, a knight a jeep
//     and a pawn infantry (the pictures are looks.js's). Moves are written
//     with chess's letters, and three units don't move as their chess piece
//     does:
//   - Artillery (the bishop) steps one square any way, onto an empty one,
//     and shoots only from afar: a piece exactly two or three squares away
//     along a rank, file or diagonal, over anything in between.
//   - A tank (the rook) moves and shoots as a rook, but at most four squares
//     (TANK_RANGE); the heavy tank (the queen) as a queen, at most three
//     (HEAVY_RANGE).
//   - Tanks and the heavy tank are armoured: only a tank, heavy tank or
//     artillery can shoot one, never infantry, a jeep or the HQ (canShoot).
//
// A chess.js lookalike where the game page, the server and the stored record
// need one (squares, turn, history, legalMoves, findMove, makeMove, undoMove,
// moveToSan, fen, loadFen, result, termination, ...), so they handle this
// game as they do any other; only what a 10x10 board changes is its own:
// squares are numbered rank * 10 + file (a1 = 0, j10 = 99), and a FEN has
// ten ranks of ten, a run of ten empty squares written "10".
//
// Loaded as a browser <script> or a worker's importScripts, and as a Node
// `require`. Nothing in it needs chess.js.

const Rifle10 = (function () {
  const W = 'w', B = 'b';
  const N = 10;
  const SIZE = N * N;
  const FILES = 'abcdefghij';
  const PROMOTIONS = ['q', 'r', 'b', 'n'];
  // What each piece costs an army, and what an army may cost in all: the
  // usual one's price (STANDARD_SETUP). The king is free.
  const COST = { p: 1, n: 3, b: 3, r: 5, q: 9 };
  const BUDGET = 47;
  // A setup is a side's three nearest ranks.
  const SETUP_RANKS = 3;
  const SETUP_LEN = SETUP_RANKS * N;
  const STANDARD_SETUP = 'rnbnqkbnbr' + 'pppppppppp' + '..........';

  const fileOf = (sq) => sq % N;
  const rankOf = (sq) => (sq - (sq % N)) / N;
  const sqIdx = (f, r) => r * N + f;
  const inBoard = (f, r) => f >= 0 && f < N && r >= 0 && r < N;
  const opp = (c) => (c === W ? B : W);
  const nameOf = (sq) => FILES[fileOf(sq)] + (rankOf(sq) + 1);
  // "e10" -> 94; -1 for anything that is not a square here.
  const squareOf = (name) => {
    const m = /^([a-j])(10|[1-9])$/.exec(String(name));
    return m ? sqIdx(FILES.indexOf(m[1]), Number(m[2]) - 1) : -1;
  };

  const KNIGHT = [[1, 2], [2, 1], [2, -1], [1, -2], [-1, -2], [-2, -1], [-2, 1], [-1, 2]];
  const ORTHO = [[1, 0], [-1, 0], [0, 1], [0, -1]];
  const DIAG = [[1, 1], [1, -1], [-1, 1], [-1, -1]];
  const ALL = ORTHO.concat(DIAG);
  // How far artillery shoots: this many squares away, over what is between.
  const ARTILLERY_RANGE = [2, 3];
  // How far a tank and the heavy tank go, and shoot, in one move.
  const TANK_RANGE = 4;
  const HEAVY_RANGE = 3;
  // The armoured, and what can shoot through their armour.
  const ARMOURED = new Set(['r', 'q']);
  const PIERCES_ARMOUR = new Set(['r', 'q', 'b']);
  // May a piece of type `shooter` shoot the piece `target`?
  const canShoot = (shooter, target) => !ARMOURED.has(target.t) || PIERCES_ARMOUR.has(shooter);

  // A square taken as a move gives it: its number, or its name ("e4").
  const toSquare = (s) => (typeof s === 'string' ? squareOf(s) : Number.isInteger(s) && s >= 0 && s < SIZE ? s : -1);

  class Rifle10 {
    constructor() {
      this.variant = 'rifle10';
      this.reset();
    }

    // What the game page and the server ask of any engine to tell which rules
    // they hold: a shot leaves the shooter where it stands (isRifle), on a
    // board ten squares across (size).
    get isRifle() { return true; }
    get isRifle10() { return true; }
    get size() { return N; }

    // The rules never change: the variant is the engine.
    setVariant() { return this; }

    // The usual armies, both sides, White to move.
    reset() {
      this.loadFen(Rifle10.setupFen(STANDARD_SETUP, STANDARD_SETUP));
    }

    // ---- positions ----

    // A FEN of ten ranks, the tenth first, each of ten squares ("10" for a
    // rank with nothing on it), then the side to move, "-" for castling and
    // en passant (there are none), the halfmove clock and the move number.
    loadFen(fen) {
      const parts = String(fen).trim().split(/\s+/);
      if (parts.length !== 6) throw new Error('FEN: six fields, please');
      const ranks = parts[0].split('/');
      if (ranks.length !== N) throw new Error(`FEN: ${N} ranks, please`);
      const squares = new Array(SIZE).fill(null);
      ranks.forEach((row, i) => {
        const r = N - 1 - i;
        let f = 0;
        const tokens = row.match(/\d+|[^\d]/g) || [];
        for (const tok of tokens) {
          if (/^\d+$/.test(tok)) {
            const n = Number(tok);
            if (n < 1 || tok[0] === '0') throw new Error(`FEN: "${tok}" is no count of empty squares`);
            f += n;
          } else {
            const t = tok.toLowerCase();
            if (!'pnbrqk'.includes(t)) throw new Error(`FEN: "${tok}" is no piece`);
            if (f >= N) throw new Error(`FEN: rank ${r + 1} is too long`);
            squares[sqIdx(f, r)] = { t, c: tok === t ? B : W };
            f++;
          }
          if (f > N) throw new Error(`FEN: rank ${r + 1} is too long`);
        }
        if (f !== N) throw new Error(`FEN: rank ${r + 1} is too short`);
      });
      if (parts[1] !== 'w' && parts[1] !== 'b') throw new Error('FEN: the side to move is "w" or "b"');
      if (parts[2] !== '-' || parts[3] !== '-') throw new Error('FEN: no castling or en passant here');
      const halfmove = Number(parts[4]), fullmove = Number(parts[5]);
      if (!Number.isInteger(halfmove) || halfmove < 0) throw new Error('FEN: a bad halfmove clock');
      if (!Number.isInteger(fullmove) || fullmove < 1) throw new Error('FEN: a bad move number');
      for (const c of [W, B]) {
        if (squares.filter((p) => p && p.c === c && p.t === 'k').length > 1) throw new Error('FEN: one king a side at most');
      }
      for (let f = 0; f < N; f++) {
        const back = [squares[sqIdx(f, 0)], squares[sqIdx(f, N - 1)]];
        if (back.some((p) => p && p.t === 'p')) throw new Error('FEN: no pawn on the first or last rank');
      }
      this.squares = squares;
      this.turn = parts[1];
      this.halfmove = halfmove;
      this.fullmove = fullmove;
      this.history = [];
      this.positionCounts = new Map([[this.positionKey(), 1]]);
    }

    fen() {
      return `${this.boardFen()} ${this.turn} - - ${this.halfmove} ${this.fullmove}`;
    }

    boardFen() {
      const rows = [];
      for (let r = N - 1; r >= 0; r--) {
        let row = '', empty = 0;
        for (let f = 0; f < N; f++) {
          const p = this.squares[sqIdx(f, r)];
          if (!p) { empty++; continue; }
          if (empty) { row += empty; empty = 0; }
          row += p.c === W ? p.t.toUpperCase() : p.t;
        }
        rows.push(row + (empty || ''));
      }
      return rows.join('/');
    }

    // What makes two positions the same for repetition: the board and the
    // side to move (there is no castling or en passant to differ by).
    positionKey() {
      return this.boardFen() + ' ' + this.turn;
    }

    // ---- moves ----

    // Every move `c` has (the side to move's by default), and none once a
    // king is gone: the game is over.
    legalMoves(forColor) {
      const c = forColor || this.turn;
      if (this.kingMissing(W) || this.kingMissing(B)) return [];
      const moves = [];
      for (let sq = 0; sq < SIZE; sq++) {
        const p = this.squares[sq];
        if (p && p.c === c) this.movesFrom(sq, p, moves);
      }
      return moves;
    }

    // The moves of the piece `p` on `sq`, pushed onto `out`. A capture is
    // a shot (capture: true), which makeMove leaves the shooter for.
    movesFrom(sq, p, out) {
      const f = fileOf(sq), r = rankOf(sq);
      const add = (to, capture, promo) => out.push({ from: sq, to, piece: p.t, color: p.c, capture, promo: promo || null, files: N });
      const target = (nf, nr) => {
        if (!inBoard(nf, nr)) return;
        const to = sqIdx(nf, nr), q = this.squares[to];
        if (!q) add(to, false);
        else if (q.c !== p.c && canShoot(p.t, q)) add(to, true);
      };
      switch (p.t) {
        case 'p': {
          const dir = p.c === W ? 1 : -1;
          const last = p.c === W ? N - 1 : 0;
          const ahead = r + dir;
          if (inBoard(f, ahead) && !this.squares[sqIdx(f, ahead)]) {
            const to = sqIdx(f, ahead);
            if (ahead === last) for (const t of PROMOTIONS) add(to, false, t);
            else {
              add(to, false);
              const two = r + 2 * dir;
              if (r === (p.c === W ? 1 : N - 2) && !this.squares[sqIdx(f, two)]) add(sqIdx(f, two), false);
            }
          }
          // A shot onto the last rank leaves the pawn where it is: no promotion.
          for (const df of [-1, 1]) {
            if (!inBoard(f + df, ahead)) continue;
            const q = this.squares[sqIdx(f + df, ahead)];
            if (q && q.c !== p.c && canShoot('p', q)) add(sqIdx(f + df, ahead), true);
          }
          break;
        }
        case 'n':
          for (const [df, dr] of KNIGHT) target(f + df, r + dr);
          break;
        case 'k':
          for (const [df, dr] of ALL) target(f + df, r + dr);
          break;
        case 'b':
          // A step onto an empty square, and shots from afar over anything.
          for (const [df, dr] of ALL) {
            if (inBoard(f + df, r + dr) && !this.squares[sqIdx(f + df, r + dr)]) add(sqIdx(f + df, r + dr), false);
            for (const d of ARTILLERY_RANGE) {
              const nf = f + d * df, nr = r + d * dr;
              if (!inBoard(nf, nr)) break;
              const q = this.squares[sqIdx(nf, nr)];
              if (q && q.c !== p.c) add(sqIdx(nf, nr), true);
            }
          }
          break;
        default: {
          // The tank four squares, the heavy tank three; both pierce armour.
          const dirs = p.t === 'r' ? ORTHO : ALL;
          const reach = p.t === 'q' ? HEAVY_RANGE : TANK_RANGE;
          for (const [df, dr] of dirs) {
            let nf = f + df, nr = r + dr;
            for (let d = 1; d <= reach && inBoard(nf, nr); d++) {
              const to = sqIdx(nf, nr), q = this.squares[to];
              if (!q) add(to, false);
              else {
                if (q.c !== p.c) add(to, true);
                break;
              }
              nf += df;
              nr += dr;
            }
          }
        }
      }
    }

    // Shots only, the side to move's: the capture search's moves.
    captureMoves() {
      return this.legalMoves().filter((m) => m.capture);
    }

    // The legal move from `from` to `to` (numbers, or names such as "e4"),
    // with that promotion or none, or null.
    findMove(from, to, promo) {
      const a = toSquare(from), b = toSquare(to);
      if (a < 0 || b < 0) return null;
      const p = this.squares[a];
      if (!p || p.c !== this.turn || this.kingMissing(W) || this.kingMissing(B)) return null;
      const moves = [];
      this.movesFrom(a, p, moves);
      return moves.find((m) => m.to === b && (promo ? m.promo === promo : !m.promo)) || null;
    }

    // There are no pockets to drop from: a drop is never a move here.
    findDrop() { return null; }

    makeMove(m, track = true) {
      const piece = this.squares[m.from];
      const captured = m.capture ? this.squares[m.to] : null;
      const entry = {
        move: m, captured, piece: piece.t, mover: piece, shot: !!captured,
        halfmove: this.halfmove, fullmove: this.fullmove, turn: this.turn, tracked: track, key: null,
      };
      this.history.push(entry);
      if (captured) {
        // The target goes, the shooter stays.
        this.squares[m.to] = null;
      } else {
        this.squares[m.from] = null;
        this.squares[m.to] = m.promo ? { t: m.promo, c: piece.c } : piece;
      }
      this.halfmove = piece.t === 'p' || captured ? 0 : this.halfmove + 1;
      if (this.turn === B) this.fullmove++;
      this.turn = opp(this.turn);
      if (track) {
        entry.key = this.positionKey();
        this.positionCounts.set(entry.key, (this.positionCounts.get(entry.key) || 0) + 1);
      }
      return entry;
    }

    undoMove() {
      const h = this.history.pop();
      if (!h) return null;
      if (h.tracked && h.key) {
        const n = this.positionCounts.get(h.key) || 0;
        if (n <= 1) this.positionCounts.delete(h.key);
        else this.positionCounts.set(h.key, n - 1);
      }
      const m = h.move;
      if (h.captured) this.squares[m.to] = h.captured;
      else {
        // The piece itself, not a copy, back where it was (a promotion's pawn).
        this.squares[m.from] = h.mover;
        this.squares[m.to] = null;
      }
      this.halfmove = h.halfmove;
      this.fullmove = h.fullmove;
      this.turn = h.turn;
      return m;
    }

    // SAN, before the move is made: the piece's letter (none for a pawn),
    // its file, rank or square where another of its kind could go there too,
    // "x" for a shot (a pawn's from its file), the square, "=Q" for a
    // promotion. No check to mark: there is none.
    moveToSan(m) {
      const piece = this.squares[m.from];
      if (piece.t === 'p') {
        return (m.capture ? FILES[fileOf(m.from)] + 'x' : '') + nameOf(m.to) + (m.promo ? '=' + m.promo.toUpperCase() : '');
      }
      let san = piece.t.toUpperCase();
      const rivals = this.legalMoves(piece.c).filter((o) => o.to === m.to && o.from !== m.from && o.piece === piece.t);
      if (rivals.length) {
        const sameFile = rivals.some((o) => fileOf(o.from) === fileOf(m.from));
        const sameRank = rivals.some((o) => rankOf(o.from) === rankOf(m.from));
        if (!sameFile) san += FILES[fileOf(m.from)];
        else if (!sameRank) san += String(rankOf(m.from) + 1);
        else san += nameOf(m.from);
      }
      return san + (m.capture ? 'x' : '') + nameOf(m.to);
    }

    // A move as stored: its squares by name and a promotion letter
    // ("e2e4", "j9j10q"). formatUci writes it the same way.
    static moveText(m) {
      return nameOf(m.from) + nameOf(m.to) + (m.promo || '');
    }

    // The legal move a stored text names here, or null.
    moveFromText(text) {
      const m = /^([a-j](?:10|[1-9]))([a-j](?:10|[1-9]))([qrbn]?)$/.exec(String(text));
      return m ? this.findMove(m[1], m[2], m[3] || null) : null;
    }

    // Where a premove from `sq` may be aimed: every square its piece could
    // reach on an empty board, as the game page offers premoves in any game.
    premoveTargets(sq) {
      const p = this.squares[sq];
      if (!p) return [];
      const out = [];
      const f = fileOf(sq), r = rankOf(sq);
      const add = (nf, nr) => { if (inBoard(nf, nr)) out.push(sqIdx(nf, nr)); };
      switch (p.t) {
        case 'p': {
          const dir = p.c === W ? 1 : -1;
          add(f, r + dir);
          if (r === (p.c === W ? 1 : N - 2)) add(f, r + 2 * dir);
          add(f - 1, r + dir);
          add(f + 1, r + dir);
          break;
        }
        case 'n': for (const [df, dr] of KNIGHT) add(f + df, r + dr); break;
        case 'k': for (const [df, dr] of ALL) add(f + df, r + dr); break;
        case 'b':
          for (const [df, dr] of ALL) for (const d of [1, ...ARTILLERY_RANGE]) add(f + d * df, r + d * dr);
          break;
        default: {
          const dirs = p.t === 'r' ? ORTHO : ALL;
          const reach = p.t === 'q' ? HEAVY_RANGE : TANK_RANGE;
          for (const [df, dr] of dirs) {
            for (let d = 1, nf = f + df, nr = r + dr; d <= reach && inBoard(nf, nr); d++, nf += df, nr += dr) out.push(sqIdx(nf, nr));
          }
        }
      }
      return out;
    }

    // ---- how a game ends ----

    findKing(c) {
      for (let sq = 0; sq < SIZE; sq++) {
        const p = this.squares[sq];
        if (p && p.t === 'k' && p.c === c) return sq;
      }
      return -1;
    }
    kingMissing(c) { return this.findKing(c) === -1; }

    // No check, so no mate and no stalemate: a side with no move has lost.
    inCheck() { return false; }
    isCheckmate() { return false; }
    isStalemate() { return false; }

    // Two bare kings: neither can ever shoot the other.
    isInsufficientMaterial() {
      return this.squares.every((p) => !p || p.t === 'k');
    }
    // Could `c` still win, should the other side's time run out? With any
    // piece besides its king; a bare king can't take a king that keeps away.
    hasMatingMaterial(c) {
      return this.squares.some((p) => p && p.c === c && p.t !== 'k');
    }
    isThreefoldRepetition() {
      return (this.positionCounts.get(this.positionKey()) || 0) >= 3;
    }

    isGameOver() {
      return this.kingMissing(W) || this.kingMissing(B)
        || this.isInsufficientMaterial()
        || this.legalMoves().length === 0
        || this.isThreefoldRepetition()
        || this.halfmove >= 100;
    }

    // How the game ended, as recorded (games.termination), or null.
    termination() {
      if (this.kingMissing(W) || this.kingMissing(B)) return 'king captured';
      if (this.isInsufficientMaterial()) return 'insufficient';
      if (this.legalMoves().length === 0) return 'out of moves';
      if (this.isThreefoldRepetition()) return 'threefold';
      if (this.halfmove >= 100) return 'fifty-move';
      return null;
    }

    result() {
      if (this.kingMissing(W)) return '0-1';
      if (this.kingMissing(B)) return '1-0';
      if (this.isInsufficientMaterial()) return '1/2-1/2';
      if (this.legalMoves().length === 0) return this.turn === W ? '0-1' : '1-0';
      return this.isGameOver() ? '1/2-1/2' : '*';
    }

    // ---- setups ----

    // The usual army: ten pawns before the back rank, the pieces behind.
    static standardSetup() { return STANDARD_SETUP; }

    // What a setup's army costs.
    static setupCost(setup) {
      let n = 0;
      for (const ch of String(setup)) n += COST[ch] || 0;
      return n;
    }

    // The reason a setup is refused, or null. One king, the rest bought
    // within the budget, at least one piece besides the king, and no pawn
    // on the back rank.
    static setupError(setup) {
      if (typeof setup !== 'string' || !new RegExp(`^[pnbrqk.]{${SETUP_LEN}}$`).test(setup)) {
        return `A setup is ${SETUP_LEN} squares: your three nearest ranks.`;
      }
      const kings = [...setup].filter((ch) => ch === 'k').length;
      if (kings !== 1) return 'Place your HQ: exactly one.';
      if (Rifle10.setupCost(setup) > BUDGET) return `Your army costs more than ${BUDGET} points.`;
      if (!/[pnbrq]/.test(setup)) return 'Buy at least one unit besides the HQ.';
      if (setup.slice(0, N).includes('p')) return 'No infantry may stand on your back rank.';
      return null;
    }

    // The start from both setups: White's three nearest ranks and Black's,
    // each file a to j, White to move.
    static setupFen(white, black) {
      const c = Object.create(Rifle10.prototype);
      c.squares = new Array(SIZE).fill(null);
      for (let i = 0; i < SETUP_LEN; i++) {
        const f = i % N, off = (i - f) / N;
        if (white[i] !== '.') c.squares[sqIdx(f, off)] = { t: white[i], c: W };
        if (black[i] !== '.') c.squares[sqIdx(f, N - 1 - off)] = { t: black[i], c: B };
      }
      return `${c.boardFen()} w - - 0 1`;
    }

    // One side's setup read back off a board.
    setupOf(c) {
      let out = '';
      for (let i = 0; i < SETUP_LEN; i++) {
        const f = i % N, off = (i - f) / N;
        const p = this.squares[sqIdx(f, c === W ? off : N - 1 - off)];
        out += p && p.c === c ? p.t : '.';
      }
      return out;
    }

    // Is `fen` a start: two legal setups and nothing else?
    static isSetupFen(fen) {
      const c = new Rifle10();
      try { c.loadFen(fen); } catch (e) { return false; }
      const w = c.setupOf(W), b = c.setupOf(B);
      return !Rifle10.setupError(w) && !Rifle10.setupError(b) && Rifle10.setupFen(w, b) === String(fen).trim();
    }

    // A random legal setup: one of a few armies within the budget, the king
    // on the back rank with pawns on the squares before it (a king in the
    // open is shot at once), the other pawns off the back rank, the rest
    // anywhere left. `pick(n)` gives a whole number below n.
    static randomSetup(pick) {
      const choose = pick || ((n) => Math.floor(Math.random() * n));
      const shuffle = (list) => {
        for (let i = list.length - 1; i > 0; i--) {
          const j = choose(i + 1);
          [list[i], list[j]] = [list[j], list[i]];
        }
        return list;
      };
      const army = RANDOM_ARMIES[choose(RANDOM_ARMIES.length)];
      const out = new Array(SETUP_LEN).fill('.');
      const king = 1 + choose(N - 2);
      out[king] = 'k';
      let pawns = [...army].filter((t) => t === 'p').length;
      for (const f of [king, king - 1, king + 1]) {
        if (!pawns) break;
        out[N + f] = 'p';
        pawns--;
      }
      const front = shuffle([...Array(2 * N).keys()].map((i) => i + N).filter((i) => out[i] === '.'));
      for (let i = 0; i < pawns; i++) out[front[i]] = 'p';
      // The pieces on the back two ranks first, where they stand behind the
      // pawns; anything that doesn't fit there goes further up.
      const rest = shuffle([...Array(2 * N).keys()].filter((i) => out[i] === '.'))
        .concat(shuffle([...Array(N).keys()].map((i) => i + 2 * N).filter((i) => out[i] === '.')));
      [...army].filter((t) => t !== 'p').forEach((t, i) => { out[rest[i]] = t; });
      return out.join('');
    }
  }

  // The armies a random setup draws from, each within the budget: the usual
  // one, and heavier or lighter mixes.
  const RANDOM_ARMIES = [
    'ppppppppppnnnbbbrrq',   // 47: the usual army
    'ppppppppppnnbbrrrq',    // 46: a third rook for a knight and a bishop
    'ppppppppnbbrrqq',       // 45: two queens
    'ppppppppppnnnnbbbrq',   // 45: minor pieces
  ];

  // What each piece is called in this game, by its letter.
  const UNIT_NAMES = { k: 'HQ', q: 'Heavy tank', r: 'Tank', b: 'Artillery', n: 'Jeep', p: 'Infantry' };

  Rifle10.UNIT_NAMES = UNIT_NAMES;
  Rifle10.ARTILLERY_RANGE = ARTILLERY_RANGE;
  Rifle10.TANK_RANGE = TANK_RANGE;
  Rifle10.HEAVY_RANGE = HEAVY_RANGE;
  Rifle10.canShoot = canShoot;
  Rifle10.W = W;
  Rifle10.B = B;
  Rifle10.N = N;
  Rifle10.SIZE = SIZE;
  Rifle10.COST = COST;
  Rifle10.BUDGET = BUDGET;
  Rifle10.SETUP_LEN = SETUP_LEN;
  Rifle10.PROMOTIONS = PROMOTIONS;
  Rifle10.nameOf = nameOf;
  Rifle10.squareOf = squareOf;
  Rifle10.fileOf = fileOf;
  Rifle10.rankOf = rankOf;
  Rifle10.sqIdx = sqIdx;
  return Rifle10;
})();

if (typeof module !== 'undefined' && module.exports) {
  module.exports = { Rifle10 };
}
