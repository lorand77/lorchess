"use strict";

// How rare a hidden achievement is, on the Achievements tab: on your own
// profile a "???" card says its share of players but never that it is hard;
// on someone else's no hidden card says it, or the shares of the ones they
// lack would tell which one they have.
const { test, before, after } = require("node:test");
const assert = require("node:assert/strict");
const { startServer, openBrowser, signedInPage, registerUser } = require("./helpers.cjs");
const achievements = require("../../src/achievements/service");

let srv, browser;
before(async () => { srv = await startServer(); browser = await openBrowser(); });
after(async () => {
  if (browser) await browser.close();
  if (srv) await srv.close();
});

const hidden = (page) => page.locator("section.panel", { hasText: "These reveal themselves" }).locator(".ach-card");

test("a hidden achievement's share: on your own profile only, and never its colour", async (t) => {
  const { page, user } = await signedInPage(browser, srv.baseUrl, t);
  const other = await registerUser(srv.baseUrl, "other");
  for (const u of [user, other]) achievements.award(u.user.id, "games_played", 1);
  achievements.award(other.user.id, "mate_castle", 1); // a hard one

  await page.goto(srv.baseUrl + "/profile.html#achievements");
  await hidden(page).first().waitFor();
  const n = await hidden(page).count();
  assert.equal(await hidden(page).locator(".ach-name", { hasText: "???" }).count(), n);
  const shares = await hidden(page).locator(".ach-share").allTextContents();
  assert.equal(shares.length, n, "every one says how rare it is");
  assert.equal(shares.filter((s) => s === "50% of players").length, 1);
  assert.equal(shares.filter((s) => s === "No player yet").length, n - 1);
  assert.equal(await hidden(page).locator(".ach-hard-tag").count(), 0);
  assert.equal(await page.locator(".ach-card.hard .ach-name", { hasText: "???" }).count(), 0);

  await page.goto(`${srv.baseUrl}/profile.html?id=${other.user.id}#achievements`);
  await hidden(page).locator(".ach-name", { hasText: "Hidden achievement (earned)" }).waitFor();
  assert.equal(await hidden(page).locator(".ach-share").count(), 0);
  assert.equal(await hidden(page).locator(".ach-hard-tag").count(), 0);
});
