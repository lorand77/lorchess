"use strict";

// Shatranj in the rules engine (src/shared/chess.js, variant 'shatranj'):
// the ferz (q) steps one square diagonally, the alfil (b) jumps two, pawns
// step one and promote only to a ferz, no castling; a stalemate wins, and so
// does baring the other king, unless it bares yours straight back (a draw).
// LorFish values the ferz and alfil as the weak pieces they are.

const { describe, test } = require("node:test");
const assert = require("node:assert/strict");
const { Chess, SHATRANJ_START } = require("../../src/shared/chess");
const { LorFish } = require("../../src/shared/lorfish");
const { startOf } = require("../../src/shared/variants");
const { perft } = require("../helpers/perft");
const { fromFen, play, sanOf, sq, uci } = require("../helpers/board");

const shatranj = (fen = SHATRANJ_START) => fromFen(fen, "shatranj");
const quiet = (fn) => { const log = console.log; console.log = () => {}; try { return fn(); } finally { console.log = log; } };
const targets = (c, from) => c.legalMoves().filter((m) => m.from === sq(from)).map((m) => uci(m).slice(2)).sort();

describe("Shatranj: the position", () => {
  test("opens from the ordinary setup with no castling", () => {
    assert.equal(SHATRANJ_START, "rnbqkbnr/pppppppp/8/8/8/8/PPPPPPPP/RNBQKBNR w - - 0 1");
    assert.equal(startOf("shatranj"), SHATRANJ_START);
    const c = new Chess().setVariant("shatranj");
    c.reset();
    assert.equal(c.fen(), SHATRANJ_START);
    assert.equal(shatranj("r3k2r/p6p/8/8/8/8/P6P/R3K2R w KQkq - 0 1").fen(), "r3k2r/p6p/8/8/8/8/P6P/R3K2R w - - 0 1",
      "no castling, whatever the FEN says");
  });

  // Depth 1 by hand: 8 pawn steps, 4 knight moves and 4 alfil jumps (the
  // ferz and king are boxed in); depth 2 is 16 x 16, as nothing meets yet.
  test("perft from the start", () => {
    [16, 256, 4176].forEach((n, i) => assert.equal(perft(shatranj(), i + 1), n, `depth ${i + 1}`));
  });
});

describe("Shatranj: the pieces", () => {
  test("the ferz steps one square diagonally", () => {
    const c = shatranj("4k3/7p/8/8/3Q4/8/8/4K3 w - - 0 1");
    assert.deepEqual(targets(c, "d4"), ["c3", "c5", "e3", "e5"]);
  });

  test("the alfil jumps two squares diagonally, over anything", () => {
    const c = shatranj("4k3/7p/8/8/8/8/1P1P4/2B1K3 w - - 0 1");
    assert.deepEqual(targets(c, "c1"), ["a3", "e3"]);
    const d = shatranj("4k3/7p/8/8/3B4/8/8/4K3 w - - 0 1");
    assert.deepEqual(targets(d, "d4"), ["b2", "b6", "f2", "f6"]);
  });

  test("a pawn steps one square, never two, and promotes only to a ferz", () => {
    const c = shatranj();
    assert.deepEqual(targets(c, "e2"), ["e3"]);
    play(c, "e2e3", "d7d6");
    assert.equal(c.ep, null, "so no en passant");
    const p = shatranj("4k3/P6p/8/8/8/8/8/4K3 w - - 0 1");
    assert.deepEqual(p.legalMoves().filter((m) => m.promo).map(uci), ["a7a8q"]);
    assert.equal(sanOf(p, "a7a8q"), "a8=Q");
  });

  test("check comes from a ferz a step away and an alfil two away, not from afar", () => {
    assert.equal(shatranj("8/8/8/8/8/2k5/1Q5p/K7 b - - 0 1").inCheck(), true, "ferz on b2");
    assert.equal(shatranj("8/8/8/8/8/2k5/1P5p/B6K b - - 0 1").inCheck(), true, "alfil on a1, over b2");
    assert.equal(shatranj("8/8/8/8/2k5/8/7p/Q6K b - - 0 1").inCheck(), false, "a ferz doesn't slide");
    assert.equal(shatranj("8/8/8/8/8/8/2k4p/Q6K b - - 0 1").inCheck(), false, "nor move straight");
    assert.equal(shatranj("8/8/8/8/2k5/8/7p/B6K b - - 0 1").inCheck(), false, "an alfil reaches c3, not c4");
  });
});

