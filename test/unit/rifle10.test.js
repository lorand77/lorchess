"use strict";

// WWII Chess (src/shared/rifle10.js) and its LorFish
// (src/shared/lorfish10.js): the board and its FEN, the moves (a shot leaves
// the shooter, a pawn steps two only from its second rank, no en passant, no
// castling, no check; artillery steps and shoots from afar over pieces, the
// heavy tank goes three squares, tanks' armour stops infantry, jeeps and
// kings), how a game ends (a king shot, no move left, the
// draws), the setups bought on 47 points, the stored notation, and a search
// that shoots a king it can and keeps its own.

const { describe, test } = require("node:test");
const assert = require("node:assert/strict");
const { Rifle10 } = require("../../src/shared/rifle10");
const { LorFish10 } = require("../../src/shared/lorfish10");
const { createEngine, setupRules } = require("../../src/shared/engines");
const { parseUci, formatUci, moveFromUci } = require("../../src/shared/uci");
const { startOf, hasBot, hasMoveBadges, hasMaterialBadges, usesStandardSetup } = require("../../src/shared/variants");

const sq = (name) => Rifle10.squareOf(name);
const at = (fen) => {
  const c = new Rifle10();
  c.loadFen(fen);
  return c;
};
const play = (c, ...moves) => {
  for (const text of moves) {
    const m = c.moveFromText(text);
    assert.ok(m, `${text} is legal`);
    c.makeMove(m);
  }
  return c;
};
const sans = (c) => c.legalMoves().map((m) => c.moveToSan(m)).sort();
const START = "rnbnqkbnbr/pppppppppp/10/10/10/10/10/10/PPPPPPPPPP/RNBNQKBNBR w - - 0 1";

describe("the 10x10 board", () => {
  test("squares run a1 = 0 to j10 = 99, named a to j and 1 to 10", () => {
    assert.equal(sq("a1"), 0);
    assert.equal(sq("j1"), 9);
    assert.equal(sq("a2"), 10);
    assert.equal(sq("e10"), 94);
    assert.equal(sq("j10"), 99);
    assert.equal(Rifle10.nameOf(94), "e10");
    for (const bad of ["k1", "a11", "a0", "a01", "", "e"]) assert.equal(sq(bad), -1, bad);
  });

  test("the usual armies open the game, White to move", () => {
    const c = new Rifle10();
    assert.equal(c.fen(), START);
    assert.equal(c.turn, "w");
    assert.equal(c.isRifle, true);
    assert.equal(c.size, 10);
    assert.equal(c.legalMoves().length, 26, "twenty pawn moves and six knight moves");
  });

  test("a FEN loads and writes back the same, ten empty squares as 10", () => {
    const fen = "4k5/10/3q6/10/10/10/10/2B7/PPPPPPPPPP/4K5 b - - 12 30";
    assert.equal(at(fen).fen(), fen);
  });

  test("a FEN that isn't one is refused", () => {
    const bad = [
      "rnbqkbnr/pppppppp/8/8/8/8/PPPPPPPP/RNBQKBNR w KQkq - 0 1",
      START.replace("10/10/10/10/10/10", "10/10/10/10/10/9"),
      START.replace("10/10/10/10/10/10", "10/10/10/10/10/11"),
      START.replace("10/10/10/10/10/10", "10/10/10/10/10/010"),
      START.replace(" w ", " x "),
      START.replace(" w - - ", " w KQ - "),
      START.replace(" 0 1", " -1 1"),
      START.replace("RNBNQKBNBR", "RNBNQKBNBK"),
      START.replace("RNBNQKBNBR", "PNBNQKBNBR"),
      START.replace("RNBNQKBNBR", "RNBNQKBNBX"),
      "w - - 0 1",
    ];
    for (const fen of bad) assert.throws(() => at(fen), /FEN/, fen);
  });
});

