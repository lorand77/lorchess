"use strict";

// Hand and Brain in the rules engine (src/shared/chess.js, variant
// 'handbrain'): ordinary chess, plus the piece type a side's Brain names,
// the deal as in Gambling Madness but named, never drawn. Only a type that
// can move may be named; once it is, only that type moves; a move clears it;
// the FEN carries it as a seventh field, so a stored position keeps it.

const { test } = require("node:test");
const assert = require("node:assert/strict");
const { Chess, STANDARD_START } = require("../../src/shared/chess");
const { perft } = require("../helpers/perft");
const { fromFen, play, sq } = require("../helpers/board");

const hb = (fen = STANDARD_START) => fromFen(fen, "handbrain");

test("before anything is named it moves as standard chess", () => {
  for (let depth = 1; depth <= 3; depth++) assert.equal(perft(hb(), depth), perft(fromFen(STANDARD_START), depth));
  assert.equal(hb().dealt, null);
});

test("only a type that can move may be named, and never at random", () => {
  const c = hb();
  assert.deepEqual(c.movableTypes(), ["p", "n"]);
  assert.equal(c.deal("q"), false);
  assert.equal(c.dealRandom(), null, "the Brain names it; nothing draws it");
  assert.equal(c.dealt, null);
  assert.equal(c.deal("n"), true);
  assert.deepEqual(c.legalMoves().map((m) => m.from).sort(), [sq("b1"), sq("b1"), sq("g1"), sq("g1")]);
});

test("the FEN carries the named type, a move clears it, and undo brings it back", () => {
  const c = hb();
  c.deal("p");
  assert.equal(c.fen(), STANDARD_START + " p");
  assert.equal(Chess.dealtIn(c.fen()), "p");
  assert.equal(hb(c.fen()).dealt, "p", "a stored position keeps it");
  play(c, "e2e4");
  assert.equal(c.dealt, null);
  c.undoMove();
  assert.equal(c.dealt, "p");
  // A type that can't move in the position is no pick at all.
  assert.equal(hb(STANDARD_START + " q").dealt, null);
});

test("mate and stalemate ignore what was named", () => {
  // Fool's mate: White is mated whatever its Brain would name.
  const c = play(hb(), "f2f3", "e7e5", "g2g4", "d8h4");
  assert.equal(c.isCheckmate(), true);
  assert.deepEqual(c.movableTypes(), []);
});
