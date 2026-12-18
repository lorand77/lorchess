"use strict";

// The profile's Achievements tab: the whole catalogue, grouped, with what this
// user has earned. On someone else's profile only their earned badges are
// returned; the locked ones still render so the tab reads the same. On your
// own, each earned one offers its icon as your flair, shown after your name
// wherever players are listed (src/achievements/flair.js); the one worn is
// marked, and can be taken off. A seasonal challenge shows only while its
// season is on (UTC) or once earned, with its season and when it ends.
// A hidden achievement someone else has earned shows as earned, but not
// which one: no icon, no name (most names say what it takes), no game. The
// count says how many they have found; what they are is for each player to
// find out.

(window.profileTabs = window.profileTabs || {}).achievements = async function ({ you, userId }) {
  const content = document.getElementById("achContent");
  const summary = document.getElementById("achSummary");

  const url = you ? "/api/achievements/me" : "/api/achievements/user/" + encodeURIComponent(userId);

  let data;
  try {
    const res = await fetch(url, { credentials: "same-origin" });
    if (res.status === 401) { location.replace("/login.html"); return; }
    if (!res.ok) throw new Error("HTTP " + res.status);
    data = await res.json();
  } catch (e) {
    summary.textContent = "Failed to load achievements.";
    return;
  }

  // Something time-based (the anniversary) may have just been awarded.
  if (you && data.fresh && data.fresh.length) AchievementToast.show(data.fresh);

  const earned = {};
  for (const e of data.earned) earned[e.key] = e;
  let worn = data.flair || null;

  const today = new Date().toISOString().slice(0, 10);
  const shown = (a) => !a.season || !!earned[a.key] || !!seasonWindow(a.season, today);
  const listed = ACHIEVEMENTS.filter(shown);
  const total = listed.length;
  const got = listed.filter((a) => earned[a.key]).length;
  const maxed = listed.filter((a) => earned[a.key] && earned[a.key].tier >= maxTier(a)).length;
  summary.textContent = `${got} of ${total} unlocked · ${maxed} at the highest tier`;

  draw();

  function draw() {
    content.innerHTML = "";
    for (const g of GROUPS) {
      const items = listed.filter((a) => a.group === g.key);
      if (!items.length) continue;
      const panel = el("section", "panel");
      const h = el("h2", "", g.title + " ");
      h.appendChild(el("span", "count", `${items.filter((a) => earned[a.key]).length}/${items.length}`));
      panel.appendChild(h);
      if (g.key === "hidden") {
        panel.appendChild(el("p", "muted small ach-hint", "These reveal themselves only once earned."));
      }
      if (g.key === "seasonal") {
        panel.appendChild(el("p", "muted small ach-hint",
          "Only while their season is on. Do more within one season for Silver and Gold; a tier reached is yours to keep."));
      }
      const grid = el("div", "ach-grid");
      for (const a of items) grid.appendChild(card(a, earned[a.key]));
      panel.appendChild(grid);
      content.appendChild(panel);
    }
  }

  function card(a, e) {
    const locked = !e;
    const secret = locked && a.hidden;
    const veiled = !you && !locked && a.hidden;
    const tier = e ? e.tier : 0;
    const max = maxTier(a);
    const c = el("div", "ach-card" + (locked ? " locked" : "") + (tier >= max && !locked ? " maxed" : ""));

    c.appendChild(el("div", "ach-icon", secret || veiled ? "❔" : a.icon));

    const body = el("div", "ach-body");
    body.appendChild(el("div", "ach-name", secret ? "???" : veiled ? "Hidden achievement (earned)" : a.name));
    if (a.season) {
      const s = SEASONS[a.season];
      const on = seasonWindow(a.season, today);
      body.appendChild(el("div", "ach-season small", `${s.icon} ${s.label}` + (on ? ` · until ${fmtDay(on.end)}` : "")));
    }
    body.appendChild(el("div", "ach-desc", secret ? "Hidden achievement." : veiled ? "Which one is a secret."
      : describeAchievement(a, locked ? 1 : tier)));

    if (a.tiers && !secret && !veiled) {
      const pips = el("div", "ach-tiers");
      a.tiers.forEach((n, i) => {
        const p = el("span", "ach-pip" + (i < tier ? " on" : ""), "");
        p.title = TIER_NAMES[i] + ": " + describeAchievement(a, i + 1);
        pips.appendChild(p);
      });
      const label = el("span", "ach-tier-label", tier ? TIER_NAMES[tier - 1] : "Locked");
      pips.appendChild(label);
      body.appendChild(pips);
    }

    if (e) {
      const meta = el("div", "ach-meta muted small");
      meta.appendChild(document.createTextNode("Earned " + fmtDate(e.earned_at)));
      if (e.game_id && !veiled) {
        meta.appendChild(document.createTextNode(" · "));
        const link = el("a", "nav-link", "view game →");
        link.href = "/replay.html?id=" + e.game_id;
        meta.appendChild(link);
      }
      body.appendChild(meta);
      if (you) body.appendChild(flairButton(a));
    }
    if (worn === a.key) c.classList.add("worn");
    c.appendChild(body);
    return c;
  }

  // Wear this achievement's icon after your name, or take it off.
  function flairButton(a) {
    const on = worn === a.key;
    const b = el("button", "flair-btn small", on ? "✓ Your flair — take off" : "Use as flair");
    b.type = "button";
    b.title = on ? "Stop showing " + a.icon + " after your name" : "Show " + a.icon + " after your name wherever players are listed";
    b.addEventListener("click", async () => {
      b.disabled = true;
      const key = on ? null : a.key;
      try {
        const res = await fetch("/api/achievements/flair", {
          method: "PUT",
          credentials: "same-origin",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ key }),
        });
        const out = await res.json().catch(() => ({}));
        if (!res.ok) throw new Error(out.error || "HTTP " + res.status);
        worn = key;
        if (window.currentUser && window.renderUserBar) {
          window.currentUser.flair = out.view;
          window.renderUserBar(window.currentUser);
        }
        // The profile's heading wears it too.
        const heading = document.getElementById("profileName");
        if (heading) {
          for (const old of heading.querySelectorAll(".flair-icon")) old.remove();
          if (out.view) heading.appendChild(flairBadge(out.view));
        }
        draw();
      } catch (e) {
        b.disabled = false;
        b.textContent = "Couldn't change it — try again";
      }
    });
    return b;
  }

  // "2027-02-28" as "28 Feb".
  function fmtDay(ymd) {
    return new Date(ymd + "T00:00:00Z").toLocaleDateString(undefined, { day: "numeric", month: "short", timeZone: "UTC" });
  }

  // SQLite datetime('now') is UTC like "2026-06-26 13:35:07".
  function fmtDate(s) {
    if (!s) return "";
    const d = new Date(s.replace(" ", "T") + "Z");
    return isNaN(d) ? s : d.toLocaleDateString();
  }

  function el(tag, cls, text) {
    const node = document.createElement(tag);
    if (cls) node.className = cls;
    if (text != null) node.textContent = text;
    return node;
  }
};
