"use strict";

// account.html: the links sent by email land here, and so does "Forgot your
// password?". The page's hash says which (src/account/service.js puts the
// token after "#", so it never reaches a server log or another site):
//   #reset=<token>    choose a new password  -> POST /api/account/reset
//   #confirm=<token>  confirm an email       -> POST /api/account/email/confirm
//   (none)            ask for a reset link   -> POST /api/account/forgot
// The token is taken out of the address bar as soon as it is read.

(function () {
  const $ = (id) => document.getElementById(id);
  const errorEl = $("error");
  const messageEl = $("message");

  const m = /^#(reset|confirm)=([A-Za-z0-9_-]+)$/.exec(location.hash);
  const kind = m ? m[1] : null;
  const token = m ? m[2] : null;
  if (m) history.replaceState(null, "", location.pathname);
  // A link opened in a tab already on this page changes only the hash, and
  // nothing reloads by itself.
  window.addEventListener("hashchange", () => location.reload());

  async function post(url, body) {
    const res = await fetch(url, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      credentials: "same-origin",
      body: JSON.stringify(body),
    });
    const data = await res.json().catch(() => ({}));
    if (!res.ok) throw new Error(data.error || "Something went wrong.");
    return data;
  }

  function show(err, msg) {
    errorEl.textContent = err || "";
    messageEl.textContent = msg || "";
  }

  if (kind === "confirm") {
    $("confirmNote").hidden = false;
    post("/api/account/email/confirm", { token })
      .then((d) => { $("confirmNote").hidden = true; show("", `Confirmed: ${d.email} can now reset your password.`); })
      .catch((e) => { $("confirmNote").hidden = true; show(e.message); });
    return;
  }

  if (kind === "reset") {
    const form = $("resetForm");
    form.hidden = false;
    form.addEventListener("submit", async (e) => {
      e.preventDefault();
      const password = $("newPassword").value;
      if (password !== $("newPassword2").value) return show("The two passwords aren't the same.");
      const button = form.querySelector("button");
      button.disabled = true;
      try {
        await post("/api/account/reset", { token, password });
        form.hidden = true;
        show("", "Your password is changed. Sign in with it now.");
      } catch (err) {
        show(err.message);
        button.disabled = false;
      }
    });
    return;
  }

  const form = $("forgotForm");
  form.hidden = false;
  fetch("/api/account/options", { credentials: "same-origin" })
    .then((r) => (r.ok ? r.json() : null))
    .then((o) => { if (o && !o.mail) { form.hidden = true; $("noMail").hidden = false; } })
    .catch(() => { /* the form still answers */ });
  form.addEventListener("submit", async (e) => {
    e.preventDefault();
    const button = form.querySelector("button");
    button.disabled = true;
    try {
      const d = await post("/api/account/forgot", { username: $("forgotUser").value.trim() });
      show("", d.message);
    } catch (err) {
      show(err.message);
    } finally {
      button.disabled = false;
    }
  });
})();
