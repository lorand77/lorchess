"use strict";

// Hidden Fortress on the game page, against LorFish: the setup board with
// the palette (buy, place, remove) and the running cost; Ready starts the
// game with your mines and your flag drawn as pieces, LorFish's army as
// tokens.
const { test, before, after } = require("node:test");
const assert = require("node:assert/strict");
const { startServer, openBrowser, signedInPage, registerUser, connectSocket, quickMatch, emitAck } = require("./helpers.cjs");

let srv, browser;
before(async () => { srv = await startServer(); browser = await openBrowser(); });
after(async () => {
  if (browser) await browser.close();
  if (srv) await srv.close();
});

const sqOf = (name) => (Number(name[1]) - 1) * 8 + name.charCodeAt(0) - 97;
const square = (page, name) => page.locator(`#board [data-sq="${sqOf(name)}"]`);
const budget = (page) => page.locator("#setupBudget").textContent();

test("buy and place an army, the flag and mines, then play against tokens", async (t) => {
  const { page } = await signedInPage(browser, srv.baseUrl, t);
  await page.goto(srv.baseUrl + "/lobby.html");
  await page.locator("#aiVariantSelect").selectOption("fortress");
  await page.locator("#aiLevelSelect").selectOption("beginner");
  await page.locator("#aiColorSelect").selectOption("w");
  await page.locator("#aiPlayBtn").click();
  await page.waitForURL(/variant=fortress/);
  await page.locator("#setupPalette").waitFor();
  assert.match(await budget(page), /39 of 39 points · flag ✓ · mines 2 of 2/);
  assert.equal(await page.locator(`#board img[src="/assets/mine.svg"]`).count(), 2);
  assert.equal(await square(page, "e1").locator(`img[src="/assets/flag-w.svg"]`).count(), 1, "the flag");

  // Swap a rook (5) for a knight (3).
  await page.locator('#setupPalette button[data-tool="."]').click();
  await square(page, "a1").click();
  assert.match(await budget(page), /34 of 39/);
  await page.locator('#setupPalette button[data-tool="n"]').click();
  await square(page, "a1").click();
  assert.match(await budget(page), /37 of 39/);
  // A queen more is over the budget: Ready is off until it goes.
  await page.locator('#setupPalette button[data-tool="q"]').click();
  await square(page, "d3").click();
  assert.match(await page.locator("#setupError").textContent(), /more than 39/);
  assert.equal(await page.locator("#setupReadyBtn").isDisabled(), true);
  await page.locator('#setupPalette button[data-tool="."]').click();
  await square(page, "d3").click();
  assert.equal(await page.locator("#setupReadyBtn").isDisabled(), false);

  await page.locator("#setupReadyBtn").click();
  await page.waitForFunction(() => !setupMode && gameStore.currentId() != null);
  assert.equal(await page.locator(`#board img[src="/assets/mine.svg"]`).count(), 2, "your mines, still marked");
  assert.equal(await square(page, "e1").locator(`img[src="/assets/flag-w.svg"]`).count(), 1);
  assert.ok(await page.locator('#board img[src*="token-b"]').count() >= 8, "LorFish's army as tokens");
  assert.equal(await page.evaluate(() => chess.legalMoves().some((m) => m.from === 4)), false, "the flag never moves");

  await square(page, "d2").click();
  await square(page, "d4").click();
  await page.waitForFunction(() => chess.history.length === 2 && !thinking, null, { timeout: 15000 });
});

// The replay of a finished game shows both sides' mines at each move (they
// are pieces, as on the board), and a
// 💥 where one went off.
test("the replay shows both sides' mines, and the blast", async (t) => {
  const a = await registerUser(srv.baseUrl, "fa");
  const b = await registerUser(srv.baseUrl, "fb");
  const sa = await connectSocket(srv.baseUrl, a.c.cookie());
  const sb = await connectSocket(srv.baseUrl, b.c.cookie());
  const { gameId, white, black } = await quickMatch(sa, sb, { tc: "10+0", variant: "fortress" });
  await emitAck(white, "game:join", { gameId });
  await emitAck(black, "game:join", { gameId });
  // White's knight on g3 takes Black's mine on f6; mines c6, f6 and b3, h3.
  await emitAck(white, "setup:submit", { gameId, setup: "r.bqkb.rppppppppn*....n*" });
  const done = new Promise((r) => black.once("setup:done", r));
  await emitAck(black, "setup:submit", { gameId, setup: "rnbqkbnrpppppppp..*..*.." });
  await done;
  const move = (s, from, to) => emitAck(s, "move:make", { gameId, from: sqOf(from), to: sqOf(to) });
  assert.deepEqual(await move(white, "g3", "h5"), { ok: true });
  assert.deepEqual(await move(black, "a7", "a6"), { ok: true });
  assert.deepEqual(await move(white, "h5", "f6"), { ok: true });   // up it goes
  const over = new Promise((r) => white.once("game:over", r));
  black.emit("game:resign", { gameId });
  await over;
  sa.close();
  sb.close();

  const { page } = await signedInPage(browser, srv.baseUrl, t);
  await page.goto(srv.baseUrl + "/replay.html?id=" + gameId);
  await page.locator("#board .square").first().waitFor();
  await page.keyboard.press("Home");
  const at = (name) => square(page, name).locator(`img[src="/assets/mine.svg"]`);
  for (const name of ["b3", "h3", "c6", "f6"]) assert.equal(await at(name).count(), 1, `a mine on ${name}`);
  assert.equal(await at("f6").getAttribute("alt"), "bm", "Black's");
  assert.equal(await page.locator("#board .blast-marker").count(), 0);
  await page.keyboard.press("End");
  assert.equal(await at("f6").count(), 0, "spent");
  assert.equal(await square(page, "f6").locator(".blast-marker").count(), 1);
  assert.equal(await at("c6").count(), 1, "the other still lies there");
});
