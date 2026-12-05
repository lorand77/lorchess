"use strict";

// Hidden Fortress in the rules engine (src/shared/chess.js, variant
// 'fortress'): Hidden Armies with an army bought on 39 points, the king an
// immobile hidden flag (taking it wins), and two mines a side: hidden pieces
// that never move, block like any piece, and destroy whatever captures them. LorFish guesses the bought army and
// the flag from what it sees, and weighs the chance of a mine.

const { describe, test } = require("node:test");
const assert = require("node:assert/strict");
const { Chess } = require("../../src/shared/chess");
const { LorFish } = require("../../src/shared/lorfish");
const { fromFen, play, sq } = require("../helpers/board");

const STANDARD = "rnbqkbnrpppppppp..*..*..";
const fortress = (fen) => fromFen(fen, "fortress");
const start = (w = STANDARD, b = STANDARD) => fortress(Chess.fortressSetupFen(w, b));
const quiet = (fn) => { const log = console.log; console.log = () => {}; try { return fn(); } finally { console.log = log; } };
let seed = 11;
const pick = (n) => Math.floor(((seed = (seed * 1664525 + 1013904223) >>> 0) / 2 ** 32) * n);

describe("Hidden Fortress: setups", () => {
  test("an army within 39 points, one flag, two mines, no pawn on the back rank", () => {
    assert.equal(Chess.fortressSetupError(STANDARD), null);
    assert.equal(Chess.fortressCost(STANDARD), 39);
    assert.equal(Chess.fortressSetupError("qq.k.nnrpppp.......*..*."), null, "two queens, 18+6+5+4");
    assert.match(Chess.fortressSetupError("qqqqk...pppp.......*..*."), /more than 39/, "36 + 4 = 40");
    assert.match(Chess.fortressSetupError("rnbq.bnrpppppppp..*..*.."), /flag/);
    assert.match(Chess.fortressSetupError("rnbqkbnrpppppppp..*....."), /two mines/);
    assert.match(Chess.fortressSetupError("pnbqkbnr.ppppppp..*..*.."), /back rank/);
    assert.match(Chess.fortressSetupError("...k..............*..*.."), /at least one piece/);
  });

  test("two setups make a start, each mine an M or m on its square, which reads back", () => {
    const fen = Chess.fortressSetupFen(STANDARD, STANDARD);
    assert.equal(fen, "rnbqkbnr/pppppppp/2m2m2/8/8/2M2M2/PPPPPPPP/RNBQKBNR w - - 0 1");
    assert.equal(Chess.isFortressSetupFen(fen), true);
    assert.equal(start().fen(), fen);
    assert.deepEqual(start().squares[sq("c3")], { t: "m", c: "w", moves: 0, could: "pnbrqkm" });
    assert.equal(Chess.isFortressSetupFen(fen.replace("2M2M2", "8")), false, "no mines");
    assert.throws(() => new Chess().setVariant("hidden").loadFen(fen), /bad piece/, "only in Hidden Fortress");
  });

  test("a random setup is always legal", () => {
    for (let i = 0; i < 300; i++) assert.equal(Chess.fortressSetupError(Chess.randomFortressSetup(pick)), null);
    assert.equal(Chess.setupError("fortress", Chess.randomSetup("fortress", pick)), null);
    assert.equal(Chess.setupError("hidden", Chess.standardSetup("hidden")), null);
  });
});

