"use strict";

// How long a password may be, in one place for everything that sets one:
// registration (src/auth/routes.js), a reset by email (src/account/routes.js)
// and the ops script (src/db/setPassword.js).

const MIN_PASSWORD = 6;
// No real password is longer; the cap keeps argon2 from being fed megabytes.
const MAX_PASSWORD = 128;

const passwordProblem = (password) =>
  typeof password !== "string" || password.length < MIN_PASSWORD || password.length > MAX_PASSWORD
    ? `Password must be ${MIN_PASSWORD}–${MAX_PASSWORD} characters.`
    : null;

module.exports = { MIN_PASSWORD, MAX_PASSWORD, passwordProblem };
