"use strict";

// Rifle Chess on the game page, against LorFish: a capture is a shot, drawn
// as a line, and the shooter stays on its square; a pawn that shoots onto the
// last rank asks for no promotion and stays a pawn.
const { test, before, after } = require("node:test");
const assert = require("node:assert/strict");
const { startServer, openBrowser, signedInPage } = require("./helpers.cjs");

let srv, browser;
before(async () => { srv = await startServer(); browser = await openBrowser(); });
after(async () => {
  if (browser) await browser.close();
  if (srv) await srv.close();
});

const idx = (name) => (Number(name[1]) - 1) * 8 + name.charCodeAt(0) - 97;
const square = (page, name) => page.locator(`#board [data-sq="${idx(name)}"]`);

test("Rifle Chess against LorFish: a shot, and a pawn that shoots onto the last rank", async (t) => {
  const { page } = await signedInPage(browser, srv.baseUrl, t);
  await page.goto(srv.baseUrl + "/lobby.html");
  await page.locator("#aiVariantSelect").selectOption("rifle");
  await page.locator("#aiLevelSelect").selectOption("beginner");
  await page.locator("#aiColorSelect").selectOption("w");
  await page.locator("#aiPlayBtn").click();
  await page.waitForURL(/variant=rifle/);
  await page.waitForFunction(() => gameStore.currentId() != null && !thinking);

  // A bishop shoots the rook on e5 and stays on b2; the line shows the shot.
  await page.evaluate(() => { chess.loadFen("4k3/7p/8/4r3/8/8/1B6/4K3 w - - 0 1"); render(); });
  await square(page, "b2").click();
  await square(page, "e5").click();
  assert.equal(await page.locator("#board .shot-line").count(), 1, "the shot drawn");
  assert.deepEqual(await page.evaluate((b2) => chess.squares[b2], idx("b2")), { t: "b", c: "w" });
  assert.equal(await page.evaluate((e5) => chess.squares[e5], idx("e5")), null);
  assert.equal(await page.evaluate(() => moveHistory[moveHistory.length - 1]), "Bxe5");
  await page.waitForFunction(() => !thinking, null, { timeout: 15000 });

  // A pawn on e7 shoots the rook on d8: no dialog, and it is still a pawn on e7.
  await page.evaluate(() => { chess.loadFen("3rk3/4P2p/8/8/8/8/8/4K3 w - - 0 1"); render(); });
  await square(page, "e7").click();
  await square(page, "d8").click();
  assert.equal(await page.locator("#promo.show").count(), 0, "no promotion to choose");
  assert.deepEqual(await page.evaluate((e7) => chess.squares[e7], idx("e7")), { t: "p", c: "w" });
  assert.equal(await page.evaluate((d8) => chess.squares[d8], idx("d8")), null);
});
