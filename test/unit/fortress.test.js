"use strict";

// Hidden Fortress in the rules engine (src/shared/chess.js, variant
// 'fortress'): Hidden Armies with an army bought on 39 points, the king an
// immobile hidden flag (taking it wins), and two hidden mines a side, which
// destroy an enemy piece landing on them. LorFish guesses the bought army and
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

  test("two setups make a start, the mines its last field, which reads back", () => {
    const fen = Chess.fortressSetupFen(STANDARD, STANDARD);
    assert.equal(fen, "rnbqkbnr/pppppppp/8/8/8/8/PPPPPPPP/RNBQKBNR w - - 0 1 m=c3,f3;c6,f6");
    assert.equal(Chess.isFortressSetupFen(fen), true);
    assert.equal(start().fen(), fen);
    assert.deepEqual(start().mines, { w: [sq("c3"), sq("f3")], b: [sq("c6"), sq("f6")] });
    assert.equal(Chess.isFortressSetupFen(fen.replace(" m=c3,f3;c6,f6", "")), false, "no mines");
  });

  test("a random setup is always legal", () => {
    for (let i = 0; i < 300; i++) assert.equal(Chess.fortressSetupError(Chess.randomFortressSetup(pick)), null);
    assert.equal(Chess.setupError("fortress", Chess.randomSetup("fortress", pick)), null);
    assert.equal(Chess.setupError("hidden", Chess.standardSetup("hidden")), null);
  });
});

describe("Hidden Fortress: the rules", () => {
  test("the flag never moves; taking it wins", () => {
    const c = fortress("4k3/8/8/8/8/8/4R3/4K3 w - - 0 1 m=;");
    assert.equal(c.legalMoves().some((m) => m.from === sq("e1")), false);
    play(c, "e2e8");
    assert.deepEqual([c.result(), c.termination()], ["1-0", "flag captured"]);
  });

  test("an enemy piece landing on a mine goes up with it; passing over, or the owner's own, does nothing", () => {
    // Black's mines on d8 and a7; a white knight on c6 and rook on d1.
    const c = fortress("4k3/8/2N5/8/8/8/8/3RK3 w - - 0 1 m=;d8,a7");
    const blast = c.findMove(sq("c6"), sq("d8"));
    assert.equal(c.moveToSan(blast), "Nd8^");
    c.makeMove(blast);
    assert.equal(c.squares[sq("d8")], null, "the knight is gone");
    assert.deepEqual(c.mines.b, [sq("a7")], "the mine is spent");
    c.undoMove();
    assert.equal(c.squares[sq("c6")].t, "n");
    assert.deepEqual(c.mines.b, [sq("d8"), sq("a7")]);
    // The rook slides from d1 to d7 past no mine; to d8 it would go up.
    assert.equal(c.moveToSan(c.findMove(sq("d1"), sq("d7"))), "Rd7");
    // Black's own pieces on Black's mines are safe.
    const own = fortress("3rk3/8/8/8/8/8/8/4K3 b - - 0 1 m=;c8");
    play(own, "d8c8");
    assert.equal(own.squares[sq("c8")].t, "r");
    assert.deepEqual(own.mines.b, [sq("c8")]);
  });

  test("a capture onto a mined square destroys both", () => {
    // Black's rook stands on its own mine at d8; the white rook takes it there.
    const c = fortress("3rk3/8/8/8/8/8/8/3RK3 w - - 0 1 m=;d8");
    play(c, "d1d8");
    assert.equal(c.squares[sq("d8")], null);
    assert.equal(c.history[0].captured.t, "r");
  });

  test("each side's view shows its own mines, never the other's, and a blast's victim to both", () => {
    const c = start();
    assert.match(c.hiddenView("w").fen, / m=c3,f3;$/);
    assert.match(c.hiddenView("b").fen, / m=;c6,f6$/);
    const blast = fortress("4k3/8/2N5/8/8/8/8/4K3 w - - 0 1 m=;d8,a7");
    play(blast, "c6d8");
    assert.deepEqual(blast.hiddenView("b").taken, { w: ["n"], b: [] });
    const view = new Chess().setVariant("fortress").loadHiddenView(start().hiddenView("w"));
    assert.deepEqual(view.mines, { w: [sq("c3"), sq("f3")], b: [] });
  });

  test("a side with nothing but its flag has lost", () => {
    const c = fortress("4k3/8/8/8/8/8/8/4K2r w - - 0 1 m=;");
    assert.deepEqual([c.result(), c.termination()], ["0-1", "out of moves"]);
    assert.equal(c.hasMatingMaterial("w"), false);
    assert.equal(c.hasMatingMaterial("b"), true);
  });
});

describe("LorFish in Hidden Fortress", () => {
  test("guesses from what it sees: never a token's type, and only its own mines", () => {
    const c = start(Chess.randomFortressSetup(pick), Chess.randomFortressSetup(pick));
    for (let i = 0; i < 16 && !c.isGameOver(); i++) { const ms = c.legalMoves(); c.makeMove(ms[pick(ms.length)]); }
    const before = LorFish.hiddenGuess(c, "w").fen();
    for (const p of c.squares) if (p && p.c === "b" && !p.revealed) p.t = "q";
    const after = LorFish.hiddenGuess(c, "w");
    assert.equal(after.fen(), before);
    assert.deepEqual(after.mines.b, [], "Black's mines unknown to White");
  });

  test("its flag guess is a token that has never moved", () => {
    const c = start();
    play(c, "e2e4", "e7e5", "d1h5", "d8h4");
    const g = LorFish.hiddenGuess(c, "w");
    const flag = g.squares.findIndex((p) => p && p.c === "b" && p.t === "k");
    assert.notEqual(flag, sq("h4"), "the token that moved isn't the flag");
    assert.equal(c.squares[flag].moves, 0);
  });

  test("weighs the chance of a mine where one may lie", () => {
    const c = start();
    const risk = LorFish.mineRisk(c, "w");
    // Black's three ranks had eight empty squares at the start (its third
    // rank); two hide mines.
    assert.equal(risk({ from: sq("g1"), to: sq("f3") }), 0, "its own ranks");
    assert.equal(risk({ from: sq("d1"), to: sq("a6") }), Math.round((2 / 8) * LorFish.pieceValues.q));
  });

  test("plays a legal move on the real board", () => {
    const c = start(Chess.randomFortressSetup(pick), Chess.randomFortressSetup(pick));
    const m = quiet(() => LorFish.getBestMove(c, 2, { rng: () => 0.5 }));
    assert.ok(c.findMove(m.from, m.to, m.promo));
  });
});
