"use strict";

// Read-only game replay. Loads a game (GET /api/games/:id), reconstructs each
// position by replaying the stored UCI moves into a Chess instance (which gives
// us captured pieces + last-move highlight for free), and lets the user step
// through with buttons, arrow keys, or by clicking a move. A Bughouse board is
// replayed with its match (game.match): its pockets fill from the other board,
// so both are played in the order the moves were made, and the other board is
// shown beside it as it stood at the move shown. A four-player game goes to
// its own replay, fourReplay.html. A game that is over can be starred. A Fog
// of War game shows everything, or the board as White or Black saw it. A
// step forward plays the move as the game page does (boardAnimation.js).

const PIECE_VAL = { p: 1, n: 3, b: 3, r: 5, q: 9, k: 0 };
// Shatranj's ferz and alfil borrow the queen's and bishop's letters.
const SHATRANJ_VAL = { p: 1, n: 3, b: 1, r: 5, q: 2, k: 0 };
const CAPTURE_ORDER = ["p", "n", "b", "r", "q"];
// Stockfish's thinking time per position when reviewing a game.
const REVIEW_MOVETIME = 300;

const boardEl = document.getElementById("board");
const capTopEl = document.getElementById("capturedTop");
const capBottomEl = document.getElementById("capturedBottom");
const titleEl = document.getElementById("replayTitle");
const metaEl = document.getElementById("replayMeta");
const statusEl = document.getElementById("replayStatus");
const movesEl = document.getElementById("history");

// Right-button arrows and circles, cleared as the replay steps on.
const detachArrows = BoardArrows.attach(boardEl);

const params = new URLSearchParams(location.search);
const gameId = parseInt(params.get("id"), 10);
// Opened from someone's profile: whose side to take when you didn't play.
const asId = parseInt(params.get("as"), 10) || null;

// chess.js, or infinite chess's engine with its own board view (init swaps
// both in for an infinite-chess game), or WWII Chess's engine on a
// grid ten squares across.
let chess = new Chess();
let infiniteView = null;
let uciList = [];
let sanList = [];
let startFen = STANDARD_START;
let flip = false; // orient from the viewer's side
let idx = 0; // number of plies shown
let lastMove = null;
let whiteName = "White";
let blackName = "Black";
let variant = "standard";
// Fog of War: whose view the board shows, 'w' or 'b', or null for everything.
let fogSide = null;
let isMember = false; // game review is a membership perk
let review = null;   // GameReview summary once the analysis finishes
let reviewJob = null; // the running job, so it can be cancelled
// Bughouse: the match (outcome, both boards' players and moves), this board's
// number, which way up to show the other board, and the other board itself.
let match = null;
let myBoard = 0;
let otherFlip = false;
let other = null;
// The move being animated (boardAnimation.js), stepping one move forward:
// the piece slides, or a shot is fired. None stepping back or jumping, nor
// as a Fog of War side saw it (the move may not have been seen).
let moveAnim = null;
const reducedMotion = window.matchMedia && window.matchMedia("(prefers-reduced-motion: reduce)").matches;


init();

