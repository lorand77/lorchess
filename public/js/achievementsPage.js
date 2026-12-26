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
// Each card says what share of players hold it: a tiered one at the tier
// held (Bronze while locked), every tier's share in its pip's tooltip. The
// hard ones, set by hand in the catalogue (isHard), are drawn in their own
// colour and tagged. A hidden one not yet earned shows its share (how rare,
// not what it takes) but not that it is hard. On someone else's profile no
// hidden one shows either: the shares of the rest would tell which they have.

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
    const shownTier = tier || 1;
    const open = !secret && !veiled;
    const hard = open && isHard(a, shownTier);
    const c = el("div", "ach-card" + (locked ? " locked" : "") + (tier >= max && !locked ? " maxed" : "")
      + (hard ? " hard" : ""));

    c.appendChild(el("div", "ach-icon", secret || veiled ? "❔" : a.icon));

    const body = el("div", "ach-body");
    const name = el("div", "ach-name", secret ? "???" : veiled ? "Hidden achievement (earned)" : a.name);
    if (hard) {
      const tag = el("span", "ach-hard-tag", "Hard");
      tag.title = a.tiers ? `${TIER_NAMES[shownTier - 1]} is one of the hard ones` : "One of the hard ones";
      name.appendChild(tag);
    }
    body.appendChild(name);
    if (a.season) {
      const s = SEASONS[a.season];
      const on = seasonWindow(a.season, today);
      body.appendChild(el("div", "ach-season small", `${s.icon} ${s.label}` + (on ? ` · until ${fmtDay(on.end)}` : "")));
    }
    body.appendChild(el("div", "ach-desc", secret ? "Hidden achievement." : veiled ? "Which one is a secret."
      : describeAchievement(a, locked ? 1 : tier)));
    const held = (open || (secret && you)) && share(a, shownTier);
    if (held) {
      const line = el("div", "ach-share small" + (hard ? " hard" : ""),
        (a.tiers ? TIER_NAMES[shownTier - 1] + ": " : "") + held.text);
      line.title = held.title;
      body.appendChild(line);
    }

    if (a.tiers && !secret && !veiled) {
      const pips = el("div", "ach-tiers");
      a.tiers.forEach((n, i) => {
        const p = el("span", "ach-pip" + (i < tier ? " on" : "") + (isHard(a, i + 1) ? " hard" : ""), "");
        const s = share(a, i + 1);
        p.title = TIER_NAMES[i] + ": " + describeAchievement(a, i + 1)
          + (s ? " (" + s.text + ")" : "") + (isHard(a, i + 1) ? " Hard." : "");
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

  // What share of players hold `a` at `tier` or above, as { text, title },
  // or null before anyone has finished a game.
  function share(a, tier) {
    const r = data.rarity;
    if (!r || !r.players) return null;
    const row = r.held[a.key];
    const n = (row && row[tier - 1]) || 0;
    const of = `${n} of ${r.players} ${r.players === 1 ? "player" : "players"} who have finished a game`;
    return { text: n ? pct(n, r.players) + " of players" : "No player yet", title: of };
  }

  // 41%, 2.5%, 3%, <0.1%: a decimal only under 10%, and only if not .0.
  function pct(n, of) {
    const p = (100 * n) / of;
    if (p >= 10) return Math.round(p) + "%";
    return (p < 0.1 ? "<0.1" : String(Number(p.toFixed(1)))) + "%";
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
