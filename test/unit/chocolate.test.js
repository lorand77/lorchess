"use strict";

// Chocolate Chess in the rules engine (src/shared/chess.js, variant
// 'chocolate'): every piece but the king has a timer of its owner's moves (8,
// a pawn 12) that a move with it refills; a piece left standing melts a step
// down (queen, rook, bishop, pawn, puddle; a knight to a pawn; a bishop or
// knight on the first or last rank straight to a puddle); no piece may land
// on a puddle, which dries after its owner's next three moves. Melts are part
// of the move that causes them, so the mover's king must be safe after them.
// Timers and puddles are part of the position, and undo restores them.

const { describe, test } = require("node:test");
const assert = require("node:assert/strict");
const { Chess, W, B, STANDARD_START } = require("../../src/shared/chess");
const { LorFish } = require("../../src/shared/lorfish");
const { startOf, isRateable, hasMaterialBadges } = require("../../src/shared/variants");

const sqOf = (name) => (Number(name[1]) - 1) * 8 + name.charCodeAt(0) - 97;
const choc = (fen) => {
  const c = new Chess().setVariant("chocolate");
  if (fen) c.loadFen(fen);
  else c.reset();
  return c;
};
const play = (c, ...ucis) => {
  for (const u of ucis) {
    const m = c.findMove(sqOf(u.slice(0, 2)), sqOf(u.slice(2, 4)), u[4]);
    assert.ok(m, `${u} in ${c.fen()}`);
    c.makeMove(m);
  }
  return c;
};
const can = (c, uci) => !!c.findMove(sqOf(uci.slice(0, 2)), sqOf(uci.slice(2, 4)));
const timer = (c, name) => c.melt[sqOf(name)];
const board = (c) => c.fen().split(" ")[0];
// The kings stepping to and fro, `n` moves each, leaving the rest standing.
const shuffleKings = (c, n, w = ["e1d1", "d1e1"], b = ["e8d8", "d8e8"]) => {
  for (let i = 0; i < n; i++) play(c, w[i % 2], b[i % 2]);
  return c;
};

describe("Chocolate Chess: the catalogue", () => {
  test("opens from the standard setup, casual, without material badges", () => {
    assert.equal(startOf("chocolate"), null);
    assert.equal(isRateable("chocolate"), false);
    assert.equal(hasMaterialBadges("chocolate"), false);
    assert.equal(choc().fen(), STANDARD_START);
    assert.equal(choc().isChocolate, true);
    assert.equal(new Chess().melt, null, "no timers in other variants");
  });
});

describe("Chocolate Chess: timers", () => {
  test("start full: 8 a piece, 12 a pawn, none for a king; a loaded position too", () => {
    for (const c of [choc(), choc("4k3/8/8/8/8/8/4P3/R3K2N w Q - 0 1")]) {
      for (let sq = 0; sq < 64; sq++) {
        const p = c.squares[sq];
        const want = !p || p.t === "k" ? null : p.t === "p" ? 12 : 8;
        assert.equal(c.melt[sq], want, `square ${sq}`);
      }
    }
  });

  test("a move refills the piece that moved and counts down the mover's others, not the other side's", () => {
    const c = play(choc(), "g1f3");
    assert.equal(timer(c, "f3"), 8);
    assert.equal(timer(c, "g1"), null);
    assert.equal(timer(c, "b1"), 7);
    assert.equal(timer(c, "e2"), 11);
    assert.equal(timer(c, "b8"), 8, "Black's wait for Black's moves");
    play(c, "e7e5", "f3e5");
    assert.equal(timer(c, "e5"), 8, "a capture is a move like any other");
    assert.equal(timer(c, "b1"), 6);
    assert.equal(timer(c, "e2"), 10);
  });

  test("castling refills the rook", () => {
    const c = choc("4k3/8/8/8/8/8/8/4K2R w K - 0 1");
    c.melt[sqOf("h1")] = 3;
    play(c, "e1g1");
    assert.equal(timer(c, "f1"), 8);
    assert.equal(c.squares[sqOf("f1")].t, "r");
  });
});