describe("moves", () => {
  test("a shot leaves the shooter where it stands and takes the target off", () => {
    const c = at("4k5/10/3q6/10/10/10/3R6/10/10/4K5 w - - 5 20");
    const m = c.findMove(sq("d4"), sq("d8"));
    assert.equal(m.capture, true);
    assert.equal(c.moveToSan(m), "Rxd8");
    c.makeMove(m);
    assert.equal(c.fen(), "4k5/10/10/10/10/10/3R6/10/10/4K5 b - - 0 20", "the clock starts again");
    c.undoMove();
    assert.equal(c.fen(), "4k5/10/3q6/10/10/10/3R6/10/10/4K5 w - - 5 20");
  });

  test("a pawn shoots diagonally forward and stays; it can't shoot straight ahead", () => {
    const c = at("4k5/10/10/10/10/10/3p1p4/4P5/10/4K5 w - - 0 1");
    assert.deepEqual(sans(c).filter((s) => s.includes("x")), ["exd4", "exf4"]);
    play(c, "e3d4");
    assert.equal(c.squares[sq("e3")].t, "p", "the shooter stayed on e3");
    assert.equal(c.squares[sq("d4")], null);
  });

  test("a pawn steps two only from its own second rank, and there is no en passant", () => {
    const c = new Rifle10();
    assert.ok(c.findMove("e2", "e4"));
    assert.equal(c.findMove("e2", "e5"), null);
    play(c, "e2e4", "a9a8", "e4e5", "d9d7");
    assert.equal(c.findMove("e5", "d6"), null, "no en passant");
    play(c, "e5e6");
    assert.equal(c.findMove("e6", "e8"), null, "two steps only from the second rank");
  });

  test("a pawn stepping onto the last rank promotes; one shooting onto it stays a pawn", () => {
    const c = at("4k5/7P2/10/10/10/10/10/10/10/4K5 w - - 0 1");
    const steps = c.legalMoves().filter((m) => m.from === sq("h9"));
    assert.deepEqual(steps.filter((m) => !m.capture).map((m) => m.promo).sort(), ["b", "n", "q", "r"]);
    assert.equal(c.findMove("h9", "h10"), null, "a step to the last rank needs its piece");
    play(c, "h9h10q");
    assert.equal(c.squares[sq("h10")].t, "q");
    c.undoMove();
    const s = at("4k1n3/7P2/10/10/10/10/10/10/10/4K5 w - - 0 1");
    const shot = s.findMove("h9", "g10");
    assert.equal(shot.promo, null);
    assert.equal(s.moveToSan(shot), "hxg10");
    s.makeMove(shot);
    assert.equal(s.squares[sq("h9")].t, "p", "still a pawn, still on h9");
  });

  test("there is no check: a king may step where it can be shot", () => {
    const c = at("4k5/10/10/10/10/10/10/10/4r5/5K4 w - - 0 1");
    assert.ok(c.findMove("f1", "e1"), "into the rook's file");
    assert.equal(c.inCheck(), false);
  });

  test("knights move as usual, and tanks as rooks four squares at most, out to the j-file and the tenth rank", () => {
    const c = at("k9/10/10/10/10/10/10/10/10/K8R w - - 0 1");
    const rook = c.legalMoves().filter((m) => m.from === sq("j1")).map((m) => Rifle10.nameOf(m.to)).sort();
    assert.deepEqual(rook, ["f1", "g1", "h1", "i1", "j2", "j3", "j4", "j5"]);
    const shot = at("k9/9n/10/10/10/9R/10/10/10/K9 w - - 0 1");
    assert.ok(shot.findMove("j5", "j9").capture, "a shot four squares away");
    assert.equal(at("k8n/10/10/10/10/9R/10/10/10/K9 w - - 0 1").findMove("j5", "j10"), null, "none five away");
    const n = at("k9/10/10/10/10/4N5/10/10/10/K9 w - - 0 1");
    assert.equal(n.legalMoves().filter((m) => m.piece === "n").length, 8);
  });

  test("the heavy tank moves and shoots as a queen, three squares at most", () => {
    const q = at("k9/10/10/10/10/4Q5/10/10/10/K9 w - - 0 1");
    assert.equal(q.legalMoves().filter((m) => m.piece === "q").length, 24, "three each way, eight ways");
    assert.equal(q.findMove("e5", "e9"), null, "not four");
    const shot = at("k9/10/7n2/10/10/4Q5/10/10/10/K9 w - - 0 1");
    assert.ok(shot.findMove("e5", "h8").capture, "a shot three squares away");
    const far = at("k9/8n1/10/10/10/4Q5/10/10/10/K9 w - - 0 1");
    assert.equal(far.findMove("e5", "i9"), null, "none four away");
    assert.equal(far.premoveTargets(sq("e5")).length, 24, "its premoves reach three squares too");
  });

  test("artillery steps one square onto an empty one, and shoots only two or three away", () => {
    // Artillery on e6, walled in by its own infantry, Black's pieces around.
    const c = at("4k5/1n8/4r5/3PPP4/b2PBP2q1/3PPP4/2n5p1/10/4p5/K9 w - - 0 1");
    const own = c.legalMoves().filter((m) => m.piece === "b").map((m) => c.moveToSan(m)).sort();
    assert.deepEqual(own, ["Bxb9", "Bxc4", "Bxe8"],
      "over its own infantry, two away (c4, e8) and three (b9); not a6, i6 or e2, four away, nor i4, off its lines");
    const open = at("4k5/10/10/10/10/4B5/4p5/10/10/K9 w - - 0 1");
    assert.equal(open.findMove("e5", "e4"), null, "it can't shoot what stands next to it");
    assert.equal(open.legalMoves().filter((m) => m.piece === "b").length, 7, "a step to each of the seven empty squares around it");
    assert.equal(open.moveToSan(open.findMove("e5", "f6")), "Bf6");
    assert.equal(open.findMove("e5", "g7"), null, "it doesn't slide");
  });

  test("tanks' armour stops infantry, jeeps and the HQ; tanks, heavy tanks and artillery shoot them", () => {
    // Black's tank on e6, next to White's HQ (f6), infantry (d5) and jeep (d4).
    const c = at("4k5/10/10/10/4rK4/3P6/3N6/10/10/10 w - - 0 1");
    assert.deepEqual(c.legalMoves().filter((m) => m.capture), [], "none of them can shoot it");
    for (const [fen, from] of [
      ["4k5/10/10/10/4r4K/10/10/10/4R5/10 w - - 0 1", "e2"],
      ["4k5/10/10/10/4r4K/10/4B5/10/10/10 w - - 0 1", "e4"],
      ["4k5/10/10/10/4r4K/10/2Q7/10/10/10 w - - 0 1", "c4"],
    ]) {
      const m = at(fen).findMove(from, "e6");
      assert.ok(m && m.capture, `from ${from}`);
    }
    assert.equal(Rifle10.canShoot("p", { t: "r" }), false);
    assert.equal(Rifle10.canShoot("k", { t: "q" }), false, "the heavy tank is armoured too");
    assert.equal(Rifle10.canShoot("b", { t: "q" }), true);
    assert.equal(Rifle10.canShoot("n", { t: "b" }), true, "only tanks are armoured");
  });

  test("SAN tells two pieces that could go to the same square apart", () => {
    const c = at("k9/10/10/10/10/10/10/10/4K5/R7R1 w - - 0 1");
    assert.equal(c.moveToSan(c.findMove("a1", "e1")), "Rae1");
    const d = at("k9/R9/10/10/10/10/10/10/10/R8K w - - 0 1");
    assert.equal(d.moveToSan(d.findMove("a1", "a5")), "R1a5");
  });

  test("findMove takes squares by number or name, and nothing else", () => {
    const c = new Rifle10();
    assert.ok(c.findMove(sq("e2"), sq("e4")));
    assert.ok(c.findMove("e2", "e4"));
    for (const [from, to] of [[-1, 34], [100, 34], ["e2", "e11"], [14.5, 34], [null, 34], [sq("e9"), sq("e7")]]) {
      assert.equal(c.findMove(from, to), null, `${from} ${to}`);
    }
    assert.equal(c.findDrop("n", sq("e4")), null, "no drops");
  });
});

