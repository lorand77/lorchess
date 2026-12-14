"use strict";

// Sends an email through an email service's HTTP API, with Node's own fetch:
// Resend or Brevo, chosen by MAIL_PROVIDER (src/config.js), so there is no
// SMTP client and no dependency. A VPS sending mail itself lands in spam; a
// service with the domain's DNS records set up (docs/operations.md) doesn't.
//
// Nothing about the message is logged, not even the address: a failure logs
// the service's HTTP status only (its error text can quote the address).
// The tests swap the sending for their own with setTransport.

const config = require("../config");
const log = require("../log");

const TIMEOUT_MS = 10000;

// "LorChess <no-reply@lorand77.dev>" as Brevo wants it.
function sender(from) {
  const m = /^\s*(.*?)\s*<([^>]+)>\s*$/.exec(from);
  return m ? { name: m[1] || undefined, email: m[2] } : { email: from.trim() };
}

const PROVIDERS = {
  resend: {
    url: "https://api.resend.com/emails",
    headers: (key) => ({ Authorization: `Bearer ${key}` }),
    body: (m) => ({ from: m.from, to: [m.to], subject: m.subject, text: m.text, html: m.html }),
  },
  brevo: {
    url: "https://api.brevo.com/v3/smtp/email",
    headers: (key) => ({ "api-key": key }),
    body: (m) => ({
      sender: sender(m.from), to: [{ email: m.to }], subject: m.subject, textContent: m.text, htmlContent: m.html,
    }),
  },
};

async function viaProvider(message) {
  const p = PROVIDERS[config.MAIL_PROVIDER];
  const res = await fetch(p.url, {
    method: "POST",
    headers: { "Content-Type": "application/json", Accept: "application/json", ...p.headers(config.MAIL_API_KEY) },
    body: JSON.stringify(p.body({ from: config.MAIL_FROM, ...message })),
    signal: AbortSignal.timeout(TIMEOUT_MS),
  });
  if (!res.ok) {
    const err = new Error(`${config.MAIL_PROVIDER} answered ${res.status}`);
    err.status = res.status;
    throw err;
  }
}

let transport = null;
const configured = () => !!(PROVIDERS[config.MAIL_PROVIDER] && config.MAIL_API_KEY);

// Can email be sent at all on this server?
const enabled = () => !!transport || configured();

// Send { to, subject, text, html }. Resolves true when the service took it,
// false when it failed (logged as mail.failed with `kind`, the message's
// purpose); never rejects.
async function send(kind, message) {
  try {
    if (transport) await transport(message);
    else await viaProvider(message);
    log.info("mail.sent", { kind });
    return true;
  } catch (err) {
    log.error("mail.failed", { kind, status: err.status, err: err.status ? undefined : err });
    return false;
  }
}

// Tests: replace the sending with `fn(message)` (null puts the service back).
function setTransport(fn) {
  transport = fn;
}

module.exports = { send, enabled, setTransport, PROVIDERS };
