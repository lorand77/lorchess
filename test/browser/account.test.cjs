"use strict";

// Email and the reset by email in the pages: the optional field at sign-up,
// the confirmation link, the Email panel in Settings, "Forgot your
// password?", the reset link (opened in a tab already on account.html, where
// only the hash changes), the old session logged out, the new password
// working, and the lobby's one-time nudge. Emails go to an outbox.
process.env.MAIL_IP_MAX = "1000";
const { test, before, after } = require("node:test");
const assert = require("node:assert/strict");
const { startServer, openBrowser, uniqueName } = require("./helpers.cjs");
const mailer = require("../../src/account/mailer");

let srv, browser;
const outbox = [];
before(async () => {
  mailer.setTransport(async (m) => { outbox.push(m); });
  srv = await startServer();
  browser = await openBrowser();
});
after(async () => {
  mailer.setTransport(null);
  if (browser) await browser.close();
  if (srv) await srv.close();
});

const linkOf = (m) => m.text.match(/\/account\.html#\S+/)[0];
async function newPage(t) {
  const page = await browser.newPage();
  const errors = [];
  page.on("pageerror", (e) => errors.push(e.message));
  t.after(() => assert.deepEqual(errors, [], "browser exceptions"));
  return page;
}
async function signUp(page, username, email) {
  await page.goto(srv.baseUrl + "/login.html");
  await page.locator("#emailField:not([hidden])").waitFor();
  await page.fill("#username", username);
  await page.fill("#password", "hunter22");
  if (email) await page.fill("#email", email);
  await page.click("#registerBtn");
  await page.waitForURL(/lobby/);
}

test("sign up with an email, confirm it, forget the password and reset it", async (t) => {
  const page = await newPage(t);
  const username = uniqueName("pw");
  await signUp(page, username, `${username}@example.com`);
  await assert.doesNotReject(async () => { while (!outbox.length) await new Promise((r) => setTimeout(r, 50)); });
  assert.equal(await page.locator("#emailNudge").isHidden(), true, "no nudge while a link is out");

  await page.goto(srv.baseUrl + linkOf(outbox.pop()));
  await page.locator("#message", { hasText: "Confirmed" }).waitFor();
  assert.equal(new URL(page.url()).hash, "", "the token is out of the address bar");
  await page.goto(srv.baseUrl + "/settings.html#account");
  await page.locator("#emailStatus", { hasText: `Confirmed: ${username}@example.com` }).waitFor();

  const other = await newPage(t);
  await other.goto(srv.baseUrl + "/account.html");
  await other.fill("#forgotUser", username);
  await other.click("#forgotForm button");
  await other.locator("#message", { hasText: "on its way" }).waitFor();
  await other.goto(srv.baseUrl + linkOf(outbox.find((m) => /Reset/.test(m.subject))));
  await other.fill("#newPassword", "brandnew22");
  await other.fill("#newPassword2", "brandnew22");
  await other.click("#resetForm button");
  await other.locator("#message", { hasText: "Your password is changed" }).waitFor();

  await page.goto(srv.baseUrl + "/lobby.html");
  await page.waitForURL(/login/);
  await page.fill("#username", username);
  await page.fill("#password", "brandnew22");
  await page.click("#loginBtn");
  await page.waitForURL(/lobby/);
});

test("a player with no email sees the nudge until they close it", async (t) => {
  const page = await newPage(t);
  await signUp(page, uniqueName("nudge"));
  await page.locator("#emailNudge").waitFor({ state: "visible" });
  await page.click("#emailNudgeClose");
  await page.reload();
  await page.waitForTimeout(1000);
  assert.equal(await page.locator("#emailNudge").isVisible(), false);
});
