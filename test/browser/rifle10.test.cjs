"use strict";

// WWII Chess on the game page, against LorFish: a board ten squares
// across, the setup board with the palette (buy, place, remove), the king and
// the running cost against 53 points; Ready starts the game with both armies
// on show, and a shot leaves the shooter where it stands. The replay draws
// the same 10x10 board, with the heavy tank's shot (three squares at most:
// it drives up to the HQ two squares a move), and plays a step forward as the
// game does: a slide, or the shot fired. A thumbnail shows the damage.
const { test, before, after } = require("node:test");
const assert = require("node:assert/strict");
const { startServer, openBrowser, signedInPage, registerUser, connectSocket, quickMatch, emitAck } = require("./helpers.cjs");

let srv, browser;
before(async () => { srv = await startServer(); browser = await openBrowser(); });
after(async () => {
  if (browser) await browser.close();
  if (srv) await srv.close();
});

// "e10" -> 94: squares on the 10x10 board are rank * 10 + file.
const sqOf = (name) => (Number(name.slice(1)) - 1) * 10 + name.charCodeAt(0) - 97;
const square = (page, name) => page.locator(`#board [data-sq="${sqOf(name)}"]`);
const budget = (page) => page.locator("#setupBudget").textContent();

test("buy and place an army on the 10x10 board, then play LorFish in the open", async (t) => {
  const { page } = await signedInPage(browser, srv.baseUrl, t);
  await page.goto(srv.baseUrl + "/lobby.html");
  await page.locator("#aiVariantSelect").selectOption("rifle10");
  await page.locator("#aiLevelSelect").selectOption("beginner");
  await page.locator("#aiColorSelect").selectOption("w");
  await page.locator("#aiPlayBtn").click();
  await page.waitForURL(/variant=rifle10/);
  await page.locator("#setupPalette").waitFor();
  assert.equal(await page.locator("#board .square").count(), 100);
  assert.equal(await page.locator("#board.ten").count(), 1);
  assert.match(await budget(page), /53 of 53 points · HQ ✓/);
  assert.match(await page.locator('#setupPalette button[data-tool="*"]').textContent(), /Barricade 1/, "barricades, not mines");
  assert.match(await page.locator('#setupPalette button[data-tool="q"]').textContent(), /Heavy tank 15/);
  assert.equal(await square(page, "f1").locator("img.piece").getAttribute("alt"), "wk");

  // A rook (5) off, a knight (3) on: 51.
  await page.locator('#setupPalette button[data-tool="."]').click();
  await square(page, "j1").click();
  assert.match(await budget(page), /48 of 53/);
  await page.locator('#setupPalette button[data-tool="n"]').click();
  await square(page, "j1").click();
  assert.match(await budget(page), /51 of 53/);
  // A queen more is over the budget: Ready is off until it goes.
  await page.locator('#setupPalette button[data-tool="q"]').click();
  await square(page, "d3").click();
  assert.match(await page.locator("#setupError").textContent(), /more than 53/);
  assert.equal(await page.locator("#setupReadyBtn").isDisabled(), true);
  await page.locator('#setupPalette button[data-tool="."]').click();
  await square(page, "d3").click();
  assert.equal(await page.locator("#setupReadyBtn").isDisabled(), false);

  await page.locator("#setupReadyBtn").click();
  await page.waitForFunction(() => !setupMode && gameStore.currentId() != null);
  assert.equal(await page.locator('#board img[src*="token"]').count(), 0, "both armies on show");
  assert.ok(await page.locator('#board img[alt^="b"]').count() >= 10, "LorFish's army");

  await square(page, "e2").click();
  await square(page, "e4").click();
  await page.waitForFunction(() => chess.history.length === 2 && !thinking, null, { timeout: 15000 });
  assert.equal(await page.evaluate(() => formatUci(chess.history[0].move)), "e2e4");
});

