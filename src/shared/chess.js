"use strict";

// ====================================================================
// Chess rules engine
// ====================================================================
const W = 'w', B = 'b';
const sqIdx = (f, r) => r * 8 + f;
const fileOf = sq => sq & 7;
const rankOf = sq => sq >> 3;
const algOf = sq => String.fromCharCode(97 + fileOf(sq)) + (rankOf(sq) + 1);
const opp = c => c === W ? B : W;
const inBoard = (f, r) => f >= 0 && f < 8 && r >= 0 && r < 8;
// Two squares a king's step apart (or the same square).
const squaresTouch = (a, b) =>
  Math.abs(fileOf(a) - fileOf(b)) <= 1 && Math.abs(rankOf(a) - rankOf(b)) <= 1;
const PIECE_NAMES = { p:'pawn', n:'knight', b:'bishop', r:'rook', q:'queen', k:'king' };
// Duck Chess: the duck as move generation sees it, a piece of no side.
const DUCK = Object.freeze({ t: 'x', c: 'x' });
// Elemental Chess: a stone, a piece of no side that stands on the board for
// STONE_PLIES moves (the stones list says whose it is and how long it has).
const STONE = Object.freeze({ t: 's', c: 'x' });
const STONE_PLIES = 4;
// Elemental Chess's abilities, cheapest first: the letter that names each (in
// a draft, a FEN and a stored move), its name, its cost in energy and its
// icon (in SAN). Energy grows by 1 at the start of each of your turns, to at
// most ENERGY_CAP.
// A new one goes in by its cost, so the five first drafted keep their order
// and the drafts already stored stay as they were written.
const ELEMENTS = [
  { type: 'h', name: 'Shield', cost: 2, icon: '🛡' },
  { type: 'd', name: 'Shadow', cost: 3, icon: '🌑' },
  { type: 'w', name: 'Wind', cost: 3, icon: '💨' },
  { type: 't', name: 'Water', cost: 3, icon: '🌊' },
  { type: 's', name: 'Stone', cost: 3, icon: '🪨' },
  { type: 'i', name: 'Ice', cost: 4, icon: '❄' },
  { type: 'g', name: 'Growth', cost: 4, icon: '🌱' },
  { type: 'f', name: 'Fire', cost: 5, icon: '🔥' },
  { type: 'l', name: 'Lightning', cost: 6, icon: '🌩' },
];
const ELEMENT_BY_TYPE = new Map(ELEMENTS.map((e) => [e.type, e]));
const ELEMENT_LETTERS = ELEMENTS.map((e) => e.type).join('');
const ENERGY_CAP = 8;
// What Shadow drains from the other side's energy, at most.
const SHADOW_DRAIN = 2;
// What a Crazyhouse pocket can hold, in the order FEN writes it. Never a king.
const POCKET_TYPES = ['q', 'r', 'b', 'n', 'p'];
// King of the Hill's centre: d4, e4, d5, e5.
const HILL_SQUARES = [27, 28, 35, 36];
// Chocolate Chess: how many of its owner's moves a piece stands unmoved
// before it melts, what it melts into (null: a puddle), and how many of its
// owner's moves a puddle lasts. The king never melts.
const MELT_MOVES = { q: 8, r: 8, b: 8, n: 8, p: 12 };
const MELT_TO = { q: 'r', r: 'b', b: 'p', n: 'p', p: null };
const PUDDLE_MOVES = 3;
const emptyPockets = () => ({
  [W]: { q: 0, r: 0, b: 0, n: 0, p: 0 },
  [B]: { q: 0, r: 0, b: 0, n: 0, p: 0 },
});

class Chess {
  constructor() {
    // Which rule set is in force. 'standard' covers Chess960 too — that only
    // changes the starting position. 'atomic' changes what a capture does;
    // 'crazyhouse' keeps what you capture in a pocket; 'antichess' makes you
    // try to lose everything; 'kingofthehill' adds a win in the centre;
    // 'threecheck' a win by giving check three times; 'horde' pits 36 white
    // pawns, and no white king, against an army; 'racingkings' is a race of
    // the kings to the eighth rank, with no check allowed; 'gambling' deals each
    // turn the piece type to move; 'fog' hides what your pieces can't reach
    // and is won by taking the king; 'handbrainduel' has each player name the
    // piece type the other must move next (the deal, as in Gambling Madness);
    // 'shadow' leaves a shadow where a piece
    // stood, which nothing may land on for a while; 'captureflag' makes each
    // king a flag that never moves, won by taking it; 'hidden' hides each
    // army from the other, set up freely, won by taking the king; 'fortress'
    // is Hidden Armies with an army bought on points, the king an immobile
    // hidden flag, and two hidden mines a side; 'duck' adds a duck each
    // side must move after its move, blocking every piece; 'elemental' gives
    // each side three abilities it may use before a move, paid for in energy;
    // 'shatranj' is chess as played a thousand years ago, with a weak queen
    // and bishop, and a bare king that loses; 'rifle' has a capturing piece
    // shoot its target and stay where it stands; 'chocolate' melts a piece
    // left standing too long a step down; 'bughouse' is one board
    // of a two-board team game, its captures passed to a partner. Set it with
    // setVariant(), then reset() or loadFen(): those two deliberately leave the
    // rules alone, so loading a position never silently changes them, and they
    // are what set up the position state a variant carries (the pockets).
    this.variant = 'standard';
    this.reset();
  }

  setVariant(name) {
    this.variant = ['atomic', 'pawnwars', 'crazyhouse', 'antichess', 'kingofthehill', 'threecheck', 'horde', 'racingkings', 'gambling', 'handbrainduel', 'fog', 'shadow', 'captureflag', 'hidden', 'fortress', 'duck', 'elemental', 'shatranj', 'rifle', 'chocolate', 'bughouse'].includes(name) ? name : 'standard';
    // Chocolate Chess's timers too, every piece's full.
    if (this.squares) this.resetMelt();
    // Elemental Chess's state comes with the rules, so a board asked about
    // before its position is loaded still answers (the usual drafts).
    if (this.turn) this.resetElements(Chess.standardSetup('elemental'), Chess.standardSetup('elemental'), this.turn === W ? 1 : 0, this.turn === B ? 1 : 0);
    return this;
  }

  get isAtomic() { return this.variant === 'atomic'; }

  // Antichess (Lichess's rules): the aim is to lose every piece. A capture is
  // compulsory whenever there is one, the king is an ordinary piece — no check,
  // no mate, and it can be taken — pawns may also promote to a king, and there
  // is no castling. The side to move wins if it has no piece left or no legal
  // move; otherwise the usual draws (50 moves, threefold) apply.
  get isAntichess() { return this.variant === 'antichess'; }

  // King of the Hill (Lichess's rules): ordinary chess, and a king that
  // reaches one of the four centre squares wins on the spot, by any legal
  // move. Mate wins too and the usual draws apply, except that material never
  // runs out: a bare king can still walk to the centre.
  get isKingOfTheHill() { return this.variant === 'kingofthehill'; }

  // The colour whose king stands in the centre, or null. (The four squares
  // all touch, so two kings can never both be there.)
  kingOnHill() {
    for (const sq of HILL_SQUARES) {
      const p = this.squares[sq];
      if (p && p.t === 'k') return p.c;
    }
    return null;
  }

  // Three-check (Lichess's rules): ordinary chess, and giving check a third
  // time wins. Mate still wins, and comes first when the third check mates.
  // `checks` counts the checks each side has given; FEN writes the checks
  // still to give, Lichess's way ("3+3" after the en passant square). A side
  // with any piece but its king can still check, so only bare kings are dead.
  get isThreeCheck() { return this.variant === 'threecheck'; }

  // The colour that has given its third check, or null.
  threeCheckWinner() {
    if (!this.checks) return null;
    if (this.checks[W] >= 3) return W;
    if (this.checks[B] >= 3) return B;
    return null;
  }

  // Gambling Madness (ours): ordinary chess, but each turn the side to move is
  // dealt a piece type at random — one of the types with a legal move, each
  // as likely as the others — and may move only a piece of that type (castling
  // is a king move, a promotion a pawn's). Check, mate and every draw are as
  // usual: in check only a type that can answer it can be dealt, and with
  // none it is mate. `dealt` is the type ('p', 'n', 'b', 'r', 'q' or 'k'), or
  // null until the turn is dealt; whoever runs the game deals it (deal,
  // dealRandom): the server in a game between people, the page against
  // LorFish. A move clears it and undoMove puts it back, so a search sees it
  // at its root only. FEN writes it as a seventh field ("… 0 1 n").
  get isGambling() { return this.variant === 'gambling'; }

  // Hand and Brain Duel (ours): Hand and Brain for two, each player the
  // other's Brain: the deal, as above, named rather than drawn (deal, never
  // dealRandom). A turn is a move and then the type of piece the opponent must move
  // next (`name` on the move, which makeMove deals), from the types they can
  // move then (nameTypes), but never the king unless it is all they can move,
  // and never the one you named last time — the type they have just moved —
  // unless nothing else can: otherwise naming the king, or a piece with one
  // move, back and forth freezes the game. With only one type
  // to name, it is named for you (withName); after a move that ends the game,
  // nothing is. White's first move is free, and names nothing it can't repeat.
  // FEN carries the type named as Gambling Madness's deal; a stored move
  // doesn't, as the piece moved next says what it was.
  get isHandBrainDuel() { return this.variant === 'handbrainduel'; }

  // Is a turn dealt a type to move: Gambling Madness, or Hand and Brain Duel?
  get hasDeal() { return this.isGambling || this.isHandBrainDuel; }

  // Hand and Brain Duel: the types the opponent could be named after move
  // `m`, in the order p n b r q k; none once the game is over. Not the king,
  // unless it is all they can move; then not the type named last time, which
  // is what they moved last, unless nothing else is left (the king rule
  // comes first). The game's first move was named by nobody.
  nameTypes(m) {
    this.makeMove(m);
    try {
      if (this.isGameOver()) return [];
      const keep = (list, t) => (list.some((x) => x !== t) ? list.filter((x) => x !== t) : list);
      const theirs = this.history.length >= 3 ? this.history[this.history.length - 2].piece : null;
      return keep(keep(this.movableTypes(), 'k'), theirs);
    } finally {
      this.undoMove();
    }
  }

  // Move `m` with the opponent named `name`: the whole turn, or null if that
  // type can't be named. A single type is named whatever was asked, and after
  // a move that ends the game nothing is. Other variants take no name.
  withName(m, name) {
    if (!m) return null;
    if (!this.isHandBrainDuel) return name == null ? m : null;
    const types = this.nameTypes(m);
    if (types.length === 0) return m;
    if (types.length === 1) return { ...m, name: types[0] };
    return types.includes(name) ? { ...m, name } : null;
  }

  // The legal moves whatever was dealt: what mate, stalemate, the deal itself
  // and the repetition key ask about.
  movesIgnoringDeal(forColor) {
    const dealt = this.dealt;
    this.dealt = null;
    try { return this.legalMoves(forColor); } finally { this.dealt = dealt; }
  }

  // The piece types the side to move could move, in the order p n b r q k:
  // what a deal is drawn from. Empty when it has no legal move.
  movableTypes() {
    const have = new Set(this.movesIgnoringDeal().map((m) => this.squares[m.from].t));
    return ['p', 'n', 'b', 'r', 'q', 'k'].filter((t) => have.has(t));
  }

  // Deal `t` to the side to move: true if it is one of the movable types.
  deal(t) {
    if (!this.hasDeal || !this.movableTypes().includes(t)) return false;
    this.dealt = t;
    return true;
  }

  // Deal a movable type at random, each as likely: `pick(n)` gives a whole
  // number below n (the server passes crypto's). The type, or null when
  // there is nothing to move.
  dealRandom(pick) {
    if (!this.isGambling) return null;
    const types = this.movableTypes();
    const choose = pick || ((n) => Math.floor(Math.random() * n));
    this.dealt = types.length ? types[choose(types.length)] : null;
    return this.dealt;
  }

  // The dealt type a Gambling Madness or Hand and Brain Duel FEN carries (its
  // seventh field), or null.
  static dealtIn(fen) {
    const m = /^\S+ [wb] \S+ \S+ \d+ \d+ ([pnbrqk])$/.exec(String(fen || '').trim());
    return m ? m[1] : null;
  }

  // Once the third check is given the move list is empty, like any finished
  // game's; whether it was also mate asks for the moves there would be.
  // Fog of War (chess.com's rules): each side sees only its own pieces and the
  // squares they can move to. There is no check or mate: a king may step onto
  // an attacked square, and castle out of, through or into attack, and taking
  // it wins. Nor is there stalemate: whatever the moves are, one is played; a
  // side with no move at all (every piece blocked) draws. Threefold
  // repetition and the fifty-move rule draw as usual, but material never runs
  // out: a bare king can still take a king that blunders into it.
  //
  // The server holds the real board and sends each player fogView(colour),
  // what that colour sees; a page loads it with loadFogView, after which
  // `fogVisible` is the squares seen, the moves go only there, and the view
  // never decides the end of the game: the real board does.
  get isFog() { return this.variant === 'fog'; }

  // The squares `c` sees on the real board: its own pieces' and every square
  // they could move to, and both squares each pawn attacks, empty or not: a
  // pawn takes where it doesn't move, and its player should see what it
  // guards and whether it can take. When `c` can take en passant, the pawn it
  // would take is seen too. Once a king has been taken the game is over and
  // the whole board is seen.
  visibleSquares(c) {
    const seen = new Set();
    if (this.kingMissing(W) || this.kingMissing(B)) {
      for (let sq = 0; sq < 64; sq++) seen.add(sq);
      return seen;
    }
    // En passant is the side to move's alone: the square left by our own
    // double step is no capture for us.
    const ep = this.ep;
    if (c !== this.turn) this.ep = null;
    try {
      for (let sq = 0; sq < 64; sq++) {
        const p = this.squares[sq];
        if (!p || p.c !== c) continue;
        seen.add(sq);
        for (const m of this.pseudoMovesFrom(sq, c)) {
          seen.add(m.to);
          if (m.enpassant) seen.add(sqIdx(fileOf(m.to), rankOf(m.from)));
        }
        if (p.t === 'p') {
          const r = rankOf(sq) + (c === W ? 1 : -1);
          for (const f of [fileOf(sq) - 1, fileOf(sq) + 1]) if (inBoard(f, r)) seen.add(sqIdx(f, r));
        }
      }
    } finally {
      this.ep = ep;
    }
    return seen;
  }

  // What `c` is shown of the real position: { fen, visible }. The FEN has
  // every square `c` can't see empty, `c`'s castling rights alone, an en
  // passant square only if `c` can take there, and the fifty-move count at
  // nought (it would say when the other side last moved a pawn or captured).
  // `visible` is the squares seen, ascending.
  fogView(c) {
    const seen = this.visibleSquares(c);
    let board = '';
    for (let r = 7; r >= 0; r--) {
      let empty = 0;
      for (let f = 0; f < 8; f++) {
        const sq = sqIdx(f, r);
        const p = seen.has(sq) ? this.squares[sq] : null;
        if (!p) { empty++; continue; }
        if (empty) { board += empty; empty = 0; }
        board += p.c === W ? p.t.toUpperCase() : p.t;
      }
      if (empty) board += empty;
      if (r > 0) board += '/';
    }
    const rights = c === W ? ['K', 'Q'] : ['k', 'q'];
    const cr = rights.filter((x) => this.castling[x]).join('') || '-';
    const canTakeEp = this.ep != null && c === this.turn && seen.has(this.ep)
      && this.legalMoves(c).some((m) => m.enpassant);
    const ep = canTakeEp ? algOf(this.ep) : '-';
    return {
      fen: `${board} ${this.turn === W ? 'w' : 'b'} ${cr} ${ep} 0 ${this.fullmove}`,
      visible: [...seen].sort((a, b) => a - b),
    };
  }

  // Load a fogView: the position as one side sees it. Moves go only to the
  // squares it sees, since one it can't may hide a piece in the way (a pawn
  // can't step onto a square that is taken, seen or not).
  loadFogView(view) {
    this.loadFen(view.fen);
    this.fogVisible = new Set(view.visible);
    return this;
  }

  // Shadow Chess (ours): a piece that moves leaves a shadow on the square it
  // left (castling, one for the king and one for the rook), and no piece may
  // land on a shadow, though sliders pass through and knights over it. A
  // shadow lasts through the other side's reply and its owner's next move,
  // and lifts once that move is made. Check, mate, stalemate and the draws
  // are ordinary chess's, shadows counted: a king can't step onto one, nor a
  // piece block a check there. `shadows` holds each side's from its last
  // move, { w: [{ sq, t }], b: [...] }; a shadow's square is always empty,
  // since nothing lands on it. Shadows are part of the position (repetition);
  // a FEN has none, so a game is always replayed from its moves.
  get isShadow() { return this.variant === 'shadow'; }

  // The shadow on `sq`, or null.
  shadowAt(sq) {
    if (!this.shadows) return null;
    for (const c of [W, B]) for (const s of this.shadows[c]) if (s.sq === sq) return s;
    return null;
  }

