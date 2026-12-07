"use strict";

// Elemental Chess over the socket: the draft is the setup phase (each player's
// three abilities, secret until both are in, then the start for everyone); a
// move may carry an ability, checked whole by the server (drafted, paid for,
// aimed right, the move legal after it), and everyone hears it; a restart
// replays the turns; a game against LorFish starts only from two drafts.

const { test, before, after } = require("node:test");
const assert = require("node:assert/strict");
const { startServer, registerUser, connectSocket, emitAck, waitFor, quickMatch, db } = require("../helpers/server");
const { sq } = require("../helpers/board");
const rooms = require("../../src/game/rooms");
const { Chess } = require("../../src/shared/chess");

let srv, alice, bob;
before(async () => {
  srv = await startServer();
  alice = await registerUser(srv.baseUrl, "alice");
  bob = await registerUser(srv.baseUrl, "bob");
});
after(async () => { await srv.close(); });

test("draft, a turn with an ability, a refused one, and a restart", async () => {
  const a = await connectSocket(srv.baseUrl, alice.c.cookie());
  const b = await connectSocket(srv.baseUrl, bob.c.cookie());
  const { gameId, white, black } = await quickMatch(a, b, { tc: "5+3", rated: true, variant: "elemental" });
  const joined = await emitAck(white, "game:join", { gameId });
  await emitAck(black, "game:join", { gameId });
  assert.equal(joined.state.variant, "elemental");
  assert.deepEqual(joined.state.setup.ready, { w: false, b: false });
  assert.equal(db().prepare("SELECT rated FROM games WHERE id = ?").get(gameId).rated, 0, "casual");

  assert.match((await emitAck(white, "setup:submit", { gameId, setup: "hhi" })).error, /three different/);
  const ready = waitFor(black, "setup:ready");
  assert.deepEqual(await emitAck(white, "setup:submit", { gameId, setup: "ish" }), { ok: true });
  assert.deepEqual(await ready, { gameId, color: "w" }, "heard, not what was picked");
  const mid = await emitAck(black, "game:join", { gameId });
  assert.equal(mid.state.setup.mine, null, "Black isn't shown White's draft");
  const done = [waitFor(white, "setup:done"), waitFor(black, "setup:done")];
  await emitAck(black, "setup:submit", { gameId, setup: "wfi" });
  const fen = Chess.elementalSetupFen("hsi", "wif");
  for (const d of await Promise.all(done)) assert.deepEqual(d, { gameId, startFen: fen });
  assert.equal(db().prepare("SELECT start_fen FROM games WHERE id = ?").get(gameId).start_fen, fen);

  const move = (s, from, to, ability) => emitAck(s, "move:make", {
    gameId, from: sq(from), to: sq(to), ...(ability ? { ability: { type: ability[0], sq: sq(ability.slice(1)) } } : {}),
  });
  assert.deepEqual(await move(white, "e2", "e4"), { ok: true });
  assert.deepEqual(await move(black, "e7", "e5"), { ok: true });
  // White has 2: a Shield on e4, then Nf3. Both sides hear it whole.
  const heard = waitFor(black, "move:made");
  assert.deepEqual(await move(white, "g1", "f3", "he4"), { ok: true });
  const m = await heard;
  assert.deepEqual([m.san, m.ability], ["🛡e4 Nf3", { type: "h", sq: sq("e4") }]);
  assert.match(m.fen, / hsi:0\/wif:2$/);
  // Black has 2: Fire costs 5, and the shielded pawn can't be taken.
  assert.match((await move(black, "a7", "a6", "fe4")).error, /ability can't be used/);
  assert.match((await move(black, "a7", "a6", "zz")).error, /ability can't be used/);
  assert.match((await emitAck(black, "move:make", { gameId, from: sq("a7"), to: sq("a6"), ability: "fire" })).error, /ability/);
  assert.deepEqual(await move(black, "d7", "d5"), { ok: true });
  assert.match((await move(white, "e4", "d5", "ia8")).error, /ability can't be used/, "Ice costs 4; White has 1");

  // A restart rebuilds the turns from the record.
  rooms.clearTimers(rooms.getRoom(gameId));
  rooms.deleteRoom(gameId);
  const back = await emitAck(white, "game:join", { gameId });
  assert.deepEqual(back.state.moves, ["e2e4", "e7e5", "g1f3/he4", "d7d5"]);
  assert.deepEqual(back.state.sans, ["e4", "e5", "🛡e4 Nf3", "d5"]);
  assert.deepEqual(rooms.getRoom(gameId).chess.energy, { w: 1, b: 2 });
  await emitAck(black, "game:join", { gameId });
  const over = waitFor(black, "game:over");
  white.emit("game:resign", { gameId });
  await over;
  a.close();
  b.close();
});

test("an ability in any other variant is refused", async () => {
  const a = await connectSocket(srv.baseUrl, alice.c.cookie());
  const b = await connectSocket(srv.baseUrl, bob.c.cookie());
  const { gameId, white, black } = await quickMatch(a, b, { tc: "5+0", variant: "standard" });
  await emitAck(white, "game:join", { gameId });
  await emitAck(black, "game:join", { gameId });
  const r = await emitAck(white, "move:make", { gameId, from: sq("e2"), to: sq("e4"), ability: { type: "h", sq: sq("e2") } });
  assert.equal(r.error, "Illegal move.");
  white.emit("game:resign", { gameId });
  await waitFor(black, "game:over");
  a.close();
  b.close();
});

test("against LorFish: only from two drafts", async () => {
  const bad = await alice.c.post("/api/games", { humanColor: "w", level: "beginner", variant: "elemental" });
  assert.equal(bad.status, 400);
  const ok = await alice.c.post("/api/games", {
    humanColor: "w", level: "beginner", variant: "elemental", startFen: Chess.elementalSetupFen("hwi", Chess.randomSetup("elemental")),
  });
  assert.equal(ok.status, 201, JSON.stringify(ok.body));
  assert.equal(ok.body.variant, "elemental");
});