describe("Chocolate Chess: melting", () => {
  test("a queen left standing melts into a rook, a bishop, a pawn and a puddle, each with a full timer", () => {
    const c = choc("4k3/8/8/8/1Q6/8/8/4K3 w - - 0 1");
    shuffleKings(c, 7);
    assert.equal(timer(c, "b4"), 1);
    assert.equal(c.squares[sqOf("b4")].t, "q");
    play(c, "d1e1");
    assert.deepEqual(c.squares[sqOf("b4")], { t: "r", c: W }, "melted on White's eighth move");
    assert.equal(timer(c, "b4"), 8);
    assert.equal(c.halfmove, 0, "a melt resets the fifty-move count");
    assert.deepEqual(c.meltList().melted, [{ sq: sqOf("b4"), from: "q", to: "r" }]);
    play(c, "d8e8");
    shuffleKings(c, 4);
    assert.equal(c.squares[sqOf("b4")].t, "r");
    shuffleKings(c, 4);
    assert.equal(c.squares[sqOf("b4")].t, "b");
    shuffleKings(c, 8);
    assert.deepEqual(c.squares[sqOf("b4")], { t: "p", c: W });
    assert.equal(timer(c, "b4"), 12);
    shuffleKings(c, 12);
    assert.equal(c.squares[sqOf("b4")], null, "the pawn melted away");
    assert.deepEqual(c.meltList().puddles, [{ sq: sqOf("b4"), left: 3 }]);
  });

  test("a knight melts into a pawn, but on the first or last rank a bishop or knight melts straight into a puddle", () => {
    const c = choc("1n2k3/8/8/8/3N4/8/8/2B1K3 w - - 0 1");
    shuffleKings(c, 8);
    assert.deepEqual(c.squares[sqOf("d4")], { t: "p", c: W });
    assert.equal(c.squares[sqOf("c1")], null);
    assert.equal(c.squares[sqOf("b8")], null, "Black's too, on Black's eighth move");
    assert.deepEqual(c.meltList().puddles.map((p) => p.sq).sort((a, b) => a - b), [sqOf("c1"), sqOf("b8")]);
  });

  test("a melted castling rook takes its right with it", () => {
    const c = choc("4k3/8/8/8/8/8/8/R3K1NR w KQ - 0 1");
    c.melt[sqOf("h1")] = 1;
    play(c, "g1f3");
    assert.equal(c.squares[sqOf("h1")].t, "b");
    assert.equal(c.castling.K, false);
    assert.equal(c.castling.Q, true, "the other rook keeps its own");
    c.undoMove();
    assert.equal(c.castling.K, true, "and undo puts it back");
  });

  test("the mover's king must be safe after its melts", () => {
    const c = choc("4r1k1/8/8/8/8/8/4P3/4K2N w - - 0 1");
    c.melt[sqOf("e2")] = 1;
    assert.equal(can(c, "h1g3"), false, "the shielding pawn would melt: the knight may not move");
    assert.ok(can(c, "e2e3"), "moving the pawn keeps it");
    assert.ok(can(c, "e1d1"), "so does stepping off the file");
  });

  test("a melt that opens a line onto the other king gives check, and can mate", () => {
    const c = choc("4k3/8/8/8/4P3/8/8/K3R3 w - - 0 1");
    c.melt[sqOf("e4")] = 1;
    play(c, "a1a2");
    assert.equal(c.squares[sqOf("e4")], null);
    assert.equal(c.inCheck(), true);
    const m = choc("3rkr2/3p1p2/8/8/8/8/4P3/K3R3 w - - 0 1");
    m.melt[sqOf("e2")] = 1;
    play(m, "a1a2");
    assert.equal(m.isCheckmate(), true);
  });

  test("the king never melts", () => {
    const c = shuffleKings(choc("4k3/8/8/8/8/8/8/4K3 w - - 0 1"), 30);
    assert.equal(c.squares[sqOf("e1")].t, "k");
    assert.equal(c.meltList().pieces.length, 0);
  });
});

