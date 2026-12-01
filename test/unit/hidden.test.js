"use strict";

// Hidden Armies in the rules engine (src/shared/chess.js, variant 'hidden'):
// free setups on each side's three nearest ranks (the usual sixteen pieces,
// no pawn on the back rank), each side's view with the other army as tokens
// until a piece captures, and the rules: taking the king wins, no check, no
// castling, no en passant, a side with no move loses. LorFish plays from what
// it sees (LorFish.hiddenGuess), never from a token's real type.

const { describe, test } = require("node:test");
const assert = require("node:assert/strict");
const { Chess } = require("../../src/shared/chess");
const { LorFish } = require("../../src/shared/lorfish");
const { fromFen, play, sq } = require("../helpers/board");

const STANDARD = "rnbqkbnrpppppppp........";
const hidden = (fen) => fromFen(fen, "hidden");
const start = (w = STANDARD, b = STANDARD) => hidden(Chess.hiddenSetupFen(w, b));
const quiet = (fn) => { const log = console.log; console.log = () => {}; try { return fn(); } finally { console.log = log; } };
let seed = 7;
const pick = (n) => Math.floor(((seed = (seed * 1664525 + 1013904223) >>> 0) / 2 ** 32) * n);

describe("Hidden Armies: setups", () => {
  test("the usual sixteen anywhere on your three ranks, no pawn on the back rank", () => {
    assert.equal(Chess.hiddenSetupError(STANDARD), null);
    assert.equal(Chess.hiddenSetupError("........pppppppprnbqkbnr"), null, "the pieces in front of the pawns");
    assert.match(Chess.hiddenSetupError("pnbqkbnrrppppppp........"), /back rank/);
    assert.match(Chess.hiddenSetupError("rnbqkbnrpppppppp.......q"), /sixteen/);
    assert.match(Chess.hiddenSetupError("rnbqkbnr"), /24 squares/);
    assert.match(Chess.hiddenSetupError(null), /24 squares/);
  });

  test("two setups make a start, which reads back as one", () => {
    const fen = Chess.hiddenSetupFen("........pppppppprnbqkbnr", STANDARD);
    assert.equal(fen, "rnbqkbnr/pppppppp/8/8/8/RNBQKBNR/PPPPPPPP/8 w - - 0 1");
    assert.equal(Chess.isHiddenSetupFen(fen), true);
    assert.equal(Chess.isHiddenSetupFen("rnbqkbnr/pppppppp/8/8/4P3/8/PPPP1PPP/RNBQKBNR w - - 0 1"), false, "a pawn out of the zone");
    assert.equal(Chess.isHiddenSetupFen("rnbqkbnr/pppppppp/8/8/8/8/PPPPPPPP/RNBQKBNR b - - 0 1"), false, "Black to move");
  });

  test("a random setup is always legal", () => {
    for (let i = 0; i < 200; i++) assert.equal(Chess.hiddenSetupError(Chess.randomHiddenSetup(pick)), null);
  });
});

describe("Hidden Armies: the rules", () => {
  test("no castling or en passant, and pawns step two from the second rank only", () => {
    const c = hidden("r3k2r/pppppppp/8/8/8/8/PPPPPPPP/R3K2R w KQkq - 0 1");
    assert.equal(c.fen().split(" ")[2], "-", "whatever the FEN says");
    assert.equal(c.legalMoves().some((m) => m.castle), false);
    assert.equal(c.findMove(sq("e2"), sq("e4")).ep_set, undefined);
    const far = start("........rnbqkbnrpppppppp", STANDARD);
    assert.equal(far.findMove(sq("e3"), sq("e5")), null, "a pawn set up on the 3rd rank steps one");
    assert.ok(far.findMove(sq("e3"), sq("e4")));
  });

  test("taking the king wins; there is no check; two bare kings draw", () => {
    const c = hidden("4k3/8/8/8/8/8/4R3/4K3 b - - 0 1");
    assert.equal(c.inCheck(), false);
    assert.ok(c.findMove(sq("e8"), sq("e7")), "the king may step into the rook's line");
    const d = hidden("4k3/8/8/8/8/8/4R3/4K3 w - - 0 1");
    play(d, "e2e8");
    assert.deepEqual([d.result(), d.termination()], ["1-0", "king captured"]);
    assert.deepEqual(d.legalMoves(), []);
    const bare = hidden("k7/8/8/8/8/8/8/K7 w - - 0 1");
    assert.deepEqual([bare.result(), bare.termination()], ["1/2-1/2", "insufficient"]);
  });
});

