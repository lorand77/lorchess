"use strict";

// Builds the Express app and the HTTP server, with Socket.IO attached, but
// does not listen. src/server.js is the entry point that listens; the
// integration tests boot the very same thing on a random port.

const crypto = require("crypto");
const http = require("http");
const path = require("path");
const express = require("express");
const log = require("./log");
const sessionMiddleware = require("./auth/session");
const { requireSameOrigin } = require("./auth/sameOrigin");
const authRoutes = require("./auth/routes");
const gameRoutes = require("./game/routes");
const leaderboardRoutes = require("./game/leaderboard");
const friendRoutes = require("./friends/routes");
const settingsRoutes = require("./settings/routes");
const puzzleRoutes = require("./puzzles/routes");
const membershipRoutes = require("./membership/routes");
const statsRoutes = require("./stats/routes");
const achievementRoutes = require("./achievements/routes");
const accountRoutes = require("./account/routes");
const { attachSockets } = require("./game/socket");
const { health } = require("./health");

// At or over this, a request is logged as a warning.
const SLOW_MS = 1000;

// One http.request line per /api request, written once the response is done
// or the client gave up, and req.log for the handlers, which carries the same
// request id. The user is read again at the end: login creates it, logout
// ends it. See "Logging" in docs/design.md.
function requestLog(req, res, next) {
  const started = performance.now();
  const user = req.session.userId;
  const name = req.session.username;
  req.log = log.child({ req: crypto.randomBytes(4).toString("hex"), user, name });
  res.on("close", () => {
    const status = res.statusCode;
    const ms = Math.round(performance.now() - started);
    const level = status >= 500 ? "error" : ms >= SLOW_MS ? "warn" : "info";
    req.log[level]("http.request", {
      user: req.session?.userId ?? user,
      name: req.session?.username ?? name,
      method: req.method,
      // The pattern, never the URL: lines group by endpoint and nothing the
      // client put in the path or query string is written.
      route: req.route && req.mount ? req.mount + String(req.route.path) : "unmatched",
      status,
      ms,
      aborted: res.writableFinished ? undefined : true,
    });
  });
  next();
}

// The Content-Security-Policy on every Express response; see "Security
// headers" in docs/design.md. Scripts only from our own files, so an injected
// <script> or onclick= never runs ('wasm-unsafe-eval' is for Stockfish).
// Inline style attributes are allowed: CSS cannot run code. No framing, so
// another site (lorciv included) cannot overlay LorChess and steal clicks.
// A route may replace it with a stricter one (the uploaded-image route does).
const CSP = [
  "default-src 'self'",
  "script-src 'self' 'wasm-unsafe-eval'",
  "style-src 'self' 'unsafe-inline'",
  "object-src 'none'",
  "base-uri 'none'",
  "form-action 'self'",
  "frame-ancestors 'none'",
].join("; ");

// Opener: a page on another origin (lorciv included) that opens LorChess in a
// window gets a dead handle, so it cannot navigate that tab or probe it.
// Resource: no other origin may embed our responses (an <img> of an uploaded
// asset would tell it whether the visitor is signed in).
function securityHeaders(req, res, next) {
  res.set({
    "Content-Security-Policy": CSP,
    "Cross-Origin-Opener-Policy": "same-origin",
    "Cross-Origin-Resource-Policy": "same-origin",
  });
  next();
}

// Errors no handler dealt with: Express 5 passes thrown errors and rejected
// promises here. Logged with the request id and the stack, answered with
// neither. Express's own handler would print to stderr, outside the log.
// body-parser's errors (malformed JSON, oversized body) are the client's.
function errorHandler(err, req, res, next) {
  if (res.headersSent) return next(err);
  const status = err.status >= 400 && err.status < 500 ? err.status : 500;
  if (status === 500) (req.log || log).error("http.unhandled", { err });
  res.status(status).json({ error: status === 500 ? "Server error." : "Bad request." });
}

function createServer() {
  const app = express();

  // Behind a TLS-terminating reverse proxy in prod (Caddy on the EC2 server).
  // Trust one proxy hop so req.secure reflects the real HTTPS connection via
  // X-Forwarded-Proto — required for the session cookie's secure:"auto" to
  // activate over HTTPS.
  app.set("trust proxy", 1);

  app.use(securityHeaders);

  // Ahead of the session and the request log: an uptime check every few
  // minutes needs neither a session lookup nor a log line.
  app.get("/health", health);

  // --- API: JSON body parsing, sessions, auth + game routes ---
  app.use(sessionMiddleware);
  app.use("/api", requestLog);
  app.use("/api", requireSameOrigin);
  app.use(express.json());
  // Routers are mounted through here so the request log can name the route
  // even after an error has left its router (Express resets req.baseUrl on
  // the way out).
  const api = (mount, router) =>
    app.use(mount, (req, res, next) => { req.mount = mount; next(); }, router);
  api("/api", authRoutes);
  api("/api/games", gameRoutes);
  api("/api/leaderboard", leaderboardRoutes);
  api("/api/friends", friendRoutes);
  api("/api/settings", settingsRoutes);
  api("/api/puzzles", puzzleRoutes);
  api("/api/membership", membershipRoutes);
  api("/api/stats", statsRoutes);
  api("/api/achievements", achievementRoutes);
  api("/api/account", accountRoutes);

  // --- Static assets ---
  // Single source of truth for the engine: chess.js / lorfish.js live only in
  // src/shared and are served at /js/*. Mounted before the public static handler
  // so /js/chess.js and /js/lorfish.js resolve here, while /js/ui.js, etc. fall
  // through to public/js below.
  app.use("/js", express.static(path.join(__dirname, "shared")));

  // My Games, Achievements and Friends used to be pages of their own; they are
  // tabs of profile.html now. Keep old bookmarks and links landing on the tab.
  app.get("/history.html", (req, res) => res.redirect("/profile.html#games"));
  app.get("/friends.html", (req, res) => res.redirect("/profile.html#friends"));
  app.get("/achievements.html", (req, res) => {
    const user = Number(req.query.user);
    const who = Number.isInteger(user) && user > 0 ? "?id=" + user : "";
    res.redirect("/profile.html" + who + "#achievements");
  });

  // Static UI (login.html, lobby.html, game.html, css, assets, public/js/*).
  app.use(express.static(path.join(__dirname, "..", "public")));
  app.use(errorHandler);

  // Wrap Express in an http.Server so Socket.IO can share the same port.
  const server = http.createServer(app);
  const io = attachSockets(server);
  app.set("io", io); // Auth routes revoke sockets when their session ends.
  return { app, server, io };
}

module.exports = { createServer };
