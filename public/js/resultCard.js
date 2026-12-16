"use strict";

// The result card: shown over the board when a game ends, chess.com-style. A
// headline from the viewer's side ("You won!", "Your team lost", "Draw",
// "White won" for a spectator) and how it ended; each player with their
// rating before and after and the change, when the game was rated; the badges
// earned in it as they arrive; and the next things to do (rematch or play
// again, a new game, the review, the replay). A win gets a short burst of
// confetti unless the viewer has asked for less motion. The card closes with
// its ×, and a "Show result" chip under the board brings it back. Used by
// the game page (ui.js) and the four-player page (fourGame.js), which decide
// what it says; this only draws it.
//
//   ResultCard.show({ outcome, headline, how, players, buttons, note })
//     outcome   'win' | 'loss' | 'draw' | 'over' (no side of yours: watching)
//     players   [{ label, name, before, after, delta }] (ratings optional)
//     buttons   [{ label, primary, href | onClick, id }]
//     note      a line under the buttons ("Waiting for alice…"), optional
//   ResultCard.addBadges(list)   achievements earned ({ icon, name, tierName })
//   ResultCard.setNote(text)     replace the note
//   ResultCard.hide()            gone for good (a new game)

const ResultCard = (() => {
  let card = null;
  let chip = null;
  let badges = [];
  let current = null;

  const make = (tag, cls, text) => {
    const e = document.createElement(tag);
    if (cls) e.className = cls;
    if (text != null) e.textContent = text;
    return e;
  };

  function anchor() {
    const board = document.getElementById("board");
    return board ? board.parentElement : document.body;
  }

  function build() {
    const host = anchor();
    host.classList.add("result-anchor");
    card = make("div", "result-card");
    card.setAttribute("role", "dialog");
    card.setAttribute("aria-label", "Game result");
    chip = make("button", "result-chip", "Show result");
    chip.type = "button";
    chip.hidden = true;
    chip.addEventListener("click", open);
    host.appendChild(card);
    host.appendChild(chip);
  }

  function render() {
    const o = current;
    card.innerHTML = "";
    card.dataset.outcome = o.outcome;
    const close = make("button", "result-close", "×");
    close.type = "button";
    close.setAttribute("aria-label", "Close");
    close.addEventListener("click", closeCard);
    card.appendChild(close);
    card.appendChild(make("div", "result-trophy", { win: "🏆", loss: "🏳️", draw: "🤝", over: "🏁" }[o.outcome] || "🏁"));
    card.appendChild(make("h2", "result-headline", o.headline));
    if (o.how) card.appendChild(make("p", "result-how", o.how));
    if (o.players && o.players.length) {
      const list = make("div", "result-players");
      for (const p of o.players) {
        const row = make("div", "result-player");
        row.appendChild(make("span", "result-label", p.label));
        row.appendChild(make("span", "result-name", p.name));
        if (p.after != null) {
          row.appendChild(make("span", "result-rating", `${p.before} → ${p.after}`));
          const d = make("span", "result-delta " + (p.delta > 0 ? "up" : p.delta < 0 ? "down" : ""),
            (p.delta > 0 ? "+" : "") + p.delta);
          row.appendChild(d);
        }
        list.appendChild(row);
      }
      card.appendChild(list);
    }
    if (badges.length) {
      const b = make("div", "result-badges");
      b.appendChild(make("span", "muted small", "Earned: "));
      for (const a of badges) {
        b.appendChild(make("span", "result-badge", `${a.icon || "🏅"} ${a.name}${a.tierName ? " " + a.tierName : ""}`));
      }
      card.appendChild(b);
    }
    const row = make("div", "result-buttons");
    for (const btn of o.buttons || []) {
      const el = btn.href ? make("a", "mode-link" + (btn.primary ? " primary" : ""), btn.label) : make("button", btn.primary ? "primary" : "", btn.label);
      if (btn.id) el.id = btn.id;
      if (btn.href) el.href = btn.href;
      else {
        el.type = "button";
        el.addEventListener("click", () => btn.onClick(el));
      }
      if (btn.disabled) el.disabled = true;
      row.appendChild(el);
    }
    card.appendChild(row);
    card.appendChild(make("p", "result-note muted small", o.note || ""));
  }

  function open() {
    if (!current) return;
    card.hidden = false;
    chip.hidden = true;
  }

  function closeCard() {
    card.hidden = true;
    chip.hidden = !current;
  }

  function confetti() {
    if (window.matchMedia && window.matchMedia("(prefers-reduced-motion: reduce)").matches) return;
    const host = anchor();
    const box = make("div", "confetti");
    const colours = ["#f0b419", "#4caf50", "#2196f3", "#e91e63", "#ff9800", "#9c27b0"];
    for (let i = 0; i < 70; i++) {
      const bit = make("i");
      bit.style.left = Math.random() * 100 + "%";
      bit.style.background = colours[i % colours.length];
      bit.style.animationDelay = Math.random() * 0.4 + "s";
      bit.style.animationDuration = 1.4 + Math.random() * 1.2 + "s";
      bit.style.transform = `rotate(${Math.random() * 360}deg)`;
      box.appendChild(bit);
    }
    host.appendChild(box);
    setTimeout(() => box.remove(), 3000);
  }

  return {
    show(opts) {
      if (!card) build();
      const fresh = !current;
      current = { ...opts };
      render();
      open();
      if (fresh && opts.outcome === "win") confetti();
    },
    addBadges(list) {
      if (!list || !list.length) return;
      badges = badges.concat(list);
      if (current) render();
    },
    setNote(text) {
      if (!current) return;
      current.note = text;
      const el = card.querySelector(".result-note");
      if (el) el.textContent = text || "";
    },
    hide() {
      current = null;
      badges = [];
      if (card) card.hidden = true;
      if (chip) chip.hidden = true;
    },
    isShown() {
      return !!current && !!card && !card.hidden;
    },
  };
})();

// Endings as the card says them, after the headline ("You won! — by
// checkmate"). Anything not here is shown as the server names it.
ResultCard.HOW = {
  checkmate: "by checkmate",
  resign: "by resignation",
  timeout: "on time",
  disconnect: "by abandonment",
  agreement: "by agreement",
  stalemate: "by stalemate",
  insufficient: "by insufficient material",
  threefold: "by threefold repetition",
  "fifty-move": "by the 50-move rule",
  explosion: "by explosion",
  "pawns captured": "all pawns captured",
  "all pieces lost": "all pieces lost",
  "no moves": "no moves left",
  "king in the centre": "king in the centre",
  "three checks": "by three checks",
  "king captured": "king captured",
  "horde captured": "the horde captured",
  "race won": "the race won",
  "race drawn": "both kings home",
  "flag captured": "flag captured",
  "out of moves": "out of moves",
  "bare king": "the king bared",
  "on the other board": "on the other board",
  aborted: "aborted",
};
// A variant that names an ending its own way: Rifle Chess 10x10's king is
// its WWII army's HQ.
ResultCard.HOW_BY_VARIANT = {
  rifle10: { "king captured": "HQ destroyed", insufficient: "only the HQs left" },
};
ResultCard.howText = (termination, variant) => {
  if (!termination) return "";
  const own = Object.hasOwn(ResultCard.HOW_BY_VARIANT, variant || "") ? ResultCard.HOW_BY_VARIANT[variant] : null;
  return (own && own[termination]) || ResultCard.HOW[termination] || termination;
};