  // Every shadow, for drawing: { sq, piece: { t, c }, left }, `left` the moves
  // it still blocks (2 on the other side's turn, 1 on its owner's).
  shadowList() {
    if (!this.shadows) return [];
    const out = [];
    for (const c of [W, B]) {
      for (const s of this.shadows[c]) out.push({ sq: s.sq, piece: { t: s.t, c }, left: c === this.turn ? 1 : 2 });
    }
    return out;
  }

  // Chocolate Chess (ours): a piece left standing melts. Every piece but the
  // king has a timer, 8 of its owner's moves (12 for a pawn), which a move
  // with the piece resets (castling resets the rook's). Each move of yours
  // counts down the timers of your pieces that didn't move, and one that
  // reaches 0 melts at once, as part of that move: a queen into a rook, a
  // rook into a bishop, a bishop or a knight into a pawn, with a full timer
  // of its new kind; a pawn, or a bishop or knight on the first or last rank
  // (where no pawn may stand), into a puddle. No piece may land on a puddle,
  // though sliders pass through and knights over it; it dries after its
  // owner's next three moves. A move must not leave your king in check after
  // your melts, so a melting pawn that shields the king must be moved or the
  // line covered; a melt that opens a line onto the other king gives check.
  // Mate, stalemate and the draws are ordinary chess's; a melt resets the
  // fifty-move count, as a capture does.
  //
  // `melt` holds each square's timer (null where no piece melts), `puddles`
  // [{ sq, c, left }]. Both are part of the position (repetition); a FEN has
  // neither (a loaded position starts every timer full), so a game is always
  // replayed from its moves, as Shadow Chess's is.
  get isChocolate() { return this.variant === 'chocolate'; }

  // Every timer full and no puddles (or neither, in another variant).
  resetMelt() {
    if (!this.isChocolate) { this.melt = this.puddles = null; return; }
    this.melt = this.squares.map((p) => (p && MELT_MOVES[p.t]) || null);
    this.puddles = [];
  }

  // What a piece of type `t` on `sq` melts into: a type, or null for a
  // puddle (a pawn, or a bishop or knight where no pawn may stand).
  static meltsInto(t, sq) {
    const to = MELT_TO[t];
    return to === 'p' && (rankOf(sq) === 0 || rankOf(sq) === 7) ? null : to;
  }

  puddleAt(sq) {
    if (!this.puddles) return null;
    for (const p of this.puddles) if (p.sq === sq) return p;
    return null;
  }

  // For drawing: `pieces` each timer, [{ sq, left }]; `puddles` each puddle,
  // [{ sq, left }], `left` its owner's moves before it dries; `melted` the
  // squares the last move melted, [{ sq, from, to }] (`to` null: a puddle).
  meltList() {
    if (!this.melt) return null;
    const pieces = [];
    for (let sq = 0; sq < 64; sq++) if (this.melt[sq] != null && this.squares[sq]) pieces.push({ sq, left: this.melt[sq] });
    const last = this.history[this.history.length - 1];
    const melted = last && last.melted
      ? last.melted.map((x) => ({ sq: x.sq, from: x.piece.t, to: this.squares[x.sq] ? this.squares[x.sq].t : null }))
      : [];
    return { pieces, puddles: this.puddles.map((p) => ({ sq: p.sq, left: p.left })), melted };
  }

  // After a move has been made on the board, before the turn passes: the
  // moved piece's timer full, the mover's other pieces a move closer to
  // melting, its puddles a move drier, and what reaches 0 melted. The old
  // timers and puddles, and each melted piece, go on the history entry for
  // undoMove.
  meltAfter(m, piece, h) {
    const c = piece.c;
    h.melt = this.melt;
    h.puddles = this.puddles;
    const melt = this.melt.slice();
    let moved;
    if (m.castle) {
      const r = rankOf(m.from);
      const rookFrom = m.rookFrom != null ? m.rookFrom : sqIdx(m.castle === 'K' ? 7 : 0, r);
      moved = sqIdx(m.castle === 'K' ? 5 : 3, r);
      melt[m.from] = melt[rookFrom] = null;
      melt[moved] = MELT_MOVES.r;
    } else {
      moved = m.to;
      if (!m.drop) melt[m.from] = null;
      if (m.enpassant) melt[sqIdx(fileOf(m.to), rankOf(m.from))] = null;
      const landed = this.squares[m.to];
      melt[m.to] = (landed && MELT_MOVES[landed.t]) || null;
    }
    const puddles = [];
    for (const p of this.puddles) {
      if (p.c !== c) puddles.push(p);
      else if (p.left > 1) puddles.push({ sq: p.sq, c, left: p.left - 1 });
    }
    let melted = null;
    for (let sq = 0; sq < 64; sq++) {
      const p = this.squares[sq];
      if (!p || p.c !== c || sq === moved || melt[sq] == null) continue;
      if (--melt[sq] > 0) continue;
      const t = Chess.meltsInto(p.t, sq);
      (melted || (melted = [])).push({ sq, piece: p });
      // A castling rook that melts takes its right with it (undoMove puts
      // the rights back from the history entry).
      if (p.t === 'r') {
        for (const right of c === W ? ['K', 'Q'] : ['k', 'q']) {
          if (this.castling[right] && sq === sqIdx(this.castleRook[right], c === W ? 0 : 7)) this.castling[right] = false;
        }
      }
      if (t) {
        this.squares[sq] = { t, c };
        melt[sq] = MELT_MOVES[t];
      } else {
        this.squares[sq] = null;
        melt[sq] = null;
        puddles.push({ sq, c, left: PUDDLE_MOVES });
      }
    }
    if (melted) h.melted = melted;
    this.melt = melt;
    this.puddles = puddles;
  }

  // Duck Chess (chess.com's rules): a turn is a move and then the duck, which
  // must go to an empty square other than the one it is on (the first turn
  // puts it on the board). The duck blocks every piece: none may land on it
  // or slide through it, nor take it, though a knight may jump it. There is
  // no check or mate: a king may step into attack and castle out of, through
  // or into it, and taking the king wins. A side with no legal move wins.
  // Threefold and the fifty-move rule draw; material never runs out.
  //
  // `duck` is its square, or null before the first turn. A move carries the
  // duck's new square as `duck` (withDuck checks it); `legalMoves` gives the
  // piece moves alone, and `duckSquares(m)` where the duck may go after one.
  // A move taking the king needs no duck: the game is over. FEN writes the
  // duck as "*" on the board; UCI as "@" and its square after the move,
  // "g1f3@d5".
  get isDuck() { return this.variant === 'duck'; }

  // Elemental Chess (ours): before the game each player drafts three of the
  // nine abilities in ELEMENTS (`picks`, three letters, cheapest first). A
  // turn is a move, with at most one ability used before it (`ability` on the
  // move: { type, sq }), paid for in energy (`energy`): each side starts with
  // none and gains 1 at the start of each of its turns, up to ENERGY_CAP.
  //   Shield (h): one of your pieces, not the king, can't be captured or
  //     touched by an ability until your next turn; it doesn't move this
  //     turn (a shield guards a piece where it stands, and would otherwise
  //     carry a queen safe into a mate).
  //   Wind (w): push an enemy piece, not the king, one square straight back
  //     towards its own side, onto an empty square (a pawn not onto its own
  //     back rank). It can't be captured on that turn: Wind would otherwise
  //     blow a queen onto a square a pawn guards, for 3.
  //   Stone (s): a stone on an empty square for STONE_PLIES moves (yours now,
  //     theirs, yours, theirs): nothing may land on it, take it or pass it.
  //   Ice (i): an enemy piece, not the king, can't move on its next turn. It
  //     still attacks, and still gives check.
  //   Fire (f): burn an enemy pawn off the board; not one giving check.
  //   Shadow (d): aimed at the enemy king, drain up to SHADOW_DRAIN of the
  //     other side's energy (it must have some). Nothing goes to you.
  //   Water (t): pull an enemy piece, not the king, one square straight
  //     towards your side, onto an empty square (a pawn not onto the rank it
  //     would promote on). Like Wind's, it can't be captured on that turn.
  //   Growth (g): one of your pawns back, on an empty square of your second
  //     rank, while you have fewer than eight.
  //   Lightning (l): strike an enemy pawn, knight or bishop off the board;
  //     not one giving check.
  // Check and mate are chess's, abilities counted: after your ability and
  // move your king must not be in check, and a side in check with no turn
  // (no move, nor an ability and then a move) is mated; out of check, it is
  // stalemated. Only bare kings are dead material: a stone can corner a king.
  //
  // `frozen` and `shield` hold a square or null for each side: the piece of
  // that side frozen for its coming turn, the piece of that side shielded
  // until its next. `blown` is the square a piece was blown to this turn,
  // or null. `stones` is [{ sq, c, left }], `left` the moves it still
  // stands for; its square holds STONE. A FEN carries the picks and energy as
  // a seventh field, "hwi:1/sif:0"; the effects are part of the position
  // (repetition) but no FEN has them, so a game is replayed from its moves.
  get isElemental() { return this.variant === 'elemental'; }

  // The abilities `c` drafted, as ELEMENTS entries, cheapest first.
  abilitiesOf(c) {
    return this.picks ? [...this.picks[c]].map((t) => ELEMENT_BY_TYPE.get(t)) : [];
  }

  // Where an enemy piece on `sq` would be blown by Wind: one square towards
  // its own side, if that is on the board and empty, and not a pawn's own back rank.
  windTo(sq) {
    const p = this.squares[sq];
    const to = sq + (p.c === W ? -8 : 8);
    if (to < 0 || to > 63 || this.squares[to]) return null;
    if (p.t === 'p' && rankOf(to) === (p.c === W ? 0 : 7)) return null;
    return to;
  }

  // Where Water would pull an enemy piece on `sq`: one square towards the side
  // to move, if that is on the board and empty, and not where a pawn promotes.
  waterTo(sq) {
    const p = this.squares[sq];
    const to = sq + (p.c === W ? 8 : -8);
    if (to < 0 || to > 63 || this.squares[to]) return null;
    if (p.t === 'p' && rankOf(to) === (p.c === W ? 7 : 0)) return null;
    return to;
  }

  // Is the enemy piece on `sq` giving check to the side to move?
  givesCheck(sq) {
    const king = this.findKing(this.turn);
    return king !== -1 && this.pseudoMovesFrom(sq, this.squares[sq].c).some((m) => m.to === king);
  }

  // Could `type` be aimed at `sq` by the side to move, whatever its energy?
  abilityFits(type, sq) {
    const c = this.turn, them = opp(c);
    const p = this.squares[sq];
    const guarded = this.shield && this.shield[them] === sq;
    if (type === 's') return !p;
    if (type === 'h') return !!p && p.c === c && p.t !== 'k';
    if (type === 'd') return !!p && p.c === them && p.t === 'k' && this.energy[them] > 0;
    if (type === 'g') {
      if (p || rankOf(sq) !== (c === W ? 1 : 6)) return false;
      return this.squares.filter((x) => x && x.c === c && x.t === 'p').length < 8;
    }
    if (!p || p.c !== them || p.t === 'k' || guarded) return false;
    if (type === 'i') return true;
    if (type === 'w') return this.windTo(sq) != null;
    if (type === 't') return this.waterTo(sq) != null;
    // Not a piece giving check: Fire and Lightning answer no check.
    if (type === 'f') return p.t === 'p' && !this.givesCheck(sq);
    if (type === 'l') return (p.t === 'p' || p.t === 'n' || p.t === 'b') && !this.givesCheck(sq);
    return false;
  }

  // May the side to move use `type`: drafted, and paid for?
  canUseAbility(type) {
    const c = this.turn;
    const e = ELEMENT_BY_TYPE.get(type);
    return !!(this.isElemental && e && this.picks[c].includes(type) && this.energy[c] >= e.cost);
  }

  // The squares the side to move may aim `type` at now: drafted, paid for,
  // a target it fits, and a move to make afterwards.
  abilityTargets(type) {
    if (!this.canUseAbility(type)) return [];
    const out = [];
    for (let sq = 0; sq < 64; sq++) {
      if (!this.abilityFits(type, sq)) continue;
      const rec = this.applyAbility({ type, sq });
      const hasMove = this.legalMoves().length > 0;
      this.revertAbility(rec);
      if (hasMove) out.push(sq);
    }
    return out;
  }

  // Use an ability (`{ type, sq }`, already found legal) for the side to
  // move, before its move. Returns what revertAbility needs to take it back.
  applyAbility(ab) {
    const c = this.turn, them = opp(c);
    const rec = {
      energy: this.energy, frozen: this.frozen, shield: this.shield, stones: this.stones, blown: this.blown, ep: this.ep, changes: [],
    };
    const set = (sq, piece) => {
      rec.changes.push({ sq, piece: this.squares[sq] });
      this.squares[sq] = piece;
    };
    // The pawn that has just stepped two can't be taken en passant once it
    // has been moved or burnt.
    const epPawn = this.ep != null ? this.ep + (c === W ? -8 : 8) : -1;
    this.energy = { ...this.energy, [c]: this.energy[c] - ELEMENT_BY_TYPE.get(ab.type).cost };
    if (ab.type === 'h') this.shield = { ...this.shield, [c]: ab.sq };
    else if (ab.type === 'i') this.frozen = { ...this.frozen, [them]: ab.sq };
    else if (ab.type === 'd') this.energy = { ...this.energy, [them]: Math.max(0, this.energy[them] - SHADOW_DRAIN) };
    else if (ab.type === 'g') set(ab.sq, { t: 'p', c });
    else if (ab.type === 's') {
      set(ab.sq, STONE);
      this.stones = [...this.stones, { sq: ab.sq, c, left: STONE_PLIES }];
    } else if (ab.type === 'f' || ab.type === 'l' || ab.type === 'w' || ab.type === 't') {
      // Wind and Water move the piece (the square it went to, `blown`, is
      // safe this turn); Fire and Lightning take it off.
      if (ab.type === 'w' || ab.type === 't') {
        this.blown = ab.type === 'w' ? this.windTo(ab.sq) : this.waterTo(ab.sq);
        set(this.blown, this.squares[ab.sq]);
      }
      set(ab.sq, null);
      if (ab.sq === epPawn) this.ep = null;
    }
    return rec;
  }

  revertAbility(rec) {
    for (let i = rec.changes.length - 1; i >= 0; i--) this.squares[rec.changes[i].sq] = rec.changes[i].piece;
    this.energy = rec.energy;
    this.frozen = rec.frozen;
    this.shield = rec.shield;
    this.stones = rec.stones;
    this.blown = rec.blown;
    this.ep = rec.ep;
  }

  // The move from `from` to `to` with ability `ability` used first (or none):
  // the whole turn, or null if the ability can't be used there or the move
  // isn't legal after it. Other variants take no ability.
  findTurn(from, to, promo, ability) {
    if (ability == null) return this.findMove(from, to, promo);
    if (!this.isElemental || typeof ability !== 'object' || !Number.isInteger(ability.sq) ||
        ability.sq < 0 || ability.sq > 63 || !this.canUseAbility(ability.type) ||
        !this.abilityFits(ability.type, ability.sq)) return null;
    const used = { type: ability.type, sq: ability.sq };
    const rec = this.applyAbility(used);
    try {
      const m = this.findMove(from, to, promo);
      return m ? { ...m, ability: used } : null;
    } finally {
      this.revertAbility(rec);
    }
  }

  // Elemental Chess: may the side to move play at all — a move, or an
  // ability and then a move? Without one, it is mated or stalemated.
  hasTurn() {
    if (this.legalMoves().length) return true;
    if (!this.isElemental) return false;
    return ELEMENTS.some((e) => this.abilityTargets(e.type).length > 0);
  }

  // A move the frozen piece or the shield rules out: the frozen piece moving
  // (or castling with), the piece its side has just shielded moving (the
  // other side's shield is null on this side's turn), or a capture of a
  // shielded piece or of the piece just blown. Nor is a king ever taken: an
  // ability that uncovers one (Fire or Lightning striking a piece in the
  // way, Wind or Water moving it, a pawn grown beside it) gives check, and
  // the other side must answer it on its turn.
  elementAllows(m) {
    const p = this.squares[m.from];
    if (!p) return true;
    const target = this.squares[m.to];
    if (target && target.t === 'k' && target.c !== p.c) return false;
    for (const held of [this.frozen[p.c], this.shield[p.c]]) {
      if (held === m.from || (m.castle && held === m.rookFrom)) return false;
    }
    if (!m.capture && !m.enpassant) return true;
    const victim = m.enpassant ? sqIdx(fileOf(m.to), rankOf(m.from)) : m.to;
    return this.shield[opp(p.c)] !== victim && this.blown !== victim;
  }

  // Before the mover's move: its ability, with what undoMove needs.
  elementalBefore(m) {
    const rec = { energy: this.energy, frozen: this.frozen, shield: this.shield, stones: this.stones, blown: this.blown, ability: null, removed: [] };
    if (m.ability) rec.ability = this.applyAbility(m.ability);
    return rec;
  }

