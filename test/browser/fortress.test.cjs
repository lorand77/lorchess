"use strict";

// Hidden Fortress on the game page, against LorFish: the setup board with
// the palette (buy, place, remove) and the running cost; Ready starts the
// game with your mines and your flag drawn as pieces, LorFish's army as
// tokens.
const { test, before, after } = require("node:test");
const assert = require("node:assert/strict");
const { startServer, openBrowser, signedInPage } = require("./helpers.cjs");

let srv, browser;
before(async () => { srv = await startServer(); browser = await openBrowser(); });
after(async () => {
  if (browser) await browser.close();
  if (srv) await srv.close();
});

const sqOf = (name) => (Number(name[1]) - 1) * 8 + name.charCodeAt(0) - 97;
const square = (page, name) => page.locator(`#board [data-sq="${sqOf(name)}"]`);
const budget = (page) => page.locator("#setupBudget").textContent();

test("buy and place an army, the flag and mines, then play against tokens", async (t) => {
  const { page } = await signedInPage(browser, srv.baseUrl, t);
  await page.goto(srv.baseUrl + "/lobby.html");
  await page.locator("#aiVariantSelect").selectOption("fortress");
  await page.locator("#aiLevelSelect").selectOption("beginner");
  await page.locator("#aiColorSelect").selectOption("w");
  await page.locator("#aiPlayBtn").click();
  await page.waitForURL(/variant=fortress/);
  await page.locator("#setupPalette").waitFor();
  assert.match(await budget(page), /39 of 39 points · flag ✓ · mines 2 of 2/);
  assert.equal(await page.locator("#board img.mine-piece").count(), 2);
  assert.equal(await square(page, "e1").locator(`img[src="/assets/flag-w.svg"]`).count(), 1, "the flag");

  // Swap a rook (5) for a knight (3).
  await page.locator('#setupPalette button[data-tool="."]').click();
  await square(page, "a1").click();
  assert.match(await budget(page), /34 of 39/);
  await page.locator('#setupPalette button[data-tool="n"]').click();
  await square(page, "a1").click();
  assert.match(await budget(page), /37 of 39/);
  // A queen more is over the budget: Ready is off until it goes.
  await page.locator('#setupPalette button[data-tool="q"]').click();
  await square(page, "d3").click();
  assert.match(await page.locator("#setupError").textContent(), /more than 39/);
  assert.equal(await page.locator("#setupReadyBtn").isDisabled(), true);
  await page.locator('#setupPalette button[data-tool="."]').click();
  await square(page, "d3").click();
  assert.equal(await page.locator("#setupReadyBtn").isDisabled(), false);

  await page.locator("#setupReadyBtn").click();
  await page.waitForFunction(() => !setupMode && gameStore.currentId() != null);
  assert.equal(await page.locator("#board img.mine-piece").count(), 2, "your mines, still marked");
  assert.equal(await square(page, "e1").locator(`img[src="/assets/flag-w.svg"]`).count(), 1);
  assert.ok(await page.locator('#board img[src*="token-b"]').count() >= 8, "LorFish's army as tokens");
  assert.equal(await page.evaluate(() => chess.legalMoves().some((m) => m.from === 4)), false, "the flag never moves");

  await square(page, "d2").click();
  await square(page, "d4").click();
  await page.waitForFunction(() => chess.history.length === 2 && !thinking, null, { timeout: 15000 });
});
