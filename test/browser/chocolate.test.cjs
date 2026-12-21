"use strict";

// Chocolate Chess on the game page, against LorFish: the pieces never moved
// glint as wrapped, a moved piece's timer shows once it is low, it melts away
// on its owner's eighth move after its last, a puddle is drawn with its time,
// and no hint offers a move onto one.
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

test("wrapped pieces, timers, melting and puddles drawn as the engine has them", async (t) => {
  const { page } = await signedInPage(browser, srv.baseUrl, t);
  await page.goto(srv.baseUrl + "/lobby.html");
  await page.locator("#aiVariantSelect").selectOption("chocolate");
  await page.locator("#aiLevelSelect").selectOption("beginner");
  await page.locator("#aiPlayBtn").click();
  await page.waitForURL(/variant=chocolate/);
  await page.waitForFunction(() => gameStore.currentId() != null && !thinking);

  const shown = () => page.evaluate(() => {
    const list = chess.meltList();
    const low = list.pieces.filter((p) => p.left <= ChocolateMarks.SHOW_AT).length;
    const wrappedDrawn = [...document.querySelectorAll("#board .square.wrapped")].map((d) => Number(d.dataset.sq));
    return {
      low,
      lowDrawn: document.querySelectorAll("#board .square.melting .melt-left").length,
      wrapped: list.wrapped.slice().sort((a, b) => a - b),
      wrappedDrawn: wrappedDrawn.sort((a, b) => a - b),
      puddles: list.puddles.length,
      puddlesDrawn: list.puddles.filter((x) => {
        const n = document.querySelector(`#board [data-sq="${x.sq}"] .puddle-left`);
        return n && n.textContent === String(x.left);
      }).length,
      blobs: document.querySelectorAll("#board .puddle-blob").length,
    };
  });
  const s0 = await shown();
  assert.equal(s0.wrapped.length, 30, "every piece but the kings starts wrapped");
  assert.deepEqual(s0.wrappedDrawn, s0.wrapped);

  // White's first move is with its g1 knight, which then stands; after that
  // White moves only its b1 knight (wherever it has got to). Should LorFish
  // take either, any other piece will do.
  let still = null, hopper = 1, meltDue = false;
  for (let i = 1; i <= 9; i++) {
    const m = await page.evaluate(([first, hopper, still]) => {
      const moves = chess.legalMoves().filter((x) => !x.promo);
      const pick = first ? moves.find((x) => x.from === 6)
        : moves.find((x) => x.from === hopper) || moves.find((x) => x.from !== still);
      return { from: pick.from, to: pick.to };
    }, [i === 1, hopper, still]);
    if (i === 1) still = m.to;
    else hopper = m.to;
    if (i === 9) {
      meltDue = await page.evaluate((sq) => chess.melt[sq] === 1, still);
    }
    await at(page, m.from).click();
    await at(page, m.to).click();
    await page.waitForFunction((n) => chess.history.length === n && !thinking, 2 * i, { timeout: 20000 });
    const s = await shown();
    assert.equal(s.lowDrawn, s.low, `move ${i}: a badge on every low timer`);
    assert.deepEqual(s.wrappedDrawn, s.wrapped, `move ${i}: the glint on every wrapped piece, and on no other`);
    assert.equal(s.puddlesDrawn, s.puddles, `move ${i}: every puddle drawn with its time`);
    assert.equal(s.blobs, s.puddles, `move ${i}: and nothing else drawn as one`);
    if (i === 1) {
      assert.equal(await at(page, still).evaluate((d) => d.classList.contains("wrapped")), false, "the knight that moved is unwrapped");
    }
    if (i === 6 && await page.evaluate((sq) => chess.melt[sq] === 3, still)) {
      assert.equal(await at(page, still).locator(".melt-left").textContent(), "3", "its timer shows once low");
    }
  }
  // White's ninth move was the eighth since the g1 knight's: it melted away.
  if (meltDue) {
    const melted = await page.evaluate(() => chess.history[16].melted.map((x) => x.sq));
    assert.ok(melted.includes(still), `the knight on ${still} melted`);
    assert.equal(await at(page, still).locator(".puddle-blob").count(), 1, "a puddle where it stood");

    // No hint onto the puddle, for a piece that could otherwise go there.
    const from = await page.evaluate((p) => {
      chess.ignorePuddles = true;
      try {
        const m = chess.legalMoves().find((x) => x.to === p);
        return m ? m.from : null;
      } finally { chess.ignorePuddles = false; }
    }, still);
    if (from != null) {
      await at(page, from).click();
      assert.equal(await at(page, still).locator(".hint").count(), 0);
    }
  } else {
    t.diagnostic("LorFish took the standing knight before it could melt");
  }
});
