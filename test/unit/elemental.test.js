"use strict";

// Elemental Chess in the rules engine (src/shared/chess.js, variant
// 'elemental'): a draft of three abilities, energy (1 a turn, at most 8), one
// ability before a move, and what each does — Shield, Shadow, Wind, Water,
// Stone, Ice, Growth, Fire, Lightning; check and mate with the abilities
// counted; and LorFish using them.

const { describe, test } = require("node:test");
const assert = require("node:assert/strict");
const { Chess, STANDARD_START } = require("../../src/shared/chess");
const { LorFish } = require("../../src/shared/lorfish");
const { formatUci, moveFromUci, parseUci } = require("../../src/shared/uci");
const { ELEMENTS } = require("../../src/shared/chess");
const { fromFen, play, sq } = require("../helpers/board");

const el = (fen) => fromFen(fen, "elemental");
const start = (w = "hsi", b = "wfi") => el(Chess.elementalSetupFen(w, b));
const turn = (c, from, to, type, at) => c.findTurn(sq(from), sq(to), null, type ? { type, sq: sq(at) } : null);
const quiet = (fn) => { const log = console.log; console.log = () => {}; try { return fn(); } finally { console.log = log; } };

describe("Elemental Chess: the draft and energy", () => {
  test("three different abilities; the start carries both drafts, cheapest first", () => {
    assert.equal(Chess.setupError("elemental", "ihs"), null);
    assert.match(Chess.setupError("elemental", "hh"), /three different/);
    assert.match(Chess.setupError("elemental", "hhi"), /three different/);
    assert.match(Chess.setupError("elemental", "hwsi"), /three different/);
    assert.match(Chess.setupError("elemental", "hxz"), /three different/);
    const fen = Chess.setupFen("elemental", "ihs", "fwi");
    assert.equal(fen, `${STANDARD_START} hsi:1/wif:0`);
    assert.equal(Chess.isSetupFen("elemental", fen), true);
    assert.equal(Chess.isSetupFen("elemental", fen.replace("hsi:1", "hsi:3")), false, "no energy to start with");
    assert.equal(Chess.isSetupFen("elemental", STANDARD_START), false);
    assert.equal(Chess.standardSetup("elemental"), "hwi");
    for (let i = 0; i < 50; i++) assert.equal(Chess.setupError("elemental", Chess.randomSetup("elemental")), null);
    assert.deepEqual(start().picks, { w: "hsi", b: "wif" });
  });

  test("1 energy at the start of each turn, at most 8; the FEN says so", () => {
    const c = start();
    assert.deepEqual(c.energy, { w: 1, b: 0 });
    play(c, "e2e4");
    assert.deepEqual(c.energy, { w: 1, b: 1 });
    play(c, "e7e5", "g1f3", "b8c6", "f1c4", "g8f6", "b1c3", "f8c5", "d2d3", "d7d6", "c1g5", "c8g4", "a2a3", "a7a6");
    assert.deepEqual(c.energy, { w: 8, b: 7 });
    play(c, "h2h3", "h7h6", "b2b3", "b7b6");
    assert.deepEqual(c.energy, { w: 8, b: 8 }, "capped");
    assert.match(c.fen(), / hsi:8\/wif:8$/);
    assert.deepEqual(el(c.fen()).energy, { w: 8, b: 8 }, "and reads back");
  });

  test("nine abilities: every letter drafts, reads from a FEN and from UCI; old drafts read the same", () => {
    assert.equal(ELEMENTS.length, 9);
    assert.equal(new Set(ELEMENTS.map((e) => e.icon)).size, 9, "an icon each");
    for (let i = 1; i < ELEMENTS.length; i++) assert.ok(ELEMENTS[i - 1].cost <= ELEMENTS[i].cost, "cheapest first");
    for (const e of ELEMENTS) assert.equal(parseUci(`g1f3/${e.type}e4`).ability.type, e.type, e.name);
    assert.equal(Chess.setupError("elemental", "dtl"), null);
    assert.equal(Chess.setupFen("elemental", "ldg", "tfh"), `${STANDARD_START} dgl:1/htf:0`);
    assert.deepEqual(el(`${STANDARD_START} dgl:1/htf:0`).picks, { w: "dgl", b: "htf" });
    assert.equal(Chess.setupFen("elemental", "ihs", "fwi"), `${STANDARD_START} hsi:1/wif:0`, "the first five keep their order");
  });

  test("an ability costs its energy, and only a drafted one may be used", () => {
    const c = start();
    play(c, "e2e4", "e7e5");
    assert.equal(c.energy.w, 2);
    assert.equal(turn(c, "g1", "f3", "s", "d4"), null, "Stone costs 3");
    assert.equal(turn(c, "g1", "f3", "w", "e5"), null, "Wind isn't White's");
    assert.equal(turn(c, "g1", "f3", "x", "e4"), null);
    assert.equal(c.findTurn(sq("g1"), sq("f3"), null, { type: "h", sq: 99 }), null);
    play(c, "g1f3/he4");
    assert.deepEqual(c.energy, { w: 0, b: 2 });
  });
});

