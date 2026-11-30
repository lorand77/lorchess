"use strict";

// Hand and Brain Duel in the rules engine (src/shared/chess.js, variant
// 'handbrainduel'): each player is the other's Brain. A turn is a move and
// the type the opponent must move next, from those they can move then; a
// single type is named for you, and after a move that ends the game nothing
// is. White's first move is free. The type named is the deal, as in Gambling
// Madness, so the FEN carries it and undo takes it back. LorFish names too.

const { describe, test } = require("node:test");
const assert = require("node:assert/strict");
const { STANDARD_START } = require("../../src/shared/chess");
const { LorFish } = require("../../src/shared/lorfish");
const { fromFen, play, sq } = require("../helpers/board");

const duel = (fen = STANDARD_START) => fromFen(fen, "handbrainduel");
const move = (c, uci) => c.findMove(sq(uci.slice(0, 2)), sq(uci.slice(2, 4)), uci[4]);
const quiet = (fn) => { const log = console.log; console.log = () => {}; try { return fn(); } finally { console.log = log; } };

describe("Hand and Brain Duel: naming", () => {
  test("White's first move is free; after it, any type Black can move may be named", () => {
    const c = duel();
    assert.equal(c.dealt, null);
    assert.equal(c.legalMoves().length, 20);
    const e4 = move(c, "e2e4");
    assert.deepEqual(c.nameTypes(e4), ["p", "n"]);
    assert.equal(c.withName(e4, "q"), null, "Black's queen can't move yet");
    assert.equal(c.withName(e4, null), null, "a name is needed");
    c.makeMove(c.withName(e4, "n"));
    assert.equal(c.dealt, "n");
    assert.deepEqual(c.legalMoves().map((m) => m.from).sort(), [sq("b8"), sq("b8"), sq("g8"), sq("g8")]);
  });

  test("the FEN carries the name, a move clears it for the next, and undo puts it back", () => {
    const c = duel();
    c.makeMove(c.withName(move(c, "e2e4"), "p"));
    assert.match(c.fen(), / p$/);
    assert.equal(duel(c.fen()).dealt, "p", "a stored position keeps it");
    c.makeMove(c.withName(move(c, "e7e5"), "q"));
    assert.equal(c.dealt, "q");
    c.undoMove();
    assert.equal(c.dealt, "p");
  });

  test("a single type is named for you, and in check only a type that can answer it", () => {
    // Qe7+ checks the king on e8: only the bishop (Bxe7) and the king answer it.
    const c = duel("4kb2/8/8/8/8/8/4Q3/K7 w - - 0 1");
    const check = move(c, "e2e7");
    assert.deepEqual(c.nameTypes(check), ["b", "k"]);
    const lone = duel("4k3/8/8/8/8/8/3Q4/K7 w - - 0 1");
    const qd3 = move(lone, "d2d3");
    assert.deepEqual(lone.nameTypes(qd3), ["k"]);
    assert.equal(lone.withName(qd3, "p").name, "k", "only the king to name, whatever was asked");
  });

  test("after a move that ends the game nothing is named", () => {
    const c = play(duel(), "f2f3", "e7e5", "g2g4");
    const mate = move(c, "d8h4");
    assert.deepEqual(c.nameTypes(mate), []);
    const turn = c.withName(mate, "n");
    assert.equal(turn.name, undefined);
    c.makeMove(turn);
    assert.equal(c.isCheckmate(), true);
  });

  test("the type named last time can't be named again, unless nothing else can move", () => {
    const c = duel();
    c.makeMove(c.withName(move(c, "e2e4"), "n"));
    c.makeMove(c.withName(move(c, "g8f6"), "p"));
    // White named the knight last time, and Black's knight just moved: not again.
    const d4 = move(c, "d2d4");
    assert.deepEqual(c.nameTypes(d4), ["p", "r"]);
    assert.equal(c.withName(d4, "n"), null);
    // With nothing else to move, the same type is named anyway.
    const lone = duel("7k/8/8/8/8/8/8/K6R w - - 0 1");
    lone.makeMove(lone.withName(move(lone, "h1h2"), "k"));
    lone.makeMove(lone.withName(move(lone, "h8g8"), "r"));
    assert.deepEqual(lone.nameTypes(move(lone, "h2h3")), ["k"]);
  });

  test("a move from a stored record (no name) replays unrestricted", () => {
    const c = play(duel(), "e2e4", "e7e5", "g1f3");
    assert.equal(c.dealt, null);
    assert.ok(c.legalMoves().length > 20);
  });
});

describe("LorFish in Hand and Brain Duel", () => {
  test("plays the type it was named, and names one for the other side", () => {
    const c = duel();
    c.makeMove(c.withName(move(c, "e2e4"), "n"));
    const m = quiet(() => LorFish.getBestMove(c, 2, { rng: () => 0.5 }));
    assert.equal(c.squares[m.from].t, "n");
    assert.ok(["p", "n", "b", "q", "k"].includes(m.name), m.name);
    assert.ok(c.withName({ from: m.from, to: m.to, promo: m.promo }, m.name));
  });

  test("names the type that leaves the other side worst off", () => {
    // White's queen can take the rook on a8 unless named away from it: Black
    // (LorFish) moves and names a type that can't.
    const c = duel("r3k3/8/8/8/8/8/P7/Q3K3 b - - 0 1");
    const m = quiet(() => LorFish.getBestMove(c, 1, { rng: () => 0.5 }));
    assert.notEqual(m.name, "q", "not the queen, which would take the rook");
  });
});