test("a game between people: the shot, and its replay on the 10x10 board", async (t) => {
  const a = await registerUser(srv.baseUrl, "ra");
  const b = await registerUser(srv.baseUrl, "rb");
  const sa = await connectSocket(srv.baseUrl, a.c.cookie());
  const sb = await connectSocket(srv.baseUrl, b.c.cookie());
  const { gameId, white, black } = await quickMatch(sa, sb, { tc: "10+0", variant: "rifle10" });
  await emitAck(white, "game:join", { gameId });
  await emitAck(black, "game:join", { gameId });
  await emitAck(white, "setup:submit", { gameId, setup: "rnbnqkbnbrppppp.pppp.........." });
  const done = new Promise((r) => black.once("setup:done", r));
  await emitAck(black, "setup:submit", { gameId, setup: "rnbnkqbnbrppppp.pppp.........." });
  await done;
  const move = (s, from, to) => emitAck(s, "move:make", { gameId, from: sqOf(from), to: sqOf(to) });
  assert.deepEqual(await move(white, "e2", "e4"), { ok: true });
  assert.deepEqual(await move(black, "d9", "d7"), { ok: true });
  assert.deepEqual(await move(white, "e4", "e5"), { ok: true });
  assert.deepEqual(await move(black, "d7", "d6"), { ok: true });
  assert.deepEqual(await move(white, "e5", "d6"), { ok: true });   // the shot
  // Black's heavy tank down the open f-file, two squares a move, while
  // White marks time; then the king shot from three away.
  assert.deepEqual(await move(black, "f10", "f8"), { ok: true });
  assert.deepEqual(await move(white, "j2", "j3"), { ok: true });
  assert.deepEqual(await move(black, "f8", "f6"), { ok: true });
  assert.deepEqual(await move(white, "j3", "j4"), { ok: true });
  assert.deepEqual(await move(black, "f6", "f4"), { ok: true });
  assert.deepEqual(await move(white, "j4", "j5"), { ok: true });
  const over = new Promise((r) => white.once("game:over", r));
  assert.deepEqual(await move(black, "f4", "f1"), { ok: true });  // the king shot
  await over;
  sa.close();
  sb.close();

  const { page } = await signedInPage(browser, srv.baseUrl, t);
  await page.goto(srv.baseUrl + "/replay.html?id=" + gameId);
  await page.locator("#board .square").first().waitFor();
  assert.equal(await page.locator("#board .square").count(), 100);
  await page.keyboard.press("End");
  assert.equal(await square(page, "e5").locator("img").getAttribute("alt"), "wp", "the shooter stayed on e5");
  assert.equal(await square(page, "d6").locator("img").count(), 0);
  assert.equal(await square(page, "f1").locator("img").count(), 0, "White's king shot");
  assert.equal(await square(page, "f4").locator("img").getAttribute("alt"), "bq", "the heavy tank shot from f4");

  // A step forward plays the move as the game page does: the first slides,
  // the fifth (e5xd6) is fired. Stepping back plays nothing. Checked in the
  // same task as the key, before any of it can finish.
  const step = (key) => page.evaluate((k) => {
    document.dispatchEvent(new KeyboardEvent("keydown", { key: k }));
    return {
      slides: document.querySelectorAll("#board .square.animating").length,
      shots: document.querySelectorAll("#board .war-fx").length,
    };
  }, key);
  await page.keyboard.press("Home");
  assert.deepEqual(await step("ArrowRight"), { slides: 1, shots: 0 }, "e2e4 slides");
  for (let i = 0; i < 3; i++) await step("ArrowRight");
  const shot = await step("ArrowRight");
  assert.equal(shot.slides, 0, "a shot moves nothing");
  assert.ok(shot.shots >= 3, "flash, tracer and blast");
  assert.deepEqual(await step("ArrowLeft"), { slides: 0, shots: 0 }, "stepping back");

  // The lobby's thumbnails draw damage as the board does.
  const hurt = await page.evaluate(() => {
    const div = document.createElement("div");
    document.body.appendChild(div);
    MiniBoard.render(div, "k9/10/10/2q7/10/10/4R5/10/10/9K w - - 0 1 e4,c7", { variant: "rifle10" });
    return div.querySelectorAll(".mini-square.hurt").length;
  });
  assert.equal(hurt, 2);
});