async function init() {
  if (!gameId) { fail("No game id."); return; }
  let me, game;
  try {
    const [meRes, gRes] = await Promise.all([
      fetch("/api/me", { credentials: "same-origin" }),
      fetch("/api/games/" + gameId, { credentials: "same-origin" }),
    ]);
    if (meRes.status === 401) { location.replace("/login.html"); return; }
    if (gRes.status === 404) { fail("Game not found."); return; }
    if (gRes.status === 403) { fail((await gRes.json()).error || "You can't open that game."); return; }
    me = await meRes.json();
    game = await gRes.json();
  } catch (e) {
    fail("Failed to load game.");
    return;
  }

  // A four-player game has a replay page of its own.
  if (isFourPlayer(game.variant)) {
    location.replace("/fourReplay.html" + location.search);
    return;
  }
  variant = game.variant || "standard";
  if (variant === "infinite") {
    // A window onto a board with no edges, read-only: arrows are drawn on
    // numbered 8x8 squares, so they go.
    chess = createEngine("infinite");
    detachArrows();
    infiniteView = InfiniteBoardView.create(boardEl, { pieceSrc: pieceImgSrc });
  } else if (variant === "rifle10") {
    // Ten squares across, with its WWII army (looks.js).
    chess = createEngine("rifle10");
    boardEl.classList.add("ten", variantLook(variant).board);
  } else {
    chess.setVariant(variant);
  }
  startFen = game.start_fen || STANDARD_START;
  // A Bughouse board can't be replayed alone, so not re-spelled either: its
  // moves are as the server stored them.
  match = game.match || null;
  myBoard = game.board || 0;
  uciList = match ? game.moves.map((m) => m.uci) : normaliseUci(game.moves.map((m) => m.uci));
  sanList = game.moves.map((m) => m.san);
  // Orient from your side if you played it, else from the side of the player
  // whose profile you came from; otherwise White is at the bottom.
  const played = (id) => id === game.white_id || id === game.black_id;
  const side = played(me.id) ? me.id : played(asId) ? asId : null;
  flip = side != null && side === game.black_id;
  // The other board from your partner's side when it is your match (they play
  // the other colour), else the same way up as this one.
  otherFlip = played(me.id) ? !flip : flip;
  if (!played(me.id) && played(asId)) backTo(asId, asId === game.white_id ? game.white_username : game.black_username);

  isMember = !!me.member_since;
  whiteName = game.white_username || "White";
  blackName = game.black_username || "Black";
  // An AI game says which LorFish it was: in the title, and on LorFish's row
  // of the review summary.
  const strength = game.mode === "ai" ? lorfishStrength(game) : null;
  if (strength) {
    if (game.ai_color === "w") whiteName += ` (${strength.short})`;
    else blackName += ` (${strength.short})`;
  }
  titleEl.textContent = match ? `Bughouse · board ${myBoard + 1} of 2`
    : game.mode !== "ai" ? "PvP game" : strength ? `vs LorFish · ${strength.full}` : "vs LorFish";
  metaEl.textContent =
    `White: ${game.white_username}  ·  Black: ${game.black_username}  ·  ${fmtDate(game.created_at)}`;
  statusEl.textContent = outcomeText(game) + (match ? matchText(match) : "");
  statusEl.className = "game-over";
  showStar(game);

  buildMoveList();
  wireControls();
  wireReview();
  if (variant === "fog") wireFogView();
  goto(uciList.length); // open at the final position
}

// Fog of War: "Show everything / White's view / Black's view". A side's view
// is the board as that side saw it at each move, that side at the bottom.
function wireFogView() {
  const box = document.getElementById("fogView");
  const ownFlip = flip;
  box.hidden = false;
  const paint = () => {
    for (const b of box.querySelectorAll("button[data-view]")) {
      const on = (b.dataset.view || null) === fogSide;
      b.classList.toggle("primary", on);
      b.setAttribute("aria-pressed", on ? "true" : "false");
    }
  };
  for (const b of box.querySelectorAll("button[data-view]")) {
    b.addEventListener("click", () => {
      fogSide = b.dataset.view || null;
      flip = fogSide ? fogSide === "b" : ownFlip;
      paint();
      goto(idx);
    });
  }
  paint();
}

// The level an AI game was played at (src/shared/aiLevels.js), long and short:
// "Casual (~1000)" and "Casual". Games from before levels have only a depth,
// and one whose depth matched no level is shown by that depth. Null if neither.
function lorfishStrength(game) {
  if (AI_LEVELS_BY_KEY.has(game.ai_level)) {
    return { full: aiLevelLabel(game.ai_level, game.variant), short: AI_LEVELS_BY_KEY.get(game.ai_level).label };
  }
  if (game.ai_depth) return { full: `depth ${game.ai_depth}`, short: `depth ${game.ai_depth}` };
  return null;
}

// The game's star (starButton.js), once it is over: yours alone, for "Starred
// only" on your Games tab.
function showStar(game) {
  if (game.status === "active") return;
  const msg = document.getElementById("starMsg");
  StarButton.attach(document.getElementById("starBtn"), game.id, game.starred, {
    label: true,
    onError: (e) => { msg.textContent = e; },
    onChange: () => { msg.textContent = ""; },
  });
  document.getElementById("starLine").hidden = false;
}

