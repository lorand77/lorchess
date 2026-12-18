"use strict";

// Seasonal challenges (src/achievements/seasonal.js): earned only while their
// season or event is on, judged by the day a game finished; Silver and Gold
// for doing more within one season, kept once reached; and each challenge's
// own test. Games are written
// straight into the database and dated into the season wanted.

require("../helpers/server"); // points the database at a temporary file
const { describe, test } = require("node:test");
const assert = require("node:assert/strict");
const db = require("../../src/db/index");
const queries = require("../../src/db/queries");
const achievements = require("../../src/achievements/service");
const seasonal = require("../../src/achievements/seasonal");
const { Chess } = require("../../src/shared/chess");
const { STANDARD_START, makeUser, lorfishId, recordGame } = require("../helpers/games");

// Record a game, date its end, and evaluate it; the keys newly earned by `me`.
function finished(me, day, spec) {
  const id = recordGame({ result: "1-0", termination: "resign", ...spec });
  db.prepare("UPDATE games SET finished_at = ? WHERE id = ?").run(`${day} 12:00:00`, id);
  return (achievements.onGameFinished(id)[me.id] || []).map((e) => e.key);
}
const tier = (u, key) => {
  const row = queries.getUserAchievement.get(u.id, key);
  return row ? row.tier : 0;
};
const win = (me, foe, day, spec = {}) => finished(me, day, { white: me.id, black: foe.id, moves: ["e2e4", "e7e5"], ...spec });

describe("the season, and its tiers", () => {
  test("only in its window; Silver and Gold for more in the same season; a tier reached is kept", () => {
    const me = makeUser("me");
    const foe = makeUser("foe");
    assert.equal(win(me, foe, "2026-12-20").includes("under_the_tree"), false, "not yet Christmas");
    assert.ok(win(me, foe, "2026-12-24").includes("under_the_tree"), "Bronze: a win");
    assert.equal(win(me, foe, "2026-12-25").includes("under_the_tree"), false, "two wins: still Bronze");
    assert.ok(win(me, foe, "2026-12-26").includes("under_the_tree"), "Silver: three");
    assert.equal(tier(me, "under_the_tree"), 2);
    assert.equal(win(me, foe, "2027-12-24").includes("under_the_tree"), false, "next Christmas starts again from one");
    assert.equal(tier(me, "under_the_tree"), 2, "and Silver stays");
    for (const day of ["2027-12-24", "2027-12-25", "2027-12-25", "2027-12-26"]) win(me, foe, day);
    assert.equal(tier(me, "under_the_tree"), 3, "five wins next Christmas: Gold");
    assert.equal(tier(foe, "under_the_tree"), 0, "a loss earns nothing");
  });

  test("evaluating old games again (the backfill) counts each game once", () => {
    const me = makeUser("again");
    const foe = makeUser("foe");
    const ids = ["2026-12-24", "2026-12-25", "2027-12-25"].map((day) => {
      const id = recordGame({ white: me.id, black: foe.id, result: "1-0", termination: "resign", moves: ["e2e4", "e7e5"] });
      db.prepare("UPDATE games SET finished_at = ? WHERE id = ?").run(`${day} 12:00:00`, id);
      return id;
    });
    for (let run = 0; run < 3; run++) {
      for (const id of ids) achievements.onGameFinished(id, { skipStats: true, at: queries.getGameById.get(id).finished_at });
    }
    assert.equal(tier(me, "under_the_tree"), 1, "two wins one Christmas and one the next, however often replayed");
    assert.equal(db.prepare("SELECT COUNT(*) AS n FROM season_hits WHERE user_id = ?").get(me.id).n, 3);
  });

  test("an amount over the season: Heatwave's bullet wins, 5, 15 and 30", () => {
    const me = makeUser("heat3");
    const foe = makeUser("foe");
    for (let i = 0; i < 15; i++) win(me, foe, `2027-07-${String(1 + i).padStart(2, "0")}`, { initialMs: 60000 });
    assert.equal(tier(me, "heatwave"), 2, "fifteen: Silver, short of Gold's thirty");
  });

  test("a deleted account takes its season's feats with it", () => {
    const me = makeUser("gone");
    win(me, makeUser("foe"), "2026-12-25");
    db.transaction(() => { for (const stmt of queries.deleteAccountRows) stmt.run({ id: me.id }); })();
    assert.equal(db.prepare("SELECT COUNT(*) AS n FROM season_hits WHERE user_id = ?").get(me.id).n, 0);
  });
});