  // After the move (the turn already passed): the mover's frozen piece
  // thaws, and so does one of the other side's it took; the other side's
  // shield lifts, its turn come; every stone ages (and lifts at the end of
  // its time); and the side now to move gains its energy.
  elementalAfter(m, rec) {
    const mover = opp(this.turn);
    this.frozen = { ...this.frozen, [mover]: null };
    this.shield = { ...this.shield, [this.turn]: null };
    this.blown = null;
    const victim = m.enpassant ? sqIdx(fileOf(m.to), rankOf(m.from)) : m.to;
    if (this.frozen[this.turn] === victim) this.frozen = { ...this.frozen, [this.turn]: null };
    const kept = [];
    for (const s of this.stones) {
      if (s.left > 1) kept.push({ ...s, left: s.left - 1 });
      else {
        this.squares[s.sq] = null;
        rec.removed.push(s.sq);
      }
    }
    this.stones = kept;
    this.energy = { ...this.energy, [this.turn]: Math.min(ENERGY_CAP, this.energy[this.turn] + 1) };
  }

  // Every effect on the board, for drawing: { frozen: { w, b }, shield: { w,
  // b }, stones: [{ sq, c, left }] }, or null outside Elemental Chess.
  elementList() {
    return this.isElemental ? { frozen: this.frozen, shield: this.shield, stones: this.stones } : null;
  }

  // What a turn's ability (history entry `h`) did to the material, for the
  // captured-pieces lists: the piece Fire or Lightning struck off, lost as one
  // taken is, and the colour of a pawn Growth brought back (one fewer of that
  // colour lost). Nulls for any other turn.
  static abilityTook(h) {
    const ab = h.move && h.move.ability;
    const rec = h.elemental && h.elemental.ability;
    if (!ab || !rec) return { struck: null, grown: null };
    return {
      struck: ab.type === 'f' || ab.type === 'l' ? rec.changes[0].piece : null,
      grown: ab.type === 'g' ? h.turn : null,
    };
  }

  // Elemental Chess drafts: three different abilities, by their letters.
  static elementalSetupError(setup) {
    if (typeof setup !== 'string' || setup.length !== 3 || [...setup].some((t) => !ELEMENT_BY_TYPE.has(t)) ||
        new Set(setup).size !== 3) {
      return 'Pick three different abilities.';
    }
    return null;
  }

  // A draft written cheapest first, as a FEN carries it.
  static elementalOrder(setup) {
    return ELEMENTS.map((e) => e.type).filter((t) => setup.includes(t)).join('');
  }

  // The start from two drafts: the standard setup, White to move with the
  // energy of its first turn.
  static elementalSetupFen(white, black) {
    return `${STANDARD_START} ${Chess.elementalOrder(white)}:1/${Chess.elementalOrder(black)}:0`;
  }

  static isElementalSetupFen(fen) {
    const m = new RegExp(`^(\\S+ \\S+ \\S+ \\S+ \\S+ \\S+) ([${ELEMENT_LETTERS}]{3}):1\\/([${ELEMENT_LETTERS}]{3}):0$`)
      .exec(String(fen || '').trim());
    return !!m && m[1] === STANDARD_START && !Chess.elementalSetupError(m[2]) && !Chess.elementalSetupError(m[3]) &&
      Chess.elementalSetupFen(m[2], m[3]) === String(fen).trim();
  }

  static randomElementalSetup(pick) {
    const choose = pick || ((n) => Math.floor(Math.random() * n));
    const left = ELEMENTS.map((e) => e.type);
    let out = '';
    for (let i = 0; i < 3; i++) out += left.splice(choose(left.length), 1)[0];
    return Chess.elementalOrder(out);
  }

  // Capture the Flag (ours): each king is a flag that never moves, captures or
  // castles, and taking it wins. There is no check: a flag under attack is
  // only a target to defend, and any piece may leave it to be taken. A side
  // with no legal move has lost (only its flag left, or every piece blocked).
  // Threefold repetition and the fifty-move rule draw as usual; material only
  // runs out with nothing but the two flags. From the standard setup, with no
  // castling rights.
  get isCaptureFlag() { return this.variant === 'captureflag'; }

  // Hidden Armies (ours): each player arranges the usual sixteen pieces on
  // their own three nearest ranks however they like, no pawn on the back rank
  // (hiddenSetupError), and sees the other's pieces only as blank tokens
  // until one captures, which shows it for good (`revealed` on the piece). A
  // capture shows both pieces: the taker keeps the victim's type. Taking the
  // king wins; there is no check, castling or en passant (a pawn's double
  // step taken en passant would say which token was a pawn), and a side with
  // no legal move has lost. Threefold and the fifty-move rule draw, and so
  // do two bare kings. The server holds the real board and sends each player
  // hiddenView(colour); a page loads it with loadHiddenView, and a view
  // never decides the end of the game.
  //
  // For LorFish, which plays from what it sees, each piece also keeps
  // `could`, the types its moves so far allow (a token that went like a
  // knight is a knight), and `moves`, how often it has moved.
  // Hidden Fortress plays by these rules too (isHidden), with its own on top.
  get isHidden() { return this.variant === 'hidden' || this.variant === 'fortress'; }

  // Hidden Fortress (ours): Hidden Armies, but each player buys their army on
  // FORTRESS_BUDGET points (pawn 1, knight and bishop 3, rook 5, queen 9; the
  // usual army costs exactly that) and sets it up with a flag and two mines.
  // The flag is the king, and never moves or captures, as in Capture the
  // Flag; taking it wins (`"flag captured"`). A mine is a piece too (type
  // "m", "M"/"m" in a FEN), Stratego's bomb: it never moves or captures,
  // blocks every piece as any piece does, and looks to the other side like
  // any other token. A piece that captures it is destroyed with it
  // (`histEntry.mineBlast`), which shows both: the piece lost, and that the token
  // was a mine. A setup is Hidden Armies' 24 characters with "k" for the flag
  // and "*" for a mine (fortressSetupError).
  get isFortress() { return this.variant === 'fortress'; }

  // Hidden Armies: every pseudo-legal move is legal; none once a king is
  // taken (on the real board: in a view the other king is a token). Hidden
  // Fortress's flag doesn't move.
  hiddenMoves(c) {
    if (!this.hiddenSeen && (this.kingMissing(W) || this.kingMissing(B))) return [];
    const moves = [];
    for (let sq = 0; sq < 64; sq++) {
      const p = this.squares[sq];
      // (A mine has no moves of its own: pseudoMovesFrom knows none for it.)
      if (p && p.c === c && p.t !== 'u' && !(this.isFortress && p.t === 'k')) moves.push(...this.pseudoMovesFrom(sq, c));
    }
    return moves;
  }

  // The setups of the variants whose players set up their own (Hidden
  // Armies, Hidden Fortress; the catalogue's `freeSetup`), by variant, so
  // the server and the pages need not ask which: the usual setup, why one is
  // refused, the start from two, whether a FEN is such a start, a random one.
  // Elemental Chess's "setup" is the draft of three abilities.
  static standardSetup(variant) {
    if (variant === 'elemental') return 'hwi';
    return variant === 'fortress' ? 'rnbqkbnrpppppppp..*..*..' : 'rnbqkbnrpppppppp........';
  }
  static setupError(variant, setup) {
    if (variant === 'elemental') return Chess.elementalSetupError(setup);
    return variant === 'fortress' ? Chess.fortressSetupError(setup) : Chess.hiddenSetupError(setup);
  }
  static setupFen(variant, white, black) {
    if (variant === 'elemental') return Chess.elementalSetupFen(white, black);
    return variant === 'fortress' ? Chess.fortressSetupFen(white, black) : Chess.hiddenSetupFen(white, black);
  }
  static isSetupFen(variant, fen) {
    if (variant === 'elemental') return Chess.isElementalSetupFen(fen);
    return variant === 'fortress' ? Chess.isFortressSetupFen(fen) : Chess.isHiddenSetupFen(fen);
  }
  static randomSetup(variant, pick) {
    if (variant === 'elemental') return Chess.randomElementalSetup(pick);
    return variant === 'fortress' ? Chess.randomFortressSetup(pick) : Chess.randomHiddenSetup(pick);
  }

  // Hidden Fortress: the reason a setup is refused, or null. One flag, two
  // mines, the rest bought within the budget, and no pawn
  // on the back rank.
  static fortressSetupError(setup) {
    if (typeof setup !== 'string' || !/^[pnbrqk.*]{24}$/.test(setup)) return 'A setup is 24 squares: your three nearest ranks.';
    const count = {};
    for (const ch of setup) count[ch] = (count[ch] || 0) + 1;
    if (count.k !== 1) return 'Place your flag: exactly one.';
    if (count['*'] !== 2) return 'Lay exactly two mines.';
    if (Chess.fortressCost(setup) > FORTRESS_BUDGET) return `Your army costs more than ${FORTRESS_BUDGET} points.`;
    if (!/[pnbrq]/.test(setup)) return 'Buy at least one piece besides the flag.';
    if (setup.slice(0, 8).includes('p')) return 'No pawn may stand on your back rank.';
    return null;
  }

  // What a Hidden Fortress setup's army costs.
  static fortressCost(setup) {
    let n = 0;
    for (const ch of setup) n += FORTRESS_COST[ch] || 0;
    return n;
  }

  // The start position from two Hidden Fortress setups, placed as
  // hiddenSetupFen places Hidden Armies', each mine an "M" or "m".
  static fortressSetupFen(white, black) {
    const mines = (x) => x.replace(/\*/g, 'm');
    return Chess.hiddenSetupFen(mines(white), mines(black));
  }

  // Is `fen` a Hidden Fortress start: two legal setups and nothing else?
  static isFortressSetupFen(fen) {
    const c = new Chess().setVariant('fortress');
    try { c.loadFen(fen); } catch (e) { return false; }
    const side = (col) => {
      let out = '';
      for (let i = 0; i < 24; i++) {
        const sq = sqIdx(i % 8, col === W ? Math.floor(i / 8) : 7 - Math.floor(i / 8));
        const p = c.squares[sq];
        out += p && p.c === col && p.t !== 'u' ? (p.t === 'm' ? '*' : p.t) : '.';
      }
      return out;
    };
    const w = side(W), b = side(B);
    return !Chess.fortressSetupError(w) && !Chess.fortressSetupError(b) && Chess.fortressSetupFen(w, b) === String(fen).trim();
  }

  // A random legal Hidden Fortress setup: one of a few armies (the usual
  // one, or heavier or lighter mixes, all within the budget), the flag on
  // the back rank with pawns on the three squares before it where there are
  // pawns to spare (a flag left in the open is lost at once), the other pawns
  // off the back rank, the mines on what is left. `pick(n)` gives a whole
  // number below n.
  static randomFortressSetup(pick) {
    const choose = pick || ((n) => Math.floor(Math.random() * n));
    const shuffle = (list) => {
      for (let i = list.length - 1; i > 0; i--) {
        const j = choose(i + 1);
        [list[i], list[j]] = [list[j], list[i]];
      }
      return list;
    };
    const armies = ['ppppppppnnbbrrq', 'ppppnnnbbrrq', 'ppppppbbrrrq', 'ppppnnbbqqr', 'ppppppppppnnbrrq'];
    const army = armies[choose(armies.length)];
    const out = new Array(24).fill('.');
    const flag = choose(8);
    out[flag] = 'k';
    let pawns = [...army].filter((t) => t === 'p').length;
    for (const f of [flag, flag - 1, flag + 1]) {
      if (f < 0 || f > 7 || !pawns) continue;
      out[8 + f] = 'p';
      pawns--;
    }
    const front = shuffle([...Array(16).keys()].map((i) => i + 8).filter((i) => out[i] === '.'));
    for (let i = 0; i < pawns; i++) out[front[i]] = 'p';
    const rest = shuffle([...Array(24).keys()].filter((i) => out[i] === '.'));
    [...army].filter((t) => t !== 'p').forEach((t, i) => { out[rest[i]] = t; });
    const empty = shuffle([...Array(24).keys()].filter((i) => out[i] === '.'));
    out[empty[0]] = '*';
    out[empty[1]] = '*';
    return out.join('');
  }

  // Hidden Armies: the position as `c` sees it. Its own pieces and the other
  // side's revealed ones as they are, the rest as tokens ("U" White's, "u"
  // Black's), no en passant, no castling and the fifty-move count at nought
  // (it would say when the other side last moved a pawn). `taken` is every
  // piece each side has lost, which both know: a capture shows the victim.
  hiddenView(c) {
    let board = '';
    for (let r = 7; r >= 0; r--) {
      let empty = 0;
      for (let f = 0; f < 8; f++) {
        const p = this.squares[sqIdx(f, r)];
        if (!p) { empty++; continue; }
        if (empty) { board += empty; empty = 0; }
        const t = p.c === c || p.revealed ? p.t : 'u';
        board += p.c === W ? t.toUpperCase() : t;
      }
      if (empty) board += empty;
      if (r > 0) board += '/';
    }
    const taken = { [W]: [], [B]: [] };
    for (const h of this.history) {
      if (h.captured) taken[h.captured.c].push(h.captured.t);
      // Hidden Fortress: a piece a mine destroyed is shown, as a capture's is.
      if (h.mineBlast) taken[h.mineBlast.piece.c].push(h.mineBlast.piece.t);
    }
    return { hidden: true, fen: `${board} ${this.turn === W ? 'w' : 'b'} - - 0 ${this.fullmove}`, taken };
  }

  // Hidden Armies: start every piece's record afresh: it has not moved, and
  // could be any type but a pawn on its own back rank (no pawn starts there).
  markSetup() {
    for (let sq = 0; sq < 64; sq++) {
      const p = this.squares[sq];
      if (!p) continue;
      p.moves = 0;
      p.could = rankOf(sq) === (p.c === W ? 0 : 7) ? 'nbrqk' : 'pnbrqk';
      // Hidden Fortress: a token that hasn't moved may be a mine.
      if (this.isFortress) p.could += 'm';
    }
  }

  // Hidden Armies: the types that could have made a quiet move from `from`
  // to `to` for colour `c`, as the other side sees it (a capture shows the
  // piece, so only quiet moves are ever read this way).
  static hiddenCould(c, from, to) {
    const df = Math.abs(fileOf(to) - fileOf(from));
    const dr = (rankOf(to) - rankOf(from)) * (c === W ? 1 : -1);
    const ar = Math.abs(dr);
    if ((df === 1 && ar === 2) || (df === 2 && ar === 1)) return 'n';
    if (df === 0) {
      if (dr === 1) return 'prqk';
      if (dr === 2) return rankOf(from) === (c === W ? 1 : 6) ? 'prq' : 'rq';
      return ar === 1 ? 'rqk' : 'rq';
    }
    if (ar === 0) return df === 1 ? 'rqk' : 'rq';
    if (df === ar) return df === 1 ? 'bqk' : 'bq';
    return 'pnbrqk';
  }

  // Hidden Armies setups. A setup is one side's three nearest ranks as 24
  // characters, its back rank first, each file a to h: a type ("p", "n",
  // ...) or "." for empty. The usual sixteen pieces, one king, no pawn on
  // the back rank; anything else goes. The reason a setup is refused, or null.
  static hiddenSetupError(setup) {
    if (typeof setup !== 'string' || !/^[pnbrqk.]{24}$/.test(setup)) return 'A setup is 24 squares: your three nearest ranks.';
    const count = {};
    for (const ch of setup) count[ch] = (count[ch] || 0) + 1;
    for (const [t, n] of Object.entries(HIDDEN_ARMY)) {
      if ((count[t] || 0) !== n) return 'Place all sixteen pieces: eight pawns, two knights, two bishops, two rooks, a queen and a king.';
    }
    if (setup.slice(0, 8).includes('p')) return 'No pawn may stand on your back rank.';
    return null;
  }

  // The start position from both setups: White to move, no castling, no en
  // passant.
  static hiddenSetupFen(white, black) {
    const squares = new Array(64).fill('');
    for (let i = 0; i < 24; i++) {
      const f = i % 8, off = Math.floor(i / 8);
      if (white[i] !== '.') squares[sqIdx(f, off)] = white[i].toUpperCase();
      if (black[i] !== '.') squares[sqIdx(f, 7 - off)] = black[i];
    }
    const ranks = [];
    for (let r = 7; r >= 0; r--) {
      let row = '', empty = 0;
      for (let f = 0; f < 8; f++) {
        const ch = squares[sqIdx(f, r)];
        if (!ch) { empty++; continue; }
        if (empty) { row += empty; empty = 0; }
        row += ch;
      }
      ranks.push(row + (empty || ''));
    }
    return `${ranks.join('/')} w - - 0 1`;
  }

  // Is `fen` a Hidden Armies start: two legal setups and nothing else?
  static isHiddenSetupFen(fen) {
    const c = new Chess().setVariant('hidden');
    try { c.loadFen(fen); } catch (e) { return false; }
    const side = (col) => {
      let out = '';
      for (let i = 0; i < 24; i++) {
        const p = c.squares[sqIdx(i % 8, col === W ? Math.floor(i / 8) : 7 - Math.floor(i / 8))];
        out += p && p.c === col && p.t !== 'u' ? p.t : '.';
      }
      return out;
    };
    const w = side(W), b = side(B);
    return !Chess.hiddenSetupError(w) && !Chess.hiddenSetupError(b) && Chess.hiddenSetupFen(w, b) === String(fen).trim();
  }

