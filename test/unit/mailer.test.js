"use strict";

// src/account/mailer.js: the request each email service is sent (with a
// stand-in fetch), whether email is available at all, and that a failure is
// reported without the address.

const { test, afterEach } = require("node:test");
const assert = require("node:assert/strict");
const config = require("../../src/config");
const mailer = require("../../src/account/mailer");
const { captureLogs } = require("../helpers/logs");

const saved = { provider: config.MAIL_PROVIDER, key: config.MAIL_API_KEY, from: config.MAIL_FROM, fetch: globalThis.fetch };
afterEach(() => {
  config.MAIL_PROVIDER = saved.provider;
  config.MAIL_API_KEY = saved.key;
  config.MAIL_FROM = saved.from;
  globalThis.fetch = saved.fetch;
});

const MESSAGE = { to: "ann@example.com", subject: "Hi", text: "Hello", html: "<p>Hello</p>" };

function stub(status = 200) {
  const calls = [];
  globalThis.fetch = async (url, init) => {
    calls.push({ url, headers: init.headers, body: JSON.parse(init.body) });
    return { ok: status < 300, status };
  };
  return calls;
}

test("off until a known service and a key are both set", () => {
  config.MAIL_PROVIDER = "";
  config.MAIL_API_KEY = "k";
  assert.equal(mailer.enabled(), false);
  config.MAIL_PROVIDER = "postal";
  assert.equal(mailer.enabled(), false);
  config.MAIL_PROVIDER = "resend";
  config.MAIL_API_KEY = "";
  assert.equal(mailer.enabled(), false);
  config.MAIL_API_KEY = "k";
  assert.equal(mailer.enabled(), true);
});

test("Resend: a bearer key and its own fields", async () => {
  config.MAIL_PROVIDER = "resend";
  config.MAIL_API_KEY = "re_key";
  config.MAIL_FROM = "LorChess <no-reply@lorand77.dev>";
  const calls = stub();
  assert.equal(await mailer.send("reset", MESSAGE), true);
  assert.equal(calls[0].url, "https://api.resend.com/emails");
  assert.equal(calls[0].headers.Authorization, "Bearer re_key");
  assert.deepEqual(calls[0].body, {
    from: "LorChess <no-reply@lorand77.dev>", to: ["ann@example.com"], subject: "Hi", text: "Hello", html: "<p>Hello</p>",
  });
});

test("Brevo: an api-key header, and the sender split into name and address", async () => {
  config.MAIL_PROVIDER = "brevo";
  config.MAIL_API_KEY = "xkeysib";
  config.MAIL_FROM = "LorChess <no-reply@lorand77.dev>";
  const calls = stub();
  assert.equal(await mailer.send("confirm", MESSAGE), true);
  assert.equal(calls[0].url, "https://api.brevo.com/v3/smtp/email");
  assert.equal(calls[0].headers["api-key"], "xkeysib");
  assert.deepEqual(calls[0].body, {
    sender: { name: "LorChess", email: "no-reply@lorand77.dev" }, to: [{ email: "ann@example.com" }],
    subject: "Hi", textContent: "Hello", htmlContent: "<p>Hello</p>",
  });
  config.MAIL_FROM = "no-reply@lorand77.dev";
  await mailer.send("confirm", MESSAGE);
  assert.deepEqual(calls[1].body.sender, { email: "no-reply@lorand77.dev" });
});

test("a refusal or an unreachable service: false, logged with the status, never the address", async () => {
  config.MAIL_PROVIDER = "resend";
  config.MAIL_API_KEY = "re_key";
  const logs = captureLogs();
  stub(403);
  assert.equal(await mailer.send("reset", MESSAGE), false);
  globalThis.fetch = async () => { throw new TypeError("fetch failed"); };
  assert.equal(await mailer.send("reset", MESSAGE), false);
  logs.restore();
  assert.ok(logs.find("mail.failed", { kind: "reset", status: "403" }));
  assert.ok(logs.lines.some((l) => l.event === "mail.failed" && /fetch failed/.test(l.fields.err || "")));
  assert.ok(!JSON.stringify(logs.lines).includes("ann@example.com"));
});