describe("winter", () => {
  test("Snowball: three wins in a row, all this winter", () => {
    const me = makeUser("snow");
    const foe = makeUser("foe");
    win(me, foe, "2026-11-30");
    win(me, foe, "2026-12-02");
    assert.equal(win(me, foe, "2026-12-03").includes("snowball"), false, "one of the three was autumn's");
    finished(me, "2026-12-04", { white: me.id, black: foe.id, result: "0-1", moves: ["e2e4", "e7e5"] });
    win(me, foe, "2026-12-05");
    win(me, foe, "2026-12-06");
    assert.ok(win(me, foe, "2026-12-07").includes("snowball"));
  });

  test("Snowball: the three games up to this one, not the newest three", () => {
    const me = makeUser("snow2");
    const foe = makeUser("foe");
    for (const day of ["2026-12-20", "2026-12-21", "2026-12-22"]) win(me, foe, day);
    db.prepare("DELETE FROM user_achievements WHERE user_id = ?").run(me.id);
    // An older win evaluated now, as the backfill does: nothing came before it.
    assert.equal(win(me, foe, "2026-12-09").includes("snowball"), false);
  });

  test("Deep Freeze: an Elemental Chess win with Ice used twice", () => {
    const me = makeUser("ice");
    const foe = makeUser("foe");
    const start = Chess.elementalSetupFen("hsi", "hwi");
    const moves = ["e2e4", "e7e5", "g1f3", "b8c6", "d2d4", "d7d6", "b1c3", "a7a6", "h2h3/ic6", "a6a5",
      "a2a3", "a5a4", "b2b3", "h7h6", "c1e3/if8"];
    assert.ok(win(me, foe, "2027-01-10", { variant: "elemental", start, moves }).includes("deep_freeze"));
    const once = moves.slice(0, 9);
    assert.equal(win(makeUser("ice1"), foe, "2027-01-10", { variant: "elemental", start, moves: once }).includes("deep_freeze"), false);
  });

  test("Deep Freeze: with a stone on the board, as Black, and against LorFish", () => {
    const foe = makeUser("foe");
    // A stone is nobody's piece: the replay must not trip over it.
    const stone = makeUser("stone");
    const withStone = ["e2e4", "e7e5", "g1f3", "b8c6", "d2d4/sd5", "d7d6", "b1c3", "a7a6", "h2h3", "a6a5",
      "a2a3", "a5a4", "b2b3/ic6", "h7h6", "c1e3", "h6h5", "f1d3", "g7g6", "a1b1", "g6g5", "h1h2/if8"];
    const keys = win(stone, foe, "2027-01-10", { variant: "elemental", start: Chess.elementalSetupFen("hsi", "hwi"), moves: withStone });
    assert.ok(keys.includes("deep_freeze") && keys.includes("elemental_wins"));

    const black = makeUser("iceb");
    const asBlack = ["e2e4", "e7e5", "g1f3", "b8c6", "d2d4", "d7d6", "b1c3", "a7a6", "h2h3", "a6a5/if3",
      "a2a3", "a5a4", "b2b3", "h7h6", "c1e3", "g7g6", "c3b1", "f7f6/ib1", "a1a2"];
    assert.ok(finished(black, "2027-01-10", { white: foe.id, black: black.id, result: "0-1", variant: "elemental",
      start: Chess.elementalSetupFen("hwi", "hsi"), moves: asBlack }).includes("deep_freeze"));

    const ai = makeUser("iceai");
    assert.ok(win(ai, { id: lorfishId() }, "2027-01-10", { mode: "ai", aiColor: "b", aiLevel: "beginner", rated: 0, initialMs: null,
      variant: "elemental", start: Chess.elementalSetupFen("hsi", "hwi"), moves: withStone }).includes("deep_freeze"));
  });

  test("Countdown: twelve games over New Year", () => {
    const me = makeUser("ny");
    const foe = makeUser("foe");
    let keys = [];
    for (let i = 0; i < 12; i++) keys = finished(me, i < 6 ? "2026-12-31" : "2027-01-02", { white: foe.id, black: me.id, moves: ["e2e4", "e7e5"] });
    assert.ok(keys.includes("countdown"), "losses count: it's playing");
  });
});