  // A random legal setup: the pawns anywhere off the back rank, then the
  // rest anywhere left. `pick(n)` gives a whole number below n.
  static randomHiddenSetup(pick) {
    const choose = pick || ((n) => Math.floor(Math.random() * n));
    const shuffle = (list) => {
      for (let i = list.length - 1; i > 0; i--) {
        const j = choose(i + 1);
        [list[i], list[j]] = [list[j], list[i]];
      }
      return list;
    };
    const out = new Array(24).fill('.');
    const front = shuffle([...Array(16).keys()].map((i) => i + 8));
    for (let i = 0; i < 8; i++) out[front[i]] = 'p';
    const rest = shuffle([...Array(24).keys()].filter((i) => out[i] === '.'));
    ['n', 'n', 'b', 'b', 'r', 'r', 'q', 'k'].forEach((t, i) => { out[rest[i]] = t; });
    return out.join('');
  }

  // Load a hiddenView: the position as one side sees it, the other side's
  // unrevealed pieces as tokens ({ t: 'u' }), which block and can be taken.
  // A piece shown in the view is a revealed one.
  loadHiddenView(view) {
    this.loadFen(view.fen);
    for (const p of this.squares) if (p && p.t !== 'u') p.revealed = true;
    this.hiddenSeen = view;
    return this;
  }

  // Capture the Flag: every pseudo-legal move of every piece but the flag is
  // legal; none once a flag is taken.
  flagMoves(c) {
    if (this.kingMissing(W) || this.kingMissing(B)) return [];
    const moves = [];
    for (let sq = 0; sq < 64; sq++) {
      const p = this.squares[sq];
      if (p && p.c === c && p.t !== 'k') moves.push(...this.pseudoMovesFrom(sq, c));
    }
    return moves;
  }

  // The piece moves of `c`, the duck in the way. While they are generated the
  // duck stands on its square as a piece of no side, so the ordinary rules
  // stop a slider at it, keep everything off it and never take it.
  duckMoves(c) {
    if (this.kingMissing(W) || this.kingMissing(B)) return [];
    const duck = this.duck;
    if (duck != null) this.squares[duck] = DUCK;
    try {
      const moves = [];
      for (let sq = 0; sq < 64; sq++) {
        const p = this.squares[sq];
        if (p && p.c === c) moves.push(...this.pseudoMovesFrom(sq, c));
      }
      return moves;
    } finally {
      if (duck != null) this.squares[duck] = null;
    }
  }

  // Where the duck may go after piece move `m`: any square then empty but the
  // one it is on (the square the piece left included).
  duckSquares(m) {
    this.makeMove(m, false);
    const out = [];
    for (let sq = 0; sq < 64; sq++) if (!this.squares[sq] && sq !== this.duck) out.push(sq);
    this.undoMove();
    return out;
  }

  // Piece move `m` with the duck to `duck`: the whole turn, or null if the
  // duck can't go there. Taking the king ends the game, so it needs no duck.
  // In any other variant only a move without a duck stands.
  withDuck(m, duck) {
    if (!m) return null;
    if (!this.isDuck) return duck == null ? m : null;
    const target = this.squares[m.to];
    if (duck == null) return target && target.t === 'k' ? m : null;
    return Number.isInteger(duck) && this.duckSquares(m).includes(duck) ? { ...m, duck } : null;
  }

  movesPastTheEnd() {
    this.ignoreCheckLimit = true;
    try { return this.legalMoves(); } finally { this.ignoreCheckLimit = false; }
  }

  pieceCount(c) {
    let n = 0;
    for (const p of this.squares) if (p && p.c === c) n++;
    return n;
  }

  // Crazyhouse: a captured piece joins the capturer's pocket, changing colour,
  // to be dropped back on the board later. A promoted piece goes back as the
  // pawn it was, so promotions are marked (`promoted: true` on the piece).
  get isCrazyhouse() { return this.variant === 'crazyhouse'; }

  // Bughouse (chess.com's rules), one board of the two. Pockets and drops work
  // as in Crazyhouse, except that what a side captures is not its own: it goes
  // to its partner on the other board, who plays the other colour, so a black
  // knight taken here is a black knight there. makeMove records it on the
  // history entry (`passed: { t, c }`, a promoted piece passed as a pawn) and
  // takes it off this board; what arrives from the other board comes in by
  // receive(). A check a dropped piece could block is not mate — the side may
  // wait for its partner to send one, its clock running — and with no move a
  // side waits rather than being stalemated (isWaiting). No rule draws a
  // board: threefold, fifty moves and dead material all play on, since the
  // pockets keep changing from outside. The match is the server's business.
  get isBughouse() { return this.variant === 'bughouse'; }

  // Pockets and drops: Crazyhouse and Bughouse.
  get hasPockets() { return this.isCrazyhouse || this.isBughouse; }

  // Bughouse: a piece arrives from the partner's board, into `c`'s pocket. An
  // event from outside this board, so undoMove never takes it back.
  receive(c, t) {
    if (!this.isBughouse) throw new Error('Only a Bughouse board receives pieces');
    if (c !== W && c !== B) throw new Error(`receive: no such colour "${c}"`);
    if (!POCKET_TYPES.includes(t)) throw new Error(`receive: no such pocket piece "${t}"`);
    this.pockets[c][t]++;
  }

  // Bughouse: the side to move has no move, but it is not mate: it waits for
  // a piece to drop. Its clock runs meanwhile.
  isWaiting() {
    return this.isBughouse && !this.isCheckmate() && this.legalMoves().length === 0;
  }

  // Bughouse: could a piece dropped somewhere (whether or not the side holds
  // one) answer the check? Tried with one of everything in hand.
  dropCouldAnswerCheck() {
    const held = this.pockets[this.turn];
    this.pockets[this.turn] = { q: 1, r: 1, b: 1, n: 1, p: 1 };
    try { return this.legalMoves().some((m) => m.drop); } finally { this.pockets[this.turn] = held; }
  }

  // The pockets as FEN writes them inside the brackets: White's pieces in
  // upper case, then Black's, queens first ("Qnp").
  pocketText() {
    if (!this.pockets) return '';
    let s = '';
    for (const c of [W, B]) {
      for (const t of POCKET_TYPES) {
        const ch = c === W ? t.toUpperCase() : t;
        s += ch.repeat(this.pockets[c][t]);
      }
    }
    return s;
  }

  // Pawn Wars: nothing but pawns, starting on the first and last ranks. There
  // are no kings, so there is no check and no mate — you win by taking every
  // pawn your opponent has.
  get isPawnWars() { return this.variant === 'pawnwars'; }

  // Horde (Lichess's rules): White has 36 pawns and no king, Black the usual
  // army. Black wins by taking every white piece, White by mating Black; a
  // side with no move, Black or White, is stalemated, a draw. White's pawns on
  // the first rank may step two squares as well as those on the second, with
  // no en passant after it. Nothing to keep safe, White can't be in check and
  // has no castling.
  get isHorde() { return this.variant === 'horde'; }

  // Horde: Black has won once White has nothing left on the board.
  hordeCaptured() { return this.isHorde && this.pieceCount(W) === 0; }

  // Racing Kings (Lichess's rules): no pawns, both armies on the first two
  // ranks, and the first king to reach the eighth rank wins. No move may
  // give check, so no king is ever in check. White moves first, so a white
  // king that gets there first leaves Black one move: a black king that
  // reaches the eighth rank with it draws. No castling; material never runs
  // out, as a bare king can still race.
  get isRacingKings() { return this.variant === 'racingkings'; }

  // Racing Kings: the colour that has won the race, 'draw' with both kings
  // there, or null while it goes on, Black's one move to draw included.
  raceOutcome() {
    if (!this.isRacingKings) return null;
    const home = (c) => rankOf(this.findKing(c)) === 7;
    const w = home(W), b = home(B);
    if (w && b) return 'draw';
    if (b) return B;
    if (!w) return null;
    if (this.turn === W) return W;
    const king = this.findKing(B);
    this.ignoreRace = true;
    try {
      return this.legalMoves(B).some((m) => m.from === king && rankOf(m.to) === 7) ? null : W;
    } finally {
      this.ignoreRace = false;
    }
  }

  // Shatranj (the old Persian and Arab game): the queen is a ferz, one step
  // diagonally; the bishop an alfil, a jump of exactly two squares
  // diagonally over anything; a pawn steps one square, never two, so there
  // is no en passant, and promotes only to a ferz. No castling. A stalemated
  // side has lost, and so has a side left with a bare king, unless it can
  // bare the other king at once, which draws. The pieces keep the letters
  // and pictures of the queen and bishop: q and b.
  get isShatranj() { return this.variant === 'shatranj'; }

  // Rifle Chess: a capture is a shot. The piece that captures stays where it
  // stands and its target is removed, en passant too; a pawn that shoots onto
  // the last rank stays a pawn where it was. Otherwise ordinary chess. A shot
  // is still a move by that piece, so a king or rook that shoots gives up
  // its castling as if it had moved.
  get isRifle() { return this.variant === 'rifle'; }

  // Shatranj: the colour that has won by baring the other king, or null.
  // A side whose king is bared has its one move to bare the other's back (a
  // draw: both kings bare is dead material); if it can't, or doesn't, it has
  // lost. Asking for the side's moves sets `ignoreBare`, so legalMoves doesn't
  // ask this back.
  bareKingWinner() {
    if (!this.isShatranj) return null;
    const bare = (c) => !this.squares.some((p) => p && p.c === c && p.t !== 'k');
    const w = bare(W), b = bare(B);
    if (w === b) return null;
    const loser = w ? W : B;
    if (this.turn !== loser) return opp(loser);
    const theirs = this.squares.findIndex((p) => p && p.c === opp(loser) && p.t !== 'k');
    const last = this.squares.filter((p) => p && p.c === opp(loser) && p.t !== 'k').length === 1;
    this.ignoreBare = true;
    try {
      return last && this.legalMoves(loser).some((m) => m.to === theirs) ? null : opp(loser);
    } finally {
      this.ignoreBare = false;
    }
  }

  pawnCount(c) {
    let n = 0;
    for (const p of this.squares) if (p && p.c === c && p.t === 'p') n++;
    return n;
  }

  // The squares an explosion centred on `sq` destroys: the square itself and
  // its eight neighbours. Pawns on the neighbouring squares survive — only the
  // captured pawn and the capturing piece go up with it.
  explosionSquares(sq) {
    const out = [sq];
    const f = fileOf(sq), r = rankOf(sq);
    for (let df = -1; df <= 1; df++) {
      for (let dr = -1; dr <= 1; dr++) {
        if (!df && !dr) continue;
        const nf = f + df, nr = r + dr;
        if (inBoard(nf, nr)) out.push(sqIdx(nf, nr));
      }
    }
    return out;
  }

  // True once a side has no king — in atomic that ends the game immediately.
  kingMissing(c) { return this.findKing(c) === -1; }

  reset() {
    this.squares = new Array(64).fill(null);
    if (this.isPawnWars) {
      // Pawns only, on the outermost ranks: they start where they would
      // normally promote, and promote at the far end.
      for (let f = 0; f < 8; f++) {
        this.squares[sqIdx(f, 0)] = { t: 'p', c: W };
        this.squares[sqIdx(f, 7)] = { t: 'p', c: B };
      }
    } else if (this.isRacingKings) {
      // Black on the left, White on the right, the kings on the second rank:
      // krbnNBRK over qrbnNBRQ.
      const ranks = ['qrbnNBRQ', 'krbnNBRK'];
      ranks.forEach((row, r) => [...row].forEach((ch, f) => {
        this.squares[sqIdx(f, r)] = { t: ch.toLowerCase(), c: ch === ch.toLowerCase() ? B : W };
      }));
    } else if (this.isHorde) {
      // Black's army as usual; White's pawns fill the first four ranks, and
      // four more stand on the fifth, on b, c, f and g.
      const back = ['r','n','b','q','k','b','n','r'];
      for (let f = 0; f < 8; f++) {
        for (let r = 0; r < 4; r++) this.squares[sqIdx(f, r)] = { t: 'p', c: W };
        if ([1, 2, 5, 6].includes(f)) this.squares[sqIdx(f, 4)] = { t: 'p', c: W };
        this.squares[sqIdx(f,6)] = { t: 'p',     c: B };
        this.squares[sqIdx(f,7)] = { t: back[f], c: B };
      }
    } else {
    const back = ['r','n','b','q','k','b','n','r'];
    for (let f = 0; f < 8; f++) {
      this.squares[sqIdx(f,0)] = { t: back[f], c: W };
      this.squares[sqIdx(f,1)] = { t: 'p',     c: W };
      this.squares[sqIdx(f,6)] = { t: 'p',     c: B };
      this.squares[sqIdx(f,7)] = { t: back[f], c: B };
    }
    }
    this.pockets = this.hasPockets ? emptyPockets() : null;
    this.checks = this.isThreeCheck ? { [W]: 0, [B]: 0 } : null;
    this.dealt = null;
    this.fogVisible = null;
    this.shadows = this.isShadow ? { [W]: [], [B]: [] } : null;
    this.resetMelt();
    this.duck = null;
    this.hiddenSeen = null;
    if (this.isHidden) this.markSetup();
    this.resetElements(Chess.standardSetup('elemental'), Chess.standardSetup('elemental'), 1, 0);
    this.turn = W;
    // Nothing to castle with in Pawn Wars, and claiming rights would put a
    // meaningless "KQkq" in every FEN it produces. Antichess forbids it, and
    // a Capture the Flag king never moves.
    // In Horde only Black has a king to castle with; Racing Kings has none.
    this.castling = this.isPawnWars || this.isAntichess || this.isRacingKings || this.isCaptureFlag || this.isHidden || this.isShatranj
      ? { K: false, Q: false, k: false, q: false }
      : { K: !this.isHorde, Q: !this.isHorde, k: true, q: true };
    // Standard chess fixes the king on e1/e8 and the castling rooks in the
    // corners. Chess960 does not, so both are state rather than constants.
    this.castleRook = { K: 7, Q: 0, k: 7, q: 0 };
    this.kingHomeFile = { [W]: 4, [B]: 4 };
    this.ep = null;
    this.halfmove = 0;
    this.fullmove = 1;
    this.history = [];
    this.positionCounts = new Map();
    this.positionCounts.set(this.positionKey(), 1);
  }

