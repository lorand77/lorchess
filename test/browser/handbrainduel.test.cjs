"use strict";

// Hand and Brain Duel on the game page, against LorFish: a move waits for
// the type it names, offered from the types LorFish can move; a click on the
// board takes the move back; LorFish moves the type named and names one for
// the player, which the badge shows and which alone can be picked up.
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

test("against LorFish: name its piece, and move the one it names for you", async (t) => {
  const { page } = await signedInPage(browser, srv.baseUrl, t);
  await page.goto(srv.baseUrl + "/lobby.html");
  await page.locator("#aiVariantSelect").selectOption("handbrainduel");
  await page.locator("#aiLevelSelect").selectOption("beginner");
  await page.locator("#aiColorSelect").selectOption("w");
  await page.locator("#aiPlayBtn").click();
  await page.waitForURL(/variant=handbrainduel/);
  await page.waitForFunction(() => gameStore.currentId() != null && !thinking);
  assert.equal(await page.locator("#brainPicker").isVisible(), false, "White's first move is free");

  // e4, shown and waiting for a name; a click on the board takes it back.
  await square(page, "e2").click();
  await square(page, "e4").click();
  await page.locator("#brainPicker").waitFor();
  assert.match(await page.locator("#brainPickerTitle").textContent(), /your opponent must move/);
  assert.match(await page.locator("#turn").textContent(), /name the piece/);
  const offered = await page.locator("#brainPieces button:not([disabled])").evaluateAll((bs) => bs.map((b) => b.dataset.type));
  assert.deepEqual(offered, ["p", "n"]);
  assert.equal(await page.evaluate(() => chess.history.length), 0, "nothing played yet");
  await square(page, "a3").click();
  assert.equal(await page.locator("#brainPicker").isVisible(), false);
  assert.equal(await square(page, "e2").locator("img.piece").count(), 1, "the pawn is back");

  await square(page, "e2").click();
  await square(page, "e4").click();
  await page.locator('#brainPieces button[data-type="n"]').click();
  await page.waitForFunction(() => chess.history.length === 2 && !thinking, null, { timeout: 15000 });
  const reply = await page.evaluate(() => ({ san: moveHistory[1], named: chess.dealt }));
  assert.match(reply.san, /^N/, "LorFish moved a knight");
  assert.ok(reply.named, "and named a type for us");
  assert.match(await page.locator("#dealText").textContent(), /You must move .*your opponent's choice/);
  // A piece of another type can't be picked up.
  const other = reply.named === "p" ? "g1" : "d2";
  await square(page, other).click();
  assert.equal(await page.locator("#board .hint").count(), 0);
});
