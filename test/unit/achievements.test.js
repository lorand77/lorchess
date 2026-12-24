"use strict";

// The achievement catalogue in src/shared/achievements.js: display data the
// achievements page renders and the server's evaluator looks up by key.

const fs = require("fs");
const path = require("path");
const { describe, test } = require("node:test");
const assert = require("node:assert/strict");
const {
  ACHIEVEMENTS, GROUPS, BY_KEY, TIER_NAMES, maxTier, describeAchievement: describeTier, tierName, isHard,
} = require("../../src/shared/achievements");

const byKey = (key) => {
  const a = BY_KEY[key];
  assert.ok(a, `no achievement ${key}`);
  return a;
};

describe("achievement catalogue", () => {
  test("keys are unique snake_case and names are unique", () => {
    const keys = ACHIEVEMENTS.map((a) => a.key);
    assert.equal(new Set(keys).size, keys.length);
    for (const key of keys) assert.match(key, /^[a-z][a-z0-9_]*$/);
    const names = ACHIEVEMENTS.map((a) => a.name);
    assert.equal(new Set(names).size, names.length);
  });

  test("every variant but Standard has a win badge", () => {
    const { VARIANTS } = require("../../src/shared/variants");
    for (const v of VARIANTS.filter((v) => v.key !== "standard")) {
      assert.equal(byKey(`${v.key}_wins`).group, "formats", v.key);
    }
  });

  test("the lookup table mirrors the list", () => {
    assert.equal(Object.keys(BY_KEY).length, ACHIEVEMENTS.length);
    for (const a of ACHIEVEMENTS) assert.equal(BY_KEY[a.key], a);
  });

  test("groups are unique, titled, and all in use", () => {
    const groupKeys = GROUPS.map((g) => g.key);
    assert.equal(new Set(groupKeys).size, groupKeys.length);
    for (const g of GROUPS) {
      assert.equal(typeof g.title, "string");
      assert.ok(ACHIEVEMENTS.some((a) => a.group === g.key), `group ${g.key} is empty`);
    }
    for (const a of ACHIEVEMENTS) assert.ok(groupKeys.includes(a.group), `${a.key}: group ${a.group}`);
  });

  test("every entry has a name, an icon and a description", () => {
    for (const a of ACHIEVEMENTS) {
      assert.ok(a.name.length > 0, a.key);
      assert.ok(typeof a.icon === "string" && a.icon.length > 0, a.key);
      assert.ok(a.desc || a.tierDescs, `${a.key} has no description`);
    }
  });

  test("no icon is the member's 💎: worn as flair, it would pass for membership", () => {
    for (const a of ACHIEVEMENTS) assert.notEqual(a.icon, "💎", a.key);
  });

  test("seasonal challenges: a season each, three rising tiers, and windows that run over New Year", () => {
    const { SEASONS, seasonWindow, activeSeasonal } = require("../../src/shared/achievements");
    for (const a of ACHIEVEMENTS.filter((x) => x.group === "seasonal")) {
      assert.ok(SEASONS[a.season], a.key);
      assert.equal(a.tiers.length, 3, a.key);
      assert.ok(a.tiers[0] >= 1 && a.tiers[0] < a.tiers[1] && a.tiers[1] < a.tiers[2], `${a.key}: three rising amounts`);
      assert.equal(new Set(a.tierDescs).size, 3, `${a.key}: each tier says its own amount`);
    }
    assert.equal(ACHIEVEMENTS.some((x) => x.season && x.group !== "seasonal"), false);
    assert.deepEqual(seasonWindow("winter", "2026-12-08"), { start: "2026-12-01", end: "2027-02-28" });
    assert.deepEqual(seasonWindow("winter", "2028-01-15"), { start: "2027-12-01", end: "2028-02-29" }, "a leap year");
    assert.equal(seasonWindow("winter", "2027-03-01"), null);
    assert.deepEqual(seasonWindow("newyear", "2027-01-02"), { start: "2026-12-31", end: "2027-01-02" });
    assert.deepEqual(seasonWindow("summer", "2027-06-01"), { start: "2027-06-01", end: "2027-08-31" });
    assert.deepEqual(seasonWindow("piday", "2027-03-14"), { start: "2027-03-11", end: "2027-03-17" }, "a week around the day");
    assert.deepEqual(seasonWindow("aprilfools", "2027-04-04"), { start: "2027-03-29", end: "2027-04-04" });
    assert.equal(seasonWindow("nope", "2027-06-01"), null);
    assert.equal(seasonWindow("summer", null), null);
    assert.deepEqual(activeSeasonal("2026-12-25").map((x) => x.key), ["snowball", "deep_freeze", "under_the_tree"]);
    assert.deepEqual(activeSeasonal("2027-10-31").map((x) => x.key), ["harvest", "falling_leaves", "haunted", "trick_or_treat"]);
    // Every day of the year has a season on.
    for (let d = new Date(Date.UTC(2027, 0, 1)); d.getUTCFullYear() === 2027; d.setUTCDate(d.getUTCDate() + 1)) {
      assert.ok(activeSeasonal(d.toISOString().slice(0, 10)).length >= 2, d.toISOString());
    }
  });

  test("every icon is its own: as flair, each says which achievement it is", () => {
    const seen = new Map();
    for (const a of ACHIEVEMENTS) {
      assert.ok(!seen.has(a.icon), `${a.key} shares ${a.icon} with ${seen.get(a.icon)}`);
      seen.set(a.icon, a.key);
    }
  });

  test("tiers are increasing thresholds, at most one per tier name", () => {
    for (const a of ACHIEVEMENTS.filter((x) => x.tiers)) {
      assert.ok(a.tiers.length >= 1 && a.tiers.length <= TIER_NAMES.length, a.key);
      for (let i = 0; i < a.tiers.length; i++) {
        assert.equal(typeof a.tiers[i], "number", a.key);
        if (i > 0) assert.ok(a.tiers[i] > a.tiers[i - 1], `${a.key}: tiers not increasing`);
      }
      if (a.tierDescs) {
        assert.equal(a.tierDescs.length, a.tiers.length, `${a.key}: one description per tier`);
      } else {
        assert.ok(a.desc.includes("{n}"), `${a.key}: tiered description needs {n}`);
      }
    }
    for (const a of ACHIEVEMENTS.filter((x) => !x.tiers)) {
      assert.ok(!a.desc.includes("{n}"), `${a.key}: one-shot description must not use {n}`);
      assert.equal(a.tierDescs, undefined, a.key);
    }
  });

  test("hidden achievements are exactly the hidden group", () => {
    for (const a of ACHIEVEMENTS) {
      assert.equal(!!a.hidden, a.group === "hidden", a.key);
    }
  });

  test("every key is handled by the server's evaluator", () => {
    // The evaluator opens the database when loaded, so read its source: each
    // key must appear as a whole word, as a check-table property or a literal.
    const source = ["service.js", "seasonal.js"]
      .map((f) => fs.readFileSync(path.join(__dirname, "../../src/achievements", f), "utf8")).join("\n");
    const unhandled = ACHIEVEMENTS.map((a) => a.key).filter((k) => !new RegExp(`\\b${k}\\b`).test(source));
    assert.deepEqual(unhandled, []);
  });

  test("maxTier", () => {
    assert.equal(maxTier(byKey("games_played")), 4);
    assert.equal(maxTier(byKey("sharpshooter")), 3);
    assert.equal(maxTier(byKey("anniversary")), 1);
  });

  test("describe fills in the tier's threshold and clamps the tier", () => {
    const games = byKey("games_played");
    assert.equal(describeTier(games, 1), "Finish 1 games.");
    assert.equal(describeTier(games, 2), "Finish 10 games.");
    assert.equal(describeTier(games, 4), "Finish 1000 games.");
    assert.equal(describeTier(games), "Finish 1 games.", "no tier means the first");
    assert.equal(describeTier(games, 0), "Finish 1 games.");
    assert.equal(describeTier(games, 99), "Finish 1000 games.");
    assert.equal(describeTier(byKey("giving_odds"), 3), "Win a game after giving a rook.");
    assert.equal(describeTier(byKey("anniversary"), 3), "One year since you joined LorChess.");
  });

  test("tierName names the tier, clamped, and is null for one-shots", () => {
    assert.deepEqual(TIER_NAMES, ["Bronze", "Silver", "Gold", "Diamond"]);
    const games = byKey("games_played");
    assert.equal(tierName(games, 1), "Bronze");
    assert.equal(tierName(games, 4), "Diamond");
    assert.equal(tierName(games, 0), "Bronze");
    assert.equal(tierName(games, 9), "Diamond");
    assert.equal(tierName(byKey("sharpshooter"), 9), "Gold", "a three-tier achievement tops out at Gold");
    assert.equal(tierName(byKey("anniversary"), 1), null);
  });

  test("hard is set by hand: true, or the first hard tier of a tiered one", () => {
    for (const a of ACHIEVEMENTS.filter((x) => "hard" in x)) {
      if (a.hard === true) continue;
      assert.ok(a.tiers, `${a.key}: a one-shot achievement is hard or not`);
      assert.ok(Number.isInteger(a.hard) && a.hard >= 1 && a.hard <= a.tiers.length, `${a.key}: ${a.hard}`);
    }
    assert.equal(isHard(byKey("fish_slayer"), 1), true);
    assert.equal(isHard(byKey("fish_slayer")), true, "a one-shot one needs no tier");
    assert.equal(isHard(byKey("scholars_mate"), 1), false);
    assert.equal(isHard(byKey("wins"), 3), false, "Gold Victorious is not");
    assert.equal(isHard(byKey("wins"), 4), true, "Diamond is");
    assert.equal(isHard(byKey("rating"), 3), true);
    assert.equal(isHard(byKey("snowball"), 2), false);
    assert.equal(isHard(byKey("snowball"), 3), true, "a seasonal challenge's top tier");
    assert.ok(ACHIEVEMENTS.filter((a) => a.season).every((a) => a.hard === a.tiers.length));
  });
});