  // Load a position from FEN. Throws on invalid input.
  loadFen(fen) {
    const parts = String(fen || '').trim().split(/\s+/);
    if (parts.length < 4) throw new Error('FEN must have at least 4 fields');

    // Crazyhouse writes the pockets after the board, "…/RNBQKBNR[Qnp]", and a
    // "~" after a promoted piece ("Q~"). A board with no brackets has empty
    // pockets, so the standard start FEN opens a Crazyhouse game too.
    let boardField = parts[0];
    let pockets = null;
    if (this.hasPockets) {
      const split = /^([^[\]]*)(?:\[([^[\]]*)\])?$/.exec(boardField);
      if (!split) throw new Error('FEN: the pockets must be one [...] after the board');
      boardField = split[1];
      pockets = emptyPockets();
      for (const ch of split[2] || '') {
        const t = ch.toLowerCase();
        if (!POCKET_TYPES.includes(t)) throw new Error(`FEN: bad pocket piece "${ch}"`);
        pockets[ch === t ? B : W][t]++;
      }
    }

    const newSquares = new Array(64).fill(null);
    let duckAt = null;
    const ranks = boardField.split('/');
    if (ranks.length !== 8) throw new Error('FEN must have 8 ranks separated by "/"');

    for (let i = 0; i < 8; i++) {
      const r = 7 - i; // FEN lists rank 8 first, our index 7 = rank 8
      let f = 0;
      let last = null; // the piece just placed, which a "~" would mark
      for (const ch of ranks[i]) {
        if (ch >= '1' && ch <= '8') {
          f += ch.charCodeAt(0) - 48;
          last = null;
        } else if ('prnbqkPRNBQK'.includes(ch)) {
          if (f >= 8) throw new Error(`FEN rank ${8 - i} overflows 8 files`);
          const c = ch === ch.toUpperCase() ? W : B;
          last = { t: ch.toLowerCase(), c };
          newSquares[sqIdx(f, r)] = last;
          f++;
        } else if ((ch === 'm' || ch === 'M') && this.isFortress) {
          // Hidden Fortress: a mine.
          if (f >= 8) throw new Error(`FEN rank ${8 - i} overflows 8 files`);
          newSquares[sqIdx(f, r)] = { t: 'm', c: ch === 'M' ? W : B };
          last = null;
          f++;
        } else if ((ch === 'u' || ch === 'U') && this.isHidden) {
          // Hidden Armies: a token, a piece of the other side's not yet seen.
          if (f >= 8) throw new Error(`FEN rank ${8 - i} overflows 8 files`);
          newSquares[sqIdx(f, r)] = { t: 'u', c: ch === 'U' ? W : B };
          last = null;
          f++;
        } else if (ch === '*' && this.isDuck) {
          // Duck Chess: the duck, one at most.
          if (f >= 8) throw new Error(`FEN rank ${8 - i} overflows 8 files`);
          if (duckAt != null) throw new Error('FEN: one duck at most');
          duckAt = sqIdx(f, r);
          last = null;
          f++;
        } else if (ch === '~' && this.hasPockets) {
          // Only a piece a pawn could have become can be marked, and only once.
          if (!last || last.t === 'p' || last.t === 'k' || last.promoted) {
            throw new Error(`FEN rank ${8 - i}: "~" must follow a queen, rook, bishop or knight`);
          }
          last.promoted = true;
        } else {
          throw new Error(`FEN: bad piece char "${ch}"`);
        }
      }
      if (f !== 8) throw new Error(`FEN rank ${8 - i} does not sum to 8 squares`);
    }

    let wKings = 0, bKings = 0;
    for (const p of newSquares) {
      if (!p || p.t !== 'k') continue;
      if (p.c === W) wKings++; else bKings++;
    }
    // Pawn Wars has no kings at all, and in Antichess a king is a piece like
    // any other — none, or several after promotions. Every other variant must
    // have exactly one per side, the check that catches most malformed FENs.
    // In Fog of War a king may be gone (taken: the game is over) or out of
    // sight (a fogView), so at most one; so may a Capture the Flag flag. In
    // Horde White has none.
    const kingsWrong = this.isPawnWars ? (wKings || bKings)
      : this.isFog || this.isDuck || this.isCaptureFlag || this.isHidden ? (wKings > 1 || bKings > 1)
        : this.isHorde ? (wKings !== 0 || bKings !== 1)
          : (wKings !== 1 || bKings !== 1);
    if (!this.isAntichess && kingsWrong) {
      throw new Error(this.isPawnWars
        ? 'Pawn Wars positions have no kings'
        : this.isHorde ? 'Horde positions have a black king and no white one'
          : 'FEN must have exactly one king per side');
    }

    if (this.isRacingKings && newSquares.some((p) => p && p.t === 'p')) {
      throw new Error('Racing Kings positions have no pawns');
    }

    if (parts[1] !== 'w' && parts[1] !== 'b') {
      throw new Error(`FEN: side to move must be "w" or "b", not "${parts[1]}"`);
    }
    const turn = parts[1] === 'b' ? B : W;

    // Validate the en-passant field before touching any state, so a bad FEN
    // never leaves a half-loaded position behind. A capture square only ever
    // follows a double pawn push: it is empty, the pawn that just passed it
    // stands beyond it, the square that pawn came from is empty, and in chess
    // proper it lies on the pusher's third rank (rank 6 with White to move,
    // rank 3 with Black). Anything else would let a "capture" remove a piece
    // that never moved — possibly the capturer's own.
    let ep = null;
    if (parts[3] && parts[3] !== '-') {
      const file = parts[3].charCodeAt(0) - 97;
      const rank = parseInt(parts[3][1], 10) - 1;
      if (file < 0 || file > 7 || isNaN(rank) || rank < 0 || rank > 7) {
        throw new Error(`FEN: bad en-passant square "${parts[3]}"`);
      }
      ep = sqIdx(file, rank);
      const forward = turn === W ? -8 : 8; // towards the pawn that pushed
      const pawn = newSquares[ep + forward];
      if (
        (!this.isPawnWars && rank !== (turn === W ? 5 : 2)) ||
        newSquares[ep] ||
        !pawn || pawn.t !== 'p' || pawn.c === turn ||
        newSquares[ep - forward]
      ) {
        throw new Error(
          `FEN: en-passant square "${parts[3]}" is not behind a pawn that just moved two squares`
        );
      }
    }

    // Three-check: the checks each side still has to give, "3+3", may follow
    // the en passant square (Lichess's FEN); without it, none given yet.
    let checks = null;
    let counters = parts.slice(4);
    if (this.isThreeCheck) {
      checks = { [W]: 0, [B]: 0 };
      const left = /^([0-3])\+([0-3])$/.exec(parts[4] || '');
      if (!left && /\+/.test(parts[4] || '')) {
        throw new Error(`FEN: bad check count "${parts[4]}" (the checks each side has left to give, 0-3, as "3+3")`);
      }
      if (left) {
        checks = { [W]: 3 - Number(left[1]), [B]: 3 - Number(left[2]) };
        counters = parts.slice(5);
      }
    }

    this.squares = newSquares;
    this.pockets = pockets;
    this.checks = checks;
    this.turn = turn;
    // Antichess, Racing Kings, Capture the Flag and Shatranj have no
    // castling, whatever the FEN claims.
    const cr = this.isAntichess || this.isRacingKings || this.isCaptureFlag || this.isHidden || this.isShatranj ? '-' : parts[2] || '-';
    this.castling = {
      K: cr.includes('K'),
      Q: cr.includes('Q'),
      k: cr.includes('k'),
      q: cr.includes('q'),
    };
    this.deriveCastlingLayout(cr);
    this.ep = ep;
    this.halfmove = counters[0] ? parseInt(counters[0], 10) || 0 : 0;
    this.fullmove = counters[1] ? parseInt(counters[1], 10) || 1 : 1;
    this.dealt = null;
    this.fogVisible = null;
    this.shadows = this.isShadow ? { [W]: [], [B]: [] } : null;
    this.resetMelt();
    this.duck = duckAt;
    this.hiddenSeen = null;
    if (this.isHidden) this.markSetup();
    // Elemental Chess: the drafts and energy, "hwi:1/sif:0"; without them,
    // the usual draft each and White's first turn's energy.
    const el = this.isElemental
      ? new RegExp(`^([${ELEMENT_LETTERS}]{3}):([0-9])\\/([${ELEMENT_LETTERS}]{3}):([0-9])$`).exec(counters[2] || '') : null;
    if (el && !Chess.elementalSetupError(el[1]) && !Chess.elementalSetupError(el[3])) {
      this.resetElements(el[1], el[3], Math.min(ENERGY_CAP, Number(el[2])), Math.min(ENERGY_CAP, Number(el[4])));
    } else {
      this.resetElements(Chess.standardSetup('elemental'), Chess.standardSetup('elemental'), turn === W ? 1 : 0, turn === B ? 1 : 0);
    }
    this.history = [];
    this.positionCounts = new Map();
    this.positionCounts.set(this.positionKey(), 1);
    // Gambling Madness and Hand and Brain Duel: the type dealt, if the FEN has one
    // that can move here; anything else leaves the turn undealt.
    if (this.hasDeal && /^[pnbrqk]$/.test(counters[2] || '')) this.deal(counters[2]);
  }

  // Work out which rook each castling right refers to and where each king
  // stands. Plain KQkq doesn't say — in standard chess it needn't, but Chess960
  // puts the pieces anywhere. Resolved with the X-FEN rule: a right refers to
  // the OUTERMOST rook on that side of the king. Shredder-style file letters
  // (e.g. "HAha") are honoured literally when present.
  //
  // The one position this can't resolve is a back rank holding three or more
  // same-colour rooks (only reachable by promotion) while the rights are still
  // live; there the outermost rook may not be the one the right meant.
  deriveCastlingLayout(cr) {
    this.castleRook = { K: 7, Q: 0, k: 7, q: 0 };
    this.kingHomeFile = { [W]: 4, [B]: 4 };

    for (const c of [W, B]) {
      const home = c === W ? 0 : 7;
      const ours = c === W;
      const kRight = ours ? 'K' : 'k';
      const qRight = ours ? 'Q' : 'q';

      let kingFile = -1;
      const rookFiles = [];
      for (let f = 0; f < 8; f++) {
        const p = this.squares[sqIdx(f, home)];
        if (!p || p.c !== c) continue;
        if (p.t === 'k' && kingFile < 0) kingFile = f;
        else if (p.t === 'r') rookFiles.push(f);
      }
      // A king off its home rank cannot castle, whatever the FEN claims.
      if (kingFile < 0) {
        this.castling[kRight] = false;
        this.castling[qRight] = false;
        continue;
      }
      this.kingHomeFile[c] = kingFile;

      const explicit = [];
      for (const ch of cr) {
        const mine = ours ? ch >= 'A' && ch <= 'H' : ch >= 'a' && ch <= 'h';
        if (mine) explicit.push(ch.toLowerCase().charCodeAt(0) - 97);
      }

      if (explicit.length) {
        this.castling[kRight] = false;
        this.castling[qRight] = false;
        for (const f of explicit) {
          if (f > kingFile) { this.castling[kRight] = true; this.castleRook[kRight] = f; }
          else if (f < kingFile) { this.castling[qRight] = true; this.castleRook[qRight] = f; }
        }
        continue;
      }

      const right = rookFiles.filter((f) => f > kingFile);
      const left = rookFiles.filter((f) => f < kingFile);
      if (this.castling[kRight]) {
        if (!right.length) this.castling[kRight] = false;
        else this.castleRook[kRight] = right[right.length - 1];
      }
      if (this.castling[qRight]) {
        if (!left.length) this.castling[qRight] = false;
        else this.castleRook[qRight] = left[0];
      }
    }
  }

  // Resolve a (from, to) pair to a legal move.
  //
  // Castling is encoded king-to-ROOK, the Chess960 convention, because in
  // Chess960 the king's castling destination can be a single square away and
  // therefore identical to an ordinary king move — "f1g1" on its own would be
  // ambiguous. Order matters: an ordinary move wins the exact match, then a
  // castle is matched by its rook's square, and only then by the king's
  // destination, which is how games recorded before Chess960 existed are written.
  // A Crazyhouse drop has no square it comes from and is never matched here,
  // even for a `from` of null: findDrop is the only way to one.
  findMove(from, to, promo) {
    const moves = this.legalMoves();
    const promoOk = (m) => (promo ? m.promo === promo : !m.promo);
    return (
      moves.find((m) => !m.castle && !m.drop && m.from === from && m.to === to && promoOk(m)) ||
      moves.find((m) => m.castle && m.from === from && m.rookFrom === to) ||
      moves.find((m) => m.castle && m.from === from && m.to === to) ||
      null
    );
  }

  // Resolve a Crazyhouse drop — `type` from the mover's pocket onto `to` — to a
  // legal move, or null.
  findDrop(type, to) {
    return this.legalMoves().find((m) => m.drop && m.drop === type && m.to === to) || null;
  }

  // Every square the king and rook travel over (and land on) must be empty,
  // ignoring those two pieces themselves — in Chess960 either may already be
  // standing on a square the other needs.
  castlePathClear(kingFrom, rookFrom, kingTo, rookTo) {
    const home = rankOf(kingFrom);
    const walk = (a, b) => {
      const lo = Math.min(fileOf(a), fileOf(b));
      const hi = Math.max(fileOf(a), fileOf(b));
      for (let f = lo; f <= hi; f++) {
        const sq = sqIdx(f, home);
        if (sq === kingFrom || sq === rookFrom) continue;
        if (this.squares[sq]) return false;
      }
      return true;
    };
    return walk(kingFrom, kingTo) && walk(rookFrom, rookTo);
  }

  // Repetition compares available moves: a FEN ep target matters only when a
  // legal capture exists (a pinned pawn cannot exercise that right). Legal
  // move probes use untracked make/undo, so they never recurse into this key.
  positionKey() {
    let s = '';
    for (let i = 0; i < 64; i++) {
      const p = this.squares[i];
      s += p ? (p.c === W ? p.t.toUpperCase() : p.t) + (p.promoted ? '~' : '') : '.';
    }
    // In Crazyhouse what is in hand is part of the position: the same board
    // with a knight to drop is not the same position as without one. Whether a
    // piece is promoted is too, since it decides what capturing it pockets.
    if (this.pockets) s += '|' + this.pocketText();
    // In Three-check the checks given are too: one check from winning is not
    // the same position as three.
    if (this.checks) s += '|' + this.checks[W] + this.checks[B];
    // In Shadow Chess the shadows are too: they decide where pieces may go.
    if (this.shadows) s += '|' + [W, B].map((c) => this.shadows[c].map((x) => x.sq).join(',')).join('/');
    // In Chocolate Chess the timers and puddles are: they decide what melts
    // and where pieces may go.
    if (this.melt) {
      s += '|' + this.melt.map((t) => (t == null ? '' : t)).join(',')
        + '|' + this.puddles.map((p) => p.sq + p.c + p.left).join(',');
    }
    // In Duck Chess the duck is.
    if (this.isDuck) s += '|' + this.duck;
    // In Elemental Chess the energy and the effects are: they decide what
    // each side may do.
    if (this.isElemental) {
      s += `|${this.energy[W]}${this.energy[B]}|${this.frozen[W]},${this.frozen[B]}|${this.shield[W]},${this.shield[B]}|`
        + this.stones.map((x) => x.sq + ':' + x.left).join(',');
    }
    s += '|' + this.turn;
    s += '|' + (this.castling.K ? 'K' : '') + (this.castling.Q ? 'Q' : '')
            + (this.castling.k ? 'k' : '') + (this.castling.q ? 'q' : '');
    const legalEp = this.ep != null && this.movesIgnoringDeal().some(m => m.enpassant);
    s += '|' + (legalEp ? this.ep : '-');
    return s;
  }

  // Serialize to a standard FEN string (the inverse of loadFen). Used to persist
  // positions server-side (games.current_fen, moves.fen_after) and, in PvP, for
  // the server's authoritative state.
  fen() {
    let board = '';
    for (let r = 7; r >= 0; r--) {
      let empty = 0;
      for (let f = 0; f < 8; f++) {
        const p = this.squares[sqIdx(f, r)];
        if (this.duck === sqIdx(f, r)) {
          if (empty) { board += empty; empty = 0; }
          board += '*';
          continue;
        }
        // (Elemental Chess: a stone is no piece a FEN can carry.)
        if (!p || p === STONE) { empty++; continue; }
        if (empty) { board += empty; empty = 0; }
        board += p.c === W ? p.t.toUpperCase() : p.t;
        if (p.promoted) board += '~';
      }
      if (empty) board += empty;
      if (r > 0) board += '/';
    }
    if (this.pockets) board += '[' + this.pocketText() + ']';
    let cr = (this.castling.K ? 'K' : '') + (this.castling.Q ? 'Q' : '')
           + (this.castling.k ? 'k' : '') + (this.castling.q ? 'q' : '');
    if (!cr) cr = '-';
    const ep = this.ep != null ? algOf(this.ep) : '-';
    const turn = this.turn === W ? 'w' : 'b';
    const left = this.checks ? ` ${3 - this.checks[W]}+${3 - this.checks[B]}` : '';
    const dealt = this.dealt ? ' ' + this.dealt : '';
    const elements = this.isElemental ? ` ${this.picks[W]}:${this.energy[W]}/${this.picks[B]}:${this.energy[B]}` : '';
    return `${board} ${turn} ${cr} ${ep}${left} ${this.halfmove} ${this.fullmove}${dealt}${elements}`;
  }