describe("spring", () => {
  test("Blossom: three promotions in one game", () => {
    const me = makeUser("bloom");
    const keys = win(me, makeUser("foe"), "2027-04-10", {
      start: "4k3/PPP5/8/8/8/8/8/4K3 w - - 0 1", moves: ["a7a8q", "e8e7", "b7b8q", "e7e6", "c7c8q"],
    });
    assert.ok(keys.includes("blossom"));
  });

  test("Spring Cleaning: every enemy pawn captured, and a win", () => {
    const me = makeUser("clean");
    const keys = win(me, makeUser("foe"), "2027-05-01", { start: "4k3/p7/8/8/8/8/8/R3K3 w - - 0 1", moves: ["a1a7", "e8d8"] });
    assert.ok(keys.includes("spring_cleaning"));
  });

  test("Pi Day: a win ending on move 31, in the week of 14 March", () => {
    const shuffle = [];
    for (let i = 0; i < 15; i++) shuffle.push("g1f3", "g8f6", "f3g1", "f6g8");
    const moves = [...shuffle, "e2e4"];   // 61 plies: White's 31st move
    const me = makeUser("pi");
    assert.equal(win(me, makeUser("foe"), "2027-03-10", { moves }).includes("pi_day"), false, "the week before");
    assert.ok(win(me, makeUser("foe"), "2027-03-16", { moves }).includes("pi_day"));
  });

  test("Fool's Gold: an Antichess, Gambling Madness or Duck Chess win in the week of 1 April", () => {
    const me = makeUser("fool");
    const keys = win(me, makeUser("foe"), "2027-03-30", { variant: "duck", moves: ["e2e4@a6", "e7e5@a3"] });
    assert.ok(keys.includes("fools_gold"));
  });
});

describe("summer", () => {
  test("Heatwave: five bullet wins", () => {
    const me = makeUser("heat");
    const foe = makeUser("foe");
    let keys = [];
    for (let i = 0; i < 5; i++) keys = win(me, foe, "2027-07-0" + (i + 1), { initialMs: 60000 });
    assert.ok(keys.includes("heatwave"));
  });

  test("Long Days: games on thirty different days", () => {
    const me = makeUser("days");
    const foe = makeUser("foe");
    let keys = [];
    for (let d = 1; d <= 30; d++) keys = win(me, foe, `2027-06-${String(d).padStart(2, "0")}`);
    assert.ok(keys.includes("long_days"));
  });

  test("Chess Day: a game against a friend in the week of 20 July", () => {
    const me = makeUser("cd");
    const pal = makeUser("pal");
    const stranger = makeUser("stranger");
    db.prepare("INSERT INTO friendships (requester_id, addressee_id, status) VALUES (?, ?, 'accepted')").run(me.id, pal.id);
    assert.equal(win(me, stranger, "2027-07-20").includes("chess_day"), false);
    assert.ok(finished(me, "2027-07-22", { white: pal.id, black: me.id, moves: ["e2e4", "e7e5"] }).includes("chess_day"), "lost, but played");
    assert.equal(finished(me, "2027-07-24", { white: pal.id, black: me.id, moves: ["e2e4", "e7e5"] }).includes("chess_day"), false, "the week is over");
  });

  test("Beach Read: fifty puzzles solved", () => {
    const me = makeUser("read");
    for (let i = 0; i < 50; i++) {
      queries.insertPuzzle.run(`sea${i}`, "6k1/5ppp/8/8/8/8/5PPP/R5K1 w - - 0 1", "a1a8", 1500, 75, 95, 1000, "", "", "");
      db.prepare("INSERT INTO puzzle_attempts (user_id, puzzle_id, solved, rating_before, rating_after, created_at) VALUES (?, ?, 1, 1500, 1500, ?)")
        .run(me.id, `sea${i}`, "2027-08-15 10:00:00");
    }
    assert.deepEqual(seasonal.onPuzzle(achievements.award, me.id, "sea49", "2027-05-01"), [], "not summer");
    assert.deepEqual(seasonal.onPuzzle(achievements.award, me.id, "sea49", "2027-08-15").map((e) => e.key), ["beach_read"]);
  });
});