describe("Elemental Chess: the abilities", () => {
  test("Shield: no capture, no enemy ability, until the shielder's next turn; the piece stays put", () => {
    const c = start("hsi", "wfi");
    play(c, "e2e4", "d7d5", "g1f3/he4");
    assert.equal(c.findMove(sq("d5"), sq("e4")), null, "the pawn can't be taken");
    assert.equal(c.abilityFits("f", sq("e4")), false, "nor burnt");
    play(c, "a7a6");
    assert.deepEqual(c.shield, { w: null, b: null }, "lifted as White's turn comes");
    assert.ok(c.findMove(sq("e4"), sq("d5")));
    assert.equal(c.abilityFits("h", sq("e1")), false, "never the king");
    // The piece shielded doesn't move that turn: a shield can't carry a
    // queen into a mate. (Nor can a shielded rook castle.)
    play(c, "b1c3", "a6a5");
    assert.equal(c.energy.w, 2);
    assert.equal(turn(c, "f3", "g5", "h", "f3"), null);
    assert.ok(turn(c, "e1", "e2", "h", "f3"));
    const castle = el("4k3/8/8/8/8/8/8/4K2R w K - 0 1 hwi:6/hwi:0");
    assert.equal(castle.findTurn(sq("e1"), sq("h1"), null, { type: "h", sq: sq("h1") }), null);
    assert.ok(castle.findTurn(sq("e1"), sq("h1"), null, null));
  });

  test("Wind: an enemy piece one square back, onto an empty square, never the king", () => {
    const c = el("4k3/8/8/3n4/8/8/3p4/4K3 w - - 0 1 hwi:6/hwi:0");
    play(c, "e1f1/wd5");
    assert.equal(c.squares[sq("d6")].t, "n", "a black piece goes up the board");
    assert.equal(c.squares[sq("d5")], null);
    const d = el("4k3/3p4/8/8/8/8/8/4K3 b - - 0 1 hwi:0/hwi:6");
    assert.equal(d.abilityFits("w", sq("e1")), false);
    const e = el("4k3/3p4/8/8/8/8/3P4/4K3 b - - 0 1 hwi:0/hwi:6");
    assert.equal(e.abilityFits("w", sq("d2")), false, "a pawn never onto its own back rank");
    const blocked = el("4k3/8/8/8/3P4/3N4/8/4K3 b - - 0 1 hwi:0/hwi:6");
    assert.equal(blocked.abilityFits("w", sq("d4")), false, "onto an empty square only");
  });

  test("Wind: the piece blown can't be taken that turn, not even out of check", () => {
    // White's queen on g7 checks the king on f7; blown back to g6, the h-pawn
    // can't take it, though the king may walk away.
    const c = el("6n1/5kQp/8/8/8/8/8/4K3 b - - 0 1 hwi:0/hwi:3");
    assert.equal(turn(c, "h7", "g6", "w", "g7"), null);
    assert.equal(turn(c, "f7", "g6", "w", "g7"), null, "nor the king");
    const m = turn(c, "f7", "e7", "w", "g7");
    assert.ok(m);
    c.makeMove(m);
    assert.equal(c.squares[sq("g6")].t, "q");
    assert.equal(c.blown, null, "next turn it may be taken");
    assert.equal(c.legalMoves("b").some((x) => x.to === sq("g6") && x.capture), true);
    c.undoMove();
    assert.equal(c.blown, null);
  });

  test("Wind on the pawn that has just stepped two ends en passant", () => {
    const c = el("4k3/8/8/8/4p3/8/3P4/4K3 w - - 0 1 hwi:1/hwi:5");
    play(c, "d2d4");
    assert.ok(c.legalMoves().some((m) => m.enpassant));
    play(c, "e8f8/wd4");
    assert.equal(c.squares[sq("d3")].t, "p");
    assert.equal(c.ep, null);
    c.undoMove();
    assert.equal(c.ep, sq("d3"), "undone, it is back");
  });

  test("Stone: nothing lands on it or passes it, for four moves; then it crumbles", () => {
    const c = el("4k3/8/8/8/8/8/8/R3K3 w - - 0 1 hsi:6/hsi:0");
    play(c, "e1e2/sa5");
    assert.equal(c.squares[sq("a5")].t, "s");
    const rook = c.legalMoves("w").filter((m) => m.from === sq("a1")).map((m) => m.to);
    assert.equal(rook.includes(sq("a5")), false);
    assert.equal(rook.includes(sq("a7")), false, "nor past it");
    assert.ok(rook.includes(sq("a4")));
    assert.equal(c.fen().split(" ")[0], "4k3/8/8/8/8/8/4K3/R7", "a FEN has no stone");
    assert.deepEqual(c.stones, [{ sq: sq("a5"), c: "w", left: 3 }]);
    play(c, "e8e7", "e2e3", "e7e6");
    assert.equal(c.squares[sq("a5")], null, "crumbled");
    assert.deepEqual(c.stones, []);
    for (let i = 0; i < 4; i++) c.undoMove();
    assert.equal(c.squares[sq("a5")], null);
    assert.equal(c.fen(), "4k3/8/8/8/8/8/8/R3K3 w - - 0 1 hsi:6/hsi:0");
  });

  test("Ice: the piece can't move on its next turn, nor castle, but still gives check", () => {
    const c = el("r3k3/8/8/8/8/8/8/4K2R w Kq - 0 1 hsi:6/hsi:4");
    play(c, "e1f1/ia8");
    assert.equal(c.legalMoves().some((m) => m.from === sq("a8")), false);
    assert.equal(c.legalMoves().some((m) => m.castle), false, "not castling with it");
    play(c, "e8e7");
    assert.deepEqual(c.frozen, { w: null, b: null }, "thawed once its turn is over");
    // White's king, in check from the rook on a1, freezes it: it still checks.
    const check = el("4k3/8/8/8/8/8/8/r3K3 w - - 0 1 hsi:6/hsi:0");
    assert.equal(turn(check, "e1", "d1", "i", "a1"), null, "d1 is still attacked");
    assert.ok(turn(check, "e1", "e2", "i", "a1"));
  });

  test("Fire: an enemy pawn off the board, but not one giving check; it counts as lost", () => {
    const c = el("4k3/8/8/3p4/8/8/8/4K3 w - - 0 1 hif:5/hif:0");
    play(c, "e1e2/fd5");
    assert.equal(c.squares[sq("d5")], null);
    assert.equal(c.history[0].elemental.ability.changes[0].piece.t, "p");
    const checking = el("4k3/8/8/8/8/8/3p4/4K3 w - - 0 1 hif:5/hif:0");
    assert.equal(checking.abilityFits("f", sq("d2")), false);
    assert.deepEqual(el("4k3/8/8/8/8/8/8/4K3 w - - 0 1").isInsufficientMaterial(), true);
  });

  test("Shadow: costs 3, aimed at the enemy king, drains up to 2 of its energy, and gains nothing", () => {
    const c = el("4k3/8/8/8/8/8/8/R3K3 w - - 0 1 dwi:4/hwi:3");
    assert.equal(c.abilityFits("d", sq("e1")), false, "not your own king");
    assert.equal(c.abilityFits("d", sq("a1")), false, "only the king");
    play(c, "a1a2/de8");
    assert.deepEqual(c.energy, { w: 1, b: 2 }, "3 less 2, then Black's turn's 1; White paid 3");
    assert.equal(el("4k3/8/8/8/8/8/8/R3K3 w - - 0 1 dwi:2/hwi:3").abilityTargets("d").length, 0, "2 isn't enough");
    const one = el("4k3/8/8/8/8/8/8/R3K3 w - - 0 1 dwi:3/hwi:1");
    play(one, "a1a2/de8");
    assert.equal(one.energy.b, 1, "only what there was, then the turn's 1");
    assert.equal(el("4k3/8/8/8/8/8/8/R3K3 w - - 0 1 dwi:2/hwi:0").abilityFits("d", sq("e8")), false, "nothing to drain");
  });

  test("Water: an enemy piece one square towards you, safe that turn; never the king, nor a pawn onto its promotion", () => {
    const c = el("4k3/8/3n4/8/8/8/8/4K3 w - - 0 1 hti:6/hwi:0");
    play(c, "e1f1/td6");
    assert.equal(c.squares[sq("d5")].t, "n", "a black piece comes down the board");
    assert.equal(c.squares[sq("d6")], null);
    // Pulled onto the e-pawn's square of attack, the knight still can't be taken that turn.
    const safe = el("4k3/8/3n4/8/4P3/8/8/4K3 w - - 0 1 hti:6/hwi:0");
    assert.equal(turn(safe, "e4", "d5", "t", "d6"), null);
    assert.ok(turn(safe, "e1", "e2", "t", "d6"));
    assert.equal(c.abilityFits("t", sq("e8")), false);
    const pawn = el("4k3/8/8/8/8/8/3p4/4K3 w - - 0 1 hti:6/hwi:0");
    assert.equal(pawn.abilityFits("t", sq("d2")), false, "a black pawn never onto the first rank");
    assert.equal(el("4k3/8/3n4/3P4/8/8/8/4K3 w - - 0 1 hti:6/hwi:0").abilityFits("t", sq("d6")), false, "onto an empty square only");
  });

  test("Growth: a pawn back on your second rank, while you have fewer than eight", () => {
    assert.equal(start("hgi", "hwi").abilityFits("g", sq("a3")), false);
    const full = el(`${STANDARD_START.replace("PPPPPPPP", "PPPPPPP1")} hgi:6/hwi:0`);
    assert.equal(full.abilityFits("g", sq("h2")), true);
    assert.equal(full.abilityFits("g", sq("h3")), false, "the second rank only");
    assert.equal(full.abilityFits("g", sq("g2")), false, "an empty square");
    play(full, "g1f3/gh2");
    assert.equal(full.squares[sq("h2")].t, "p");
    assert.equal(full.energy.w, 2);
    assert.equal(Chess.abilityTook(full.history[0]).grown, "w");
    play(full, "a7a6");
    assert.ok(full.findMove(sq("h2"), sq("h4")), "a grown pawn may step two");
    full.undoMove();
    full.undoMove();
    assert.equal(full.squares[sq("h2")], null, "undo takes it back");
    const black = el("4k3/8/8/8/8/8/8/4K3 b - - 0 1 hwi:0/hgi:4");
    assert.equal(black.abilityFits("g", sq("d7")), true, "Black's second rank is the seventh");
  });

  test("Lightning: an enemy pawn, knight or bishop off the board, but not one giving check", () => {
    const c = el("r3k3/8/8/3b4/8/8/8/4K3 w - - 0 1 hil:6/hwi:0");
    assert.equal(c.abilityFits("l", sq("a8")), false, "not a rook");
    play(c, "e1f1/ld5");
    assert.equal(c.squares[sq("d5")], null);
    assert.equal(Chess.abilityTook(c.history[0]).struck.t, "b", "lost as one taken is");
    const knight = el("4k3/8/8/8/8/5n2/8/4K3 w - - 0 1 hil:6/hwi:0");
    assert.equal(knight.abilityFits("l", sq("f3")), false, "the knight gives check");
    const bishop = el("4k3/8/8/8/1b6/8/8/4K3 w - - 0 1 hil:6/hwi:0");
    assert.equal(bishop.abilityFits("l", sq("b4")), false, "the bishop gives check");
    assert.equal(el("4k3/8/8/8/1b6/2P5/8/4K3 w - - 0 1 hil:6/hwi:0").abilityFits("l", sq("b4")), true, "a blocked bishop doesn't");
    assert.equal(el("4k3/8/8/3b4/8/8/8/4K3 w - - 0 1 hil:5/hwi:0").abilityTargets("l").length, 0, "6 energy");
  });
});

