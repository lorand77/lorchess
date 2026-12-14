"use strict";

// An account's email and the password reset by email (src/account/): an
// address counts once its link is opened; a reset changes nothing until its
// link is used; links work once and not for long, and stop when the password
// is used or the address changes; nobody learns which accounts exist or have
// an address; and neither addresses nor links reach the log. The emails go to
// an outbox here instead of a service.

process.env.MAIL_IP_MAX = "100000";

const { test, before, after, beforeEach, afterEach } = require("node:test");
const assert = require("node:assert/strict");
const { startServer, client, registerUser, uniqueName } = require("../helpers/server");
const { captureLogs } = require("../helpers/logs");
const db = require("../../src/db/index");
const queries = require("../../src/db/queries");
const mailer = require("../../src/account/mailer");
const config = require("../../src/config");

let srv, logs;
let outbox = [];
before(async () => { srv = await startServer(); });
after(async () => { mailer.setTransport(null); await srv.close(); });
beforeEach(() => {
  outbox = [];
  mailer.setTransport(async (m) => { outbox.push(m); });
  logs = captureLogs();
});
afterEach(() => logs.restore());

const tokenIn = (m, kind) => {
  const found = new RegExp(`/account\\.html#${kind}=([A-Za-z0-9_-]+)`).exec(m.text);
  return found && found[1];
};
// The reset is sent in the background; give it its turn.
const settle = () => new Promise((r) => setImmediate(r));

// A user with a confirmed email.
async function withEmail(base) {
  const u = await registerUser(srv.baseUrl, base);
  const email = `${u.user.username.toLowerCase()}@example.com`;
  assert.equal((await u.c.put("/api/account/email", { email })).status, 200);
  const token = tokenIn(outbox.pop(), "confirm");
  assert.equal((await client(srv.baseUrl).post("/api/account/email/confirm", { token })).status, 200);
  return { ...u, email };
}

async function forgot(username) {
  const res = await client(srv.baseUrl).post("/api/account/forgot", { username });
  await settle();
  return res;
}

