"use strict";

// Horde in the rules engine (src/shared/chess.js, variant 'horde'), by
// Lichess's rules: 36 white pawns and no white king against Black's army.
// Black wins by taking every white piece, White by mating. White's first-rank
// pawns may step two, with no en passant after it. A side with no move is
// stalemated; material never runs out. LorFish plays it with that in mind.

const { describe, test } = require("node:test");
const assert = require("node:assert/strict");
const { Chess, HORDE_START } = require("../../src/shared/chess");
const { LorFish } = require("../../src/shared/lorfish");
const { startOf } = require("../../src/shared/variants");
const { perft } = require("../helpers/perft");
const { fromFen, play, sq } = require("../helpers/board");

const horde = (fen = HORDE_START) => fromFen(fen, "horde");
const quiet = (fn) => { const log = console.log; console.log = () => {}; try { return fn(); } finally { console.log = log; } };

describe("Horde: the position", () => {
  test("opens with 36 white pawns and no white king; only Black may castle", () => {
    assert.equal(HORDE_START, "rnbqkbnr/pppppppp/8/1PP2PP1/PPPPPPPP/PPPPPPPP/PPPPPPPP/PPPPPPPP w kq - 0 1");
    assert.equal(startOf("horde"), HORDE_START);
    const c = new Chess().setVariant("horde");
    c.reset();
    assert.equal(c.fen(), HORDE_START);
    assert.equal(c.pawnCount("w"), 36);
    assert.equal(c.findKing("w"), -1);
    assert.equal(horde().fen(), HORDE_START);
  });

  test("a FEN needs Black's king and no white one", () => {
    assert.throws(() => horde("rnbqkbnr/pppppppp/8/8/8/8/PPPPPPPP/RNBQKBNR w KQkq - 0 1"), /no white one/);
    assert.throws(() => horde("8/8/8/8/8/8/8/PPPPPPPP w - - 0 1"), /no white one/);
    assert.throws(() => new Chess().loadFen(HORDE_START), /one king per side/, "only in Horde");
  });

  // Counts from python-chess's horde.perft.
  for (const [name, fen, counts] of [
    ["the start", HORDE_START, [8, 128, 1274, 23310]],
    ["an open flank", "4k3/pp4q1/3P2p1/8/P3PP2/PPP2r2/PPP5/PPPP4 b - - 0 1", [30, 241, 6633, 56539]],
    ["first-rank double steps", "k7/5p2/4p2P/3p2P1/2p2P2/1p2P2P/p2P2P1/2P2P2 w - - 0 1", [13, 172, 2205, 33781]],
  ]) {
    test(`perft: ${name}`, () => {
      counts.forEach((n, i) => assert.equal(perft(horde(fen), i + 1), n, `depth ${i + 1}`));
    });
  }
});

describe("Horde: the rules", () => {
  test("a first-rank pawn steps two, and can't be taken en passant for it", () => {
    const c = play(horde("k7/8/8/8/8/1p6/8/P7 w - - 0 1"), "a1a3");
    assert.equal(c.ep, null);
    assert.equal(c.findMove(sq("b3"), sq("a2")), null);
    // From the second rank it can, as usual.
    const d = play(horde("k7/8/8/8/1p6/8/P7/8 w - - 0 1"), "a2a4");
    assert.ok(d.findMove(sq("b4"), sq("a3")).enpassant);
    // Not over a piece.
    assert.equal(horde("k7/8/8/8/8/8/n7/P7 w - - 0 1").findMove(sq("a1"), sq("a3")), null);
  });

  test("White is never in check; Black is, and can be mated", () => {
    const white = horde("k7/8/8/8/8/8/8/q6P w - - 0 1");
    assert.equal(white.inCheck(), false);
    const mated = horde("k7/PP6/1PP5/8/8/8/8/8 b - - 0 1");
    assert.equal(mated.isCheckmate(), true);
    assert.equal(mated.result(), "1-0");
    assert.equal(mated.termination(), "checkmate");
  });

  test("taking the last white piece wins for Black", () => {
    const c = play(horde("k7/8/8/8/8/8/8/r6P b - - 0 1"), "a1h1");
    assert.equal(c.isGameOver(), true);
    assert.equal(c.isStalemate(), false);
    assert.equal(c.result(), "0-1");
    assert.equal(c.termination(), "horde captured");
    // A promoted piece is part of the horde too.
    assert.equal(horde("k7/8/8/8/8/8/8/r6Q b - - 0 1").isGameOver(), false);
  });

  test("a side with no move is stalemated, White or Black", () => {
    const white = horde("k7/8/8/8/8/p7/P7/8 w - - 0 1");
    assert.equal(white.termination(), "stalemate");
    assert.equal(white.result(), "1/2-1/2");
    const black = horde("k7/2P5/PP6/8/8/8/8/8 b - - 0 1");
    assert.equal(black.termination(), "stalemate");
    assert.equal(black.result(), "1/2-1/2");
  });

  test("material never runs out, and a flag always loses", () => {
    const c = horde("k7/8/8/8/8/8/8/7N w - - 0 1");
    assert.equal(c.isInsufficientMaterial(), false);
    assert.equal(c.hasMatingMaterial("w"), true);
    assert.equal(c.hasMatingMaterial("b"), true);
  });
});

describe("LorFish in Horde", () => {
  test("takes the last white piece", () => {
    const c = horde("k7/8/8/8/8/8/8/r6P b - - 0 1");
    const m = quiet(() => LorFish.getBestMove(c, 2, { rng: () => 0.5 }));
    assert.equal(c.moveToSan(m), "Rxh1");
  });

  test("plays from the start, and keeps going with a lone white piece left", () => {
    const c = horde();
    const m = quiet(() => LorFish.getBestMove(c, 2, { rng: () => 0.5 }));
    assert.ok(c.legalMoves().some((x) => x.from === m.from && x.to === m.to));
    // Not the lone-king mating drive: White has no king to drive with.
    const lone = horde("k7/8/8/8/8/8/1q6/7P w - - 0 1");
    assert.ok(Number.isFinite(LorFish.evaluate(lone)));
    // h2 would be taken along the rank; the double step is out of reach.
    const reply = quiet(() => LorFish.getBestMove(lone, 2, { rng: () => 0.5 }));
    assert.equal(lone.moveToSan(reply), "h3");
  });
});