// Came from someone else's profile: the back link returns to their games.
function backTo(userId, username) {
  const a = document.getElementById("backLink");
  a.href = "/profile.html?id=" + encodeURIComponent(userId) + "#games";
  a.textContent = "← " + username + "'s games";
}

function fail(msg) {
  statusEl.textContent = msg;
  statusEl.className = "check-text";
}

// Rebuild the position after `i` plies and render.
function goto(i) {
  const step = i === idx + 1 && !reducedMotion && !infiniteView && !fogSide;
  idx = Math.max(0, Math.min(uciList.length, i));
  moveAnim = null;
  if (match) return gotoInMatch();
  chess.loadFen(startFen);
  lastMove = null;
  for (let k = 0; k < idx; k++) {
    const m = moveFromUci(chess, uciList[k]);
    if (!m) break;
    if (step && k === idx - 1) moveAnim = BoardAnimation.plan(chess, m);
    chess.makeMove(m);
    lastMove = m;
  }
  renderBoard();
  highlightMoveList();
  renderMoveVerdict();
  renderEvalBar();
}

// Bughouse: both boards played from the start, in the order the moves were
// made, up to this board's idx-th move — or to the end of the match at the last
// one, the other board included. Captures pass across as they happened.
function gotoInMatch() {
  const boards = Bughouse.createBoards();
  let seen = 0;
  lastMove = null;
  for (const m of match.moves) {
    if (m.board === myBoard && seen === idx && idx < uciList.length) break;
    const mv = moveFromUci(boards[m.board], m.uci);
    if (!mv) break;
    Bughouse.play(boards, m.board, mv);
    if (m.board === myBoard) { seen++; lastMove = mv; }
  }
  chess = boards[myBoard];
  other = boards[1 - myBoard];
  renderBoard();
  renderOther();
  highlightMoveList();
  renderMoveVerdict();
  renderEvalBar();
}

// The other board beside this one: who plays it, the position, the last move
// there, and what each side holds.
function renderOther() {
  const panel = document.getElementById("otherBoard");
  panel.hidden = false;
  const info = match.boards.find((b) => b.board !== myBoard);
  const link = document.getElementById("otherBoardLink");
  link.href = "/replay.html?id=" + info.id + (asId ? "&as=" + asId : "");
  document.getElementById("otherTop").textContent = otherFlip ? `White: ${info.white_username}` : `Black: ${info.black_username}`;
  document.getElementById("otherBottom").textContent = otherFlip ? `Black: ${info.black_username}` : `White: ${info.white_username}`;
  const last = other.history[other.history.length - 1];
  MiniBoard.render(document.getElementById("otherBoardView"), other.fen(), {
    flip: otherFlip,
    lastMove: last ? { from: last.move.drop ? null : last.move.from, to: last.move.to } : null,
  });
  document.getElementById("otherPockets").textContent =
    `In hand: White ${pocketText(other, W)} · Black ${pocketText(other, B)}`;
}

const POCKET_GLYPHS = {
  w: { q: "♕", r: "♖", b: "♗", n: "♘", p: "♙" },
  b: { q: "♛", r: "♜", b: "♝", n: "♞", p: "♟" },
};
function pocketText(board, color) {
  let s = "";
  for (const t of ["q", "r", "b", "n", "p"]) s += POCKET_GLYPHS[color][t].repeat(board.pockets[color][t]);
  return s || "nothing";
}

// " · team A won the match", or how a match ended without a winner.
function matchText(m) {
  if (m.status === "active") return "";
  if (m.status === "aborted") return " · match aborted";
  return m.result === "draw" ? " · match drawn" : ` · team ${m.result} won the match`;
}

// Older AI games stored castling by the king's destination ("e1g1"); the
// server and the engine spell it by the rook square ("e1h1"). Replay the game
// once and re-spell each move, so the review can tell a castle that was the
// engine's choice from one that wasn't. A move that fails to replay is kept as
// it was, along with everything after it.
function normaliseUci(list) {
  if (variant === "infinite" || variant === "rifle10") return list; // one spelling each
  const scratch = new Chess();
  scratch.setVariant(variant);
  scratch.loadFen(startFen);
  const out = [];
  for (const uci of list) {
    const m = moveFromUci(scratch, uci);
    if (!m) break;
    out.push(formatUci(m));
    scratch.makeMove(m);
  }
  return out.concat(list.slice(out.length));
}

