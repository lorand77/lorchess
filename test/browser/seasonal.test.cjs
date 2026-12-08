"use strict";

// Seasonal challenges on the page: the lobby's banner names the season on
// and how many of its challenges are left; the Achievements tab lists only
// the challenges on now (some season always is), each with its season.
const { test, before, after } = require("node:test");
const assert = require("node:assert/strict");
const { startServer, openBrowser, signedInPage } = require("./helpers.cjs");
const { activeSeasonal, SEASONS } = require("../../src/shared/achievements");

let srv, browser;
before(async () => { srv = await startServer(); browser = await openBrowser(); });
after(async () => { if (browser) await browser.close(); if (srv) await srv.close(); });

test("the banner and the tab show what is on now", async (t) => {
  const { page } = await signedInPage(browser, srv.baseUrl, t);
  const on = activeSeasonal(new Date().toISOString().slice(0, 10));
  await page.goto(srv.baseUrl + "/lobby.html");
  const banner = page.locator("#seasonBanner");
  await banner.waitFor();
  assert.match(await banner.textContent(), new RegExp(`challenges: ${on.length} of ${on.length} left`));
  assert.equal(await banner.getAttribute("href"), "/profile.html#achievements");

  await page.goto(srv.baseUrl + "/profile.html#achievements");
  const cards = page.locator(".panel", { hasText: "Seasonal" }).locator(".ach-card");
  await cards.first().waitFor();
  assert.equal(await cards.count(), on.length, "only those on now");
  assert.match(await cards.first().locator(".ach-season").textContent(), new RegExp(`${SEASONS[on[0].season].label} · until`));
});