describe("Elemental Chess: check and mate", () => {
  test("a king is never taken: an ability that uncovers it gives check instead", () => {
    // Lightning strikes the knight on g7; the bishop on b2 then sees the king
    // on h8, but White's move may not take it, and Black must answer the check.
    const c = el("7k/6n1/8/8/8/8/1B6/K7 w - - 0 1 hil:6/hwi:0");
    assert.equal(turn(c, "b2", "h8", "l", "g7"), null);
    play(c, "a1a2/lg7");
    assert.equal(c.inCheck(), true);
    assert.ok(c.legalMoves().every((m) => m.from === sq("h8")), "the king steps out of it");
    // The same for a pawn grown beside the king, and for Wind, Water and Fire.
    assert.equal(turn(el("8/8/8/8/8/3k4/8/K7 w - - 0 1 hgi:6/hwi:0"), "e2", "d3", "g", "e2"), null);
    for (const [type, draft] of [["w", "hwi"], ["t", "hti"], ["f", "hif"]]) {
      const d = el(`7k/6${type === "f" ? "p" : "n"}1/8/8/8/8/1B6/K7 w - - 0 1 ${draft}:6/hwi:0`);
      assert.equal(turn(d, "b2", "h8", type, "g7"), null, type);
    }
  });

  test("Growth can mate: a pawn grown with check, and a move that closes the rest", () => {
    const c = el("8/8/8/8/8/7k/5K2/R4N2 w - - 0 1 hgi:4/hwi:0");
    const t = c.findTurn(sq("a1"), sq("a4"), null, { type: "g", sq: sq("g2") });
    assert.equal(c.moveToSan(t), "🌱g2 Ra4#");
    c.makeMove(t);
    assert.equal(c.isCheckmate(), true);
  });

  // White's king on h1 is mated along the first rank by the rook on a1.
  const backRank = (picks, energy) => el(`6k1/8/8/8/8/8/6PP/r6K w - - 0 1 ${picks}:${energy}/hwi:0`);

  test("a Stone in the line, or a Wind that blows the rook away, is a way out", () => {
    for (const picks of ["hsi", "hwi"]) {
      const c = backRank(picks, 3);
      assert.equal(c.isCheckmate(), false, picks);
      assert.equal(c.isGameOver(), false);
      assert.equal(c.legalMoves().length, 0, "no move without one");
    }
    const c = backRank("hsi", 3);
    play(c, "h2h3/sd1");
    assert.equal(c.inCheck("w"), false);
  });

  test("without one it is mate: Ice and Shield don't answer a check, and energy must be there", () => {
    assert.equal(backRank("hif", 6).isCheckmate(), true);
    assert.equal(backRank("hsi", 2).isCheckmate(), true, "Stone costs 3");
    assert.equal(backRank("hsi", 2).result(), "0-1");
  });

  test("SAN marks a mate only when no ability helps either", () => {
    const c = el("6k1/8/8/8/8/8/6PP/1r5K b - - 0 1 hsi:0/hwi:0");
    assert.equal(c.moveToSan(c.findMove(sq("b1"), sq("a1"))), "Ra1#");
    const d = el("6k1/8/8/8/8/8/6PP/1r5K b - - 0 1 hsi:2/hwi:0");
    assert.equal(d.moveToSan(d.findMove(sq("b1"), sq("a1"))), "Ra1+", "White will have 3 for a Stone");
  });

  test("stalemate counts abilities too, and only bare kings are dead material", () => {
    // Black's king on h8 has no move (the queen on f7 covers g8, g7 and h7);
    // a Wind that pushes the queen back to f6 frees g8.
    const c = el("7k/5Q2/8/8/8/8/8/K7 b - - 0 1 hwi:0/hwi:0");
    assert.equal(c.isStalemate(), true);
    assert.equal(el("7k/5Q2/8/8/8/8/8/K7 b - - 0 1 hwi:0/hwi:3").isStalemate(), false, "Wind pushes the queen back");
    assert.equal(el("7k/8/8/8/8/8/8/KB6 w - - 0 1").isInsufficientMaterial(), false, "a bishop and a stone might mate");
    assert.equal(c.hasMatingMaterial("w"), true);
    assert.equal(c.hasMatingMaterial("b"), false);
    // Growth brings pawns back, so not even bare kings are dead if either drafted it.
    const growth = el("7k/8/8/8/8/8/8/K7 w - - 0 1 hwi:0/hgi:0");
    assert.equal(growth.isInsufficientMaterial(), false);
    assert.equal(growth.hasMatingMaterial("b"), true, "its bare king can still win on time");
    assert.equal(growth.hasMatingMaterial("w"), false);
  });
});

