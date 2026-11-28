"use strict";

// Racing Kings in the rules engine (src/shared/chess.js, variant
// 'racingkings'), by Lichess's rules: no pawns, both armies on the first two
// ranks, and the first king to the eighth rank wins. No move may give check.
// A white king there first leaves Black one move, which draws if Black's king
// gets there too. Material never runs out. LorFish races.

const { describe, test } = require("node:test");
const assert = require("node:assert/strict");
const { Chess, RACING_KINGS_START, rankOf } = require("../../src/shared/chess");
const { LorFish } = require("../../src/shared/lorfish");
const { startOf } = require("../../src/shared/variants");
const { perft } = require("../helpers/perft");
const { fromFen, play, sq } = require("../helpers/board");

const race = (fen = RACING_KINGS_START) => fromFen(fen, "racingkings");
const quiet = (fn) => { const log = console.log; console.log = () => {}; try { return fn(); } finally { console.log = log; } };

describe("Racing Kings: the position", () => {
  test("opens with no pawns, both armies on the first two ranks, and no castling", () => {
    assert.equal(RACING_KINGS_START, "8/8/8/8/8/8/krbnNBRK/qrbnNBRQ w - - 0 1");
    assert.equal(startOf("racingkings"), RACING_KINGS_START);
    const c = new Chess().setVariant("racingkings");
    c.reset();
    assert.equal(c.fen(), RACING_KINGS_START);
    assert.equal(race().fen(), RACING_KINGS_START);
    assert.equal(race("8/8/8/8/8/8/k6K/4R2R w K - 0 1").fen(), "8/8/8/8/8/8/k6K/4R2R w - - 0 1", "no castling, whatever the FEN says");
  });

  test("a FEN may have no pawns", () => {
    assert.throws(() => race("8/8/8/8/8/P7/k6K/8 w - - 0 1"), /no pawns/);
  });

  // Counts from python-chess's racingkings.perft.
  for (const [name, fen, counts] of [
    ["the start", RACING_KINGS_START, [21, 421, 11264]],
    ["an occupied goal", "4brn1/2K2k2/8/8/8/8/8/8 w - - 0 1", [6, 33, 178, 3151, 12981]],
    ["near a discovered check", "8/8/1rk4K/8/8/8/2bnNBR1/qrbnNBRQ b - - 0 1", [36, 697, 26592]],
  ]) {
    test(`perft: ${name}`, () => {
      counts.forEach((n, i) => assert.equal(perft(race(fen), i + 1), n, `depth ${i + 1}`));
    });
  }
});

describe("Racing Kings: the rules", () => {
  test("no move may give check", () => {
    const c = race("8/8/8/8/8/k7/8/1R5K w - - 0 1");
    assert.equal(c.findMove(sq("b1"), sq("a1")), null, "down the a-file at the king");
    assert.equal(c.findMove(sq("b1"), sq("b3")), null, "along the third rank");
    assert.ok(c.findMove(sq("b1"), sq("b2")));
    assert.equal(c.inCheck(), false);
    // Nor uncover one: the bishop on a3 screens the rook on a1 from the king
    // on a5, and every bishop move leaves the a-file.
    const d = race("8/8/8/k7/8/B7/8/R6K w - - 0 1");
    assert.equal(d.legalMoves().some((m) => m.from === sq("a3")), false);
    assert.ok(d.legalMoves().some((m) => m.from === sq("a1")), "the rook may still move");
  });

  test("a king on the eighth rank wins; Black's arrives second and still wins if White's isn't there", () => {
    const white = play(race("8/1K6/8/8/8/8/6k1/8 w - - 0 1"), "b7b8");
    assert.equal(white.isGameOver(), true);
    assert.deepEqual(white.legalMoves(), []);
    assert.equal(white.result(), "1-0");
    assert.equal(white.termination(), "race won");
    const black = play(race("8/6k1/8/8/8/8/1K6/8 b - - 0 1"), "g7g8");
    assert.equal(black.result(), "0-1");
    assert.equal(black.termination(), "race won");
  });

  test("White there first leaves Black one move: reaching the eighth rank with it draws", () => {
    const c = play(race("8/1K4k1/8/8/8/8/8/8 w - - 0 1"), "b7b8");
    assert.equal(c.isGameOver(), false, "Black still has its move");
    assert.ok(c.legalMoves().length > 3, "any move, not only the king's to the goal");
    const drawn = play(race(c.fen()), "g7g8");
    assert.equal(drawn.result(), "1/2-1/2");
    assert.equal(drawn.termination(), "race drawn");
    assert.equal(drawn.isStalemate(), false);
    const lost = play(race(c.fen()), "g7g6");
    assert.equal(lost.result(), "1-0");
  });

  test("...unless every square Black's king could reach is covered", () => {
    const c = play(race("2R5/1K4k1/8/8/8/8/8/8 w - - 0 1"), "b7b8");
    assert.equal(c.isGameOver(), true);
    assert.equal(c.result(), "1-0");
  });

  test("a side with no move is stalemated; material never runs out", () => {
    const c = race("8/8/8/8/8/8/7R/k1K5 b - - 0 1");
    assert.equal(c.termination(), "stalemate");
    assert.equal(c.result(), "1/2-1/2");
    const bare = race("8/8/8/8/8/8/k6K/8 w - - 0 1");
    assert.equal(bare.isInsufficientMaterial(), false);
    assert.equal(bare.hasMatingMaterial("w"), true);
    assert.equal(bare.hasMatingMaterial("b"), true);
  });
});

describe("LorFish in Racing Kings", () => {
  test("steps onto the eighth rank to win, and onto it to draw", () => {
    const win = race("8/1K6/8/8/8/8/6k1/8 w - - 0 1");
    const m = quiet(() => LorFish.getBestMove(win, 2, { rng: () => 0.5 }));
    assert.equal(rankOf(m.to), 7, win.moveToSan(m));
    const draw = play(race("8/1K4k1/8/8/8/8/8/8 w - - 0 1"), "b7b8");
    const reply = quiet(() => LorFish.getBestMove(draw, 2, { rng: () => 0.5 }));
    assert.equal(rankOf(reply.to), 7, draw.moveToSan(reply));
  });

  test("from the start, the king sets out", () => {
    const c = race();
    for (let ply = 0; ply < 6; ply++) c.makeMove(quiet(() => LorFish.getBestMove(c, 2, { rng: () => 0.5 })));
    assert.ok(rankOf(c.findKing("w")) >= 2 || rankOf(c.findKing("b")) >= 2, c.fen());
  });
});
