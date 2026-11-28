"use strict";

// Racing Kings on the game page, against LorFish: the eighth rank marked as
// the goal, no pawns, a king move and LorFish's reply; and a king reaching
// the goal reads as a win of the race.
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

test("the race against LorFish: the goal marked, a move, its reply, and the win", async (t) => {
  const { page } = await signedInPage(browser, srv.baseUrl, t);
  await page.goto(srv.baseUrl + "/lobby.html");
  await page.locator("#aiVariantSelect").selectOption("racingkings");
  await page.locator("#aiLevelSelect").selectOption("beginner");
  await page.locator("#aiColorSelect").selectOption("w");
  await page.locator("#aiPlayBtn").click();
  await page.waitForURL(/variant=racingkings/);
  await page.waitForFunction(() => gameStore.currentId() != null && !thinking);

  assert.equal(await page.locator("#board .square.hill").count(), 8, "the eighth rank");
  assert.equal(await square(page, "a8").evaluate((el) => el.classList.contains("hill")), true);
  assert.equal(await page.evaluate(() => chess.squares.filter((p) => p && p.t === "p").length), 0);

  await square(page, "h2").click();
  await square(page, "h3").click();
  await page.waitForFunction(() => chess.history.length === 2 && !thinking, null, { timeout: 15000 });
  assert.equal(await page.evaluate(() => moveHistory[0]), "Kh3");

  // White's king on the goal, Black's too far to follow: White has won.
  await page.evaluate(() => {
    chess.loadFen("8/1K6/8/8/8/8/6k1/8 w - - 0 1");
    chess.makeMove(chess.findMove(49, 57));
    render();
  });
  assert.match(await page.locator("#status").textContent(), /White wins the race/);
});
