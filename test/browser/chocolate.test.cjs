"use strict";

// Chocolate Chess on the game page, against LorFish: a piece's timer shows
// once it is low, what stood still melts on its owner's eighth move, a
// puddle is drawn with its time, and no hint offers a move onto one.
const { test, before, after } = require("node:test");
const assert = require("node:assert/strict");
const { startServer, openBrowser, signedInPage } = require("./helpers.cjs");

let srv, browser;
before(async () => { srv = await startServer(); browser = await openBrowser(); });
after(async () => {
  if (browser) await browser.close();
  if (srv) await srv.close();
});

const at = (page, sq) => page.locator(`#board [data-sq="${sq}"]`);

test("timers, melting and puddles drawn as the engine has them", async (t) => {
  const { page } = await signedInPage(browser, srv.baseUrl, t);
  await page.goto(srv.baseUrl + "/lobby.html");
  await page.locator("#aiVariantSelect").selectOption("chocolate");
  await page.locator("#aiLevelSelect").selectOption("beginner");
  await page.locator("#aiPlayBtn").click();
  await page.waitForURL(/variant=chocolate/);
  await page.waitForFunction(() => gameStore.currentId() != null && !thinking);

  // White moves only its g1 knight (wherever it has got to), so the rest of
  // the first rank stands still. Should LorFish take it, any piece will do.
  let knight = 6;
  const shown = () => page.evaluate(() => {
    const list = chess.meltList();
    const low = list.pieces.filter((p) => p.left <= ChocolateMarks.SHOW_AT).length;
    return {
      low,
      lowDrawn: document.querySelectorAll("#board .square.melting .melt-left").length,
      puddles: list.puddles.length,
      puddlesDrawn: list.puddles.filter((x) => {
        const n = document.querySelector(`#board [data-sq="${x.sq}"] .puddle-left`);
        return n && n.textContent === String(x.left);
      }).length,
      blobs: document.querySelectorAll("#board .puddle-blob").length,
      melted: list.melted.length,
      dripping: document.querySelectorAll("#board .just-melted").length,
    };
  });
  for (let i = 1; i <= 8; i++) {
    const m = await page.evaluate((from) => {
      const moves = chess.legalMoves();
      const pick = moves.find((x) => x.from === from && !x.promo) || moves.find((x) => !x.promo);
      return { from: pick.from, to: pick.to };
    }, knight);
    knight = m.to;
    await at(page, m.from).click();
    await at(page, m.to).click();
    await page.waitForFunction((n) => chess.history.length === n && !thinking, 2 * i, { timeout: 20000 });
    const s = await shown();
    assert.equal(s.lowDrawn, s.low, `move ${i}: a badge on every low timer`);
    assert.equal(s.puddlesDrawn, s.puddles, `move ${i}: every puddle drawn with its time`);
    assert.equal(s.blobs, s.puddles, `move ${i}: and nothing else drawn as one`);
    if (i === 5) assert.ok(s.low >= 6, `the first rank is down to 3 moves: ${s.low}`);
  }
  // White's eighth move melted the first rank: the b1 knight and the
  // bishops are puddles (unless taken first); the queen is a rook.
  const after = await page.evaluate(() => chess.history[14].melted.map((x) => x.sq));
  assert.ok(after.length >= 5, `White's eighth move melted ${after.length} pieces`);
  assert.ok(await at(page, 1).locator(".puddle-blob").count() + await at(page, 2).locator(".puddle-blob").count() >= 1,
    "a puddle on the first rank");

  // No hint onto a puddle: the king on e1 may not step onto f1.
  await at(page, 4).click();
  const f1 = await page.evaluate(() => chess.puddleAt(5) != null);
  if (f1) assert.equal(await at(page, 5).locator(".hint").count(), 0);
});
