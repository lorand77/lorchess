"use strict";

// Shatranj on the game page, against LorFish: a pawn steps one square, a move
// and LorFish's reply; a pawn promotes to a ferz with no dialog to ask; a
// premove aims a ferz and an alfil only where they can go; and a bare king and
// a stalemate read as wins.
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

test("Shatranj against LorFish: its moves, promotion, premoves and endings", async (t) => {
  const { page } = await signedInPage(browser, srv.baseUrl, t);
  await page.goto(srv.baseUrl + "/lobby.html");
  await page.locator("#aiVariantSelect").selectOption("shatranj");
  await page.locator("#aiLevelSelect").selectOption("beginner");
  await page.locator("#aiColorSelect").selectOption("w");
  await page.locator("#aiPlayBtn").click();
  await page.waitForURL(/variant=shatranj/);
  await page.waitForFunction(() => gameStore.currentId() != null && !thinking);

  // The pawn on e2 is offered e3 only.
  await square(page, "e2").click();
  assert.equal(await square(page, "e3").locator(".hint").count(), 1);
  assert.equal(await square(page, "e4").locator(".hint").count(), 0, "no two-square step");
  await square(page, "e3").click();
  await page.waitForFunction(() => chess.history.length === 2 && !thinking, null, { timeout: 15000 });
  assert.equal(await page.evaluate(() => moveHistory[0]), "e3");

  // Premove shapes: a ferz a step diagonally, an alfil two.
  const reach = await page.evaluate(([d4, c1]) => {
    chess.loadFen("4k3/7p/8/8/3Q4/8/8/2B1K3 w - - 0 1");
    return { ferz: premoveTargets(d4).sort((a, b) => a - b), alfil: premoveTargets(c1).sort((a, b) => a - b) };
  }, [idx("d4"), idx("c1")]);
  assert.deepEqual(reach.ferz, ["c3", "e3", "c5", "e5"].map(idx).sort((a, b) => a - b));
  assert.deepEqual(reach.alfil, ["a3", "e3"].map(idx).sort((a, b) => a - b));

  // A pawn on the last rank becomes a ferz at once.
  await page.evaluate(() => { chess.loadFen("4k3/P6p/8/8/8/8/8/4K3 w - - 0 1"); render(); });
  await square(page, "a7").click();
  await square(page, "a8").click();
  assert.equal(await page.locator("#promo.show").count(), 0, "no dialog");
  assert.deepEqual(await page.evaluate((a8) => chess.squares[a8], idx("a8")), { t: "q", c: "w" });

  // Baring the king wins; so does a stalemate.
  await page.evaluate(() => {
    chess.loadFen("k7/8/8/8/8/8/r7/R3K3 w - - 0 1");
    chess.makeMove(chess.findMove(0, 8));
    render();
  });
  assert.match(await page.locator("#status").textContent(), /White wins: Black's king is bare/);
  await page.evaluate(() => {
    chess.loadFen("k7/p7/P7/2K5/8/8/8/1R6 w - - 0 1");
    chess.makeMove(chess.findMove(34, 35));
    render();
  });
  assert.match(await page.locator("#status").textContent(), /White wins by stalemate/);
});
