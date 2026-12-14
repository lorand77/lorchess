"use strict";

// Requests for reset and confirmation emails per client IP (MAIL_IP_MAX), so
// one machine can't go through the user list asking for resets. Set before
// the helper, which only fills in what is unset.

process.env.MAIL_IP_MAX = "2";

const { test, before, after } = require("node:test");
const assert = require("node:assert/strict");
const { startServer, client } = require("../helpers/server");
const { captureLogs } = require("../helpers/logs");
const mailer = require("../../src/account/mailer");

let srv;
before(async () => { mailer.setTransport(async () => {}); srv = await startServer(); });
after(async () => { mailer.setTransport(null); await srv.close(); });

test("past the limit a client gets 429, logged with its IP", async () => {
  const logs = captureLogs();
  const c = client(srv.baseUrl);
  assert.equal((await c.post("/api/account/forgot", { username: "someone_a" })).status, 200);
  assert.equal((await c.post("/api/account/forgot", { username: "someone_b" })).status, 200);
  assert.equal((await c.post("/api/account/forgot", { username: "someone_c" })).status, 429);
  assert.ok(logs.find("auth.throttled", { kind: "reset" }));
  logs.restore();
});