describe("Elemental Chess: recording a game", () => {
  test("a turn is written with its ability, in UCI and SAN, and replays exactly", () => {
    const c = start("hsi", "wfi");
    play(c, "e2e4", "e7e5", "g1f3", "b8c6", "d2d4", "d7d6", "c1e3", "a7a6");
    const m = turn(c, "f1", "b5", "i", "c6");
    assert.equal(formatUci(m), "f1b5/ic6");
    assert.equal(c.moveToSan(m), "❄c6 Bb5");
    c.makeMove(m);
    assert.equal(c.legalMoves().some((x) => x.from === sq("c6")), false);
    const moves = c.history.map((h) => formatUci(h.move));
    const again = start("hsi", "wfi");
    for (const text of moves) again.makeMove(moveFromUci(again, text));
    assert.equal(again.positionKey(), c.positionKey());
    assert.equal(moveFromUci(again, "a2a3/hd9"), null, "malformed");
    assert.equal(moveFromUci(again, "a6a5/hb5"), null, "Black has no Shield");
    assert.equal(moveFromUci(fromFen(STANDARD_START), "e2e4/he2"), null, "no ability outside Elemental Chess");
    assert.equal(fromFen(STANDARD_START).findTurn(sq("e2"), sq("e4"), null, { type: "h", sq: sq("e2") }), null);
  });

  test("the effects are part of the position, and undo puts everything back", () => {
    const c = start("hsi", "wfi");
    play(c, "e2e4", "e7e5", "g1f3/he4");
    const shielded = c.positionKey();
    const plain = start("hsi", "wfi");
    play(plain, "e2e4", "e7e5", "g1f3");
    assert.notEqual(shielded, plain.positionKey());
    assert.deepEqual(c.elementList(), { frozen: { w: null, b: null }, shield: { w: sq("e4"), b: null }, stones: [] });
    assert.equal(fromFen(STANDARD_START).elementList(), null, "what the board draws, only here");
    assert.equal(c.abilityFits("x", sq("e5")), false);
    while (c.history.length) c.undoMove();
    assert.equal(c.fen(), Chess.elementalSetupFen("hsi", "wfi"));
    assert.deepEqual([c.frozen, c.shield, c.stones], [{ w: null, b: null }, { w: null, b: null }, []]);
  });
});