function pieceImgSrc(p) {
  // Capture the Flag and Hidden Fortress: the king is a flag, a piece of its own.
  if (p.t === "k" && (chess.isCaptureFlag || chess.isFortress)) return `/assets/flag-${p.c}.svg`;
  // Hidden Fortress's mine, a piece too; Elemental Chess's stone, nobody's.
  if (p.t === "m") return "/assets/mine.svg";
  if (p.t === "s") return "/assets/stone.svg";
  // A variant with pieces of its own (WWII Chess's army).
  const own = variantPieceUrl(variant, p.c, p.t);
  if (own) return own;
  if (window.Theme) return Theme.pieceSrc(p.c, p.t);
  return `assets/${p.c}_${PIECE_NAMES[p.t]}_1x_ns.png`;
}

function renderBoard() {
  if (infiniteView) {
    const king = chess.inCheck() ? chess.kingOf(chess.turn) : null;
    infiniteView.render({
      pieces: chess.board, flip, lastMove, premove: null, selected: null,
      check: king ? king.x + "," + king.y : null, mustCapture: null, hints: new Map(), animation: null,
    });
    renderCaptured();
    return;
  }
  boardEl.innerHTML = "";
  const inCheck = chess.inCheck();
  // Fog of War, as one side saw it: what that side sees, the rest fogged.
  const seen = fogSide && chess.isFog ? chess.visibleSquares(fogSide) : null;
  // Shadow Chess: the shadows at the move shown, drawn as on the game page.
  const shadowOn = new Map((chess.shadowList ? chess.shadowList() : []).map((s) => [s.sq, s]));
  // Hidden Fortress: where a mine went off on the move shown (the mines
  // themselves are pieces, drawn as any).
  const last = chess.history && chess.history[chess.history.length - 1];
  const blastAt = last && last.mineBlast ? last.mineBlast.sq : null;
  // Elemental Chess: the frozen and shielded pieces, and the stones' time,
  // at the move shown, marked as on the game page.
  const effects = chess.elementList ? chess.elementList() : null;
  const frozen = new Set(effects ? [effects.frozen.w, effects.frozen.b].filter((x) => x != null) : []);
  const shielded = new Set(effects ? [effects.shield.w, effects.shield.b].filter((x) => x != null) : []);
  const stoneLeft = new Map(effects ? effects.stones.map((x) => [x.sq, x.left]) : []);
  // Chocolate Chess: the timers and puddles at the move shown.
  const melt = ChocolateMarks.index(chess.meltList ? chess.meltList() : null);
  // Squares across: 8, or 10 for WWII Chess (numbered rank * 10 + file).
  const n = chess.isRifle10 ? 10 : 8;
  for (let row = 0; row < n; row++) {
    for (let col = 0; col < n; col++) {
      const r = flip ? row : n - 1 - row;
      const f = flip ? n - 1 - col : col;
      const sq = r * n + f;
      const div = document.createElement("div");
      div.className = "square " + ((r + f) % 2 === 0 ? "dark" : "light");
      div.dataset.sq = sq; // boardArrows.js finds squares by this
      if (lastMove && (lastMove.from === sq || lastMove.to === sq) && (!seen || seen.has(sq))) div.classList.add("last-move");
      if (seen && !seen.has(sq)) div.classList.add("fog");
      const piece = seen && !seen.has(sq) ? null : chess.squares[sq];
      if (inCheck && piece && piece.t === "k" && piece.c === chess.turn) div.classList.add("check");
      // WWII Chess: a damaged tank (gridBoardView.js draws it the same).
      if (piece && piece.hurt) {
        div.classList.add("hurt");
        div.title = "Damaged: one more hit destroys it";
      }

      if (col === 0) {
        const c = document.createElement("div");
        c.className = "coord rank";
        c.textContent = r + 1;
        div.appendChild(c);
      }
      if (row === n - 1) {
        const c = document.createElement("div");
        c.className = "coord file";
        c.textContent = String.fromCharCode(97 + f);
        div.appendChild(c);
      }
      if (chess.isDuck && chess.duck === sq) {
        const d = document.createElement("img");
        d.src = "/assets/duck.svg";
        d.className = "duck-piece";
        d.draggable = false;
        d.alt = "duck";
        div.appendChild(d);
      }
      const shade = shadowOn.get(sq);
      if (shade) {
        const ghost = document.createElement("img");
        ghost.src = pieceImgSrc(shade.piece);
        ghost.className = "shadow-piece" + (shade.piece.t === "p" ? " pawn" : "");
        ghost.draggable = false;
        ghost.alt = "";
        const n = document.createElement("span");
        n.className = "shadow-left";
        n.textContent = String(shade.left);
        div.append(ghost, n);
      }
      if (piece) {
        const img = document.createElement("img");
        img.src = pieceImgSrc(piece);
        img.classList.add("piece");
        if (piece.t === "p") img.classList.add("pawn");
        img.draggable = false;
        img.alt = piece.c + piece.t;
        div.appendChild(img);
      }
      if (!seen) ChocolateMarks.draw(div, sq, melt);
      if (frozen.has(sq)) div.classList.add("frozen");
      if (shielded.has(sq)) div.classList.add("shielded");
      for (const [on, text, cls] of [[frozen.has(sq), "❄", "frozen-badge"], [shielded.has(sq), "🛡", "shield-badge"],
        [stoneLeft.has(sq), String(stoneLeft.get(sq)), "stone-left"]]) {
        if (!on) continue;
        const b = document.createElement("span");
        b.className = "element-badge " + cls;
        b.textContent = text;
        div.appendChild(b);
      }
      if (blastAt === sq) {
        const boom = document.createElement("span");
        boom.className = "blast-marker";
        boom.textContent = "💥";
        boom.title = "A mine went off here";
        div.appendChild(boom);
      }
      boardEl.appendChild(div);
    }
  }
  if (!BoardAnimation.play(boardEl, moveAnim, pieceImgSrc)) moveAnim = null;
  renderCaptured();
}