describe("Shatranj: the ending", () => {
  test("baring the king wins, and the check that does it isn't mate", () => {
    const c = shatranj("k7/8/8/8/8/8/r7/R3K3 w - - 0 1");
    assert.equal(sanOf(c, "a1a2"), "Rxa2+");
    play(c, "a1a2");
    assert.equal(c.bareKingWinner(), "w");
    assert.deepEqual(c.legalMoves(), []);
    assert.equal(c.isCheckmate(), false);
    assert.equal(c.isGameOver(), true);
    assert.equal(c.result(), "1-0");
    assert.equal(c.termination(), "bare king");
  });

  test("a bared king that bares the other straight back draws; one that doesn't has lost", () => {
    const c = shatranj("8/8/8/8/8/8/Rrk5/4K3 w - - 0 1");
    play(c, "a2b2");
    assert.equal(c.bareKingWinner(), null, "Black may still take the rook");
    assert.equal(c.isGameOver(), false);
    play(c, "c2b2");
    assert.equal(c.result(), "1/2-1/2");
    assert.equal(c.termination(), "insufficient");

    const d = shatranj("8/8/8/8/8/8/Rrk5/4K3 w - - 0 1");
    play(d, "a2b2", "c2d3");
    assert.equal(d.result(), "1-0");
    assert.equal(d.termination(), "bare king");
  });

  test("stalemate wins for the side that gives it", () => {
    const c = shatranj("k7/p7/P7/2K5/8/8/8/1R6 w - - 0 1");
    play(c, "c5d5");
    assert.equal(c.isStalemate(), true);
    assert.equal(c.result(), "1-0");
    assert.equal(c.termination(), "stalemate");
  });

  test("checkmate wins as usual", () => {
    const c = shatranj("k7/p1K5/8/8/8/8/8/7R w - - 0 1");
    assert.equal(sanOf(c, "h1h8"), "Rh8#");
    play(c, "h1h8");
    assert.equal(c.result(), "1-0");
    assert.equal(c.termination(), "checkmate");
  });

  test("any piece can still win, so only bare kings are dead, and only a bare king can't win on time", () => {
    const c = shatranj("k7/p7/8/8/8/8/8/K7 w - - 0 1");
    assert.equal(c.isInsufficientMaterial(), false);
    assert.equal(c.hasMatingMaterial("w"), false);
    assert.equal(c.hasMatingMaterial("b"), true);
    assert.equal(shatranj("k7/8/8/8/8/8/8/K7 w - - 0 1").isInsufficientMaterial(), true);
  });
});

describe("Shatranj: LorFish", () => {
  test("values the ferz and alfil far below a knight", () => {
    const v = LorFish.valuesOf(shatranj());
    assert.ok(v.q < v.n && v.b < v.n && v.b <= v.q, JSON.stringify(v));
    assert.equal(LorFish.valuesOf(fromFen(SHATRANJ_START)), LorFish.pieceValues, "other games keep the usual values");
  });

  test("bares the king when it can", () => {
    const c = shatranj("k7/8/8/8/8/8/r7/R3K3 w - - 0 1");
    assert.equal(uci(quiet(() => LorFish.getBestMove(c, 2))), "a1a2");
  });

  test("gives a stalemate that wins", () => {
    const c = shatranj("k7/p7/P7/2K5/8/8/8/1R6 w - - 0 1");
    const m = quiet(() => LorFish.getBestMove(c, 2));
    play(c, uci(m));
    assert.equal(c.result(), "1-0", uci(m));
  });
});
