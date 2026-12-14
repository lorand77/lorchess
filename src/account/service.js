"use strict";

// A player's email and the password reset it allows. The address is
// optional, used for nothing else, and only counts once confirmed: a link
// sent to it is opened (users.email is set then). A reset is asked for by
// username; if that account has a confirmed address, a link goes there, and
// the password changes only when the link is opened and a new one chosen.
// Asking changes nothing, so asking for someone else's reset only sends them
// an email, which the limits below keep to a few.
//
// Links carry a random 256-bit token; only its SHA-256 is stored
// (email_tokens). A link works once, a reset link for 30 minutes and a
// confirmation for 24 hours, and a newer link of the same kind replaces it.
// A reset link also stops working when the owner logs in with their password
// or the address changes.
//
// Limits: emails in a day altogether (MAIL_DAILY_MAX), requests per client IP
// (MAIL_IP_MAX in AUTH_WINDOW_MS), and per account a reset link every 15
// minutes and three a day, and three confirmation links a day. They are
// counted from email_tokens, so a restart doesn't reset them.

const crypto = require("crypto");
const queries = require("../db/queries");
const config = require("../config");
const mailer = require("./mailer");
const { createLimiter } = require("../auth/throttle");

const TTL = { reset: "+30 minutes", confirm: "+24 hours" };
const MAX_EMAIL = 254;
const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

const mailRequests = createLimiter(config.MAIL_IP_MAX, config.AUTH_WINDOW_MS);
setInterval(() => mailRequests.sweep(), 60 * 1000).unref();

const hashOf = (token) => crypto.createHash("sha256").update(String(token)).digest("hex");

// The address as stored (trimmed), or null if it isn't one.
function cleanEmail(input) {
  if (typeof input !== "string") return null;
  const email = input.trim();
  return email.length <= MAX_EMAIL && EMAIL_RE.test(email) ? email : null;
}

const sameEmail = (a, b) => !!a && !!b && a.toLowerCase() === b.toLowerCase();

// Why a link of `kind` can't go to account `userId` now, or null.
function sendLimit(userId, kind) {
  if (queries.countAllEmailTokens.get({ since: "-1 day" }).n >= config.MAIL_DAILY_MAX) return "daily_cap";
  const sent = (since) => queries.countEmailTokens.get({ user: userId, kind, since }).n;
  if (kind === "reset" && (sent("-15 minutes") >= 1 || sent("-1 day") >= 3)) return "account_cap";
  if (kind === "confirm" && sent("-1 day") >= 3) return "account_cap";
  return null;
}

// A new link of `kind` for `email`, replacing any still out. Returns the token.
function issue(userId, kind, email) {
  queries.purgeEmailTokens.run();
  queries.spendEmailTokens.run({ user: userId, kind });
  const token = crypto.randomBytes(32).toString("base64url");
  queries.insertEmailToken.run({ hash: hashOf(token), user: userId, kind, email, ttl: TTL[kind] });
  return token;
}

// The link goes after "#", so it never reaches the server's logs, a proxy's,
// or another site as a Referer: the page reads it and posts it.
const link = (kind, token) => `${config.APP_URL}/account.html#${kind}=${token}`;

function message(kind, username, email, token) {
  const url = link(kind, token);
  const lines = kind === "reset"
    ? [
      `Someone, hopefully you, asked to reset the password of the LorChess account ${username}.`,
      "To choose a new password, open this link within 30 minutes:",
      url,
      "If you didn't ask for this, ignore this email: your password hasn't changed.",
    ]
    : [
      `To confirm ${email} as the email of the LorChess account ${username}, open this link within 24 hours:`,
      url,
      "You'll then be able to reset your password by email if you forget it. LorChess uses this address for nothing else.",
      "If you didn't ask for this, ignore this email.",
    ];
  const esc = (s) => s.replace(/[&<>"]/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" })[c]);
  return {
    to: email,
    subject: kind === "reset" ? "Reset your LorChess password" : "Confirm your email for LorChess",
    text: lines.join("\n\n") + "\n",
    html: lines.map((l) => (l === url ? `<p><a href="${esc(url)}">${esc(url)}</a></p>` : `<p>${esc(l)}</p>`)).join("\n"),
  };
}

