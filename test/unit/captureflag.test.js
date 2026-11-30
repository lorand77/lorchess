"use strict";

// Capture the Flag in the rules engine (src/shared/chess.js, variant
// 'captureflag'): each king is a flag that never moves, captures or castles,
// and taking it wins. There is no check. A side with no legal move has lost;
// threefold and fifty moves draw; material runs out only with the two bare
// flags. LorFish takes a flag it can reach and guards its own.

const { describe, test } = require("node:test");
const assert = require("node:assert/strict");
const { Chess, STANDARD_START } = require("../../src/shared/chess");
const { LorFish } = require("../../src/shared/lorfish");
const { perft } = require("../helpers/perft");
const { fromFen, play, sq } = require("../helpers/board");

const flag = (fen = STANDARD_START) => fromFen(fen, "captureflag");
const quiet = (fn) => { const log = console.log; console.log = () => {}; try { return fn(); } finally { console.log = log; } };

describe("Capture the Flag: the flag", () => {
  test("opens from the standard setup with no castling rights", () => {
    const c = new Chess().setVariant("captureflag");
    c.reset();
    assert.equal(c.fen(), "rnbqkbnr/pppppppp/8/8/8/8/PPPPPPPP/RNBQKBNR w - - 0 1");
    assert.equal(flag().fen(), c.fen(), "whatever the FEN claims");
    // Until a king could move or be checked, the moves are standard chess's.
    for (let depth = 1; depth <= 2; depth++) assert.equal(perft(flag(), depth), perft(fromFen(STANDARD_START), depth));
    assert.ok(perft(flag(), 3) < perft(fromFen(STANDARD_START), 3), "then no Ke2");
  });

  test("never moves, captures or castles", () => {
    const c = flag("r3k2r/8/8/8/8/8/3p4/R3K2R w - - 0 1");
    assert.equal(c.legalMoves().some((m) => m.from === sq("e1")), false, "not even to take the pawn on d2");
    assert.ok(c.legalMoves().length > 0);
  });

  test("no check: a piece may leave its flag to be taken, and taking it wins", () => {
    const c = flag("4k3/8/8/8/8/8/4R3/4K2r w - - 0 1");
    assert.equal(c.inCheck(), false);
    assert.ok(c.findMove(sq("e2"), sq("a2")), "the rook may leave e1's flag to the rook on h1");
    play(c, "e2a2", "h1e1");
    assert.equal(c.isGameOver(), true);
    assert.equal(c.result(), "0-1");
    assert.equal(c.termination(), "flag captured");
    assert.deepEqual(c.legalMoves(), []);
    assert.equal(c.isCheckmate(), false);
  });

  test("a side with no legal move has lost", () => {
    const bare = flag("4k3/8/8/8/8/8/8/4K2r w - - 0 1");
    assert.equal(bare.termination(), "out of moves");
    assert.equal(bare.result(), "0-1");
    assert.equal(bare.isStalemate(), false);
    const blocked = flag("4k3/8/8/8/8/p7/P7/4K3 w - - 0 1");
    assert.equal(blocked.result(), "0-1", "a pawn that can't move is no move");
  });

  test("material runs out only with the two bare flags; a flag loses unless the other side has only its flag", () => {
    const bare = flag("4k3/8/8/8/8/8/8/4K3 w - - 0 1");
    assert.equal(bare.termination(), "insufficient");
    assert.equal(bare.result(), "1/2-1/2");
    const knight = flag("4k3/8/8/8/8/8/8/4K1N1 b - - 0 1");
    assert.equal(knight.isInsufficientMaterial(), false);
    assert.equal(knight.hasMatingMaterial("w"), true);
    assert.equal(knight.hasMatingMaterial("b"), false);
  });

  test("threefold repetition draws", () => {
    const c = flag();
    for (let i = 0; i < 2; i++) play(c, "g1f3", "g8f6", "f3g1", "f6g8");
    assert.equal(c.termination(), "threefold");
    assert.equal(c.result(), "1/2-1/2");
  });

  test("a FEN may have at most one flag a side, or none once taken", () => {
    assert.throws(() => flag("4k3/8/8/8/8/8/8/K3K3 w - - 0 1"), /one king/);
    assert.equal(flag("8/8/8/8/8/8/8/4K3 b - - 0 1").result(), "1-0");
  });
});

describe("LorFish in Capture the Flag", () => {
  test("takes a flag it can reach", () => {
    const c = flag("7k/8/8/8/8/8/8/4K2R w - - 0 1");
    const take = quiet(() => LorFish.getBestMove(c, 2, { rng: () => 0.5 }));
    assert.equal(c.moveToSan(take), "Rxh8");
  });

  test("guards its own flag against a threat it can see", () => {
    // Black's rook on e8 aims at White's flag on e1; White blocks on e2, the
    // knight from c1 covering it (a lone rook would be taken, then the bare
    // flag out of moves).
    const c = flag("4r2k/8/8/8/8/8/R7/2N1K3 w - - 0 1");
    const m = quiet(() => LorFish.getBestMove(c, 2, { rng: () => 0.5 }));
    c.makeMove(m);
    assert.equal(c.legalMoves().some((x) => x.to === sq("e1")), false, JSON.stringify(m));
  });
});
