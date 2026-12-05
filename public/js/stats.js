"use strict";

// The profile's Stats tab: the headline numbers as stat tiles (a rating for
// each rated variant played), the record as one part-to-whole bar, two lines
// over time (the game rating's with a picker when there are several), and the
// record against LorFish level by level. profile.js has already
// fetched the data (it needs the user for the page header) and passes it in.

(window.profileTabs = window.profileTabs || {}).stats = function ({ data: d, you }) {
  function el(tag, cls, text) {
    const n = document.createElement(tag);
    if (cls) n.className = cls;
    if (text != null) n.textContent = text;
    return n;
  }

  // A stat tile: the number leads, the label explains it.
  function tile(parent, value, label, cls) {
    const t = el("div", "stat-tile" + (cls ? " " + cls : ""));
    t.append(el("div", "stat-value", value), el("div", "stat-label", label));
    parent.appendChild(t);
  }

  const pct = (v) => (v == null ? "—" : v.toFixed(1) + "%");
  const u = d.user;

  // Standard's is "Rating", as everywhere else; the others name their variant.
  const ratings = document.getElementById("ratingRow");
  for (const r of u.ratings) {
    tile(ratings, String(r.rating), r.variant === "standard" ? "Rating" : r.label + " rating");
  }
  tile(ratings, u.puzzleRating == null ? "—" : String(u.puzzleRating), "Puzzle rating");

  // --- games ---
  const g = d.games.pvp;
  const gs = document.getElementById("gameStats");
  tile(gs, String(g.played), "Played");
  tile(gs, String(g.wins), "Won", "good");
  tile(gs, String(g.losses), "Lost", "bad");
  tile(gs, String(g.draws), "Drawn");
  tile(gs, pct(g.winRate), "Win rate");

  Chart.recordBar(document.getElementById("recordBar"), g);

  const rows = document.getElementById("colourRows");
  for (const [label, r] of [["White", d.games.white], ["Black", d.games.black]]) {
    const tr = el("tr");
    for (const v of [label, r.played, r.wins, r.losses, r.draws, pct(r.winRate)]) {
      tr.appendChild(el("td", null, String(v)));
    }
    rows.appendChild(tr);
  }

  const histories = d.games.ratingHistory;
  const drawRating = (variant) => Chart.line(document.getElementById("ratingChart"), {
    points: (histories[variant] || []).map((h) => ({
      at: h.at,
      value: h.value,
      note: h.delta == null ? "" : "(" + (h.delta >= 0 ? "+" : "") + h.delta + ")",
    })),
    color: Chart.COLORS.green,
    ariaLabel: "Rating over time",
    empty: you
      ? "Your rating history starts with your next rated game against another player."
      : "No rated games against other players yet.",
  });
  const charted = u.ratings.filter((r) => (histories[r.variant] || []).length);
  const pick = document.getElementById("ratingVariant");
  if (charted.length > 1) {
    for (const r of charted) pick.add(new Option(r.label, r.variant));
    pick.addEventListener("change", () => drawRating(pick.value));
    pick.hidden = false;
  }
  drawRating(charted.length ? charted[0].variant : "standard");

  // --- puzzles ---
  const p = d.puzzles;
  const ps = document.getElementById("puzzleStats");
  tile(ps, String(p.attempted), "Attempted");
  tile(ps, String(p.solved), "Solved", "good");
  tile(ps, String(p.failed), "Failed", "bad");
  tile(ps, pct(p.successRate), "Success rate");

  Chart.line(document.getElementById("puzzleChart"), {
    points: p.history.map((h) => ({ at: h.at, value: h.value })),
    color: Chart.COLORS.violet,
    ariaLabel: "Puzzle rating over time",
    empty: you
      ? "Solve a few puzzles and your rating history appears here."
      : "No rated puzzle attempts yet.",
  });

  // --- vs LorFish ---
  const ai = d.games.ai;
  if (!ai.played) {
    document.getElementById("aiPanel").style.display = "none";
  } else {
    const as = document.getElementById("aiStats");
    tile(as, String(ai.played), "Played");
    tile(as, String(ai.wins), "Won", "good");
    tile(as, String(ai.losses), "Lost", "bad");
    tile(as, String(ai.draws), "Drawn");
    tile(as, pct(ai.winRate), "Win rate");

    // Per level, labelled from the same catalogue as the lobby's picker.
    const levelRows = document.getElementById("aiLevelRows");
    for (const r of d.games.aiByLevel || []) {
      const label = AI_LEVELS_BY_KEY.has(r.level) ? aiLevelLabel(r.level) : "Older games";
      const tr = el("tr");
      for (const v of [label, r.played, r.wins, r.losses, r.draws, pct(r.winRate)]) {
        tr.appendChild(el("td", null, String(v)));
      }
      levelRows.appendChild(tr);
    }
  }
};