describe("Chocolate Chess: puddles", () => {
  // White's pawn on d4 melts away on White's next move.
  const puddled = () => {
    const c = choc("3rk3/8/8/8/3P4/8/8/R3K1N1 w - - 0 1");
    c.melt[sqOf("d4")] = 1;
    return play(c, "g1f3");
  };

  test("no piece may land on one, the other side's included, but sliders cross it", () => {
    const c = puddled();
    assert.equal(c.squares[sqOf("d4")], null);
    assert.equal(can(c, "d8d4"), false, "Black can't stop on it");
    assert.ok(can(c, "d8d1"), "but slides across it");
    play(c, "e8f8");
    assert.equal(can(c, "f3d4"), false, "nor White's knight");
    assert.ok(can(c, "a1a4"));
  });

  test("it dries after its owner's next three moves", () => {
    const c = puddled();
    play(c, "e8f8", "f3g1");
    assert.deepEqual(c.meltList().puddles, [{ sq: sqOf("d4"), left: 2 }]);
    play(c, "f8e8", "g1f3", "e8f8");
    assert.deepEqual(c.meltList().puddles, [{ sq: sqOf("d4"), left: 1 }]);
    assert.equal(can(c, "f3d4"), false, "still there for its owner's third move");
    play(c, "f3g1");
    assert.deepEqual(c.meltList().puddles, []);
    assert.ok(can(c, "d8d4"), "dry");
  });

  test("castling may not put the king or the rook on one", () => {
    const c = choc("4k3/8/8/8/8/8/P7/4K1NR w K - 0 1");
    c.melt[sqOf("g1")] = 1;
    play(c, "a2a3", "e8d8");
    assert.equal(c.squares[sqOf("g1")], null, "the knight melted into a puddle on g1");
    assert.equal(can(c, "e1g1"), false);
  });
});

describe("Chocolate Chess: the position", () => {
  test("timers and puddles are part of it, and undo restores every one", () => {
    const c = choc();
    let seed = 7;
    const rand = () => (seed = (seed * 1103515245 + 12345) % 2147483648) / 2147483648;
    const seen = [];
    while (c.history.length < 120 && !c.isGameOver()) {
      seen.push([c.fen(), c.positionKey(), JSON.stringify(c.melt), JSON.stringify(c.puddles), JSON.stringify(c.castling)]);
      const moves = c.legalMoves();
      c.makeMove(moves[Math.floor(rand() * moves.length)]);
    }
    assert.ok(c.history.some((h) => h.melted), "something melted along the way");
    while (seen.length) {
      c.undoMove();
      assert.deepEqual([c.fen(), c.positionKey(), JSON.stringify(c.melt), JSON.stringify(c.puddles), JSON.stringify(c.castling)], seen.pop());
    }
  });

  test("the same pieces with other timers are no repetition", () => {
    const c = choc("4k3/8/8/8/8/8/8/R3K3 w - - 0 1");
    const start = c.positionKey();
    play(c, "e1d1", "e8d8", "d1e1", "d8e8");
    assert.equal(board(c), "4k3/8/8/8/8/8/8/R3K3");
    assert.notEqual(c.positionKey(), start);
  });
});

describe("Chocolate Chess: LorFish", () => {
  test("moves a queen that would melt, and never lands on a puddle", () => {
    const quiet = (fn) => {
      const log = console.log;
      console.log = () => {};
      try { return fn(); } finally { console.log = log; }
    };
    const c = choc("4k3/pppp4/8/8/8/8/PPPP4/3QK3 w - - 0 1");
    c.melt[sqOf("d1")] = 1;
    assert.equal(quiet(() => LorFish.getBestMove(c, 2)).from, sqOf("d1"));
    const p = choc("3rk3/8/8/8/3P4/8/8/R3K1N1 w - - 0 1");
    p.melt[sqOf("d4")] = 1;
    play(p, "g1f3");
    for (let i = 0; i < 4; i++) {
      const m = quiet(() => LorFish.getBestMove(p, 2));
      assert.ok(!p.puddleAt(m.to), "not onto the puddle");
      p.makeMove(m);
    }
    assert.equal(p.turn, B);
  });
});
