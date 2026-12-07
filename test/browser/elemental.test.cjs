"use strict";

// Elemental Chess on the game page, against LorFish: the draft (pick three of
// five, Ready only with three), then the ability bar: Shield picked, its
// targets marked, aimed at a pawn, and the move after it played as one turn.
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
// Polls the page until `fn` (run there) is true.
async function until(page, fn, timeout = 15000) {
  const end = Date.now() + timeout;
  while (Date.now() < end) {
    if (await page.evaluate(fn)) return;
    await new Promise((r) => setTimeout(r, 100));
  }
  throw new Error("timed out waiting for " + fn);
}

test("draft three abilities, then Shield a pawn and move", async (t) => {
  const { page } = await signedInPage(browser, srv.baseUrl, t);
  await page.goto(srv.baseUrl + "/lobby.html");
  await page.locator("#aiVariantSelect").selectOption("elemental");
  await page.locator("#aiLevelSelect").selectOption("beginner");
  await page.locator("#aiColorSelect").selectOption("w");
  await page.locator("#aiPlayBtn").click();
  await page.waitForURL(/variant=elemental/);
  const draft = page.locator("#setupPalette button[data-ability]");
  await draft.first().waitFor();
  assert.equal(await draft.count(), 5);
  assert.deepEqual(await page.locator("#setupPalette button.on").evaluateAll((bs) => bs.map((b) => b.dataset.ability)), ["h", "w", "i"]);
  await page.locator('#setupPalette button[data-ability="w"]').click();
  assert.match(await page.locator("#setupBudget").textContent(), /Picked 2 of 3/);
  assert.equal(await page.locator("#setupReadyBtn").isDisabled(), true);
  await page.locator('#setupPalette button[data-ability="s"]').click();
  await page.locator("#setupReadyBtn").click();

  const bar = page.locator("#elementBar");
  await bar.waitFor();
  await until(page, () => gameStore.currentId() != null);
  assert.match(await bar.locator(".element-row").last().textContent(), /You⚡ 1\/6.*Shield.*Stone.*Ice/);
  await square(page, "e2").click();
  await square(page, "e4").click();
  await until(page, () => chess.history.length === 2 && !thinking);

  // 2 energy: Shield (2) is on, Stone (3) is not.
  const mine = bar.locator(".element-row").last();
  assert.equal(await mine.locator('button[data-ability="s"]').isDisabled(), true);
  await mine.locator('button[data-ability="h"]').click();
  assert.ok(await page.locator("#board .hint.target").count() >= 15, "your pieces but the king");
  await square(page, "e4").click();
  assert.match(await page.locator("#turn").textContent(), /Shield on e4 — now make your move/);
  assert.equal(await square(page, "e4").evaluate((el) => el.classList.contains("shielded")), true);
  await square(page, "g1").click();
  await square(page, "f3").click();
  await until(page, () => chess.history.length >= 3);
  assert.match(await page.locator("#history").textContent(), /2\. 🛡e4 Nf3/);
  assert.equal(await page.evaluate(() => chess.energy.w), 0);
  await until(page, () => chess.history.length === 4 && !thinking);
});
