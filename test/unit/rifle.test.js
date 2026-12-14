"use strict";

// Rifle Chess in the rules engine (src/shared/chess.js, variant 'rifle'):
// ordinary chess, but a capture is a shot. The piece that captures stays on
// its square and its target is removed, en passant too; a pawn that shoots
// onto the last rank doesn't promote. LorFish plays it with its usual search,
// which makes each capture and so sees that the shooter stays put.

const { describe, test } = require("node:test");
const assert = require("node:assert/strict");
const { Chess, STANDARD_START } = require("../../src/shared/chess");
const { LorFish } = require("../../src/shared/lorfish");
const { startOf } = require("../../src/shared/variants");
const { perft } = require("../helpers/perft");
const { fromFen, play, sanOf, sq, uci } = require("../helpers/board");

const rifle = (fen = STANDARD_START) => fromFen(fen, "rifle");
const quiet = (fn) => { const log = console.log; console.log = () => {}; try { return fn(); } finally { console.log = log; } };
const moves = (c, from) => c.legalMoves().filter((m) => m.from === sq(from)).map(uci).sort();

describe("Rifle Chess: the position", () => {
  test("opens from the standard setup", () => {
    assert.equal(startOf("rifle"), null);
    const c = new Chess().setVariant("rifle");
    c.reset();
    assert.equal(c.fen(), STANDARD_START);
  });

  // No capture is possible in the first three plies, so the counts are
  // standard chess's; the fourth ply's differ (a shot leaves its piece home).
  test("perft from the start", () => {
    [20, 400, 8902].forEach((n, i) => assert.equal(perft(rifle(), i + 1), n, `depth ${i + 1}`));
    assert.notEqual(perft(rifle(), 4), 197281);
  });
});

describe("Rifle Chess: the shot", () => {
  test("the shooter stays and its target goes; undo puts both back", () => {
    const c = rifle("4k3/8/8/3p4/4P3/8/8/4K3 w - - 0 1");
    assert.equal(sanOf(c, "e4d5"), "exd5");
    play(c, "e4d5");
    assert.equal(c.fen(), "4k3/8/8/8/4P3/8/8/4K3 b - - 0 1");
    assert.equal(c.history[0].captured.t, "p");
    c.undoMove();
    assert.equal(c.fen(), "4k3/8/8/3p4/4P3/8/8/4K3 w - - 0 1");
  });

  test("en passant shoots the pawn that passed", () => {
    const c = rifle("4k3/8/8/3pP3/8/8/8/4K3 w - d6 0 1");
    play(c, "e5d6");
    assert.equal(c.fen(), "4k3/8/8/4P3/8/8/8/4K3 b - - 0 1");
    c.undoMove();
    assert.equal(c.fen(), "4k3/8/8/3pP3/8/8/8/4K3 w - d6 0 1");
  });

  test("a pawn that shoots onto the last rank stays a pawn; stepping there still promotes", () => {
    const c = rifle("3rk3/4P3/8/8/8/8/8/4K3 w - - 0 1");
    assert.deepEqual(moves(c, "e7"), ["e7d8"]);
    play(c, "e7d8");
    assert.deepEqual(c.squares[sq("e7")], { t: "p", c: "w" });
    const d = rifle("4k3/P7/8/8/8/8/8/4K3 w - - 0 1");
    assert.deepEqual(moves(d, "a7"), ["a7a8b", "a7a8n", "a7a8q", "a7a8r"]);
  });

  test("a king shoots a defended piece; a pinned piece shoots along the pin", () => {
    const c = rifle("4k3/8/8/8/8/2n5/3q4/4K3 w - - 0 1");
    assert.ok(moves(c, "e1").includes("e1d2"), "the knight on c3 defends d2, but the king never goes there");
    play(c, "e1d2");
    assert.equal(c.findKing("w"), sq("e1"));
    const d = rifle("4k3/4r3/8/8/8/8/4R3/4K3 w - - 0 1");
    assert.ok(moves(d, "e2").includes("e2e7"));
    assert.deepEqual(moves(d, "e2").filter((m) => m[2] !== "e"), [], "it can't step off the pin");
  });

  test("a shot is a move: a rook that shoots from its corner gives up castling", () => {
    const c = rifle("r3k3/8/8/8/8/8/8/R3K3 w Q - 0 1");
    play(c, "a1a8");
    assert.equal(c.castling.Q, false);
    assert.deepEqual(c.squares[sq("a1")], { t: "r", c: "w" });
  });

  test("check and mate as usual, written as usual", () => {
    const c = rifle("6k1/5ppp/8/8/8/8/8/R5K1 w - - 0 1");
    assert.equal(sanOf(c, "a1a8"), "Ra8#");
    // In ordinary chess Rxa8 is mate; here the rook shoots from a1 and stays
    // there, nowhere near the king.
    const fen = "r5k1/5ppp/8/8/8/8/8/R5K1 w - - 0 1";
    assert.equal(sanOf(fromFen(fen), "a1a8"), "Rxa8#");
    const d = rifle(fen);
    assert.equal(sanOf(d, "a1a8"), "Rxa8");
    play(d, "a1a8");
    assert.deepEqual(d.squares[sq("a1")], { t: "r", c: "w" });
    assert.equal(d.inCheck(), false);
  });
});

describe("Rifle Chess: LorFish", () => {
  test("shoots a defended rook with its queen, which in ordinary chess would lose the queen", () => {
    const fen = "7k/8/4p3/3r4/8/8/8/3Q3K w - - 0 1";
    assert.equal(uci(quiet(() => LorFish.getBestMove(rifle(fen), 2))), "d1d5");
    assert.notEqual(uci(quiet(() => LorFish.getBestMove(fromFen(fen), 2))), "d1d5");
  });
});