describe("Hidden Fortress: the rules", () => {
  test("the flag never moves; taking it wins", () => {
    const c = fortress("4k3/8/8/8/8/8/4R3/4K3 w - - 0 1");
    assert.equal(c.legalMoves().some((m) => m.from === sq("e1")), false);
    play(c, "e2e8");
    assert.deepEqual([c.result(), c.termination()], ["1-0", "flag captured"]);
  });

  test("a mine never moves and blocks every piece, its owner's too", () => {
    // Black's mine on c6; White's rook on c1 and Black's rook on c8.
    const c = fortress("2r1k3/8/2m5/8/8/8/8/2R1K3 w - - 0 1");
    assert.equal(c.findMove(sq("c1"), sq("c7")), null, "not past it");
    assert.ok(c.findMove(sq("c1"), sq("c5")));
    play(c, "c1c5");
    assert.equal(c.legalMoves().some((m) => m.from === sq("c6")), false, "it doesn't move");
    assert.equal(c.findMove(sq("c8"), sq("c6")), null, "nor may Black's own rook land on it");
    assert.equal(c.findMove(sq("c8"), sq("c5")), null, "or pass it");
  });

  test("a piece that captures a mine goes up with it", () => {
    const c = fortress("4k3/8/2m5/8/8/8/8/2R1K3 w - - 0 1");
    const blast = c.findMove(sq("c1"), sq("c6"));
    assert.equal(c.moveToSan(blast), "Rxc6^");
    c.makeMove(blast);
    assert.equal(c.squares[sq("c6")], null, "rook and mine both gone");
    assert.equal(c.history[0].captured.t, "m");
    c.undoMove();
    assert.deepEqual([c.squares[sq("c1")].t, c.squares[sq("c6")].t], ["r", "m"]);
    // A pawn taking one diagonally goes up the same way.
    const p = fortress("4k3/8/8/3m4/4P3/8/8/4K3 w - - 0 1");
    play(p, "e4d5");
    assert.equal(p.squares[sq("d5")], null);
  });

  test("each side sees its own mines, the other's as tokens; a blast shows both", () => {
    const c = start();
    assert.equal(c.hiddenView("w").fen, "uuuuuuuu/uuuuuuuu/2u2u2/8/8/2M2M2/PPPPPPPP/RNBQKBNR w - - 0 1");
    assert.match(c.hiddenView("b").fen, /^rnbqkbnr\/pppppppp\/2m2m2\/8\/8\/2U2U2\//);
    const blast = fortress("4k3/8/2m5/8/8/8/8/2R1K3 w - - 0 1");
    play(blast, "c1c6");
    assert.deepEqual(blast.hiddenView("b").taken, { w: ["r"], b: ["m"] });
  });

  test("a side with nothing but its flag and mines has lost", () => {
    const c = fortress("4k3/8/8/8/8/8/8/M3K2r w - - 0 1");
    assert.deepEqual([c.result(), c.termination()], ["0-1", "out of moves"]);
    assert.equal(c.hasMatingMaterial("w"), false);
    assert.equal(c.hasMatingMaterial("b"), true);
  });
});

describe("LorFish in Hidden Fortress", () => {
  test("guesses from what it sees: never a token's type; its own mines are on its board", () => {
    const c = start(Chess.randomFortressSetup(pick), Chess.randomFortressSetup(pick));
    for (let i = 0; i < 16 && !c.isGameOver(); i++) { const ms = c.legalMoves(); c.makeMove(ms[pick(ms.length)]); }
    const before = LorFish.hiddenGuess(c, "w").fen();
    for (const p of c.squares) if (p && p.c === "b" && !p.revealed) p.t = "q";
    const after = LorFish.hiddenGuess(c, "w");
    assert.equal(after.fen(), before);
    assert.equal(after.squares.some((p) => p && p.c === "b" && p.t === "m"), false, "Black's mines unknown to White");
  });

  test("its flag guess is a token that has never moved", () => {
    const c = start();
    play(c, "e2e4", "e7e5", "f1c4", "f8c5");
    const g = LorFish.hiddenGuess(c, "w");
    const flag = g.squares.findIndex((p) => p && p.c === "b" && p.t === "k");
    assert.notEqual(flag, sq("c5"), "the token that moved isn't the flag");
    assert.equal(c.squares[flag].moves, 0);
  });

  test("takes the guessed flag, though the token might be a mine", () => {
    // Black's one token hasn't moved, so it could be a mine; it is the flag
    // LorFish guesses, and its rook takes it.
    const c = fortress("4k3/8/8/8/8/8/8/4R1K1 w - - 0 1");
    c.squares[sq("e8")].moves = 0;
    const m = quiet(() => LorFish.getBestMove(c, 2, { rng: () => 0.5 }));
    assert.equal(c.moveToSan(m), "Rxe8");
  });

  test("plays a legal move on the real board", () => {
    const c = start(Chess.randomFortressSetup(pick), Chess.randomFortressSetup(pick));
    const m = quiet(() => LorFish.getBestMove(c, 2, { rng: () => 0.5 }));
    assert.ok(c.findMove(m.from, m.to, m.promo));
  });
});
