"use strict";

// The result card at the end of a game (resultCard.js). Against LorFish: a
// win says so, with a new game, the review and the replay; the card closes and
// comes back. Between people: each side's headline and rating change, and the
// rematch. Bughouse: the team's result, and Play again starting the next
// match with the player on the other board.
const { test, before, after } = require("node:test");
const assert = require("node:assert/strict");
const { startServer, openBrowser, signedInPage } = require("./helpers.cjs");
const matchmaking = require("../../src/game/matchmaking");
const rooms = require("../../src/game/rooms");
const { db } = require("./helpers.cjs");
const bots = require("../../src/game/bots");

let srv, browser;
before(async () => { srv = await startServer(); browser = await openBrowser(); });
after(async () => {
  if (browser) await browser.close();
  if (srv) await srv.close();
  await bots.shutdown();
});

test("against LorFish: a win, the buttons, and closing and reopening", async (t) => {
  const { page } = await signedInPage(browser, srv.baseUrl, t);
  await page.goto(srv.baseUrl + "/game.html?mode=ai&level=beginner&color=w");
  await page.waitForFunction(() => gameStore.currentId() != null && !thinking);
  await page.evaluate(() => {
    chess.loadFen("r1bqkb1r/pppp1ppp/2n2n2/4p2Q/2B1P3/8/PPPP1PPP/RNB1K1NR w KQkq - 4 4");
    doHumanMove(chess.findMove(39, 53));   // Qxf7#
  });
  const card = page.locator(".result-card");
  await card.waitFor();
  assert.equal(await card.locator(".result-headline").textContent(), "You won!");
  assert.equal(await card.locator(".result-how").textContent(), "by checkmate");
  const labels = await card.locator(".result-buttons > *").allTextContents();
  assert.deepEqual(labels, ["New game", "🔒 Review", "Replay"]);
  await card.locator(".result-close").click();
  assert.equal(await card.isVisible(), false);
  await page.locator(".result-chip").click();
  assert.equal(await card.isVisible(), true);
  await card.locator("button", { hasText: "New game" }).click();
  assert.equal(await card.isVisible(), false);
  await page.waitForFunction(() => chess.history.length === 0);
});

test("between people: each side's headline and rating change, and the rematch", async (t) => {
  const white = await signedInPage(browser, srv.baseUrl, t);
  const black = await signedInPage(browser, srv.baseUrl, t);
  const gameId = matchmaking.startMatch(srv.io,
    { userId: white.user.user.id, username: white.user.user.username },
    { userId: black.user.user.id, username: black.user.user.username },
    { initialMs: 300000, incrementMs: 0, rated: true });
  for (const p of [white.page, black.page]) {
    await p.goto(srv.baseUrl + "/game.html?id=" + gameId);
    await p.waitForFunction(() => pvpMode && lastPvpState);
  }
  await white.page.locator('#board [data-sq="12"]').click();
  await white.page.locator('#board [data-sq="28"]').click();
  await black.page.waitForFunction(() => chess.history.length === 1);
  black.page.once("dialog", (d) => d.accept());
  await black.page.locator("#resignBtn").click();
  for (const [p, headline, sign] of [[white.page, "You won!", "+"], [black.page, "You lost", "-"]]) {
    const card = p.locator(".result-card");
    await card.waitFor();
    assert.equal(await card.locator(".result-headline").textContent(), headline);
    assert.equal(await card.locator(".result-how").textContent(), "by resignation");
    const deltas = await card.locator(".result-delta").allTextContents();
    assert.equal(deltas.length, 2);
    assert.ok(deltas.some((d) => d.startsWith(sign)), deltas.join(" "));
  }
  await white.page.locator(".result-card button", { hasText: "Rematch" }).click();
  await black.page.waitForFunction(() => /wants a rematch/.test(document.querySelector(".result-note").textContent));
  const lobbyLink = await white.page.locator(".result-card a", { hasText: "New game" }).getAttribute("href");
  assert.equal(lobbyLink, "/lobby.html?variant=standard&tc=5%2B0");
});

test("Bughouse against LorFish: the team's result, and Play again", async (t) => {
  const { page } = await signedInPage(browser, srv.baseUrl, t);
  await page.goto(srv.baseUrl + "/lobby.html");
  await page.locator("#aiVariantSelect").selectOption("bughouse");
  await page.locator("#aiLevelSelect").selectOption("novice");
  await page.locator("#aiPaceSelect").selectOption("quick");
  await page.locator("#aiPlayBtn").click();
  await page.waitForURL(/game\.html\?id=\d+/);
  const first = page.url();
  await page.waitForFunction(() => chess.isBughouse && lastPvpState && lastPvpState.match);
  await page.locator('#board [data-sq="12"]').click();
  await page.locator('#board [data-sq="28"]').click();
  await page.waitForFunction(() => chess.history.length >= 1);
  page.once("dialog", (d) => d.accept());
  await page.locator("#resignBtn").click();
  const card = page.locator(".result-card");
  await card.waitFor();
  assert.equal(await card.locator(".result-headline").textContent(), "Your team lost");
  await card.locator("button", { hasText: "Play again" }).click();
  await page.waitForURL((u) => u.href !== first && /game\.html\?id=\d+/.test(u.href));
  await page.waitForFunction(() => lastPvpState && lastPvpState.match && lastPvpState.match.board === 1);
  assert.equal(await page.evaluate(() => lastPvpState.yourColor), "b", "Black on board 2 this time");
  // The new match's clocks and LorFish would keep running after the test.
  const matchId = await page.evaluate(() => lastPvpState.match.id);
  for (const { id } of db().prepare("SELECT id FROM games WHERE match_id = ?").all(matchId)) {
    const room = rooms.getRoom(id);
    if (room) { room.bots = null; rooms.clearTimers(room); rooms.deleteRoom(id); }
  }
});
