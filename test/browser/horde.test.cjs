"use strict";

// Horde on the game page, against LorFish: the horde of 36 white pawns, no
// white king, a move and LorFish's reply; and from a position near the end,
// Black taking the last white piece reads as Black's win.
const { test, before, after } = require("node:test");
const assert = require("node:assert/strict");
const { startServer, openBrowser, signedInPage } = require("./helpers.cjs");

let srv, browser;
before(async () => { srv = await startServer(); browser = await openBrowser(); });
after(async () => {
  if (browser) await browser.close();
  if (srv) await srv.close();
});

const square = (page, name) => page.locator(`#board [data-sq="${(Number(name[1]) - 1) * 8 + name.charCodeAt(0) - 97}"]`);

test("the horde against LorFish: a move, its reply, and the end when the horde is taken", async (t) => {
  const { page } = await signedInPage(browser, srv.baseUrl, t);
  await page.goto(srv.baseUrl + "/lobby.html");
  await page.locator("#aiVariantSelect").selectOption("horde");
  await page.locator("#aiLevelSelect").selectOption("beginner");
  await page.locator("#aiColorSelect").selectOption("w");
  await page.locator("#aiPlayBtn").click();
  await page.waitForURL(/variant=horde/);
  await page.waitForFunction(() => gameStore.currentId() != null && !thinking);

  assert.equal(await page.evaluate(() => chess.squares.filter((p) => p && p.c === "w").length), 36, "the whole horde");
  assert.equal(await page.evaluate(() => chess.findKing("w")), -1, "and no white king");
  await square(page, "f5").click();
  await square(page, "f6").click();
  await page.waitForFunction(() => chess.history.length === 2 && !thinking, null, { timeout: 15000 });
  assert.equal(await page.evaluate(() => moveHistory[0]), "f6");

  // The last white piece taken: the page reads it as Black's win.
  await page.evaluate(() => {
    chess.loadFen("k7/8/8/8/8/8/8/r6P b - - 0 1");
    chess.makeMove(chess.findMove(0, 7));
    render();
  });
  assert.match(await page.locator("#status").textContent(), /Black wins: the horde is captured/);
});