describe("Hidden Armies: what each side sees", () => {
  test("its own army, the other as tokens until a piece captures, and what both have lost", () => {
    const c = start();
    play(c, "e2e4", "d7d5");
    assert.equal(c.hiddenView("w").fen, "uuuuuuuu/uuu1uuuu/8/3u4/4P3/8/PPPP1PPP/RNBQKBNR w - - 0 2");
    play(c, "e4d5");
    const black = c.hiddenView("b");
    assert.equal(black.fen.split(" ")[0], "rnbqkbnr/ppp1pppp/8/3P4/8/8/UUUU1UUU/UUUUUUUU", "the pawn that took is shown");
    assert.deepEqual(black.taken, { w: [], b: ["p"] });
    c.undoMove();
    assert.equal(c.squares[sq("e4")].revealed, false, "undo hides it again");
  });

  test("a view moves its own pieces against the tokens, and never ends the game", () => {
    const c = start();
    play(c, "e2e4");
    const view = new Chess().setVariant("hidden").loadHiddenView(c.hiddenView("b"));
    assert.equal(view.legalMoves().length, 20);
    assert.equal(view.isGameOver(), false);
    assert.equal(view.squares[sq("e4")].t, "u");
  });

  test("each piece keeps the types its moves allow", () => {
    const c = start();
    play(c, "g1f3", "e7e6", "e2e3", "e8e7", "e1e2", "e7d6");
    assert.equal(c.squares[sq("f3")].could, "n");
    assert.equal(c.squares[sq("e2")].could, "rqk", "a step forward from the back rank");
    assert.equal(c.squares[sq("d6")].could, "qk", "then a diagonal step: queen or king");
    assert.equal(c.squares[sq("e2")].moves, 1);
  });
});

describe("LorFish in Hidden Armies", () => {
  test("guesses from what it sees, never from a token's type", () => {
    const c = start(Chess.randomHiddenSetup(pick), Chess.randomHiddenSetup(pick));
    for (let i = 0; i < 16; i++) { const ms = c.legalMoves(); c.makeMove(ms[pick(ms.length)]); }
    const before = LorFish.hiddenGuess(c, "w").fen();
    for (const p of c.squares) if (p && p.c === "b" && !p.revealed) p.t = "q";
    assert.equal(LorFish.hiddenGuess(c, "w").fen(), before);
  });

  test("its guess keeps the army's count and puts no pawn on the back rank", () => {
    const g = LorFish.hiddenGuess(start(), "w");
    const black = g.squares.filter((p) => p && p.c === "b").map((p) => p.t).sort().join("");
    assert.equal(black, "bbkknnppppppppqrr".replace("kk", "k"));
    assert.equal(g.squares.slice(56).some((p) => p && p.t === "p"), false);
  });

  test("plays a legal move on the real board, and takes a king in sight", () => {
    const c = start();
    const m = quiet(() => LorFish.getBestMove(c, 2, { rng: () => 0.5 }));
    assert.ok(c.findMove(m.from, m.to, m.promo));
    const k = hidden("4k3/8/8/8/8/8/4R3/4K3 w - - 0 1");
    // The black king, revealed by a capture, stands in the rook's line.
    k.squares[sq("e8")].revealed = true;
    assert.equal(k.moveToSan(quiet(() => LorFish.getBestMove(k, 1, { rng: () => 0.5 }))), "Rxe8");
  });
});