  pseudoMovesFrom(sq, c) {
    const piece = this.squares[sq];
    if (!piece || piece.c !== c) return [];
    const moves = [];
    const f = fileOf(sq), r = rankOf(sq);
    const them = opp(c);
    const add = (to, opts) => moves.push(Object.assign({ from: sq, to }, opts || {}));

    if (piece.t === 'p') {
      // An Antichess pawn may also become a king; a Shatranj pawn only a ferz.
      const promos = this.isAntichess ? ['q','r','b','n','k'] : this.isShatranj ? ['q'] : ['q','r','b','n'];
      const dir = c === W ? 1 : -1;
      // Pawn Wars starts its pawns on the outer ranks, so that is where their
      // two-square opening move comes from.
      const startRank = this.isPawnWars ? (c === W ? 0 : 7) : (c === W ? 1 : 6);
      const promoRank = c === W ? 7 : 0;
      // forward 1
      if (inBoard(f, r + dir) && !this.squares[sqIdx(f, r + dir)]) {
        const to = sqIdx(f, r + dir);
        if (rankOf(to) === promoRank) {
          for (const p of promos) add(to, { promo: p });
        } else {
          add(to);
          if (r === startRank && !this.isShatranj && !this.squares[sqIdx(f, r + 2*dir)]) {
            // Hidden Armies: no en passant, so no square for one.
            add(sqIdx(f, r + 2*dir), this.isHidden ? {} : { ep_set: sqIdx(f, r + dir) });
          } else if (this.isHorde && c === W && r === 0 && !this.squares[sqIdx(f, 2)]) {
            // Horde: White's pawns on the first rank may step two as well,
            // and can't be taken en passant for it (Lichess's rule).
            add(sqIdx(f, 2));
          }
        }
      }
      // captures
      for (const df of [-1, 1]) {
        const nf = f + df, nr = r + dir;
        if (!inBoard(nf, nr)) continue;
        const to = sqIdx(nf, nr);
        const tgt = this.squares[to];
        if (tgt && tgt.c === them) {
          // Rifle Chess: a pawn that shoots never reaches the last rank.
          if (rankOf(to) === promoRank && !this.isRifle) {
            for (const p of promos) add(to, { promo: p, capture: true });
          } else {
            add(to, { capture: true });
          }
        } else if (this.ep === to && !tgt) {
          add(to, { capture: true, enpassant: true });
        }
      }
    } else if (piece.t === 'n') {
      const offs = [[-2,-1],[-2,1],[-1,-2],[-1,2],[1,-2],[1,2],[2,-1],[2,1]];
      for (const [df, dr] of offs) {
        const nf = f + df, nr = r + dr;
        if (!inBoard(nf, nr)) continue;
        const to = sqIdx(nf, nr);
        const tgt = this.squares[to];
        if (!tgt) add(to);
        else if (tgt.c === them) add(to, { capture: true });
      }
    } else if (this.isShatranj && (piece.t === 'q' || piece.t === 'b')) {
      // The ferz steps one square diagonally, the alfil jumps two.
      const d = piece.t === 'q' ? 1 : 2;
      for (const [df, dr] of [[-d,-d],[-d,d],[d,-d],[d,d]]) {
        const nf = f + df, nr = r + dr;
        if (!inBoard(nf, nr)) continue;
        const to = sqIdx(nf, nr);
        const tgt = this.squares[to];
        if (!tgt) add(to);
        else if (tgt.c === them) add(to, { capture: true });
      }
    } else if (piece.t === 'b' || piece.t === 'r' || piece.t === 'q') {
      const dirs = [];
      if (piece.t !== 'r') dirs.push([-1,-1],[-1,1],[1,-1],[1,1]);
      if (piece.t !== 'b') dirs.push([-1,0],[1,0],[0,-1],[0,1]);
      for (const [df, dr] of dirs) {
        let nf = f + df, nr = r + dr;
        while (inBoard(nf, nr)) {
          const to = sqIdx(nf, nr);
          const tgt = this.squares[to];
          if (!tgt) add(to);
          else { if (tgt.c === them) add(to, { capture: true }); break; }
          nf += df; nr += dr;
        }
      }
    } else if (piece.t === 'k') {
      for (let df = -1; df <= 1; df++) for (let dr = -1; dr <= 1; dr++) {
        if (!df && !dr) continue;
        const nf = f + df, nr = r + dr;
        if (!inBoard(nf, nr)) continue;
        const to = sqIdx(nf, nr);
        const tgt = this.squares[to];
        if (!tgt) add(to);
        else if (tgt.c === them) add(to, { capture: true });
      }
      // Castling (path-empty + rook check; attacked squares tested in
      // legalMoves). Wherever the pieces start, the king finishes on the g-file
      // and the rook on f (kingside), or c and d (queenside).
      const home = c === W ? 0 : 7;
      if (r === home && f === this.kingHomeFile[c]) {
        const sides = c === W
          ? [['K', 'K', 6, 5], ['Q', 'Q', 2, 3]]
          : [['k', 'K', 6, 5], ['q', 'Q', 2, 3]];
        for (const [right, side, kingToFile, rookToFile] of sides) {
          if (!this.castling[right]) continue;
          const rookFrom = sqIdx(this.castleRook[right], home);
          const rook = this.squares[rookFrom];
          if (!rook || rook.t !== 'r' || rook.c !== c) continue;
          const kingTo = sqIdx(kingToFile, home);
          const rookTo = sqIdx(rookToFile, home);
          if (!this.castlePathClear(sq, rookFrom, kingTo, rookTo)) continue;
          add(kingTo, { castle: side, rookFrom });
        }
      }
    }
    return moves;
  }

  // `ignoreKing` skips attacks by the opposing king: in atomic a king can never
  // capture, so it cannot deliver check, and the two kings may stand adjacent.
  isAttacked(sq, byColor, ignoreKing) {
    if (sq < 0) return false;
    const f = fileOf(sq), r = rankOf(sq);
    // pawn (attacker of byColor moves toward us; their pawn at r-dir attacks us)
    const dir = byColor === W ? -1 : 1;
    for (const df of [-1, 1]) {
      const nf = f + df, nr = r + dir;
      if (!inBoard(nf, nr)) continue;
      const p = this.squares[sqIdx(nf, nr)];
      if (p && p.c === byColor && p.t === 'p') return true;
    }
    // knight
    const knightOffs = [[-2,-1],[-2,1],[-1,-2],[-1,2],[1,-2],[1,2],[2,-1],[2,1]];
    for (const [df, dr] of knightOffs) {
      const nf = f + df, nr = r + dr;
      if (!inBoard(nf, nr)) continue;
      const p = this.squares[sqIdx(nf, nr)];
      if (p && p.c === byColor && p.t === 'n') return true;
    }
    // sliders
    const diag = [[-1,-1],[-1,1],[1,-1],[1,1]];
    const ortho = [[-1,0],[1,0],[0,-1],[0,1]];
    // Shatranj: a ferz a step away diagonally, an alfil two; no queen or
    // bishop slides.
    const shatranj = this.isShatranj;
    if (shatranj) {
      for (const [d, t] of [[1, 'q'], [2, 'b']]) {
        for (const [df, dr] of diag) {
          const nf = f + df * d, nr = r + dr * d;
          if (!inBoard(nf, nr)) continue;
          const p = this.squares[sqIdx(nf, nr)];
          if (p && p.c === byColor && p.t === t) return true;
        }
      }
    }
    for (const [df, dr] of shatranj ? [] : diag) {
      let nf = f + df, nr = r + dr;
      while (inBoard(nf, nr)) {
        const p = this.squares[sqIdx(nf, nr)];
        if (p) {
          if (p.c === byColor && (p.t === 'b' || p.t === 'q')) return true;
          break;
        }
        nf += df; nr += dr;
      }
    }
    for (const [df, dr] of ortho) {
      let nf = f + df, nr = r + dr;
      while (inBoard(nf, nr)) {
        const p = this.squares[sqIdx(nf, nr)];
        if (p) {
          if (p.c === byColor && (p.t === 'r' || (p.t === 'q' && !shatranj))) return true;
          break;
        }
        nf += df; nr += dr;
      }
    }
    // king — skipped entirely under `ignoreKing`, which is how atomic lets the
    // two kings stand next to each other: neither can capture, so neither can
    // give check.
    if (!ignoreKing) {
      for (let df = -1; df <= 1; df++) for (let dr = -1; dr <= 1; dr++) {
        if (!df && !dr) continue;
        const nf = f + df, nr = r + dr;
        if (!inBoard(nf, nr)) continue;
        const p = this.squares[sqIdx(nf, nr)];
        if (p && p.c === byColor && p.t === 'k') return true;
      }
    }
    return false;
  }

  findKing(c) {
    for (let i = 0; i < 64; i++) {
      const p = this.squares[i];
      if (p && p.c === c && p.t === 'k') return i;
    }
    return -1;
  }

  // Atomic: kings on adjacent squares are "connected". Neither can be captured
  // (the blast would take the capturer's own king too), so no piece gives
  // check while they touch, whatever else is aimed at them.
  kingsConnected() {
    if (!this.isAtomic) return false;
    const wk = this.findKing(W), bk = this.findKing(B);
    return wk !== -1 && bk !== -1 && squaresTouch(wk, bk);
  }

  inCheck(c) {
    if (this.isAntichess) return false; // no king to keep safe
    if (this.isFog || this.isDuck || this.isCaptureFlag || this.isHidden) return false; // no check: a king may be taken
    if (c === undefined) c = this.turn;
    const king = this.findKing(c);
    if (king === -1) return false;
    if (this.kingsConnected()) return false;
    return this.isAttacked(king, opp(c), this.isAtomic);
  }

  // Castling may not start from check or pass through (or land on) an attacked
  // square. The king's walk can be any length, or none, in Chess960, so every
  // square from where it stands to where it lands is checked. In Atomic a
  // square next to the enemy king is never under attack — a capture there
  // would blow that king up too — the same rule inCheck applies.
  castlingCrossesCheck(m, c) {
    if (this.inCheck(c)) return true;
    const home = rankOf(m.from);
    const lo = Math.min(fileOf(m.from), fileOf(m.to));
    const hi = Math.max(fileOf(m.from), fileOf(m.to));
    const enemyKing = this.isAtomic ? this.findKing(opp(c)) : -1;
    for (let ff = lo; ff <= hi; ff++) {
      const sq = sqIdx(ff, home);
      if (enemyKing !== -1 && squaresTouch(sq, enemyKing)) continue;
      if (this.isAttacked(sq, opp(c), this.isAtomic)) return true;
    }
    return false;
  }

  legalMoves(forColor) {
    // Shadow Chess: the ordinary moves, less any that land on a shadow (a
    // castling king's square and its rook's both count).
    if (this.shadows && !this.ignoreShadows) {
      this.ignoreShadows = true;
      try {
        return this.legalMoves(forColor).filter((m) => !this.shadowAt(m.to) &&
          !(m.castle && this.shadowAt(sqIdx(m.castle === 'K' ? 5 : 3, rankOf(m.from)))));
      } finally {
        this.ignoreShadows = false;
      }
    }
    // Chocolate Chess: the ordinary moves, less any that land on a puddle (a
    // castling king's square and its rook's both count).
    if (this.puddles && this.puddles.length && !this.ignorePuddles) {
      this.ignorePuddles = true;
      try {
        return this.legalMoves(forColor).filter((m) => !(m.castle
          ? this.puddleAt(sqIdx(m.castle === 'K' ? 6 : 2, rankOf(m.from))) || this.puddleAt(sqIdx(m.castle === 'K' ? 5 : 3, rankOf(m.from)))
          : this.puddleAt(m.to)));
      } finally {
        this.ignorePuddles = false;
      }
    }
    // Elemental Chess: the ordinary moves, less the frozen piece's and any
    // capture of a shielded one.
    if (this.isElemental && !this.ignoreElements) {
      this.ignoreElements = true;
      try {
        return this.legalMoves(forColor).filter((m) => this.elementAllows(m));
      } finally {
        this.ignoreElements = false;
      }
    }
    const c = forColor || this.turn;
    // Gambling Madness: only the dealt type may move.
    if (this.dealt && c === this.turn) {
      const t = this.dealt;
      return this.movesIgnoringDeal(forColor).filter((m) => this.squares[m.from].t === t);
    }
    if (this.isFog) return this.fogMoves(c);
    if (this.isDuck) return this.duckMoves(c);
    if (this.isCaptureFlag) return this.flagMoves(c);
    if (this.isHidden) return this.hiddenMoves(c);
    // With a king already gone the game is over; offering moves would let a
    // search play on past the end.
    if (this.isAtomic && (this.kingMissing(W) || this.kingMissing(B))) return [];
    // Same in King of the Hill once a king has reached the centre.
    if (this.isKingOfTheHill && this.kingOnHill()) return [];
    // Same in Three-check once the third check is given.
    if (this.isThreeCheck && !this.ignoreCheckLimit && this.threeCheckWinner()) return [];
    // Same in Racing Kings once the race is decided.
    if (this.isRacingKings && !this.ignoreRace && this.raceOutcome()) return [];
    // Same in Shatranj once a bare king has lost.
    if (this.isShatranj && !this.ignoreBare && this.bareKingWinner()) return [];
    // Same in Pawn Wars once a side has been wiped out.
    if (this.isPawnWars && (this.pawnCount(W) === 0 || this.pawnCount(B) === 0)) return [];
    if (this.isAntichess) return this.antichessMoves(c);
    const moves = [];
    for (let sq = 0; sq < 64; sq++) {
      const p = this.squares[sq];
      if (!p || p.c !== c) continue;
      for (const m of this.pseudoMovesFrom(sq, c)) {
        // Pawn Wars has no king to expose, so every pseudo-legal move is legal.
        if (this.isPawnWars) { moves.push(m); continue; }
        // No castling out of check or through check, in any variant. Into
        // check is caught by the make/undo test below.
        if (m.castle && this.castlingCrossesCheck(m, c)) continue;
        if (this.isAtomic) {
          // A king that captured would blow itself up, so it never may.
          if (p.t === 'k' && (m.capture || m.enpassant)) continue;
          this.makeMove(m, false);
          const mine = this.findKing(c);
          const theirs = this.findKing(opp(c));
          // Blowing up your own king is never legal, even to take theirs.
          // Taking theirs and keeping yours wins on the spot — check is moot.
          // With the kings connected nothing can take ours, so a square next
          // to theirs is safe however many pieces are aimed at it.
          const legal =
            mine !== -1 &&
            (theirs === -1 || this.kingsConnected() || !this.isAttacked(mine, opp(c), true));
          this.undoMove();
          if (legal) moves.push(m);
          continue;
        }
        // Validation make/undo — skip repetition tracking for performance.
        // Racing Kings: nor may a move give check.
        this.makeMove(m, false);
        if (!this.isAttacked(this.findKing(c), opp(c)) &&
            !(this.isRacingKings && this.isAttacked(this.findKing(opp(c)), c))) moves.push(m);
        this.undoMove();
      }
    }
    if (this.pockets) this.addDrops(moves, c);
    return moves;
  }

  // Fog of War: nothing to keep safe, so every pseudo-legal move is legal,
  // castling included whatever attacks it. None once a king is taken, unless
  // this is a fogView, where the other king is likely only out of sight; there
  // only the moves to squares seen, and a pawn's double step only over a
  // square seen. That is enough: a square a piece passes over is one it could
  // stop on, so seen if empty, and the first piece in its way is one it could
  // take, so seen too. (Seeing more, as the squares pawns attack, never lets
  // a move through: whatever is in its way is still seen.)
  fogMoves(c) {
    const seen = this.fogVisible;
    if (!seen && (this.kingMissing(W) || this.kingMissing(B))) return [];
    const moves = [];
    for (let sq = 0; sq < 64; sq++) {
      const p = this.squares[sq];
      if (!p || p.c !== c) continue;
      for (const m of this.pseudoMovesFrom(sq, c)) {
        if (!seen || (seen.has(m.to) && (m.ep_set == null || seen.has(m.ep_set)))) moves.push(m);
      }
    }
    return moves;
  }

  // Antichess: nothing to expose, so every pseudo-legal move is legal — but if
  // any of them captures (en passant included), only the captures are.
  antichessMoves(c) {
    const moves = [];
    for (let sq = 0; sq < 64; sq++) {
      const p = this.squares[sq];
      if (p && p.c === c) moves.push(...this.pseudoMovesFrom(sq, c));
    }
    const captures = moves.filter((m) => m.capture);
    return captures.length ? captures : moves;
  }

  // The legal captures alone, for a search that looks at nothing else: the
  // test legalMoves runs, on just the moves that take something. In
  // Crazyhouse that spares generating every drop only to throw it away. The
  // variants that change what a capture does, or when one is allowed, get
  // legalMoves' own list, filtered.
  legalCaptures() {
    const c = this.turn;
    if (this.isAtomic || this.isAntichess || this.isPawnWars || this.isFog || this.isRacingKings || this.isCaptureFlag || this.isHidden) {
      return this.legalMoves(c).filter((m) => m.capture || m.enpassant);
    }
    const out = [];
    for (let sq = 0; sq < 64; sq++) {
      const p = this.squares[sq];
      if (!p || p.c !== c) continue;
      for (const m of this.pseudoMovesFrom(sq, c)) {
        if (!m.capture && !m.enpassant) continue;
        this.makeMove(m, false);
        if (!this.isAttacked(this.findKing(c), opp(c))) out.push(m);
        this.undoMove();
      }
    }
    return out;
  }

  // Crazyhouse: every piece in `c`'s pocket onto every empty square, except a
  // pawn onto the first or last rank. A drop may give check, even mate. It can
  // never expose the dropper's own king, so out of check every drop is legal;
  // in check, only one that blocks it is.
  addDrops(moves, c) {
    const types = POCKET_TYPES.filter((t) => this.pockets[c][t] > 0);
    if (!types.length) return;
    const inCheck = this.inCheck(c);
    for (let to = 0; to < 64; to++) {
      if (this.squares[to]) continue;
      const backRank = rankOf(to) === 0 || rankOf(to) === 7;
      for (const t of types) {
        if (t === 'p' && backRank) continue;
        const m = { from: null, to, drop: t };
        if (inCheck) {
          this.makeMove(m, false);
          const legal = !this.isAttacked(this.findKing(c), opp(c));
          this.undoMove();
          if (!legal) continue;
        }
        moves.push(m);
      }
    }
  }