test("an email given at sign-up counts once its link is opened, and a link works once", async () => {
  const c = client(srv.baseUrl);
  const username = uniqueName("signup");
  assert.equal((await c.post("/api/register", { username, password: "hunter22", email: "nope" })).status, 400);
  assert.equal(queries.getUserByUsername.get(username), undefined, "no account for a bad address");

  const res = await c.post("/api/register", { username, password: "hunter22", email: " Me@Example.com " });
  assert.equal(res.status, 201);
  await settle();
  assert.equal(outbox.length, 1);
  const m = outbox[0];
  assert.equal(m.to, "Me@Example.com");
  assert.match(m.subject, /Confirm/);
  assert.ok(m.text.includes(username) && m.text.includes(`${config.APP_URL}/account.html#confirm=`));
  assert.match(m.html, /<a href="http/);
  assert.deepEqual((await c.get("/api/account/email")).body, { email: null, pending: "Me@Example.com", mail: true });

  const token = tokenIn(m, "confirm");
  const other = client(srv.baseUrl);   // the link may be opened anywhere
  assert.deepEqual((await other.post("/api/account/email/confirm", { token })).body, { ok: true, email: "Me@Example.com" });
  assert.equal((await other.post("/api/account/email/confirm", { token })).status, 400, "once");
  assert.equal((await other.post("/api/account/email/confirm", { token: "made-up" })).status, 400);
  assert.deepEqual((await c.get("/api/account/email")).body, { email: "Me@Example.com", pending: null, mail: true });
  assert.equal((await client(srv.baseUrl).get("/api/account/email")).status, 401);
});

test("forgot: the same answer for everyone, and an email only to a confirmed address", async () => {
  const bare = await registerUser(srv.baseUrl, "bare");
  const known = await withEmail("known");
  const answers = [];
  for (const name of ["no_such_player_x", bare.user.username, known.user.username]) answers.push((await forgot(name)).body);
  assert.ok(answers.every((a) => JSON.stringify(a) === JSON.stringify(answers[0])), "nothing told apart");
  assert.equal(outbox.length, 1);
  assert.equal(outbox[0].to, known.email);
  assert.match(outbox[0].subject, /Reset/);
  assert.match(outbox[0].text, /your password hasn't changed/);
  assert.equal(queries.getUserByUsername.get(known.user.username).password_hash.length > 0, true);
  assert.equal((await known.c.get("/api/me")).status, 200, "asking logs nobody out");
  assert.equal((await client(srv.baseUrl).post("/api/login", { username: known.user.username, password: known.password })).status, 200,
    "and the old password still works");
});

test("a reset: the new password works, the old doesn't, the link is spent, and every session ends", async () => {
  const u = await withEmail("reset");
  await forgot(u.user.username);
  const token = tokenIn(outbox[0], "reset");
  const anon = client(srv.baseUrl);
  assert.equal((await anon.post("/api/account/reset", { token, password: "short" })).status, 400);
  assert.equal((await anon.post("/api/account/reset", { token: "made-up", password: "newpass22" })).status, 400);
  assert.deepEqual((await anon.post("/api/account/reset", { token, password: "newpass22" })).body, { ok: true });
  assert.equal((await anon.post("/api/account/reset", { token, password: "again2222" })).status, 400, "once");
  assert.equal((await u.c.get("/api/me")).status, 401, "the old session is over");
  const login = (password) => client(srv.baseUrl).post("/api/login", { username: u.user.username, password });
  assert.equal((await login(u.password)).status, 401);
  assert.equal((await login("newpass22")).status, 200);
  assert.ok(logs.find("auth.password_reset", { user: String(u.user.id) }));
});

test("a reset link stops working: expired, replaced, after a login, or when the address changes", async () => {
  const u = await withEmail("expire");
  const tryReset = (token) => client(srv.baseUrl).post("/api/account/reset", { token, password: "newpass22" });
  const fresh = async () => {
    db.prepare("DELETE FROM email_tokens WHERE user_id = ? AND kind = 'reset'").run(u.user.id);   // past the limits
    outbox = [];
    await forgot(u.user.username);
    return tokenIn(outbox[0], "reset");
  };

  let token = await fresh();
  db.prepare("UPDATE email_tokens SET expires_at = datetime('now', '-1 minute') WHERE user_id = ?").run(u.user.id);
  assert.equal((await tryReset(token)).status, 400, "expired");

  token = await fresh();
  assert.equal((await client(srv.baseUrl).post("/api/login", { username: u.user.username, password: u.password })).status, 200);
  assert.equal((await tryReset(token)).status, 400, "they remembered it");

  token = await fresh();
  await u.c.put("/api/account/email", { email: "new@example.com" });
  assert.equal(queries.getUserEmail.get(u.user.id).email, u.email, "the old address counts until the new one is confirmed");
  await client(srv.baseUrl).post("/api/account/email/confirm", { token: tokenIn(outbox.pop(), "confirm") });
  assert.equal(queries.getUserEmail.get(u.user.id).email, "new@example.com");
  assert.equal((await tryReset(token)).status, 400, "it went to the old address");
});

test("limits: a reset email per account every 15 minutes, three confirmations a day, and a daily cap", async () => {
  const u = await withEmail("limit");
  await forgot(u.user.username);
  await forgot(u.user.username);
  assert.equal(outbox.length, 1, "the second waits");
  assert.ok(logs.find("auth.reset_requested", { outcome: "account_cap" }));

  const c = (await registerUser(srv.baseUrl, "confirms")).c;
  for (let i = 0; i < 3; i++) assert.equal((await c.put("/api/account/email", { email: `a${i}@example.com` })).status, 200);
  assert.equal((await c.put("/api/account/email", { email: "a4@example.com" })).status, 429);

  const v = await withEmail("cap");
  const insert = db.prepare("INSERT INTO email_tokens (token_hash, user_id, kind, email, expires_at) VALUES (?, ?, 'confirm', 'x@example.com', datetime('now'))");
  const room = config.MAIL_DAILY_MAX - queries.countAllEmailTokens.get({ since: "-1 day" }).n;
  for (let i = 0; i < room; i++) insert.run(`filler${i}`, v.user.id);
  outbox = [];
  await forgot(v.user.username);
  assert.equal(outbox.length, 0, "the day's emails are used up");
  db.prepare("DELETE FROM email_tokens WHERE token_hash LIKE 'filler%'").run();
});

test("removed, deactivated or deleted: nothing more is sent, and deleting clears it all", async () => {
  const u = await withEmail("removed");
  assert.deepEqual((await u.c.put("/api/account/email", { email: null })).body, { email: null, pending: null, mail: true });
  await forgot(u.user.username);
  assert.equal(outbox.length, 0);

  const d = await withEmail("deact");
  db.prepare("UPDATE users SET deactivated_at = datetime('now') WHERE id = ?").run(d.user.id);
  await forgot(d.user.username);
  assert.equal(outbox.length, 0);

  const x = await withEmail("gone");
  await forgot(x.user.username);
  for (const stmt of queries.deleteAccountRows) stmt.run({ id: x.user.id });
  queries.scrubDeletedUser.run({ id: x.user.id });
  assert.equal(queries.getUserEmail.get(x.user.id).email, null);
  assert.equal(db.prepare("SELECT COUNT(*) AS n FROM email_tokens WHERE user_id = ?").get(x.user.id).n, 0);
});

test("neither an address nor a link is ever written to the log", async () => {
  const u = await withEmail("quiet");
  await forgot(u.user.username);
  const token = tokenIn(outbox[outbox.length - 1], "reset");
  await client(srv.baseUrl).post("/api/account/reset", { token, password: "newpass22" });
  const all = JSON.stringify(logs.lines);
  assert.ok(!all.toLowerCase().includes("example.com"), "no address");
  assert.ok(!all.includes(token), "no link");
  assert.ok(logs.find("mail.sent", { kind: "reset" }));
});

test("where email can't be sent, it says so", async () => {
  mailer.setTransport(null);
  const u = await registerUser(srv.baseUrl, "nomail");
  assert.deepEqual((await u.c.get("/api/account/options")).body, { mail: false });
  assert.equal((await u.c.put("/api/account/email", { email: "a@example.com" })).status, 503);
  assert.equal((await forgot(u.user.username)).status, 503);
});

test("a failed send is logged without the address, and the link it carried is spent", async () => {
  mailer.setTransport(async () => { const e = new Error("refused"); e.status = 422; throw e; });
  const u = await registerUser(srv.baseUrl, "failsend");
  assert.equal((await u.c.put("/api/account/email", { email: "fail@example.com" })).status, 502);
  assert.equal(queries.pendingEmail.get(u.user.id), undefined);
  assert.ok(logs.find("mail.failed", { kind: "confirm", status: "422" }));
});