function renderCaptured() {
  const youColor = flip ? B : W; // bottom side
  if (chess.pockets) {
    renderPocket(capTopEl, youColor === W ? B : W);
    renderPocket(capBottomEl, youColor);
    return;
  }
  const byWhite = [], byBlack = [];
  for (const h of chess.history) {
    // Elemental Chess: a piece Fire or Lightning struck off is lost as one
    // taken is; a pawn Growth brought back is no longer lost.
    const { struck, grown } = Chess.abilityTook(h);
    if (struck) (struck.c === B ? byWhite : byBlack).push(struck);
    if (grown) {
      const lost = grown === B ? byWhite : byBlack;
      const i = lost.findIndex((x) => x.t === "p");
      if (i !== -1) lost.splice(i, 1);
    }
    // (WWII Chess: a barricade shot down was no one's.)
    if (!h.captured || h.captured.t === "x") continue;
    (h.captured.c === B ? byWhite : byBlack).push(h.captured);
  }
  const sortFn = (a, b) => CAPTURE_ORDER.indexOf(a.t) - CAPTURE_ORDER.indexOf(b.t);
  byWhite.sort(sortFn);
  byBlack.sort(sortFn);

  let wm = 0, bm = 0;
  const values = chess.isShatranj ? SHATRANJ_VAL : PIECE_VAL;
  for (const p of chess.squares || chess.board.values()) {
    // (an Elemental Chess stone, or a WWII Chess barricade, is nobody's)
    if (!p || p.t === "s" || p.t === "x") continue;
    if (p.c === W) wm += values[p.t];
    else bm += values[p.t];
  }
  // In Antichess less material is better, so no "+N" (as on the game page).
  const adv = chess.isAntichess ? 0 : wm - bm;
  const topColor = youColor === W ? B : W;
  const byTop = topColor === W ? byWhite : byBlack;
  const byBottom = youColor === W ? byWhite : byBlack;
  fillCaptured(capTopEl, byTop, topColor === W ? adv : -adv);
  fillCaptured(capBottomEl, byBottom, youColor === W ? adv : -adv);
}

