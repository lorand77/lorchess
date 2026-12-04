"use strict";

// Hidden Fortress over the socket: the setup phase of Hidden Armies with the
// fortress's checks (39 points, one flag, two mines); each side's view holds
// its own mines alone; a piece that lands on an enemy mine goes up with it,
// shown to both with "^"; taking the flag wins. Against LorFish: only from a
// pair of fortress setups.

const { test, before, after } = require("node:test");
const assert = require("node:assert/strict");
const { startServer, registerUser, connectSocket, emitAck, waitFor, quickMatch, db } = require("../helpers/server");
const { sq } = require("../helpers/board");
const rooms = require("../../src/game/rooms");
const { Chess } = require("../../src/shared/chess");

const STANDARD = "rnbqkbnrpppppppp..*..*..";
// White: two knights forward on a3 and g3, a pawn screen, the flag on e1;
// mines on b3 and h3.
const WHITE = "r.bqkb.rppppppppn*....n*";
let srv, alice, bob;
before(async () => {
  srv = await startServer();
  alice = await registerUser(srv.baseUrl, "alice");
  bob = await registerUser(srv.baseUrl, "bob");
});
after(async () => { await srv.close(); });

// The move:made for one ply, as `sock` hears it.
function moveAt(sock, ply) {
  return new Promise((resolve, reject) => {
    const timer = setTimeout(() => { sock.off("move:made", on); reject(new Error(`no move ${ply}`)); }, 3000);
    function on(m) {
      if (m.ply !== ply) return;
      clearTimeout(timer);
      sock.off("move:made", on);
      resolve(m);
    }
    sock.on("move:made", on);
  });
}

test("setup, own mines only, a blast shown to both, and the flag taken", async () => {
  const a = await connectSocket(srv.baseUrl, alice.c.cookie());
  const b = await connectSocket(srv.baseUrl, bob.c.cookie());
  const g = await quickMatch(a, b, { tc: "10+0", rated: true, variant: "fortress" });
  const { gameId, white, black } = g;
  const joined = await emitAck(white, "game:join", { gameId });
  await emitAck(black, "game:join", { gameId });
  assert.equal(joined.state.variant, "fortress");
  assert.ok(joined.state.setup);
  assert.equal(db().prepare("SELECT rated FROM games WHERE id = ?").get(gameId).rated, 0, "casual");

  assert.match((await emitAck(white, "setup:submit", { gameId, setup: "rnbqkbnrpppppppp........" })).error, /two mines/);
  assert.match((await emitAck(white, "setup:submit", { gameId, setup: "qqqqk...pppp.......*..*." })).error, /more than 39/);
  assert.equal(Chess.fortressSetupError(WHITE), null);
  const done = [waitFor(white, "setup:done"), waitFor(black, "setup:done")];
  await emitAck(white, "setup:submit", { gameId, setup: WHITE });
  await emitAck(black, "setup:submit", { gameId, setup: STANDARD });
  const [w, bl] = await Promise.all(done);
  assert.match(w.view.fen, / m=b3,h3;$/, "White sees its own mines");
  assert.match(bl.view.fen, / m=;c6,f6$/, "and Black its own");
  assert.equal(db().prepare("SELECT start_fen FROM games WHERE id = ?").get(gameId).start_fen, Chess.fortressSetupFen(WHITE, STANDARD));

  const move = (s, from, to) => emitAck(s, "move:make", { gameId, from: sq(from), to: sq(to) });
  assert.deepEqual(await move(white, "g3", "h5"), { ok: true });
  assert.deepEqual(await move(black, "a7", "a6"), { ok: true });
  // h5 to f6: Black's mine. The knight goes up; both see it, with "^".
  const seenB = moveAt(black, 3);
  const seenW = moveAt(white, 3);
  assert.deepEqual(await move(white, "h5", "f6"), { ok: true });
  const [mb, mw] = await Promise.all([seenB, seenW]);
  assert.equal(mb.san, "Nf6^");
  assert.equal(mw.san, "Nf6^");
  assert.deepEqual(mb.view.taken, { w: ["n"], b: [] });
  assert.match(mb.view.fen, / m=;c6$/, "the mine is spent");
  assert.equal(rooms.getRoom(gameId).chess.squares[sq("f6")], null);

  // A restart rebuilds the mines from the start and the moves.
  rooms.clearTimers(rooms.getRoom(gameId));
  rooms.deleteRoom(gameId);
  const back = await emitAck(black, "game:join", { gameId });
  assert.match(back.state.fen, / m=;c6$/);
  assert.deepEqual(back.state.sans, [null, "a6", "Nf6^"]);
  await emitAck(white, "game:join", { gameId });

  // Black's queen comes out by h4 and f2 and takes White's flag on e1.
  assert.deepEqual(await move(black, "e7", "e6"), { ok: true });
  assert.deepEqual(await move(white, "b2", "b4"), { ok: true });
  assert.deepEqual(await move(black, "d8", "h4"), { ok: true });
  assert.deepEqual(await move(white, "b4", "b5"), { ok: true });
  assert.deepEqual(await move(black, "h4", "f2"), { ok: true });
  assert.deepEqual(await move(white, "g2", "g3"), { ok: true });
  const over = waitFor(white, "game:over");
  assert.deepEqual(await move(black, "f2", "e1"), { ok: true });
  const o = await over;
  assert.deepEqual([o.result, o.termination], ["0-1", "flag captured"]);
  assert.equal(o.final.startFen, Chess.fortressSetupFen(WHITE, STANDARD));
  a.close();
  b.close();
});

test("against LorFish: only from a pair of fortress setups", async () => {
  const bad = await alice.c.post("/api/games", { humanColor: "w", level: "beginner", variant: "fortress",
    startFen: Chess.hiddenSetupFen("rnbqkbnrpppppppp........", "rnbqkbnrpppppppp........") });
  assert.equal(bad.status, 400);
  const fen = Chess.fortressSetupFen(STANDARD, Chess.randomFortressSetup());
  const ok = await alice.c.post("/api/games", { humanColor: "w", level: "beginner", variant: "fortress", startFen: fen });
  assert.equal(ok.status, 201, JSON.stringify(ok.body));
});
