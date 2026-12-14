"use strict";

// The account's email and the password reset by email (src/account/service.js).
//
//   GET  /api/account/options        -> { mail }   whether email can be sent here (anyone)
//   GET  /api/account/email          -> { email, pending, mail }       (signed in)
//   PUT  /api/account/email          { email }  send a confirmation link; null removes it
//   POST /api/account/email/confirm  { token }  from the link: the address becomes the account's
//   POST /api/account/forgot         { username }  a reset link to its confirmed address, if any
//   POST /api/account/reset          { token, password }  from the link: the new password
//
// /forgot answers the same whether or not the account exists or has an
// address, so it tells nobody which do. A reset logs every session of the
// account out, the one that asked included.

const express = require("express");
const argon2 = require("argon2");
const db = require("../db/index");
const queries = require("../db/queries");
const service = require("./service");
const mailer = require("./mailer");
const { requireAuth } = require("../auth/middleware");
const { acquireHashSlot } = require("../auth/throttle");
const { passwordProblem } = require("../auth/passwordPolicy");

const router = express.Router();

const NO_MAIL = { error: "Email isn't set up on this server yet." };
const TOO_MANY = { error: "Too many emails asked for. Try again later." };
const DEAD_LINK = { error: "That link has expired or was already used." };
const FORGOT_SENT = {
  ok: true,
  message: "If that account has a confirmed email, a link to reset its password is on its way. It works for 30 minutes.",
};

// Every session of the account ends, and its sockets close. The sessions
// table is the session store's, so this SQL isn't in queries.js (see
// src/db/deactivate.js).
function endSessions(req, userId) {
  const rows = db.prepare("SELECT sid FROM sessions WHERE json_extract(sess, '$.userId') = ?").all(userId);
  db.prepare("DELETE FROM sessions WHERE json_extract(sess, '$.userId') = ?").run(userId);
  for (const { sid } of rows) req.app.get("io").in(`session:${sid}`).disconnectSockets(true);
  return rows.length;
}

// Per client IP, both kinds of request together.
function throttled(req, res, kind) {
  if (service.mailRequests.blocked(req.ip)) {
    req.log.warn("auth.throttled", { kind, ip: req.ip });
    res.status(429).json(TOO_MANY);
    return true;
  }
  service.mailRequests.hit(req.ip);
  return false;
}

router.get("/options", (req, res) => res.json({ mail: mailer.enabled() }));

router.get("/email", requireAuth, (req, res) => res.json(service.view(req.session.userId)));

router.put("/email", requireAuth, async (req, res) => {
  const uid = req.session.userId;
  const given = req.body && req.body.email;
  if (given === null || given === "") {
    service.removeEmail(uid);
    req.log.info("account.email_removed");
    return res.json(service.view(uid));
  }
  const email = service.cleanEmail(given);
  if (!email) return res.status(400).json({ error: "That doesn't look like an email address." });
  if (!mailer.enabled()) return res.status(503).json(NO_MAIL);
  const current = service.view(uid);
  if (service.sameEmail(current.email, email)) return res.json(current);
  if (throttled(req, res, "email")) return;
  const why = await service.sendConfirmation({ id: uid, username: req.session.username }, email);
  req.log.info("account.confirm_requested", { outcome: why || "sent" });
  if (why === "failed") return res.status(502).json({ error: "The email couldn't be sent. Try again later." });
  if (why) return res.status(429).json(TOO_MANY);
  return res.json(service.view(uid));
});

router.post("/email/confirm", (req, res) => {
  const done = service.confirm(req.body && req.body.token);
  if (!done) return res.status(400).json(DEAD_LINK);
  req.log.info("account.email_confirmed", { user: done.userId });
  return res.json({ ok: true, email: done.email });
});

router.post("/forgot", (req, res) => {
  if (!mailer.enabled()) return res.status(503).json(NO_MAIL);
  if (throttled(req, res, "reset")) return;
  // What was typed is never logged (it may be a password); an account is
  // named by its own record.
  const { outcome, user } = service.requestReset(req.body && req.body.username);
  req.log.info("auth.reset_requested", { user: user ? user.id : undefined, name: user ? user.username : undefined, outcome, ip: req.ip });
  return res.json(FORGOT_SENT);
});

router.post("/reset", async (req, res) => {
  const { token, password } = req.body || {};
  const problem = passwordProblem(password);
  if (problem) return res.status(400).json({ error: problem });
  const user = service.resetAccount(token);
  if (!user) return res.status(400).json(DEAD_LINK);
  const release = acquireHashSlot();
  if (!release) {
    req.log.warn("auth.busy", { kind: "reset" });
    return res.status(503).json({ error: "The server is busy. Try again in a moment." });
  }
  let hash;
  try {
    hash = await argon2.hash(password);
  } finally {
    release();
  }
  // Checked again: the link may have been used while the hash was made.
  if (!service.resetAccount(token)) return res.status(400).json(DEAD_LINK);
  queries.setPasswordHash.run(hash, user.id);
  service.resetDone(user.id);
  const ended = endSessions(req, user.id);
  req.log.info("auth.password_reset", { user: user.id, name: user.username, ended, ip: req.ip });
  return res.json({ ok: true });
});

module.exports = router;