describe("how a game ends", () => {
  test("shooting the king wins", () => {
    const c = at("5k4/10/7N2/10/10/10/10/10/P9/5K4 w - - 0 1");
    play(c, "h8g10");
    assert.equal(c.isGameOver(), false);
    play(c, "f10g10");
    assert.equal(c.isGameOver(), false, "the king shot the knight");
    const d = at("5k4/10/10/10/5R4/10/10/10/10/6K3 w - - 0 1");
    play(d, "f6f10");
    assert.equal(d.isGameOver(), true);
    assert.equal(d.termination(), "king captured");
    assert.equal(d.result(), "1-0");
    assert.deepEqual(d.legalMoves(), []);
    assert.equal(d.findMove("a1", "a2"), null);
  });

  test("a side with no move has lost", () => {
    // Black's bare king is boxed in by White's tanks, which it can't shoot.
    const c = at("kR8/RR8/10/10/10/10/10/10/10/9K b - - 0 1");
    assert.equal(c.legalMoves().length, 0);
    assert.equal(c.termination(), "out of moves");
    assert.equal(c.result(), "1-0");
  });

  test("two bare kings, threefold and fifty moves draw", () => {
    const bare = at("k9/10/10/10/10/10/10/10/10/9K w - - 0 1");
    assert.equal(bare.termination(), "insufficient");
    assert.equal(bare.result(), "1/2-1/2");
    assert.equal(bare.hasMatingMaterial("w"), false);
    const c = at("k9/10/10/10/10/10/10/10/10/8RK w - - 0 1");
    assert.equal(c.hasMatingMaterial("w"), true);
    assert.equal(c.hasMatingMaterial("b"), false);
    play(c, "i1i2", "a10b10", "i2i1", "b10a10", "i1i2", "a10b10", "i2i1");
    assert.equal(c.isGameOver(), false);
    play(c, "b10a10");
    assert.equal(c.termination(), "threefold");
    assert.equal(c.result(), "1/2-1/2");
    const f = at("k9/10/10/10/10/10/10/10/10/8RK w - - 99 80");
    play(f, "i1i2");
    assert.equal(f.termination(), "fifty-move");
  });
});

