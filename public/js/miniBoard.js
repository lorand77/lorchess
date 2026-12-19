"use strict";

// A small, read-only board rendered straight from a FEN. Used by the lobby for
// the daily-puzzle card, the more-puzzles card and the live-game previews —
// none of which accept input, so this shares nothing with the playable boards
// in ui.js / puzzles.js.
//
//   MiniBoard.render(container, fen, { flip, lastMove, variant })
//
// `variant`, when given, draws a variant with a look of its own in it
// (looks.js: WWII Chess's army), and WWII Chess's damaged units smoking.
//
// `container` is styled by .mini-board in the stylesheet; the caller decides how
// big it is. Returns false when the FEN can't be parsed, so a caller can hide
// the card rather than show a broken board.

window.MiniBoard = (function () {
  const PIECE_FILES = { k: "king", q: "queen", r: "rook", b: "bishop", n: "knight", p: "pawn" };

  function pieceSrc(ch, variant) {
    const color = ch === ch.toUpperCase() ? "w" : "b";
    const type = ch.toLowerCase();
    // Duck Chess's duck, written "*" in its FEN; in WWII Chess, a barricade.
    if (ch === "*") return (window.variantPieceUrl && variantPieceUrl(variant, "n", "x")) || "/assets/duck.svg";
    if (!PIECE_FILES[type]) return null;
    const own = window.variantPieceUrl && variantPieceUrl(variant, color, type);
    if (own) return own;
    if (window.Theme && Theme.pieceSrc) return Theme.pieceSrc(color, type);
    return "/assets/" + color + "_" + PIECE_FILES[type] + "_1x_ns.png";
  }

  // FEN board field -> array of 64, index 0 = a1. Returns null if malformed.
  // A Crazyhouse FEN's pockets ("[Qp]" after the board) and promoted-piece
  // marks ("Q~") are dropped: a thumbnail shows only what is on the board.
  // A WWII Chess FEN has ten ranks of ten ("10" for an empty one),
  // and gives an array of 100, index 0 = a1, rank * 10 + file.
  function parse(fen) {
    if (typeof fen !== "string") return null;
    const board = fen.trim().split(/\s+/)[0].replace(/\[[A-Za-z]*\]$/, "").replace(/~/g, "");
    const ranks = board.split("/");
    const n = ranks.length;
    if (n !== 8 && n !== 10) return null;
    const squares = new Array(n * n).fill(null);
    for (let i = 0; i < n; i++) {
      const rank = n - 1 - i; // FEN starts at the top rank
      let file = 0;
      for (const tok of ranks[i].match(/\d+|\D/g) || []) {
        if (/^\d+$/.test(tok)) {
          file += Number(tok);
          continue;
        }
        if (file > n - 1 || (tok !== "*" && !PIECE_FILES[tok.toLowerCase()])) return null;
        squares[rank * n + file] = tok;
        file++;
      }
      if (file !== n) return null;
    }
    return squares;
  }

  // WWII Chess: the damaged units' squares, from a 10x10 FEN's seventh
  // field ("e5,c7"), as indices into parse's array. Empty for any other FEN.
  function hurtOf(fen) {
    const hurt = new Set();
    if (typeof fen !== "string") return hurt;
    const parts = fen.trim().split(/\s+/);
    if (parts.length !== 7 || parts[0].split("/").length !== 10) return hurt;
    for (const name of parts[6].split(",")) {
      const m = /^([a-j])(10|[1-9])$/.exec(name);
      if (m) hurt.add((Number(m[2]) - 1) * 10 + m[1].charCodeAt(0) - 97);
    }
    return hurt;
  }

  // Side to move, from the FEN's second field.
  function turnOf(fen) {
    return String(fen).trim().split(/\s+/)[1] === "b" ? "b" : "w";
  }

  // An infinite-chess position (ICN: "w 0/100 1 (8|1) checkmate K5,1+|...")
  // as an 8x8 window of it, around the kings — around White's when they are
  // too far apart to share one. { squares (64, index 0 = the window's lower
  // left), x0, y0 } or null if it isn't one.
  function icnWindow(fen) {
    if (typeof fen !== "string") return null;
    // ICN ends with its piece list ("K5,1+|..."), a FEN with a move number.
    const list = fen.trim().split(/\s+/).pop();
    if (list.indexOf(",") === -1) return null;
    const pieces = [];
    for (const entry of list.split("|")) {
      const m = /^([pnbrqkPNBRQK])(-?\d+),(-?\d+)\+?$/.exec(entry);
      if (!m) return null;
      pieces.push({ ch: m[1], x: Number(m[2]), y: Number(m[3]) });
    }
    const kings = pieces.filter((p) => p.ch === "K" || p.ch === "k");
    if (kings.length !== 2) return null;
    const [a, b] = kings;
    const near = Math.abs(a.x - b.x) <= 7 && Math.abs(a.y - b.y) <= 7;
    const white = kings.find((k) => k.ch === "K");
    const cx = near ? (a.x + b.x) / 2 : white.x, cy = near ? (a.y + b.y) / 2 : white.y;
    const x0 = Math.floor(cx - 3.5), y0 = Math.floor(cy - 3.5);
    const squares = new Array(64).fill(null);
    for (const p of pieces) {
      const f = p.x - x0, r = p.y - y0;
      if (f >= 0 && f < 8 && r >= 0 && r < 8) squares[r * 8 + f] = p.ch;
    }
    return { squares, x0, y0 };
  }

  function render(container, fen, opts) {
    if (!container) return false;
    const icn = icnWindow(fen);
    const squares = icn ? icn.squares : parse(fen);
    if (!squares) return false;
    const hurt = icn ? new Set() : hurtOf(fen);
    const o = opts || {};
    const flip = !!o.flip;
    // { from, to }: square indices, or { x, y } squares for infinite chess,
    // which are turned into this window's indices.
    let highlight = o.lastMove || null;
    if (icn && highlight) {
      const idx = (s) => (s && typeof s === "object" ? (s.y - icn.y0) * 8 + (s.x - icn.x0) : null);
      highlight = { from: idx(highlight.from), to: idx(highlight.to) };
    }

    // Squares across: 8, or 10 for a WWII Chess position.
    const n = squares.length === 100 ? 10 : 8;
    container.innerHTML = "";
    container.classList.add("mini-board");
    container.classList.toggle("ten", n === 10);
    const look = window.variantLook ? variantLook(o.variant) : null;
    container.classList.toggle("wwii", !!look && look.board === "wwii");
    for (let row = 0; row < n; row++) {
      for (let col = 0; col < n; col++) {
        const rank = flip ? row : n - 1 - row;
        const file = flip ? n - 1 - col : col;
        const sq = rank * n + file;
        const cell = document.createElement("div");
        // Dark when the absolute x + y is even, which is rank + file on an
        // ordinary board (a1 dark) and holds for an infinite window too.
        const parity = icn ? icn.x0 + icn.y0 + rank + file : rank + file;
        cell.className = "mini-square " + (Math.abs(parity) % 2 === 0 ? "dark" : "light");
        if (highlight && (highlight.from === sq || highlight.to === sq)) {
          cell.classList.add("last-move");
        }
        const piece = squares[sq];
        if (piece) {
          const src = pieceSrc(piece, o.variant);
          if (src) {
            const img = document.createElement("img");
            img.src = src;
            img.draggable = false;
            img.alt = "";
            cell.appendChild(img);
          }
          // WWII Chess: a damaged unit, smoking, as on the game's board.
          if (hurt.has(sq)) cell.classList.add("hurt");
        }
        container.appendChild(cell);
      }
    }
    return true;
  }

  return { render, parse, hurtOf, turnOf, icnWindow };
})();
