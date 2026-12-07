"use strict";

// Flair on the page: on your own Achievements tab an earned achievement
// offers "Use as flair"; worn, its icon follows your name in the user bar,
// the profile heading and the leaderboard, and its title says what it is.
const { test, before, after } = require("node:test");
const assert = require("node:assert/strict");
const { startServer, openBrowser, signedInPage } = require("./helpers.cjs");
const achievements = require("../../src/achievements/service");
const { BY_KEY } = require("../../src/shared/achievements");

let srv, browser;
before(async () => { srv = await startServer(); browser = await openBrowser(); });
after(async () => { if (browser) await browser.close(); if (srv) await srv.close(); });

test("wear an earned achievement's icon, and take it off", async (t) => {
  const { page, user } = await signedInPage(browser, srv.baseUrl, t);
  achievements.award(user.user.id, "wins", 1);
  await page.goto(srv.baseUrl + "/profile.html#achievements");
  const buttons = page.locator(".flair-btn");
  await buttons.first().waitFor();
  assert.equal(await buttons.count(), 1, "one earned, one button");
  await buttons.first().click();
  const bar = page.locator("#userbar .flair-icon");
  await bar.waitFor();
  assert.equal(await bar.textContent(), BY_KEY.wins.icon);
  assert.match(await bar.getAttribute("title"), new RegExp(BY_KEY.wins.name));
  assert.equal(await page.locator("#profileName .flair-icon").textContent(), BY_KEY.wins.icon);
  assert.match(await buttons.first().textContent(), /Your flair/);
  assert.equal(await page.locator(".ach-card.worn").count(), 1);

  await page.goto(srv.baseUrl + "/leaderboard.html");
  const mine = page.locator(".lb-table tr.me .flair-icon");
  await mine.waitFor();
  assert.equal(await mine.textContent(), BY_KEY.wins.icon);

  await page.goto(srv.baseUrl + "/profile.html#achievements");
  await page.locator(".flair-btn", { hasText: "take off" }).click();
  await page.locator(".flair-btn", { hasText: "Use as flair" }).waitFor();
  assert.equal(await page.locator("#userbar .flair-icon").count(), 0);
});