  makeMove(m, trackPosition = true) {
    // Elemental Chess: the effects the mover waited out end, and its ability
    // comes before the move, which was found legal after it.
    const elemental = this.isElemental ? this.elementalBefore(m) : null;
    // A drop's piece comes out of the mover's pocket, not off a square.
    const piece = m.drop ? { t: m.drop, c: this.turn } : this.squares[m.from];
    // Castling captures nothing — and in Chess960 the king's destination may be
    // occupied by its own castling rook, which must not be read as a capture.
    const captured = m.castle || m.drop
      ? null
      : m.enpassant
        ? this.squares[sqIdx(fileOf(m.to), rankOf(m.from))]
        : this.squares[m.to];

    const histEntry = {
      move: m,
      captured,
      castling: { K: this.castling.K, Q: this.castling.Q, k: this.castling.k, q: this.castling.q },
      ep: this.ep,
      halfmove: this.halfmove,
      fullmove: this.fullmove,
      turn: this.turn,
      checks: this.checks ? { [W]: this.checks[W], [B]: this.checks[B] } : null,
      dealt: this.dealt,
      // The type that moved: Hand and Brain Duel's next name can't repeat it.
      piece: piece.t,
      tracked: trackPosition,
      newKey: null,
      elemental,
    };
    this.history.push(histEntry);
    // Gambling Madness: the next turn is dealt afresh. Hand and Brain Duel:
    // the mover has named it.
    this.dealt = this.isHandBrainDuel && m.name ? m.name : null;
    // Duck Chess: the duck goes where the move says (a move with none, as a
    // search may try, leaves it where it is).
    if (this.isDuck) {
      histEntry.duck = this.duck;
      if (m.duck != null) this.duck = m.duck;
    }
    // Shadow Chess: the mover's old shadows lift and the squares it leaves
    // take their place; undoMove puts the old ones back.
    if (this.shadows && !m.drop) {
      // Kept with the piece's colour: legalMoves also tries the moves of the
      // side not on move, whose undo must put back that side's shadows.
      histEntry.shadows = { c: piece.c, list: this.shadows[piece.c] };
      const left = m.castle
        ? [{ sq: m.from, t: 'k' }, { sq: m.rookFrom != null ? m.rookFrom : sqIdx(m.castle === 'K' ? 7 : 0, rankOf(m.from)), t: 'r' }]
        : [{ sq: m.from, t: piece.t }];
      this.shadows = { ...this.shadows, [piece.c]: left };
    }

    if (m.drop) {
      this.pockets[piece.c][m.drop]--;
      this.squares[m.to] = piece;
    } else if (m.castle) {
      // Both pieces move at once and their squares can overlap, so lift both
      // before setting either down.
      const r = rankOf(m.from);
      const rookFrom = m.rookFrom != null ? m.rookFrom : sqIdx(m.castle === 'K' ? 7 : 0, r);
      const rook = this.squares[rookFrom];
      this.squares[m.from] = null;
      this.squares[rookFrom] = null;
      this.squares[sqIdx(m.castle === 'K' ? 6 : 2, r)] = piece;
      this.squares[sqIdx(m.castle === 'K' ? 5 : 3, r)] = rook;
    } else if (this.isRifle && captured) {
      // Rifle Chess: the target goes, the shooter stays.
      histEntry.shot = true;
      this.squares[m.enpassant ? sqIdx(fileOf(m.to), rankOf(m.from)) : m.to] = null;
    } else {
      this.squares[m.from] = null;
      let landed = piece;
      if (m.promo) {
        landed = { t: m.promo, c: piece.c };
        if (this.hasPockets) landed.promoted = true;
      }
      this.squares[m.to] = landed;
      if (m.enpassant) {
        this.squares[sqIdx(fileOf(m.to), rankOf(m.from))] = null;
      }
    }

    // Crazyhouse: what was taken goes into the mover's pocket — a promoted
    // piece as the pawn it started as. Recorded for undoMove. Bughouse: it
    // goes to the partner's board instead, its colour unchanged.
    if (this.pockets && captured) {
      const type = captured.promoted ? 'p' : captured.t;
      if (this.isBughouse) {
        histEntry.passed = { t: type, c: captured.c };
      } else {
        this.pockets[piece.c][type]++;
        histEntry.pocketed = type;
      }
    }

    // Castling rights updates
    if (piece.t === 'k') {
      if (piece.c === W) { this.castling.K = false; this.castling.Q = false; }
      else { this.castling.k = false; this.castling.q = false; }
    }
    // A move from or to a castling rook's home square ends that right —
    // whichever square that happens to be.
    for (const right of ['K', 'Q', 'k', 'q']) {
      if (!this.castling[right]) continue;
      const rookHome = sqIdx(this.castleRook[right], right === right.toUpperCase() ? 0 : 7);
      if (m.from === rookHome || m.to === rookHome) this.castling[right] = false;
    }

    // Atomic: a capture destroys the capturing piece, whatever it took, and
    // every non-pawn on the eight adjacent squares. Recorded on the history
    // entry so undoMove can put them all back.
    if (this.isAtomic && (captured || m.enpassant)) {
      const blast = [];
      for (const sq of this.explosionSquares(m.to)) {
        const p = this.squares[sq];
        if (!p) continue;
        // Only the square itself is cleared unconditionally; neighbouring
        // pawns are the one thing an explosion leaves standing.
        if (sq !== m.to && p.t === 'p') continue;
        blast.push({ sq, piece: p });
        this.squares[sq] = null;
      }
      // En passant takes a pawn that is beside the blast, not in it.
      if (m.enpassant) {
        const epSq = sqIdx(fileOf(m.to), rankOf(m.from));
        if (this.squares[epSq]) {
          blast.push({ sq: epSq, piece: this.squares[epSq] });
          this.squares[epSq] = null;
        }
      }
      histEntry.blast = blast;
      // A rook that goes up in the blast takes its castling right with it.
      for (const right of ['K', 'Q', 'k', 'q']) {
        if (!this.castling[right]) continue;
        const rookHome = sqIdx(this.castleRook[right], right === right.toUpperCase() ? 0 : 7);
        if (blast.some((b) => b.sq === rookHome)) this.castling[right] = false;
      }
      for (const b of blast) {
        if (b.piece.t !== 'k') continue;
        if (b.piece.c === W) { this.castling.K = false; this.castling.Q = false; }
        else { this.castling.k = false; this.castling.q = false; }
      }
    }

    this.ep = (m.ep_set != null) ? m.ep_set : null;

    // Hidden Armies: a capture shows the taker for good; a quiet move narrows
    // what the other side can tell it is. Kept for undoMove.
    if (this.isHidden && !m.drop && !m.castle) {
      const landed = this.squares[m.to];
      histEntry.hidden = { piece, revealed: piece.revealed, could: piece.could, moves: piece.moves };
      landed.moves = (piece.moves || 0) + 1;
      landed.revealed = !!piece.revealed || !!captured;
      const could = Chess.hiddenCould(piece.c, m.from, m.to);
      const narrowed = [...(piece.could || 'pnbrqk')].filter((t) => could.includes(t)).join('');
      landed.could = m.promo ? 'nbrq' : narrowed || could;
    }

    // Hidden Fortress: a piece that captures a mine goes up with it.
    if (this.isFortress && captured && captured.t === 'm' && !m.enpassant) {
      histEntry.mineBlast = { sq: m.to, piece: this.squares[m.to] };
      this.squares[m.to] = null;
    }

    // Chocolate Chess: the mover's pieces left standing count down, and melt.
    if (this.melt) this.meltAfter(m, piece, histEntry);

    if (piece.t === 'p' || captured || histEntry.melted) this.halfmove = 0;
    else this.halfmove++;

    if (this.turn === B) this.fullmove++;
    this.turn = opp(this.turn);
    if (elemental) this.elementalAfter(m, elemental);
    // Three-check: a move that leaves the other side in check counts.
    if (this.checks && this.inCheck()) this.checks[histEntry.turn]++;

    if (trackPosition) {
      const key = this.positionKey();
      histEntry.newKey = key;
      this.positionCounts.set(key, (this.positionCounts.get(key) || 0) + 1);
    }
  }

  undoMove() {
    if (this.history.length === 0) return;
    const h = this.history.pop();
    const m = h.move;
    // Elemental Chess: the stones that lifted after the move stand again.
    if (h.elemental) for (const sq of h.elemental.removed) this.squares[sq] = STONE;
    // Hidden Fortress: the piece a mine destroyed back where it landed, for
    // the rest of the undo to take back as any capture.
    if (h.mineBlast) this.squares[h.mineBlast.sq] = h.mineBlast.piece;
    // Chocolate Chess: what melted stands whole again, the timers and
    // puddles as they were.
    if (h.melted) for (const x of h.melted) this.squares[x.sq] = x.piece;
    if (h.melt) { this.melt = h.melt; this.puddles = h.puddles; }

    if (h.tracked && h.newKey) {
      const cur = (this.positionCounts.get(h.newKey) || 0) - 1;
      if (cur <= 0) this.positionCounts.delete(h.newKey);
      else this.positionCounts.set(h.newKey, cur);
    }

    if (h.pocketed) this.pockets[h.turn][h.pocketed]--;
    if (h.checks) this.checks = h.checks;
    if (h.shadows) this.shadows = { ...this.shadows, [h.shadows.c]: h.shadows.list };
    if (h.duck !== undefined) this.duck = h.duck;
    if (h.hidden) Object.assign(h.hidden.piece, { revealed: h.hidden.revealed, could: h.hidden.could, moves: h.hidden.moves });
    this.dealt = h.dealt || null;
    this.castling = h.castling;
    this.ep = h.ep;
    this.halfmove = h.halfmove;
    this.fullmove = h.fullmove;
    this.turn = h.turn;

    // Atomic: restore everything the explosion removed before unwinding the
    // move itself, so the piece that moved is back on its destination square.
    if (h.blast) {
      for (const b of h.blast) this.squares[b.sq] = b.piece;
    }

    if (m.drop) {
      this.squares[m.to] = null;
      this.pockets[h.turn][m.drop]++;
    } else if (h.shot) {
      this.squares[m.enpassant ? sqIdx(fileOf(m.to), rankOf(m.from)) : m.to] = h.captured;
    } else if (m.castle) {
      const r = rankOf(m.from);
      const kingTo = sqIdx(m.castle === 'K' ? 6 : 2, r);
      const rookTo = sqIdx(m.castle === 'K' ? 5 : 3, r);
      const rookFrom = m.rookFrom != null ? m.rookFrom : sqIdx(m.castle === 'K' ? 7 : 0, r);
      const king = this.squares[kingTo];
      const rook = this.squares[rookTo];
      this.squares[kingTo] = null;
      this.squares[rookTo] = null;
      this.squares[m.from] = king;
      this.squares[rookFrom] = rook;
    } else {
      const movedPiece = this.squares[m.to];
      // Hidden Armies keeps the pawn itself, with what it has shown.
      this.squares[m.from] = m.promo ? (h.hidden ? h.hidden.piece : { t: 'p', c: movedPiece.c }) : movedPiece;
      if (m.enpassant) {
        this.squares[m.to] = null;
        this.squares[sqIdx(fileOf(m.to), rankOf(m.from))] = h.captured;
      } else {
        this.squares[m.to] = h.captured;
      }
    }
    // Elemental Chess: the ability taken back, then the effects as they were.
    if (h.elemental) {
      if (h.elemental.ability) this.revertAbility(h.elemental.ability);
      this.energy = h.elemental.energy;
      this.frozen = h.elemental.frozen;
      this.shield = h.elemental.shield;
      this.stones = h.elemental.stones;
      this.blown = h.elemental.blown;
    }
  }

  // Elemental Chess: the drafts, energy and no effects yet.
  resetElements(white, black, energyW, energyB) {
    if (!this.isElemental) {
      this.picks = this.energy = this.frozen = this.shield = this.blown = null;
      this.stones = null;
      return;
    }
    this.picks = { [W]: Chess.elementalOrder(white), [B]: Chess.elementalOrder(black) };
    this.energy = { [W]: energyW, [B]: energyB };
    this.frozen = { [W]: null, [B]: null };
    this.shield = { [W]: null, [B]: null };
    this.stones = [];
    this.blown = null;
  }

  isInsufficientMaterial() {
    // Fog of War: a bare king can still take a king that blunders into it.
    // Horde: Black can always take what is left, and the fifty-move rule
    // ends the rest. (Lichess also draws some thin endings here.)
    // Racing Kings: a bare king can still race.
    if (this.isPawnWars || this.isKingOfTheHill || this.isBughouse || this.isFog || this.isDuck || this.isHorde ||
        this.isRacingKings) return false;
    // Capture the Flag: anything but a flag can still take one. Hidden
    // Armies: anything but a king can still take one; a token is a piece.
    if (this.isCaptureFlag || this.isHidden) return this.squares.every((p) => !p || p.t === 'k');
    // Elemental Chess: a stone can corner a king, so only bare kings, and
    // only if neither side drafted Growth, which brings pawns back.
    if (this.isElemental) {
      return !this.picks[W].includes('g') && !this.picks[B].includes('g') &&
        this.squares.every((p) => !p || p.t === 'k' || p === STONE);
    }
    // Shatranj: any piece left can bare the other king, so only bare kings
    // (which is also how baring the other king back draws).
    // Three-check: any piece but a king can give check, so only bare kings.
    if (this.isShatranj || this.isThreeCheck) return this.squares.every((p) => !p || p.t === 'k');
    if (this.pockets) return this.crazyhouseMaterialDead();
    if (this.isAntichess) return this.antichessMaterialDead();
    const ps = [];
    for (let i = 0; i < 64; i++) {
      const p = this.squares[i];
      if (p) ps.push({ t: p.t, c: p.c, sq: i });
    }
    if (this.isAtomic) {
      if (this.kingMissing(W) || this.kingMissing(B)) return false;
      const pieces = ps.filter(p => p.t !== 'k');
      if (!pieces.length) return true;
      // Against a bare king, one minor/rook or two knights cannot mate.
      // With material on both sides, captures can explode a nearby king.
      if (pieces.every(p => p.c === pieces[0].c)) {
        return (pieces.length === 1 && ['b', 'n', 'r'].includes(pieces[0].t))
            || (pieces.length <= 2 && pieces.every(p => p.t === 'n'));
      }
      // Only bishops confined to opposite square colours cannot meet. Same-
      // coloured enemy bishops can capture and explode each other's king.
      if (pieces.every(p => p.t === 'b')) {
        const colours = c => new Set(pieces.filter(p => p.c === c)
          .map(p => (fileOf(p.sq) + rankOf(p.sq)) & 1));
        const white = colours(W), black = colours(B);
        return [...white].every(c => !black.has(c));
      }
      return false;
    }
    if (ps.length === 2) return true;
    if (ps.length === 3) {
      const nk = ps.find(p => p.t !== 'k');
      if (nk && (nk.t === 'b' || nk.t === 'n')) return true;
    }
    if (ps.length === 4) {
      const bs = ps.filter(p => p.t === 'b');
      if (bs.length === 2 && ps.filter(p => p.t === 'k').length === 2) {
        const c0 = (fileOf(bs[0].sq) + rankOf(bs[0].sq)) & 1;
        const c1 = (fileOf(bs[1].sq) + rankOf(bs[1].sq)) & 1;
        if (c0 === c1) return true;
      }
    }
    return false;
  }

  // Could this side still deliver checkmate by any series of legal moves, the
  // opponent cooperating (FIDE 6.9, as Lichess reads it)? A player who runs
  // out of time against a side that could not draws rather than loses. A pawn,
  // rook or queen always can, and so can two knights. A lone knight needs the
  // opponent to hold a rook, bishop, knight or pawn to be mated against — a
  // queen always captures or interposes. Bishops all on one colour need a
  // knight, a pawn or a bishop on the other colour — a rook or queen can
  // always take or interpose, and same-coloured bishops never meet. Atomic and
  // Pawn Wars win by other means (an explosion, the last pawn), so there the
  // answer is always yes.
  hasMatingMaterial(c) {
    // A king can always win King of the Hill by walking to the centre.
    // Nor can a Bughouse side ever run out: its partner can send it anything.
    // So can a Fog of War king, by taking one that blunders into it.
    // In Horde Black can always take everything, and White, here, is never
    // ruled unable to mate: a flag loses (Lichess spares some thin endings).
    // A Racing Kings king can always race.
    if (this.isAtomic || this.isPawnWars || this.isKingOfTheHill || this.isBughouse || this.isFog || this.isDuck || this.isHorde ||
        this.isRacingKings) return true;
    // Elemental Chess: any piece, with a stone to help; a bare king too, with
    // Growth to bring pawns back.
    if (this.isElemental) return this.picks[c].includes('g') || this.squares.some((p) => p && p.c === c && p.t !== 'k');
    // Capture the Flag: any piece but the flag might still take the other.
    if (this.isCaptureFlag) return this.squares.some((p) => p && p.c === c && p.t !== 'k');
    // Hidden Armies: a king can take a king, so anything left can. A Hidden
    // Fortress flag can't: it needs a piece.
    if (this.isFortress) return this.squares.some((p) => p && p.c === c && p.t !== 'k' && p.t !== 'm');
    if (this.isHidden) return true;
    // Three-check: a side that can still give check can still win. Shatranj:
    // a side with a piece left can still bare the other king.
    if (this.isThreeCheck || this.isShatranj) return this.squares.some((p) => p && p.c === c && p.t !== 'k');
    // Antichess has no mate: a flag loses unless the game could no longer be
    // won by anyone. (Lichess also draws some knight endings on a flag.)
    if (this.isAntichess) return !this.antichessMaterialDead();
    // In Crazyhouse whatever either side holds can change hands, so a bare king
    // can capture something and mate with it. Only material too thin for
    // anyone to mate with stops a side.
    if (this.pockets) return !this.crazyhouseMaterialDead();
    let knights = 0;
    const myBishops = new Set();
    const theirs = { p: 0, n: 0, b: 0, r: 0, q: 0 };
    const theirBishops = new Set();
    for (let i = 0; i < 64; i++) {
      const p = this.squares[i];
      if (!p || p.t === 'k') continue;
      const colour = (fileOf(i) + rankOf(i)) & 1;
      if (p.c === c) {
        if (p.t === 'p' || p.t === 'r' || p.t === 'q') return true;
        if (p.t === 'n') knights++;
        else myBishops.add(colour);
      } else {
        theirs[p.t]++;
        if (p.t === 'b') theirBishops.add(colour);
      }
    }
    if (knights >= 2) return true;
    if (knights === 1) {
      return myBishops.size >= 1 || theirs.r + theirs.b + theirs.n + theirs.p > 0;
    }
    if (myBishops.size === 0) return false;                 // a bare king
    if (myBishops.size >= 2) return true;                   // bishops of both colours
    const mine = [...myBishops][0];
    return theirs.n > 0 || theirs.p > 0 || [...theirBishops].some((col) => col !== mine);
  }