// Crazyhouse: what each side holds in hand at this point of the game, in place
// of what it has taken (a captured piece goes back on the board). Read-only, but
// drawn like the game page's pockets (ui.js fillPocket), counts and all.
function renderPocket(el, color) {
  el.innerHTML = "";
  for (const t of CAPTURE_ORDER) {
    const n = chess.pockets[color][t];
    if (!n) continue;
    const holder = document.createElement("span");
    holder.className = "pocket-piece";
    holder.title = PIECE_NAMES[t] + (n > 1 ? " ×" + n : "") + " in hand";
    const img = document.createElement("img");
    img.src = pieceImgSrc({ c: color, t });
    img.draggable = false;
    img.alt = color + t;
    holder.appendChild(img);
    if (n > 1) {
      const count = document.createElement("span");
      count.className = "pocket-count";
      count.textContent = n;
      holder.appendChild(count);
    }
    el.appendChild(holder);
  }
}

function fillCaptured(el, pieces, adv) {
  el.innerHTML = "";
  const groups = {};
  for (const p of pieces) (groups[p.t] = groups[p.t] || []).push(p);
  for (const t of CAPTURE_ORDER) {
    if (!groups[t]) continue;
    const group = document.createElement("span");
    group.className = "cap-group";
    for (const p of groups[t]) {
      const img = document.createElement("img");
      img.src = pieceImgSrc(p);
      img.className = "cap-piece";
      img.draggable = false;
      group.appendChild(img);
    }
    el.appendChild(group);
  }
  if (adv > 0) {
    const badge = document.createElement("span");
    badge.className = "cap-adv";
    badge.textContent = "+" + adv;
    el.appendChild(badge);
  }
}

function buildMoveList() {
  movesEl.innerHTML = "";
  if (!sanList.length) {
    movesEl.innerHTML = '<span class="muted">No moves.</span>';
    return;
  }
  // Review verdicts are keyed by ply (1-based), so the move list can be rebuilt
  // with annotations once the analysis lands.
  const byPly = new Map((review ? review.moves : []).map((m) => [m.ply, m]));
  let html = "";
  for (let k = 0; k < sanList.length; k++) {
    if (k % 2 === 0) html += `<span class="mv-num">${k / 2 + 1}.</span> `;
    const verdict = byPly.get(k + 1);
    const cls = verdict && verdict.symbol ? " mv-" + verdict.kind : "";
    const mark = verdict && verdict.symbol ? verdict.symbol : "";
    html += `<span class="mv${cls}" data-ply="${k + 1}">${escapeHtml(sanList[k])}${mark}</span> `;
  }
  movesEl.innerHTML = html;
  movesEl.querySelectorAll(".mv").forEach((el) => {
    el.addEventListener("click", () => goto(parseInt(el.dataset.ply, 10)));
  });
}

function highlightMoveList() {
  movesEl.querySelectorAll(".mv").forEach((el) => {
    el.classList.toggle("current", parseInt(el.dataset.ply, 10) === idx);
  });
  const cur = movesEl.querySelector(".mv.current");
  if (cur) cur.scrollIntoView({ block: "nearest" });
}

function wireControls() {
  document.getElementById("firstBtn").onclick = () => goto(0);
  document.getElementById("prevBtn").onclick = () => goto(idx - 1);
  document.getElementById("nextBtn").onclick = () => goto(idx + 1);
  document.getElementById("lastBtn").onclick = () => goto(uciList.length);
  document.addEventListener("keydown", (e) => {
    if (e.key === "ArrowLeft") goto(idx - 1);
    else if (e.key === "ArrowRight") goto(idx + 1);
    else if (e.key === "Home") goto(0);
    else if (e.key === "End") goto(uciList.length);
    else return;
    e.preventDefault();
  });
}

// Antichess is won by running out, which "by all pieces lost" says backwards.
// Horde reads better as what the winner did.
const ANTICHESS_WINS = {
  "all pieces lost": "with no pieces left", "no moves": "with no moves left", "horde captured": "by capturing the horde",
  "race won": "the race",
  "flag captured": "by capturing the flag", "out of moves": "with the other side out of moves",
  "bare king": "by baring the king",
};
// WWII Chess's king is its WWII army's HQ.
const RIFLE10_ENDINGS = { "king captured": "by destroying the HQ", insufficient: "only the HQs left" };

