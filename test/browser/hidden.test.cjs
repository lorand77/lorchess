"use strict";

// Hidden Armies on the game page. Against LorFish: the game opens on the
// setup board (your three ranks outlined), two clicks swap two squares, a pawn
// can't go to the back rank, Ready starts the game, and LorFish's army shows
// as tokens, its quiet moves as "?". Between people: both set up, each sees
// the other's army as tokens, and the replay shows everything afterwards.
const { test, before, after } = require("node:test");
const assert = require("node:assert/strict");
const { startServer, openBrowser, signedInPage } = require("./helpers.cjs");
const matchmaking = require("../../src/game/matchmaking");

let srv, browser;
before(async () => { srv = await startServer(); browser = await openBrowser(); });
after(async () => {
  if (browser) await browser.close();
  if (srv) await srv.close();
});

const sqOf = (name) => (Number(name[1]) - 1) * 8 + name.charCodeAt(0) - 97;
const square = (page, name) => page.locator(`#board [data-sq="${sqOf(name)}"]`);

test("against LorFish: set up, then play against its tokens", async (t) => {
  const { page } = await signedInPage(browser, srv.baseUrl, t);
  await page.goto(srv.baseUrl + "/lobby.html");
  await page.locator("#aiVariantSelect").selectOption("hidden");
  await page.locator("#aiLevelSelect").selectOption("beginner");
  await page.locator("#aiColorSelect").selectOption("w");
  await page.locator("#aiPlayBtn").click();
  await page.waitForURL(/variant=hidden/);
  await page.locator("#setupPanel").waitFor();
  assert.equal(await page.locator("#board .setup-zone").count(), 24);
  assert.equal(await page.locator("#board img.piece").count(), 16, "your army, nothing of LorFish's");

  // A pawn to the back rank: refused, Ready off; swap back and it's fine.
  await square(page, "e2").click();
  await square(page, "e1").click();
  assert.match(await page.locator("#setupError").textContent(), /back rank/);
  assert.equal(await page.locator("#setupReadyBtn").isDisabled(), true);
  await square(page, "e1").click();
  await square(page, "e3").click();
  assert.equal(await page.locator("#setupError").textContent(), "");
  assert.equal(await square(page, "e3").locator("img.piece").count(), 1, "the pawn on e3");

  await page.locator("#setupReadyBtn").click();
  await page.waitForFunction(() => !setupMode && gameStore.currentId() != null);
  assert.equal(await page.locator("#setupPanel").isVisible(), false);
  assert.equal(await page.locator('#board img[src*="token-b"]').count(), 16, "LorFish's army as tokens");

  await square(page, "d2").click();
  await square(page, "d4").click();
  await page.waitForFunction(() => chess.history.length === 2 && !thinking, null, { timeout: 15000 });
  const last = await page.evaluate(() => ({ captured: !!chess.history[1].captured }));
  if (!last.captured) assert.match(await page.locator("#history").textContent(), /1\. d4 \?/);
  assert.ok(await page.locator('#board img[src*="token-b"]').count() >= 15);
  assert.equal((await page.locator("#history").textContent()).includes("[FEN"), false, "the start would show LorFish's army");
});

test("between people: set up in secret, then see the other army as tokens", async (t) => {
  const white = await signedInPage(browser, srv.baseUrl, t);
  const black = await signedInPage(browser, srv.baseUrl, t);
  const gameId = matchmaking.startMatch(srv.io,
    { userId: white.user.user.id, username: white.user.user.username },
    { userId: black.user.user.id, username: black.user.user.username },
    { variant: "hidden", initialMs: 300000, incrementMs: 0 });
  for (const p of [white.page, black.page]) {
    await p.goto(srv.baseUrl + "/game.html?id=" + gameId);
    await p.locator("#setupPanel").waitFor();
  }
  assert.match(await white.page.locator("#setupClock").textContent(), /left/);
  await white.page.locator("#setupRandomBtn").click();
  await white.page.locator("#setupReadyBtn").click();
  await black.page.waitForFunction(() => setupMode && setupMode.ready.w);
  assert.match(await black.page.locator("#setupText").textContent(), /opponent is ready/);
  await black.page.locator("#setupReadyBtn").click();
  for (const p of [white.page, black.page]) await p.waitForFunction(() => !setupMode && chess.hiddenSeen);
  assert.equal(await white.page.locator('#board img[src*="token-b"]').count(), 16);
  assert.equal(await black.page.locator('#board img[src*="token-w"]').count(), 16);

  // White moves a piece; Black sees a token move, and no SAN.
  const m = await white.page.evaluate(() => { const x = chess.legalMoves().find((mv) => !mv.capture); return { from: x.from, to: x.to }; });
  await white.page.locator(`#board [data-sq="${m.from}"]`).click();
  await white.page.locator(`#board [data-sq="${m.to}"]`).click();
  await black.page.waitForFunction(() => moveHistory.length === 1);
  assert.equal(await black.page.evaluate(() => moveHistory[0]), null);
  assert.equal(await black.page.locator(`#board [data-sq="${m.to}"] img[src*="token-w"]`).count(), 1);

  // Over: the replay shows both armies.
  black.page.once("dialog", (d) => d.accept());
  await black.page.locator("#resignBtn").click();
  await white.page.waitForFunction(() => !!pvpResult);
  await white.page.goto(srv.baseUrl + "/replay.html?id=" + gameId);
  await white.page.locator("#board img").first().waitFor();
  assert.equal(await white.page.locator('#board img[src*="token"]').count(), 0);
});
