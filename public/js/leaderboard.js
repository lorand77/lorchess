"use strict";

// Renders GET /api/leaderboard as a ranked table, highlights the current
// user's row, and puts a friend control (Add / Requested / Accept / Friends)
// on every other row. A picker above it chooses whose rating the Rating
// column shows: Standard's, or another rated variant's (each has its own),
// which lists only the players who have one. The record against other players and the one against
// LorFish sit side by side under a group heading. Column headings sort the table; the sorting itself is
// done by the server, which only ever returns the top 100 for the chosen
// column. Built with DOM nodes, not HTML strings: usernames are user-supplied.

// [heading, sort key sent to the server (null = not sortable), cell class,
//  group heading above it ("" = none)]
const COLUMNS = [
  ["#", null, "", ""], ["Player", "player", "", ""], ["Rating", "rating", "num", ""],
  ["Puzzles", "puzzles", "num", ""],
  ["Games", "games", "num", "vs players"], ["W", "wins", "num", "vs players"],
  ["L", "losses", "num", "vs players"], ["D", "draws", "num", "vs players"],
  ["Games", "ai_games", "num lb-group-start", "vs LorFish"], ["W", "ai_wins", "num", "vs LorFish"],
  ["L", "ai_losses", "num", "vs LorFish"], ["D", "ai_draws", "num", "vs LorFish"],
  ["", null, "", ""],
];

(async function () {
  const content = document.getElementById("leaderboardContent");

  let sort = "rating";
  let dir = "desc";
  let variant = "standard";
  const lbUrl = () => "/api/leaderboard?variant=" + variant + "&sort=" + sort + "&dir=" + dir;

  let user, rows;
  try {
    const [meRes, lbRes] = await Promise.all([
      fetch("/api/me", { credentials: "same-origin" }),
      fetch(lbUrl(), { credentials: "same-origin" }),
      Friends.load(),
    ]);
    if (meRes.status === 401 || lbRes.status === 401) {
      location.replace("/login.html");
      return;
    }
    user = await meRes.json();
    window.currentUser = window.currentUser || user; // Friends.button needs my id
    rows = await lbRes.json();
  } catch (e) {
    content.textContent = "Failed to load the leaderboard.";
    return;
  }

  if (!rows.length) {
    content.innerHTML = "";
    content.appendChild(el("p", "muted", "Nobody here yet."));
    return;
  }

  const errorEl = el("p", "lobby-error");
  content.innerHTML = "";
  content.appendChild(errorEl);
  const picker = el("label", "lb-variant", "Rating in ");
  const variantSelect = el("select");
  variantSelect.id = "lbVariant";
  for (const v of VARIANTS.filter((v) => v.rateable)) variantSelect.add(new Option(v.label, v.key));
  variantSelect.addEventListener("change", () => {
    variant = variantSelect.value;
    reload();
  });
  picker.appendChild(variantSelect);
  content.appendChild(picker);
  const tableHost = el("div", "table-scroll");
  tableHost.tabIndex = 0;
  tableHost.setAttribute("role", "region");
  tableHost.setAttribute("aria-label", "Leaderboard table");
  content.appendChild(tableHost);
  render();

  // Clicking the sorted column flips it; any other column starts the way it
  // reads best (names A→Z, numbers biggest first). Only the latest click's
  // response is drawn, so fast clicking can't leave an older order on screen.
  let latest = 0;
  function sortBy(key) {
    if (key === sort) dir = dir === "asc" ? "desc" : "asc";
    else { sort = key; dir = key === "player" ? "asc" : "desc"; }
    reload();
  }

  async function reload() {
    const ticket = ++latest;
    render(); // show the new arrow straight away
    try {
      const res = await fetch(lbUrl(), { credentials: "same-origin" });
      if (res.status === 401) { location.replace("/login.html"); return; }
      if (!res.ok) throw new Error();
      const next = await res.json();
      if (ticket !== latest) return;
      rows = next;
      render();
    } catch (e) {
      if (ticket === latest) showError("Couldn't load the leaderboard.");
    }
  }

  function showError(msg) {
    errorEl.textContent = msg || "";
    if (msg) setTimeout(() => { errorEl.textContent = ""; }, 4000);
  }

  function render() {
    if (!rows.length) {
      const label = variantSelect.options[variantSelect.selectedIndex].text;
      tableHost.innerHTML = "";
      tableHost.appendChild(el("p", "muted", "Nobody has played " + label + " rated yet."));
      return;
    }
    const table = el("table", "history-table lb-table");
    const thead = el("thead");
    // Group headings, each spanning its run of columns.
    const gr = el("tr", "lb-groups");
    COLUMNS.forEach(([, , , group], i) => {
      if (i > 0 && COLUMNS[i - 1][3] === group) {
        gr.lastChild.colSpan++;
        return;
      }
      const th = el("th", group ? "lb-group" : "", group);
      if (group) th.scope = "colgroup";
      gr.appendChild(th);
    });
    thead.appendChild(gr);
    const hr = el("tr");
    for (const [label, key, cls] of COLUMNS) {
      const th = el("th", cls);
      if (key) {
        const active = key === sort;
        const b = el("button", "lb-sort", label);
        b.type = "button";
        if (active) {
          th.classList.add("sorted");
          th.setAttribute("aria-sort", dir === "asc" ? "ascending" : "descending");
          b.appendChild(el("span", "lb-arrow", dir === "asc" ? "▲" : "▼"));
        }
        b.addEventListener("click", () => sortBy(key));
        th.appendChild(b);
      } else {
        th.textContent = label;
      }
      hr.appendChild(th);
    }
    thead.appendChild(hr);
    table.appendChild(thead);

    const tbody = el("tbody");
    rows.forEach((r, i) => {
      const tr = el("tr", r.id === user.id ? "me" : "");
      tr.appendChild(el("td", "rank", String(i + 1)));

      const who = el("td");
      who.appendChild(playerLink(r.id, r.username));
      if (r.member) who.appendChild(memberBadge());
      if (r.flair) who.appendChild(flairBadge(r.flair));
      if (r.id === user.id) who.appendChild(el("span", "tag you", "you"));
      tr.appendChild(who);

      tr.appendChild(el("td", "num rating-cell", String(r.rating)));
      tr.appendChild(el("td", "num", String(r.puzzle_rating)));
      tr.appendChild(el("td", "num", String(r.games)));
      tr.appendChild(el("td", "num out-win", String(r.wins)));
      tr.appendChild(el("td", "num out-loss", String(r.losses)));
      tr.appendChild(el("td", "num out-draw", String(r.draws)));
      tr.appendChild(el("td", "num lb-group-start", String(r.ai_games)));
      tr.appendChild(el("td", "num out-win", String(r.ai_wins)));
      tr.appendChild(el("td", "num out-loss", String(r.ai_losses)));
      tr.appendChild(el("td", "num out-draw", String(r.ai_draws)));

      const ctl = el("td", "friend-cell");
      ctl.appendChild(Friends.button(r.id, render, { onError: showError }));
      tr.appendChild(ctl);
      tbody.appendChild(tr);
    });
    table.appendChild(tbody);

    tableHost.innerHTML = "";
    tableHost.appendChild(table);
  }

  function el(tag, cls, text) {
    const node = document.createElement(tag);
    if (cls) node.className = cls;
    if (text != null) node.textContent = text;
    return node;
  }
})();