function outcomeText(g) {
  if (g.status === "active") return "In progress";
  if (g.status === "aborted") return "Aborted" + (g.termination ? ` (${g.termination})` : "");
  const own = variant === "rifle10" ? RIFLE10_ENDINGS[g.termination] : null;
  if (g.result === "1/2-1/2") return "Draw" + (g.termination ? ` (${own || g.termination})` : "");
  const whiteWon = g.result === "1-0";
  // A Bughouse board decided on the other board was won there, not "by" it.
  const how = own || ANTICHESS_WINS[g.termination]
    || (g.termination === "on the other board" ? g.termination : g.termination ? `by ${g.termination}` : "");
  return `${whiteWon ? "White" : "Black"} wins` + (how ? " " + how : "");
}

function fmtDate(s) {
  if (!s) return "";
  const d = new Date(s.replace(" ", "T") + "Z");
  return isNaN(d) ? s : d.toLocaleDateString() + " " + d.toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" });
}

// Redraw once custom pieces / colours arrive from the server.
window.addEventListener("theme:changed", () => { if (typeof renderBoard === "function" && typeof chess !== "undefined") renderBoard(); });

// ---- game review ----
// Stockfish evaluates every position of the game in its own worker. The result
// annotates the move list, summarises each side's play, and — when you step to a
// move — says what the engine would have played instead.

