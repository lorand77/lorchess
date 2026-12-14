"use strict";

// The Email panel on settings.html (#account): the address that can reset
// your password (src/account/). Saving sends a confirmation link; the address
// counts once it is opened, and until then the old one, if any, still does.
// Shown only where the server can send email.

(function () {
  const $ = (id) => document.getElementById(id);
  const panel = $("account");
  const status = $("emailStatus");
  const input = $("emailInput");
  const remove = $("emailRemove");
  const msg = $("emailMsg");

  function draw(v) {
    panel.hidden = !v.mail && !v.email;
    const lines = [];
    lines.push(v.email ? `Confirmed: ${v.email}` : "No email yet: if you forget your password, it can't be reset by email.");
    if (v.pending) lines.push(`Waiting for you to open the link sent to ${v.pending} (it works for 24 hours).`);
    status.textContent = lines.join(" ");
    remove.hidden = !v.email && !v.pending;
    $("emailSave").textContent = v.email ? "Change it" : "Send a confirmation link";
  }

  async function call(method, body) {
    const res = await fetch("/api/account/email", {
      method,
      credentials: "same-origin",
      headers: body ? { "Content-Type": "application/json" } : {},
      body: body ? JSON.stringify(body) : undefined,
    });
    const data = await res.json().catch(() => ({}));
    if (!res.ok) throw new Error(data.error || "Something went wrong.");
    return data;
  }

  call("GET").then((v) => {
    draw(v);
    if (location.hash === "#account" && !panel.hidden) panel.scrollIntoView();
  }).catch(() => { /* the rest of the page works without it */ });

  $("emailForm").addEventListener("submit", async (e) => {
    e.preventDefault();
    msg.textContent = "";
    try {
      const v = await call("PUT", { email: input.value.trim() });
      draw(v);
      input.value = "";
      msg.textContent = v.pending ? "Sent. Open the link in that email to confirm it." : "That's already your email.";
    } catch (err) {
      msg.textContent = err.message;
    }
  });

  remove.addEventListener("click", async () => {
    msg.textContent = "";
    try {
      draw(await call("PUT", { email: null }));
      msg.textContent = "Removed.";
    } catch (err) {
      msg.textContent = err.message;
    }
  });
})();