describe("autumn", () => {
  test("Harvest: a hundred captures", () => {
    const me = makeUser("harvest");
    const foe = makeUser("foe");
    // The rook takes the eight pawns along the second rank, game after game.
    const moves = ["a1a2", "a8b8", "a2b2", "b8a8", "b2c2", "a8b8", "c2d2", "b8a8", "d2e2", "a8b8", "e2f2", "b8a8", "f2g2", "a8b8", "g2h2"];
    let keys = [];
    for (let i = 0; i < 13; i++) keys = win(me, foe, "2027-10-0" + (1 + (i % 9)), { start: "k7/8/8/8/7K/8/pppppppp/R7 w - - 0 1", moves });
    assert.ok(keys.includes("harvest"), "104 captures");
  });

  test("Falling Leaves: mate a bare king", () => {
    const me = makeUser("leaves");
    const keys = win(me, makeUser("foe"), "2027-11-11", { start: "k7/8/1K6/8/8/8/8/7Q w - - 0 1", moves: ["h1h8"], termination: "checkmate" });
    assert.ok(keys.includes("falling_leaves"));
  });

  test("Halloween: Haunted, and Trick or Treat after being a queen down", () => {
    const me = makeUser("boo");
    const foe = makeUser("foe");
    assert.ok(win(me, foe, "2027-10-31", { variant: "fog", moves: ["e2e4", "e7e5"] }).includes("haunted"));
    const keys = win(me, foe, "2027-10-30", { moves: ["e2e4", "d7d5", "d1g4", "c8g4"] });
    assert.ok(keys.includes("trick_or_treat"));
    const trade = ["e2e4", "d7d5", "e4d5", "d8d5", "d1f3", "d5f3", "g1f3"];
    assert.equal(win(makeUser("trade"), foe, "2027-10-30", { moves: trade }).includes("trick_or_treat"), false, "a queen trade isn't a queen down");
    assert.equal(win(me, foe, "2027-10-20", { variant: "fog", moves: ["e2e4", "e7e5"] }).includes("haunted"), false, "not yet Halloween");
  });

  test("against LorFish from a pasted position, the moves count for nothing", () => {
    const me = makeUser("paste");
    const keys = finished(me, "2027-04-10", {
      white: me.id, black: lorfishId(), mode: "ai", aiColor: "b", aiLevel: "beginner", rated: 0, initialMs: null,
      start: "4k3/PPP5/8/8/8/8/8/4K3 w - - 0 1", moves: ["a7a8q", "e8e7", "b7b8q", "e7e6", "c7c8q"],
    });
    assert.equal(keys.includes("blossom"), false);
    assert.ok(win(makeUser("std"), { id: lorfishId() }, "2026-12-25", { mode: "ai", aiColor: "b", aiLevel: "beginner", rated: 0, initialMs: null,
      start: STANDARD_START }).includes("under_the_tree"), "a win's a win");
  });
});
