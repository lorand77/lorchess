"use strict";

// The profile's ratings: a tile for each rated variant played (Standard's
// called "Rating"), and the rating chart with a picker between them.
const { test, before, after } = require("node:test");
const assert = require("node:assert/strict");
const { startServer, openBrowser, signedInPage } = require("./helpers.cjs");
const { makeUser } = require("../helpers/games");
const queries = require("../../src/db/queries");
const ratings = require("../../src/game/ratings");

let srv, browser;
before(async () => { srv = await startServer(); browser = await openBrowser(); });
after(async () => { if (browser) await browser.close(); if (srv) await srv.close(); });

test("a tile per rating, and a chart picker between them", async (t) => {
  const { page, user } = await signedInPage(browser, srv.baseUrl, t);
  const me = user.user.id;
  const foe = makeUser("foe").id;
  const play = (variant, result) => {
    const gameId = Number(queries.createGame.run(me, foe, "pvp", null, null, null, "x", "x", "w",
      180000, 2000, 1, variant).lastInsertRowid);
    ratings.rateGame({ gameId, variant, whiteId: me, blackId: foe, result });
  };
  play("standard", "1-0");
  play("atomic", "0-1");
  play("atomic", "0-1");
  await page.goto(srv.baseUrl + "/profile.html#stats");
  const tiles = page.locator("#ratingRow .stat-tile");
  await tiles.first().waitFor();
  const read = async () => (await tiles.allTextContents()).map((s) => s.replace(/\s+/g, " ").trim());
  assert.deepEqual((await read()).slice(0, 2), ["1216Rating", "1169Atomic rating"]);
  const pick = page.locator("#ratingVariant");
  assert.deepEqual(await pick.locator("option").allTextContents(), ["Standard", "Atomic"]);
  // The axis follows the rating drawn: Standard's rose to 1216, Atomic's fell to 1169.
  const axis = () => page.locator("#ratingChart").textContent();
  const standard = await axis();
  await pick.selectOption("atomic");
  const atomic = await axis();
  assert.notEqual(atomic, standard);
  assert.ok(Math.min(...atomic.match(/\d{4}/g).map(Number)) <= 1169, atomic);
  await pick.selectOption("standard");
  assert.equal(await axis(), standard);
});
