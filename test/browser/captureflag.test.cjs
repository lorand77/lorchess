"use strict";

// Capture the Flag on the game page, against LorFish: both kings drawn as
// flags, a flag that can't be picked up, a move and LorFish's reply, and a
// flag taken reading as the win.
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

test("the flags against LorFish: marked, immovable, and taking one wins", async (t) => {
  const { page } = await signedInPage(browser, srv.baseUrl, t);
  await page.goto(srv.baseUrl + "/lobby.html");
  await page.locator("#aiVariantSelect").selectOption("captureflag");
  await page.locator("#aiLevelSelect").selectOption("beginner");
  await page.locator("#aiColorSelect").selectOption("w");
  await page.locator("#aiPlayBtn").click();
  await page.waitForURL(/variant=captureflag/);
  await page.waitForFunction(() => gameStore.currentId() != null && !thinking);

  assert.equal(await page.locator(`#board img[src^="/assets/flag-"]`).count(), 2);
  assert.equal(await square(page, "e1").locator(`img[src="/assets/flag-w.svg"]`).count(), 1);
  await square(page, "e1").click();
  assert.equal(await page.locator("#board .hint").count(), 0, "the flag never moves");

  await square(page, "e2").click();
  await square(page, "e4").click();
  await page.waitForFunction(() => chess.history.length === 2 && !thinking, null, { timeout: 15000 });

  await page.evaluate(() => {
    chess.loadFen("7k/8/8/8/8/8/8/4K2R w - - 0 1");
    chess.makeMove(chess.findMove(7, 63));
    render();
  });
  assert.match(await page.locator("#status").textContent(), /White wins: flag captured/);
  assert.equal(await page.locator(`#board img[src^="/assets/flag-"]`).count(), 1, "one flag left");
});