describe("LorFish in Elemental Chess", () => {
  test("burns the pawn it can't otherwise stop", () => {
    const c = el("7k/8/8/8/8/8/1p6/7K w - - 0 1 hif:6/hif:0");
    const m = quiet(() => LorFish.getBestMove(c, 2, { rng: () => 0.5 }));
    assert.deepEqual(m.ability, { type: "f", sq: sq("b2") });
    assert.ok(c.findTurn(m.from, m.to, m.promo, m.ability));
  });

  test("strikes a knight with Lightning, and drains energy saved up with Shadow", () => {
    const c = el("7k/8/8/3n4/8/8/8/K7 w - - 0 1 hil:6/hwi:0");
    assert.deepEqual(quiet(() => LorFish.getBestMove(c, 2, { rng: () => 0.5 })).ability, { type: "l", sq: sq("d5") });
    // Black, on 4, would have Ice next turn; drained to 2, it won't.
    const d = el("7k/6pp/8/8/8/8/6PP/7K w - - 0 1 hdi:3/hwi:4");
    const m = quiet(() => LorFish.getBestMove(d, 2, { rng: () => 0.5 }));
    assert.deepEqual(m.ability, { type: "d", sq: sq("h8") });
    assert.ok(d.findTurn(m.from, m.to, m.promo, m.ability));
  });

  test("looks at each ability target one ply deep, even in an endgame", () => {
    // An endgame deepens every search; the look at Stone's 48 squares was
    // deepened too, and this move took 18 s.
    const c = el("2r2b1n/2p3p1/4k3/4pp2/8/2N1B1P1/PPP2P2/4K3 b - - 1 21 hwi:3/sif:4");
    assert.ok(LorFish.searchRoot(c, 1, {}).effDepth > 1, "an endgame");
    const depths = [];
    const searchRoot = LorFish.searchRoot;
    LorFish.searchRoot = function (chess, depth, opts) {
      const out = searchRoot.call(this, chess, depth, opts);
      depths.push(out.effDepth);
      return out;
    };
    try {
      quiet(() => LorFish.pickAbility(c, 1, { raw: 0 }));
    } finally {
      LorFish.searchRoot = searchRoot;
    }
    assert.ok(depths.filter((d) => d === 1).length >= 48, "a one-ply look at every square");
  });

  test("never drains energy that stops nothing", () => {
    // On 8, Black can pay for anything next turn, drained or not. On 2 with
    // nothing dearer than 3, a drain stops only what costs what Shadow does:
    // no gain (this was every turn, once).
    for (const fen of ["7k/6pp/8/8/8/8/6PP/7K w - - 0 1 hdi:8/hwi:8", "7k/6pp/8/8/8/8/6PP/7K w - - 0 1 hdi:8/hws:2"]) {
      const m = quiet(() => LorFish.getBestMove(el(fen), 2, { rng: () => 0.5 }));
      assert.ok(!m.ability || m.ability.type !== "d", fen);
    }
  });

  test("with no move at all, it finds the ability that opens one", () => {
    // Checked by a queen the f-pawn guards, Black's king has no move; Wind or
    // Stone frees it (a game LorFish once stood still in).
    const c = el("8/4R3/7k/6Q1/3P1P2/1P1K2P1/2P2N2/8 b - - 0 63 hsi:6/wsi:3");
    assert.equal(c.legalMoves().length, 0);
    assert.equal(c.isCheckmate(), false);
    const m = quiet(() => LorFish.getBestMove(c, 2, { rng: () => 0.5 }));
    assert.ok(m && m.ability, "a turn, with its ability");
    assert.ok(c.findTurn(m.from, m.to, m.promo, m.ability));
  });

  test("its turns are always legal, abilities and all", () => {
    for (const [w, b, plies] of [["swf", "hif", 12], ["dtl", "gdf", 14]]) {
      const c = start(w, b);
      for (let i = 0; i < plies && !c.isGameOver(); i++) {
        const m = quiet(() => LorFish.getBestMove(c, 1, { rng: () => 0.5 }));
        const again = c.findTurn(m.from, m.castle && m.rookFrom != null ? m.rookFrom : m.to, m.promo, m.ability || null);
        assert.ok(again, formatUci(m));
        c.makeMove(again);
      }
    }
  });
});