  // Crazyhouse: nothing ever leaves the game — a capture only moves a piece
  // into a pocket — so material can't run out in play. Only a position set up
  // with almost nothing is dead: bare kings, or one knight or bishop between
  // the two sides, on the board or in hand, which nobody can mate with.
  crazyhouseMaterialDead() {
    // A promoted piece counts as the pawn it goes back to when captured.
    const extra = [];
    for (const p of this.squares) if (p && p.t !== 'k') extra.push(p.promoted ? 'p' : p.t);
    for (const c of [W, B]) {
      for (const t of POCKET_TYPES) for (let i = 0; i < this.pockets[c][t]; i++) extra.push(t);
    }
    return extra.length === 0 || (extra.length === 1 && (extra[0] === 'n' || extra[0] === 'b'));
  }

  // Antichess: only bishops left, each side's all on one square colour and the
  // two sides on opposite colours. No capture can ever happen again, so no one
  // can lose their pieces. Lichess also counts some positions where pawns are
  // blocked beside the bishops; those are left to the 50-move rule here.
  antichessMaterialDead() {
    const colours = { [W]: new Set(), [B]: new Set() };
    for (let i = 0; i < 64; i++) {
      const p = this.squares[i];
      if (!p) continue;
      if (p.t !== 'b') return false;
      colours[p.c].add((fileOf(i) + rankOf(i)) & 1);
    }
    const w = colours[W], b = colours[B];
    return w.size === 1 && b.size === 1 && [...w][0] !== [...b][0];
  }

  // Atomic ends the moment a king is destroyed, however that happened.
  isCheckmate() {
    if (this.isPawnWars || this.isAntichess) return false;
    // A king in the centre has won, whatever check it left behind it.
    if (this.isKingOfTheHill && this.kingOnHill()) return false;
    // The third check may be mate too: ask for the moves there would be.
    if (this.isThreeCheck) return this.inCheck() && this.movesPastTheEnd().length === 0;
    // Bughouse: not while a drop could block it.
    if (this.isBughouse) return this.inCheck() && this.legalMoves().length === 0 && !this.dropCouldAnswerCheck();
    if (this.isAtomic) {
      if (this.kingMissing(this.turn)) return true;          // ours went up: we lost
      if (this.kingMissing(opp(this.turn))) return false;    // theirs did: a win, not mate
      return this.inCheck() && this.legalMoves().length === 0;
    }
    // Elemental Chess: nor while an ability would open a way out.
    if (this.isElemental) return this.inCheck() && !this.hasTurn();
    // Shatranj: a bare king has lost already, mated or not.
    if (this.bareKingWinner()) return false;
    return this.inCheck() && this.legalMoves().length === 0;
  }
  // In Antichess having no move is a win, not a stalemate: see result().
  // Fog of War has none: a side with no move at all draws, as termination()
  // names it.
  isStalemate() {
    if (this.isAntichess || this.isBughouse || this.isFog || this.isDuck || this.isCaptureFlag || this.isHidden) return false;
    if (this.isKingOfTheHill && this.kingOnHill()) return false;
    // Horde: a White with nothing left has lost, not been stalemated.
    if (this.hordeCaptured()) return false;
    if (this.raceOutcome()) return false;
    if (this.bareKingWinner()) return false;
    if (this.isThreeCheck && this.threeCheckWinner()) return false;
    if (this.isPawnWars) {
      if (this.pawnCount(W) === 0 || this.pawnCount(B) === 0) return false;
      return this.legalMoves().length === 0;
    }
    if (this.isAtomic && (this.kingMissing(W) || this.kingMissing(B))) return false;
    if (this.isElemental) return !this.inCheck() && !this.hasTurn();
    return !this.inCheck() && this.legalMoves().length === 0;
  }
  isThreefoldRepetition() {
    return (this.positionCounts.get(this.positionKey()) || 0) >= 3;
  }
  isFivefoldRepetition() {
    return (this.positionCounts.get(this.positionKey()) || 0) >= 5;
  }
  isGameOver() {
    // Capture the Flag and Hidden Armies: a king taken, a side with no move
    // (which has lost), the two bare kings, or the usual two draws. A view
    // never ends the game: the real board does.
    if (this.isHidden && this.hiddenSeen) return false;
    if (this.isCaptureFlag || this.isHidden) {
      return this.kingMissing(W) || this.kingMissing(B)
          || this.legalMoves().length === 0
          || this.isInsufficientMaterial()
          || this.halfmove >= 100
          || this.isThreefoldRepetition();
    }
    // Duck Chess: a king taken, no move at all (a win for the side without
    // one), or the usual two draws.
    if (this.isDuck) {
      return this.kingMissing(W) || this.kingMissing(B)
          || this.legalMoves().length === 0
          || this.halfmove >= 100
          || this.isThreefoldRepetition();
    }
    // Fog of War: a king taken, no move at all, or the usual two draws. A
    // fogView never ends a game: the real board does.
    if (this.isFog) {
      if (this.fogVisible) return false;
      return this.kingMissing(W) || this.kingMissing(B)
          || this.legalMoves().length === 0
          || this.halfmove >= 100
          || this.isThreefoldRepetition();
    }
    if (this.isPawnWars) {
      return this.pawnCount(W) === 0 || this.pawnCount(B) === 0
          || this.legalMoves().length === 0
          || this.halfmove >= 100
          || this.isThreefoldRepetition();
    }
    if (this.isAtomic && (this.kingMissing(W) || this.kingMissing(B))) return true;
    if (this.isKingOfTheHill && this.kingOnHill()) return true;
    if (this.isThreeCheck && this.threeCheckWinner()) return true;
    if (this.raceOutcome()) return true;
    if (this.bareKingWinner()) return true;
    // A Bughouse board ends only in mate; anything else is the match's.
    if (this.isBughouse) return this.isCheckmate();
    // In Antichess an empty move list includes having no pieces left.
    // Elemental Chess: a turn may be an ability and then a move.
    return (this.isElemental ? !this.hasTurn() : this.legalMoves().length === 0)
        || this.isInsufficientMaterial()
        || this.halfmove >= 100
        || this.isThreefoldRepetition();
  }
  // How the game ended, as it is recorded (games.termination), or null while
  // it goes on. The server records PvP games with it and the game page reports
  // AI games with it, so the two can't name the same ending differently.
  termination() {
    if (this.isBughouse) return this.isCheckmate() ? 'checkmate' : null;
    if (this.isCaptureFlag || this.isHidden) {
      if (!this.isGameOver()) return null;
      if (this.kingMissing(W) || this.kingMissing(B)) return this.isHidden && !this.isFortress ? 'king captured' : 'flag captured';
      if (this.isInsufficientMaterial()) return 'insufficient';
      if (this.legalMoves().length === 0) return 'out of moves';
      if (this.isThreefoldRepetition()) return 'threefold';
      return 'fifty-move';
    }
    if (this.isFog || this.isDuck) {
      if (!this.isGameOver()) return null;
      if (this.kingMissing(W) || this.kingMissing(B)) return 'king captured';
      if (this.legalMoves().length === 0) return 'no moves';
      if (this.isThreefoldRepetition()) return 'threefold';
      return 'fifty-move';
    }
    // In Atomic a game usually ends with a king blown off the board rather
    // than mated, and "checkmate" would be a misleading thing to record.
    if (this.isAtomic && (this.kingMissing(W) || this.kingMissing(B))) return 'explosion';
    if (this.isKingOfTheHill && this.kingOnHill()) return 'king in the centre';
    // Pawn Wars is decided by pawns, not by mate.
    if (this.isPawnWars) {
      if (this.pawnCount(W) === 0 || this.pawnCount(B) === 0) return 'pawns captured';
      if (this.isStalemate()) return 'stalemate';
    }
    // Antichess is won by the side to move running out — of pieces, or of
    // moves — which ends the game ahead of any draw rule, as result() has it.
    if (this.isAntichess && this.legalMoves().length === 0) {
      return this.pieceCount(this.turn) === 0 ? 'all pieces lost' : 'no moves';
    }
    if (this.hordeCaptured()) return 'horde captured';
    const race = this.raceOutcome();
    if (race) return race === 'draw' ? 'race drawn' : 'race won';
    if (this.bareKingWinner()) return 'bare king';
    if (this.isCheckmate()) return 'checkmate';
    if (this.isThreeCheck && this.threeCheckWinner()) return 'three checks';
    if (this.isStalemate()) return 'stalemate';
    if (this.isInsufficientMaterial()) return 'insufficient';
    if (this.isThreefoldRepetition()) return 'threefold';
    if (this.halfmove >= 100) return 'fifty-move';
    return null;
  }

  result() {
    // Capture the Flag: whoever still has a flag has won, and a side out of
    // moves has lost; the two bare flags and the rule draws are draws.
    if (this.isCaptureFlag || this.isHidden) {
      if (!this.isGameOver()) return '*';
      if (this.kingMissing(W)) return '0-1';
      if (this.kingMissing(B)) return '1-0';
      if (this.isInsufficientMaterial()) return '1/2-1/2';
      if (this.legalMoves().length === 0) return this.turn === W ? '0-1' : '1-0';
      return '1/2-1/2';
    }
    // Duck Chess: whoever still has a king has won, and a side with no move
    // has won too; the draws are draws.
    if (this.isDuck) {
      if (!this.isGameOver()) return '*';
      if (this.kingMissing(W)) return '0-1';
      if (this.kingMissing(B)) return '1-0';
      if (this.legalMoves().length === 0) return this.turn === W ? '1-0' : '0-1';
      return '1/2-1/2';
    }
    // Fog of War: whoever still has a king has won; anything else that ends
    // the game is a draw.
    if (this.isFog) {
      if (!this.isGameOver()) return '*';
      if (this.kingMissing(W)) return '0-1';
      if (this.kingMissing(B)) return '1-0';
      return '1/2-1/2';
    }
    if (this.isAntichess) {
      // The side to move wins with no piece or no move left — before any draw.
      if (this.legalMoves().length === 0) return this.turn === W ? '1-0' : '0-1';
      return this.isGameOver() ? '1/2-1/2' : '*';
    }
    if (this.isPawnWars) {
      const w = this.pawnCount(W), b = this.pawnCount(B);
      // Promoting your last pawn loses too — the rule is about pawns, not
      // material — and a move that clears both sides at once is a draw.
      if (w === 0 && b === 0) return '1/2-1/2';
      if (w === 0) return '0-1';
      if (b === 0) return '1-0';
      if (this.isGameOver()) return '1/2-1/2';  // nothing to move, or a rule draw
      return '*';
    }
    if (this.isKingOfTheHill) {
      const hill = this.kingOnHill();
      if (hill) return hill === W ? '1-0' : '0-1';
    }
    if (this.isAtomic) {
      // Whoever still has a king has won.
      if (this.kingMissing(W)) return '0-1';
      if (this.kingMissing(B)) return '1-0';
    }
    // Horde: every white piece taken.
    if (this.hordeCaptured()) return '0-1';
    const race = this.raceOutcome();
    if (race) return race === 'draw' ? '1/2-1/2' : race === W ? '1-0' : '0-1';
    const bared = this.bareKingWinner();
    if (bared) return bared === W ? '1-0' : '0-1';
    if (this.isCheckmate()) return this.turn === W ? '0-1' : '1-0';
    // Shatranj: the stalemated side has lost.
    if (this.isShatranj && this.isStalemate()) return this.turn === W ? '0-1' : '1-0';
    if (this.isThreeCheck && this.threeCheckWinner()) return this.threeCheckWinner() === W ? '1-0' : '0-1';
    if (this.isGameOver()) return '1/2-1/2';
    return '*';
  }

  // SAN — call BEFORE making the move
  moveToSan(m) {
    // Elemental Chess: the ability first, its icon and square, then the move
    // as it is written after it: "❄e7 Nf3".
    if (m.ability && this.isElemental) {
      const rec = this.applyAbility(m.ability);
      let san;
      try {
        san = this.moveToSan({ ...m, ability: null });
      } finally {
        this.revertAbility(rec);
      }
      return ELEMENT_BY_TYPE.get(m.ability.type).icon + algOf(m.ability.sq) + ' ' + san;
    }
    const piece = this.squares[m.from];
    let san;
    // A drop is the piece's letter, pawns included, then "@" and the square.
    if (m.drop) san = m.drop.toUpperCase() + '@' + algOf(m.to);
    else if (m.castle === 'K') san = 'O-O';
    else if (m.castle === 'Q') san = 'O-O-O';
    else {
      const isCap = !!(m.capture || m.enpassant);
      if (piece.t === 'p') {
        san = '';
        if (isCap) san += String.fromCharCode(97 + fileOf(m.from)) + 'x';
        san += algOf(m.to);
        if (m.promo) san += '=' + m.promo.toUpperCase();
      } else {
        san = piece.t.toUpperCase();
        const cands = this.legalMoves(piece.c).filter(om =>
          om.to === m.to && om.from !== m.from &&
          this.squares[om.from] && this.squares[om.from].t === piece.t
        );
        if (cands.length > 0) {
          const sameFile = cands.some(c => fileOf(c.from) === fileOf(m.from));
          const sameRank = cands.some(c => rankOf(c.from) === rankOf(m.from));
          if (!sameFile)      san += String.fromCharCode(97 + fileOf(m.from));
          else if (!sameRank) san += String(rankOf(m.from) + 1);
          else                san += algOf(m.from);
        }
        if (isCap) san += 'x';
        san += algOf(m.to);
      }
    }
    this.makeMove(m);
    // Hidden Fortress: a move onto a mine is written with "^".
    const blasted = !!this.history[this.history.length - 1].mineBlast;
    // A king stepping into the centre, or a third check, ends the game with no
    // moves left, but is only mate if it would be anyway (isCheckmate knows).
    // So is a Bughouse check with no move but a drop that could block it.
    const over = (this.isKingOfTheHill && this.kingOnHill()) || (this.isThreeCheck && this.threeCheckWinner());
    // So is a Shatranj check that bares the king: that has won, not mated.
    if (this.inCheck()) san += (over || this.isBughouse || this.isElemental || this.isShatranj ? this.isCheckmate() : this.legalMoves().length === 0) ? '#' : '+';
    this.undoMove();
    if (blasted) san += '^';
    // Duck Chess: where the duck went, "Nf3@d5".
    if (m.duck != null) san += '@' + algOf(m.duck);
    return san;
  }
}

// --- UMD export: Node `require` gets the named bindings; browser <script> and
// Web Worker importScripts keep the top-level lexical globals (W/B/Chess/...)
// that ui.js, lorfish.js, and engineWorker.js rely on. ---
// The one copy of the standard start position; everything that compares a
// stored start_fen against "the ordinary setup" reads it from here.
const STANDARD_START = 'rnbqkbnr/pppppppp/8/8/8/8/PPPPPPPP/RNBQKBNR w KQkq - 0 1';
// Pawn Wars opens with eight pawns a side on the outer ranks.
const PAWN_WARS_START = 'pppppppp/8/8/8/8/8/8/PPPPPPPP w - - 0 1';
// Antichess opens from the ordinary setup, with no castling rights.
const ANTICHESS_START = 'rnbqkbnr/pppppppp/8/8/8/8/PPPPPPPP/RNBQKBNR w - - 0 1';
// Shatranj opens from the ordinary setup, with no castling rights.
const SHATRANJ_START = 'rnbqkbnr/pppppppp/8/8/8/8/PPPPPPPP/RNBQKBNR w - - 0 1';
// Racing Kings: both armies on the first two ranks, no pawns.
const RACING_KINGS_START = '8/8/8/8/8/8/krbnNBRK/qrbnNBRQ w - - 0 1';
// Hidden Armies: the sixteen pieces each side sets up.
const HIDDEN_ARMY = { p: 8, n: 2, b: 2, r: 2, q: 1, k: 1 };
// Hidden Fortress: what each piece costs, and what an army may cost in all
// (the usual army's price). The flag is free.
const FORTRESS_COST = { p: 1, n: 3, b: 3, r: 5, q: 9 };
const FORTRESS_BUDGET = 39;
// Horde: Black's army against 36 white pawns.
const HORDE_START = 'rnbqkbnr/pppppppp/8/1PP2PP1/PPPPPPPP/PPPPPPPP/PPPPPPPP/PPPPPPPP w kq - 0 1';

if (typeof module !== 'undefined' && module.exports) {
  module.exports = {
    Chess, W, B, PIECE_NAMES, ELEMENTS, ENERGY_CAP, STANDARD_START, PAWN_WARS_START, ANTICHESS_START, HORDE_START, RACING_KINGS_START, SHATRANJ_START,
    sqIdx, fileOf, rankOf, algOf, opp, inBoard,
  };
}