// Send a confirmation link for `email` to `user` ({ id, username }). Resolves
// to null once the service has it, or why not: 'account_cap', 'daily_cap',
// 'failed'.
async function sendConfirmation(user, email) {
  const limit = sendLimit(user.id, "confirm");
  if (limit) return limit;
  const token = issue(user.id, "confirm", email);
  if (await mailer.send("confirm", message("confirm", user.username, email, token))) return null;
  queries.spendEmailTokens.run({ user: user.id, kind: "confirm" });
  return "failed";
}

// A reset asked for by `username`: what became of it ('sent', 'no_email',
// 'unknown', 'deactivated', 'account_cap', 'daily_cap') and the account, if
// there is one. The email itself is sent in the background (`sending`), so
// how long the answer takes doesn't say whether one went.
function requestReset(username) {
  const user = typeof username === "string" ? queries.getUserByUsername.get(username) : null;
  if (!user || !user.password_hash) return { outcome: "unknown", user: null, sending: Promise.resolve() };
  if (user.deactivated_at) return { outcome: "deactivated", user, sending: Promise.resolve() };
  if (!user.email) return { outcome: "no_email", user, sending: Promise.resolve() };
  const limit = sendLimit(user.id, "reset");
  if (limit) return { outcome: limit, user, sending: Promise.resolve() };
  const token = issue(user.id, "reset", user.email);
  const sending = mailer.send("reset", message("reset", user.username, user.email, token)).then((ok) => {
    if (!ok) queries.spendEmailTokens.run({ user: user.id, kind: "reset" });
  });
  return { outcome: "sent", user, sending };
}

// Open a confirmation link: the address becomes the account's. Returns
// { userId, email }, or null if the link doesn't work (any more).
function confirm(token) {
  const t = queries.liveEmailToken.get({ hash: hashOf(token), kind: "confirm" });
  if (!t) return null;
  queries.setUserEmail.run(t.email, t.user_id);
  queries.spendEmailTokens.run({ user: t.user_id, kind: "confirm" });
  // Reset links went to the old address.
  queries.spendEmailTokens.run({ user: t.user_id, kind: "reset" });
  return { userId: t.user_id, email: t.email };
}

// The account a reset link is for, or null: it must still work, the account
// be active, and the address it went to still be the account's.
function resetAccount(token) {
  const t = queries.liveEmailToken.get({ hash: hashOf(token), kind: "reset" });
  if (!t) return null;
  const user = queries.getUserById.get(t.user_id);
  const email = queries.getUserEmail.get(t.user_id);
  const active = queries.getActiveUserById.get(t.user_id);
  if (!user || !active || !email || !sameEmail(email.email, t.email)) return null;
  return user;
}

// The new password is set: no reset link works any more.
function resetDone(userId) {
  queries.spendEmailTokens.run({ user: userId, kind: "reset" });
}

// Logged in with the password: they remember it, so reset links stop working.
function loggedIn(userId) {
  queries.spendEmailTokens.run({ user: userId, kind: "reset" });
}

// Remove the account's address, and any link out for it.
function removeEmail(userId) {
  queries.setUserEmail.run(null, userId);
  queries.spendEmailTokens.run({ user: userId, kind: "confirm" });
  queries.spendEmailTokens.run({ user: userId, kind: "reset" });
}

// What the account's Settings show: { email, pending, mail }.
function view(userId) {
  const row = queries.getUserEmail.get(userId);
  const pending = queries.pendingEmail.get(userId);
  return { email: (row && row.email) || null, pending: pending ? pending.email : null, mail: mailer.enabled() };
}

module.exports = {
  cleanEmail, sameEmail, sendConfirmation, requestReset, confirm, resetAccount, resetDone, loggedIn,
  removeEmail, view, mailRequests, hashOf,
};