describe("setups", () => {
  const rules = setupRules("rifle10");

  test("the usual army costs the whole budget and opens the game", () => {
    assert.equal(rules.standardSetup(), "rnbnqkbnbrpppppppppp..........");
    assert.equal(Rifle10.setupCost(rules.standardSetup()), Rifle10.BUDGET);
    assert.equal(Rifle10.BUDGET, 47);
    assert.equal(rules.setupError(rules.standardSetup()), null);
    assert.equal(rules.setupFen(rules.standardSetup(), rules.standardSetup()), START);
  });

  test("a setup is refused for its size, its king, its price or a pawn at the back", () => {
    const err = (s) => rules.setupError(s);
    assert.match(err("rnbqkbnrpppppppp........"), /30 squares/);
    assert.match(err(null), /30 squares/);
    assert.match(err("x".repeat(30)), /30 squares/);
    assert.match(err(".".repeat(30)), /Place your HQ/);
    assert.match(err("kk" + ".".repeat(28)), /Place your HQ/);
    assert.match(err("k" + ".".repeat(29)), /besides the HQ/);
    assert.match(err("qqqqqkq..." + ".".repeat(20)), /more than 47/);
    assert.match(err("p....k...." + ".".repeat(20)), /No infantry .* back rank/);
    assert.equal(err("....k....." + "q".repeat(5) + ".".repeat(15)), null, "five queens: 45 points");
  });

  test("random setups are all legal, and the king stands behind its pawns", () => {
    let seed = 7;
    const pick = (n) => { seed = (seed * 16807) % 2147483647; return seed % n; };
    for (let i = 0; i < 200; i++) {
      const s = rules.randomSetup(pick);
      assert.equal(rules.setupError(s), null, s);
      const k = s.indexOf("k");
      assert.ok(k < 10, "on the back rank");
      assert.equal(s[k + 10], "p", "a pawn before it");
    }
  });

  test("a start is two legal setups and nothing else", () => {
    const fen = rules.setupFen(rules.standardSetup(), rules.randomSetup());
    assert.equal(rules.isSetupFen(fen), true);
    assert.equal(rules.isSetupFen(fen.replace(" w ", " b ")), false);
    assert.equal(rules.isSetupFen(fen.replace(" 0 1", " 0 2")), false);
    assert.equal(rules.isSetupFen("4k5/10/10/10/10/10/10/10/10/4K5 w - - 0 1"), false, "no piece besides the kings");
    assert.equal(rules.isSetupFen("not a fen"), false);
    const moved = play(at(fen), "a2a3").fen();
    assert.equal(rules.isSetupFen(moved), false);
  });

  test("the catalogue: set up by the players, bot on, no 8x8 badges", () => {
    assert.equal(startOf("rifle10"), "setup");
    assert.equal(hasBot("rifle10"), true);
    assert.equal(hasMoveBadges("rifle10"), false);
    assert.equal(hasMaterialBadges("rifle10"), false);
    assert.equal(usesStandardSetup("rifle10"), false);
    assert.ok(createEngine("rifle10") instanceof Rifle10);
    assert.equal(createEngine("rifle10").fen(), START);
  });
});