function escapeHtml(s) {
  return String(s).replace(/[&<>"']/g, (c) =>
    ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
}

function wireReview() {
  const panel = document.getElementById("reviewPanel");
  if (!panel) return;
  // Nothing to review in an empty game.
  if (!uciList.length) {
    panel.style.display = "none";
    return;
  }
  // The review engine only knows standard chess (Chess960 included — same
  // rules, different start). Reviewing a game whose rules differ would produce
  // confident nonsense.
  if (!isReviewable(variant)) {
    const start = document.getElementById("reviewStart");
    const label = variantLabel(variant);
    start.innerHTML = "";
    start.appendChild(Object.assign(document.createElement("span"), {
      className: "muted small",
      textContent: "Stockfish plays standard chess, so it can't review " +
        (/^[aeiou]/i.test(label) ? "an " : "a ") + label + " game.",
    }));
    return;
  }
  // Members only. This is a UI gate, not a security boundary — the analysis runs
  // in the browser against publicly served engine code, so it is a paywall in
  // the "please don't" sense rather than the "cannot" sense. Enforcing it
  // properly would mean moving the search server-side.
  if (!isMember) {
    showReviewUpsell();
    return;
  }
  document.getElementById("reviewBtn").addEventListener("click", startReview);
  document.getElementById("reviewCancel").addEventListener("click", cancelReview);
  // Arriving from the "Review this game" link on a finished game: start at once
  // rather than asking for the same click twice.
  if (params.get("review")) startReview();
}

function showReviewUpsell() {
  const start = document.getElementById("reviewStart");
  start.innerHTML = "";
  const note = document.createElement("span");
  note.className = "muted small";
  note.textContent = "Have Stockfish go through this game move by move — a member feature. ";
  const link = document.createElement("a");
  link.className = "review-link";
  link.href = "/membership.html";
  link.textContent = "💎 Get membership";
  start.append(note, link);
  start.classList.add("review-locked");
}

function startReview() {
  const startEl = document.getElementById("reviewStart");
  const progEl = document.getElementById("reviewProgress");
  const textEl = document.getElementById("reviewProgressText");
  const errEl = document.getElementById("reviewError");

  errEl.textContent = "";
  startEl.style.display = "none";
  progEl.style.display = "";
  // Replaced by the first progress report, once the engine has loaded.
  textEl.textContent = "Loading engine…";

  reviewJob = GameReview.run({
    startFen: startFen === STANDARD_START ? null : startFen,
    uciMoves: uciList,
    movetime: REVIEW_MOVETIME,
    onProgress: ({ done, total }) => {
      textEl.textContent = `Analysing… ${Math.round((done / total) * 100)}% (${done}/${total})`;
    },
    onDone: (result) => {
      reviewJob = null;
      review = result;
      window.review = result; // exposed for debugging / tests
      progEl.style.display = "none";
      buildMoveList();   // repaint with the verdict symbols
      renderSummary();
      renderMoveVerdict();
      renderEvalBar();
      highlightMoveList();
    },
    onError: (err) => {
      reviewJob = null;
      progEl.style.display = "none";
      startEl.style.display = "";
      errEl.textContent = err.message || "Review failed.";
    },
  });
}

function cancelReview() {
  if (reviewJob) reviewJob.cancel();
  reviewJob = null;
  document.getElementById("reviewProgress").style.display = "none";
  document.getElementById("reviewStart").style.display = "";
}

function renderSummary() {
  const el = document.getElementById("reviewSummary");
  if (!review) return;
  const row = (name, s) => {
    if (!s.moves) return "";
    return `
      <div class="review-side">
        <div class="review-side-head">
          <span class="review-name">${escapeHtml(name)}</span>
          <span class="review-acc">${s.accuracy.toFixed(1)}%</span>
        </div>
        <div class="review-counts">
          <span class="rc rc-best">${s.best} best</span>
          <span class="rc rc-inaccuracy">${s.inaccuracy} inaccuracies</span>
          <span class="rc rc-mistake">${s.mistake} mistakes</span>
          <span class="rc rc-blunder">${s.blunder} blunders</span>
        </div>
        <div class="review-acpl">avg. loss ${Math.round(s.acpl)} centipawns</div>
      </div>`;
  };
  const d = review.depths;
  const depthNote = !d ? ""
    : d.min === d.max
      ? `Searched to depth ${d.max}.`
      : `Searched to depth ${d.min}–${d.max}.`;
  el.innerHTML =
    row(whiteName, review.white) + row(blackName, review.black) +
    `<p class="review-note">${depthNote} Accuracy is measured against Stockfish 19.</p>`;
  el.style.display = "";
}

// The eval bar beside the board: White's share of the winning chances in the
// position on screen, filling from White's end whichever way the board faces.
// It is shown, empty, on every game a review could score, so the board is the
// same size before and after one. Too narrow for a number, which sits in the
// same place above it every time, from White's side: "+1.24", "-M3", or the
// result once someone has been mated.
function renderEvalBar() {
  const game = boardEl.closest(".game");
  const bar = document.getElementById("evalBar");
  const number = document.getElementById("evalNumber");
  game.classList.toggle("has-eval", uciList.length > 0 && isReviewable(variant));
  const scores = review && review.scores;
  bar.classList.toggle("pending", !scores);
  if (!scores) {
    bar.title = "Not reviewed yet";
    number.textContent = "";
    return;
  }
  const score = scores[idx];
  bar.classList.toggle("flipped", flip);
  bar.style.setProperty("--white-share", GameReview.whiteShare(score) + "%");
  const mated = score != null && Math.abs(score) === GameReview.MATE;
  number.textContent = mated ? (score > 0 ? "1-0" : "0-1") : GameReview.formatScore(score, "w");
  bar.title = score == null ? "No evaluation"
    : mated ? "Checkmate" : "Evaluation " + number.textContent;
}

// What the review says about the move that produced the position on screen.
function renderMoveVerdict() {
  const el = document.getElementById("reviewMove");
  if (!el) return;
  if (!review || idx === 0) {
    el.style.display = "none";
    return;
  }
  const m = review.moves.find((x) => x.ply === idx);
  if (!m) {
    el.style.display = "none";
    return;
  }
  const mover = m.mover === "w" ? "White" : "Black";
  // evalAfter is from the mover's side; formatScore turns it to White's.
  const evalText = GameReview.formatScore(m.evalAfter, m.mover);
  let html = `<span class="verdict v-${m.kind}">${escapeHtml(m.label)}</span> ` +
    `<span class="muted">${mover} · eval ${escapeHtml(evalText)}` +
    (m.depth ? ` · depth ${m.depth}` : "") + `</span>`;
  if (m.kind !== "best" && m.best) {
    html += `<br><span class="muted">Stockfish preferred <b>${escapeHtml(m.best.san)}</b>` +
      (m.loss > 0 ? ` (−${(m.loss / 100).toFixed(2)})` : "") + `</span>`;
  }
  el.innerHTML = html;
  el.style.display = "";
}
