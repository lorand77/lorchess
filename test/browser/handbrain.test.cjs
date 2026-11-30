"use strict";

// Hand and Brain on the real pages, against LorFish. As the Brain: the lobby
// starts the game, the picker offers only the kinds that can move, naming the
// pawn has LorFish's Hand move a pawn, and the board never lets the Brain
// move. As the Hand: LorFish names, the badge says what, and only that kind
// of piece can be picked up. The players' chat is closed while it is on.
const { test, before, after } = require("node:test");
const assert = require("node:assert/strict");
const { startServer, openBrowser, signedInPage } = require("./helpers.cjs");
const rooms = require("../../src/game/rooms");
const bots = require("../../src/game/bots");

let srv, browser;
before(async () => { srv = await startServer(); browser = await openBrowser(); });
after(async () => {
  if (browser) await browser.close();
  if (srv) await srv.close();
  await bots.shutdown();
});

const square = (page, name) => page.locator(`#board [data-sq="${(Number(name[1]) - 1) * 8 + name.charCodeAt(0) - 97}"]`);

async function startAs(page, role) {
  await page.goto(srv.baseUrl + "/lobby.html");
  await page.locator("#aiVariantSelect").selectOption("handbrain");
  assert.equal(await page.locator("#aiRoleSelect").isVisible(), true);
  assert.equal(await page.locator("#aiColorSelect").isVisible(), false);
  assert.match(await page.locator("#aiNote").textContent(), /one naming the piece/);
  await page.locator("#aiRoleSelect").selectOption(role);
  await page.locator("#aiLevelSelect").selectOption("novice");
  await page.locator("#aiPaceSelect").selectOption("quick");
  await page.locator("#aiPlayBtn").click();
  await page.waitForURL(/game\.html\?id=\d+/);
  await page.waitForFunction(() => chess.isHandBrain && lastPvpState && lastPvpState.role);
  return Number(new URL(page.url()).searchParams.get("id"));
}

test("as the Brain: name a pawn, and LorFish's Hand moves one", async (t) => {
  const { page } = await signedInPage(browser, srv.baseUrl, t);
  const gameId = await startAs(page, "brain");
  assert.match(await page.locator("#whiteLabel").textContent(), /\(Brain, you\)/);
  assert.equal(await page.locator("#drawBtn").isVisible(), false, "no draws in a team game");
  assert.equal(await page.locator("#chatInput").isDisabled(), true);
  await page.locator("#brainPicker").waitFor();
  assert.match(await page.locator("#turn").textContent(), /name a piece/);
  // Only pawns and knights can move at the start.
  const enabled = await page.locator("#brainPieces button:not([disabled])").evaluateAll((bs) => bs.map((b) => b.dataset.type));
  assert.deepEqual(enabled, ["p", "n"]);
  // The Brain can't move a piece itself.
  await square(page, "e2").click();
  assert.equal(await page.locator("#board .hint").count(), 0);

  await page.locator('#brainPieces button[data-type="p"]').click();
  await page.waitForFunction(() => chess.history.length >= 1, null, { timeout: 10000 });
  assert.match(await page.evaluate(() => moveHistory[0]), /^[a-h]/, "a pawn move");
  // Black is LorFish twice over; it moves, and it is our turn to name again.
  await page.waitForFunction(() => chess.history.length >= 2, null, { timeout: 10000 });
  rooms.getRoom(gameId).bots = null;   // nothing more from LorFish
  await page.locator("#brainPicker").waitFor();
});

test("as the Hand: LorFish names, the badge says it, and only that kind moves", async (t) => {
  const { page } = await signedInPage(browser, srv.baseUrl, t);
  const gameId = await startAs(page, "hand");
  assert.equal(await page.locator("#brainPicker").isVisible(), false);
  await page.waitForFunction(() => chess.dealt, null, { timeout: 10000 });
  Object.assign(rooms.getRoom(gameId).bots, { b: false, B: false });   // keep Black from answering
  const named = await page.evaluate(() => chess.dealt);
  assert.match(await page.locator("#dealText").textContent(), /Your Brain says/);
  assert.match(await page.locator("#turn").textContent(), /your move/);
  // A piece of another kind can't be picked up.
  const other = named === "p" ? "g1" : "e2";
  await square(page, other).click();
  assert.equal(await page.locator("#board .hint").count(), 0, "not the kind named");
  const m = await page.evaluate(() => chess.legalMoves()[0]);
  await page.locator(`#board [data-sq="${m.from}"]`).click();
  await page.locator(`#board [data-sq="${m.to}"]`).click();
  await page.waitForFunction(() => chess.history.length === 1, null, { timeout: 10000 });
  assert.equal(await page.evaluate(() => chess.dealt), null);
});

test("a table in the lobby: four seats, each side's Hand and Brain, its host as White's Hand", async (t) => {
  const { page } = await signedInPage(browser, srv.baseUrl, t);
  await page.goto(srv.baseUrl + "/lobby.html");
  await page.locator("#variantSelect").selectOption("handbrain");
  await page.locator("#tableOpenBtn").click();
  await page.locator("#tableList .table-seat").nth(3).waitFor();
  const seats = await page.locator("#tableList .table-seat").evaluateAll((cells) => cells.map((c) => [c.dataset.seat, c.textContent]));
  assert.deepEqual(seats.map(([s]) => s), ["w", "W", "b", "B"]);
  assert.match(seats[0][1], /\(you\)White's Hand/);
  assert.match(seats[1][1], /Sit: White's Brain/);
  await page.locator("#tableList button", { hasText: "Close" }).click();
});
