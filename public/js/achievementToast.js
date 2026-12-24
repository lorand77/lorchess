"use strict";

// "Achievement unlocked" toasts. The server sends fully described records
// ({ icon, name, tierName, desc, ... }), so this needs no catalogue. Load on any
// page that can earn something (game, puzzles, lobby) and call
// AchievementToast.show(list). A record's `share` (the percent of players who
// hold it) is said under the description, and a `hard` one is drawn in the
// hard ones' colour, as on the Achievements tab.

const AchievementToast = (function () {
  const SHOW_MS = 7000;
  let host = null;

  // chatToast.js puts its toasts in this same stack and may have made it first.
  function container() {
    if (host) return host;
    host = document.querySelector(".ach-toasts");
    if (host) return host;
    host = document.createElement("div");
    host.className = "ach-toasts";
    host.setAttribute("aria-live", "polite");
    document.body.appendChild(host);
    return host;
  }

  function show(list) {
    if (!Array.isArray(list) || !list.length) return;
    list.forEach((a, i) => setTimeout(() => one(a), i * 600));
  }

  function one(a) {
    const box = document.createElement("a");
    box.className = "ach-toast" + (a.hard ? " hard" : "");
    box.href = "/profile.html#achievements";
    box.title = "See all achievements";

    const icon = document.createElement("span");
    icon.className = "ach-toast-icon";
    icon.textContent = a.icon || "🏅";

    const body = document.createElement("span");
    body.className = "ach-toast-body";
    const head = document.createElement("span");
    head.className = "ach-toast-head";
    // "Upgraded" only when a lower tier was already held; a first award that
    // lands straight at a higher tier is still an unlock.
    head.textContent = a.upgraded ? "Achievement upgraded" : "Achievement unlocked";
    const name = document.createElement("span");
    name.className = "ach-toast-name";
    name.textContent = a.name + (a.tierName ? " · " + a.tierName : "");
    const desc = document.createElement("span");
    desc.className = "ach-toast-desc";
    desc.textContent = a.desc || "";
    body.append(head, name, desc);
    if (typeof a.share === "number") {
      const share = document.createElement("span");
      share.className = "ach-toast-share";
      share.textContent = shareText(a.share);
      body.append(share);
    }
    box.append(icon, body);

    container().appendChild(box);
    requestAnimationFrame(() => box.classList.add("show"));
    setTimeout(() => {
      box.classList.remove("show");
      setTimeout(() => box.remove(), 400);
    }, SHOW_MS);
  }

  // "Only 2.5% of players have this", "41% of players have this".
  function shareText(p) {
    const n = p >= 10 ? String(Math.round(p)) : p < 0.1 ? "<0.1" : String(Number(p.toFixed(1)));
    return (p <= 10 ? "Only " : "") + n + "% of players have this";
  }

  return { show };
})();