describe("notation", () => {
  test("moves are stored by their squares' names, and read back by the engine", () => {
    const c = new Rifle10();
    const m = c.findMove("e2", "e4");
    assert.equal(formatUci(m), "e2e4");
    assert.equal(Rifle10.moveText(m), "e2e4");
    assert.deepEqual(parseUci("e2e4", 10), { from: 14, to: 34, promo: null, drop: null });
    assert.deepEqual(parseUci("j9j10q", 10), { from: 89, to: 99, promo: "q", drop: null });
    assert.equal(parseUci("e2e4").to, 28, "an 8x8 board unless told otherwise");
    assert.equal(parseUci("k2k4", 10), null);
    assert.deepEqual(moveFromUci(c, "e2e4"), m);
    assert.equal(moveFromUci(c, "e2e5"), null);
    const p = at("4k5/7P2/10/10/10/10/10/10/10/4K5 w - - 0 1");
    const promo = p.findMove("h9", "h10", "n");
    assert.equal(formatUci(promo), "h9h10n");
    assert.equal(p.moveFromText("h9h10n").promo, "n");
    assert.equal(p.moveFromText("h9h10x"), null);
  });

  test("a premove may aim anywhere its piece could reach on an empty board", () => {
    const c = new Rifle10();
    assert.deepEqual(c.premoveTargets(sq("e2")).map(Rifle10.nameOf).sort(), ["d3", "e3", "e4", "f3"]);
    assert.equal(c.premoveTargets(sq("a1")).length, 8, "a tank in the corner: 4 + 4");
    assert.deepEqual(c.premoveTargets(sq("c1")).map(Rifle10.nameOf).sort(),
      ["a1", "a3", "b1", "b2", "c2", "c3", "c4", "d1", "d2", "e1", "e3", "f1", "f4"], "artillery: a step, or a shot two or three away");
    assert.deepEqual(c.premoveTargets(sq("e5")), [], "no piece there");
  });
});

describe("LorFish on the 10x10 board", () => {
  test("shoots a king it can shoot", () => {
    const c = at("5k4/ppppp1pppp/10/10/5R4/10/10/10/PPPPP1PPPP/RNBNQ1BNBK w - - 0 1");
    const m = LorFish10.getBestMove(c, 1, {});
    assert.equal(Rifle10.moveText(m), "f6f10");
  });

  test("shoots a king over the pieces walling it in, with artillery", () => {
    const c = at("3nkn4/3ppp4/10/4B5/10/10/10/10/10/4K5 w - - 0 1");
    assert.equal(Rifle10.moveText(LorFish10.getBestMove(c, 1, {})), "e7e10");
  });

  test("gets its king out of a line it would be shot along", () => {
    // White's king on f1 faces Black's rook on f5, four squares up an open file.
    const c = at("k9/10/10/10/10/5r4/10/10/PPPP3PPP/4RK4 w - - 0 1");
    for (const d of [1, 2]) {
      const m = LorFish10.getBestMove(c, d, {});
      c.makeMove(m);
      const reply = c.legalMoves().find((x) => x.capture && c.squares[x.to].t === "k");
      assert.equal(reply, undefined, `depth ${d}: ${Rifle10.moveText(m)} leaves the king to be shot`);
      c.undoMove();
    }
  });

  test("plays a legal move at every level's settings, and none once the game is over", () => {
    const c = new Rifle10();
    for (const [depth, temperature] of [[1, 335], [1, 0], [2, 0], [3, 0]]) {
      const m = LorFish10.getBestMove(c, depth, { temperature });
      assert.ok(c.findMove(m.from, m.to, m.promo), `depth ${depth}`);
    }
    const a = LorFish10.analyse(c, 2);
    assert.equal(typeof a.score, "number");
    assert.equal(a.depth, 2);
    const over = at("5k4/10/10/10/5R4/10/10/10/10/6K3 w - - 0 1");
    play(over, "f6f10");
    assert.equal(LorFish10.getBestMove(over, 2, {}), null);
  });

  test("a whole game against itself ends by the rules", () => {
    const c = new Rifle10();
    c.loadFen(Rifle10.setupFen(Rifle10.randomSetup(() => 0), Rifle10.randomSetup(() => 1)));
    let n = 0;
    while (!c.isGameOver() && n < 400) {
      c.makeMove(LorFish10.getBestMove(c, 1, { temperature: 10 }));
      n++;
    }
    assert.ok(c.isGameOver() || n === 400);
    if (c.isGameOver()) assert.ok(["king captured", "out of moves", "insufficient", "threefold", "fifty-move"].includes(c.termination()));
  });
});
