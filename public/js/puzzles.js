"use strict";

// Puzzle trainer. Two modes on one page:
//   /puzzles.html         rated stream, picked near your puzzle rating
//   /puzzles.html?daily   the shared puzzle of the day (+ streak), unrated
// The server keeps the solution; we send the moves played so far and it tells
// us whether we're still on track, replying with the opponent's answer.
// A daily puzzle allows a few wrong moves: the server answers "miss" with the
// tries left, and the move is taken back. Only solving it extends the streak.
// Once the puzzle is over, its solution is stepped through by hand (buttons or
// arrow keys) rather than played out on a timer, so each move can be studied.
// Members may take one hint on a rated puzzle: the piece to move, then (unless
// the puzzle is a single move) its square, on the move they are on; the
// server keeps count and a hinted solve earns less.

(function () {
  const params = new URLSearchParams(location.search);
  const daily = params.has("daily");
  // ?id=<puzzleId> opens one specific puzzle — used by the lobby card, which
  // previews a board and must then serve that same board.
  const pinnedId = params.get("id");
  const $ = (id) => document.getElementById(id);
  const boardEl = $("board"), promoEl = $("promo"), promoOpts = $("promoOptions");
  const headEl = $("puzzleHead"), taskEl = $("taskLine"), statusEl = $("statusLine");
  const themeEl = $("themeLine"), triesEl = $("triesLine");
  const resultEl = $("result"), navEl = $("modeNav"), stepperEl = $("stepper");
  const btn = {
    giveUp: $("giveUpBtn"), skip: $("skipBtn"), skipLocked: $("skipLocked"),
    hint: $("hintBtn"), hintLocked: $("hintLocked"),
    retry: $("retryBtn"), solution: $("solutionBtn"), next: $("nextBtn"),
  };
  const stepBtn = { first: $("stepFirst"), prev: $("stepPrev"), next: $("stepNext"), last: $("stepLast") };

  const chess = new Chess();
  let puzzle = null;      // { id, fen, firstMove, playerColor, themes }
  let dailyInfo = null;   // the /daily payload (streak, done, …)
  let me = { rating: null, streak: 0 };
  let held = false;       // this is the rated puzzle the server holds you to
  let skipInfo = null;    // { member, left, perDay } from the server
  let hintInfo = null;    // { member, left, perDay, available, single, shown } from the server
  let hint = null;        // the hint taken: { move, step, from, to? }
  let triesLeft = null;   // daily puzzles: wrong moves left; null: one is fatal
  let moves = [];         // player's moves so far (UCI)
  let phase = "idle";     // idle | intro | playing | waiting | solved | failed | replay
  let selected = null, legal = [], lastMove = null, wrongSq = null;
  let pendingPromo = null;
  let timers = [];
  let steps = null;       // replay: the solution being stepped through (UCI)
  let stepIdx = 0;        // replay: how many of its moves are on the board
  let stepLabel = "";     // replay: why it is shown ("Gave up."), kept in the status

  // ---- helpers ----
  const alg = (sq) => String.fromCharCode(97 + (sq & 7)) + ((sq >> 3) + 1);
  const uciOf = (m) => alg(m.from) + alg(m.to) + (m.promo || "");
  const later = (fn, ms) => timers.push(setTimeout(fn, ms));
  const clearTimers = () => { timers.forEach(clearTimeout); timers = []; };
  const colorName = (c) => (c === "w" ? "White" : "Black");

  function el(tag, cls, text) {
    const n = document.createElement(tag);
    if (cls) n.className = cls;
    if (text != null) n.textContent = text;
    return n;
  }

  function findMove(uci) {
    return chess.legalMoves().find((m) => uciOf(m) === uci) || null;
  }
  function play(uci) {
    const m = findMove(uci);
    if (!m) throw new Error("Illegal move " + uci);
    chess.makeMove(m);
    lastMove = m;
    return m;
  }

  async function api(method, path, body) {
    const res = await fetch("/api/puzzles" + path, {
      method,
      credentials: "same-origin",
      headers: body ? { "Content-Type": "application/json" } : undefined,
      body: body ? JSON.stringify(body) : undefined,
    });
    if (res.status === 401) { location.replace("/login.html"); throw new Error("Not logged in."); }
    const data = await res.json().catch(() => ({}));
    if (!res.ok) throw new Error(data.error || "Request failed.");
    return data;
  }

  // ---- board ----
  function render() {
    boardEl.innerHTML = "";
    const flip = puzzle && puzzle.playerColor === "b";
    const inCheck = chess.inCheck();
    for (let row = 0; row < 8; row++) {
      for (let col = 0; col < 8; col++) {
        const r = flip ? row : 7 - row;
        const f = flip ? 7 - col : col;
        const sq = sqIdx(f, r);
        const div = el("div", "square " + ((r + f) % 2 === 0 ? "dark" : "light"));
        div.dataset.sq = sq; // boardDrag.js finds squares by this

        if (lastMove && (lastMove.from === sq || lastMove.to === sq)) div.classList.add("last-move");
        if (hintNow() && hint.from === sq) div.classList.add("hint-from");
        if (hintNow() && hint.to === sq) div.classList.add("hint-to");
        if (selected === sq) div.classList.add("selected");
        if (wrongSq === sq) div.classList.add("wrong");
        const piece = chess.squares[sq];
        if (inCheck && piece && piece.t === "k" && piece.c === chess.turn) div.classList.add("check");
        if (col === 0) div.appendChild(el("div", "coord rank", String(r + 1)));
        if (row === 7) div.appendChild(el("div", "coord file", String.fromCharCode(97 + f)));
        if (piece) {
          const img = document.createElement("img");
          img.src = Theme.pieceSrc(piece.c, piece.t);
          img.className = "piece" + (piece.t === "p" ? " pawn" : "");
          img.draggable = false;
          img.alt = "";
          div.appendChild(img);
        }
        if (selected !== null) {
          const m = legal.find((x) => x.to === sq);
          if (m) {
            const hint = el("div", "hint");
            if (chess.squares[sq] || m.enpassant) hint.classList.add("capture");
            div.appendChild(hint);
          }
        }
        div.addEventListener("click", () => onSquareClick(sq));
        boardEl.appendChild(div);
      }
    }
  }
  window.addEventListener("theme:changed", render);

  // May the user pick this piece up? Shared by tapping and dragging so the two
  // can't drift apart.
  function canPickUp(sq) {
    if (phase !== "playing" || !puzzle || chess.turn !== puzzle.playerColor) return false;
    const piece = chess.squares[sq];
    return !!piece && piece.c === puzzle.playerColor;
  }

  function selectSquare(sq) {
    selected = sq;
    legal = chess.legalMoves().filter((m) => m.from === sq);
    render();
  }

  // Play from -> to if that is a legal move, asking which piece to promote to
  // when there is a choice. False means there was no such move.
  function attemptMove(from, to) {
    const cands = chess.legalMoves().filter((m) => m.from === from && m.to === to);
    if (!cands.length) return false;
    selected = null; legal = [];
    if (cands.length > 1 && cands[0].promo) askPromotion(cands);
    else submit(cands[0]);
    return true;
  }

  function onSquareClick(sq) {
    if (phase !== "playing" || chess.turn !== puzzle.playerColor) return;
    if (selected !== null && attemptMove(selected, sq)) return;
    if (canPickUp(sq)) selectSquare(sq);
    else { selected = null; legal = []; render(); }
  }

  // Drag-and-drop on mouse, touch and stylus. Taps are left entirely to
  // onSquareClick above.
  BoardDrag.attach(boardEl, {
    canDrag: canPickUp,
    onPick: selectSquare,
    onDrop(from, to) {
      if (to == null || to === from) return; // cancelled or dropped back home
      attemptMove(from, to);
    },
  });
  // Right-button arrows and circles, for working the puzzle out.
  BoardArrows.attach(boardEl);

  function askPromotion(cands) {
    pendingPromo = cands;
    promoOpts.innerHTML = "";
    for (const t of ["q", "r", "b", "n"]) {
      const opt = el("div", "opt");
      const img = document.createElement("img");
      img.src = Theme.pieceSrc(puzzle.playerColor, t);
      opt.appendChild(img);
      opt.addEventListener("click", () => {
        promoEl.classList.remove("show");
        const m = pendingPromo.find((x) => x.promo === t);
        pendingPromo = null;
        if (m) submit(m);
      });
      promoOpts.appendChild(opt);
    }
    promoEl.classList.add("show");
    render();
  }

  // ---- flow ----
  function renderTries() {
    triesEl.textContent = triesLeft == null ? ""
      : triesLeft === 1 ? "Last try — a wrong move fails the puzzle."
      : triesLeft + " tries left: a wrong move is taken back and costs one.";
  }
  function setStatus(text, cls) {
    statusEl.textContent = text || "";
    statusEl.className = "puzzle-status " + (cls || "");
  }
  function showButtons(list) {
    for (const k of Object.keys(btn)) btn[k].style.display = list.includes(k) ? "" : "none";
  }
  // The task line, and the puzzle's themes under it as a hint.
  function setTask() {
    taskEl.innerHTML = "";
    themeEl.innerHTML = "";
    if (!puzzle) return;
    taskEl.appendChild(el("span", "dot " + puzzle.playerColor));
    taskEl.appendChild(document.createTextNode("Find the best move for " + colorName(puzzle.playerColor) + "."));
    for (const th of puzzle.themes || []) themeEl.appendChild(el("span", "tag", th));
  }

  function renderHead() {
    headEl.innerHTML = "";
    if (daily) {
      headEl.appendChild(el("span", "big", dailyInfo ? dailyInfo.date : ""));
      const s = dailyInfo ? dailyInfo.streak : me.streak;
      headEl.appendChild(el("span", "streak", s > 0 ? "🔥 " + s + "-day streak" : "No streak yet"));
      // The freezes left, and the days they covered in this streak.
      const f = dailyInfo && dailyInfo.freezes;
      if (f) {
        const frozenText = f.frozenDays.length
          ? " · " + f.frozenDays.length + (f.frozenDays.length === 1 ? " day" : " days") + " frozen"
          : "";
        const fz = el("span", "streak-freezes muted small",
          "❄️ " + f.held + (f.held === 1 ? " freeze" : " freezes") + frozenText);
        fz.title = "A streak freeze covers a day you miss, by itself: " + f.perMonth +
          " a month, and 1 more for every " + f.perEarned + " days of streak. A failed puzzle isn't covered." +
          (f.frozenDays.length ? " Frozen: " + f.frozenDays.join(", ") + "." : "");
        headEl.appendChild(fz);
      }
      headEl.appendChild(el("span", "muted small", "Unrated"));
    } else {
      headEl.appendChild(el("span", "muted small", "Your puzzle rating"));
      headEl.appendChild(el("span", "big", String(me.rating)));
    }
    navEl.innerHTML = "";
    const a = el("a", "", daily ? "🧩 Rated puzzles →" : "📅 Today's daily puzzle →");
    a.href = daily ? "/puzzles.html" : "/puzzles.html?daily";
    navEl.appendChild(a);
  }

  // Start (or restart) the current puzzle from its stored position.
  function begin() {
    clearTimers();
    chess.loadFen(puzzle.fen);
    moves = []; selected = null; legal = []; lastMove = null; wrongSq = null;
    promoEl.classList.remove("show");
    resultEl.style.display = "none";
    stepperEl.style.display = "none";
    phase = "intro";
    setTask();
    renderTries();
    setStatus(colorName(puzzle.playerColor === "w" ? "b" : "w") + " just played…", "info");
    showButtons([]);
    render();
    later(() => {
      play(puzzle.firstMove);
      phase = "playing";
      setStatus("Your move.", "");
      showButtons(playingButtons());
      render();
      if (hintNow()) sayHint();
    }, 700);
  }

  async function submit(move) {
    const before = lastMove;
    chess.makeMove(move);
    lastMove = move;
    moves.push(uciOf(move));
    phase = "waiting";
    render();
    let resp;
    try {
      resp = await api("POST", "/" + puzzle.id + "/moves", { moves });
    } catch (err) {
      chess.undoMove(); moves.pop(); phase = "playing";
      setStatus(err.message, "bad"); render();
      return;
    }
    if (resp.status === "ok") {
      setStatus("Correct! Keep going.", "ok");
      later(() => {
        if (resp.reply) play(resp.reply);
        phase = "playing";
        setStatus("Your move.", "");
        showButtons(playingButtons());
        render();
      }, 450);
    } else if (resp.status === "miss") {
      // Show the wrong move for a moment, then take it back.
      triesLeft = resp.triesLeft;
      renderTries();
      wrongSq = move.to;
      setStatus("That's not it — try again.", "bad");
      later(() => {
        chess.undoMove(); moves.pop();
        lastMove = before; wrongSq = null;
        phase = "playing";
        render();
      }, 600);
    } else if (resp.status === "solved") {
      phase = "solved";
      setStatus("Solved! ✓", "ok");
      finish(resp, true);
    } else {
      phase = "failed";
      wrongSq = move.to;
      setStatus(triesLeft != null ? "That's not it — out of tries." : "That's not it.", "bad");
      finish(resp, false);
    }
    render();
  }

  function finish(resp, solved) {
    held = false; // attempted now: retries are unrated and nothing to skip
    triesLeft = null; // and end at their first wrong move
    renderTries();
    showButtons(solved ? ["next"] : ["retry", "solution", "next"]);
    if (daily) {
      btn.next.style.display = "none";
      if (dailyInfo) { dailyInfo.done = true; dailyInfo.solved = solved; }
    }
    if (typeof resp.streak === "number") { me.streak = resp.streak; if (dailyInfo) dailyInfo.streak = resp.streak; }
    if (resp.rating) me.rating = resp.rating.after;
    renderHead();
    showResult(resp, solved);
    puzzle.solution = resp.solution;
    if (resp.achievements && typeof AchievementToast !== "undefined") AchievementToast.show(resp.achievements);
  }

  function showResult(resp, solved) {
    resultEl.innerHTML = "";
    resultEl.style.display = "";
    const line = el("div");
    const outcome = !solved ? "Failed. "
      : resp.misses ? "Solved on try " + (resp.misses + 1) + ". " : "Solved. ";
    line.appendChild(document.createTextNode(outcome + "Puzzle rating " + resp.puzzleRating + ". "));
    if (resp.rating) {
      const d = resp.rating.delta;
      line.appendChild(document.createTextNode("Your rating " + resp.rating.before + " → " + resp.rating.after + " ("));
      line.appendChild(el("span", "delta " + (d >= 0 ? "up" : "down"), (d >= 0 ? "+" : "") + d));
      line.appendChild(document.createTextNode(")"));
      if (solved && resp.rating.hints) {
        line.appendChild(el("span", "muted", " — with a hint, " +
          (resp.rating.hints === 1 ? "half" : "a quarter") + " of the usual gain."));
      }
    } else {
      line.appendChild(el("span", "muted", resp.daily
        ? "Not rated: daily puzzles never are."
        : "Not rated: you had already attempted this one."));
    }
    resultEl.appendChild(line);
    if (daily && typeof resp.streak === "number") {
      resultEl.appendChild(el("div", "streak", resp.streak > 0
        ? "🔥 Daily streak: " + resp.streak + (resp.streak === 1 ? " day" : " days")
        : "No streak today: only a solved daily puzzle counts."));
    }
    if (resp.gameUrl) {
      const p = el("div");
      const a = el("a", "nav-link", "From a real game on Lichess ↗");
      a.href = resp.gameUrl; a.target = "_blank"; a.rel = "noopener";
      p.appendChild(a);
      resultEl.appendChild(p);
    }
  }

  // Show the stored solution from the puzzle's start, to be stepped through
  // one move at a time. `label` prefixes the status so the reason (gave up /
  // asked) stays visible throughout.
  function showSolution(solution, label) {
    clearTimers();
    steps = solution;
    stepLabel = label ? label + " " : "";
    wrongSq = null; selected = null; legal = [];
    phase = "replay";
    showButtons(daily ? ["retry"] : ["retry", "next"]);
    stepperEl.style.display = "";
    gotoStep(0);
  }

  // Put the first `i` moves of the solution on the board. Moves alternate
  // starting with the player's, so the status can say whose each one is.
  function gotoStep(i) {
    if (phase !== "replay") return;
    stepIdx = Math.max(0, Math.min(i, steps.length));
    chess.loadFen(puzzle.fen);
    play(puzzle.firstMove);
    let san = "";
    for (let j = 0; j < stepIdx; j++) {
      if (j === stepIdx - 1) san = chess.moveToSan(findMove(steps[j]));
      play(steps[j]);
    }
    if (stepIdx === 0) {
      setStatus(stepLabel + "Solution: press ▶ to see the first move.", "info");
    } else {
      const side = colorName(chess.turn === "w" ? "b" : "w");
      setStatus(stepLabel + "Move " + stepIdx + " of " + steps.length + " — " + side + " plays " + san +
        (stepIdx === steps.length ? ". That's the whole solution." : "."), "info");
    }
    stepBtn.first.disabled = stepBtn.prev.disabled = stepIdx === 0;
    stepBtn.next.disabled = stepBtn.last.disabled = stepIdx === steps.length;
    render();
  }

  stepBtn.first.addEventListener("click", () => gotoStep(0));
  stepBtn.prev.addEventListener("click", () => gotoStep(stepIdx - 1));
  stepBtn.next.addEventListener("click", () => gotoStep(stepIdx + 1));
  stepBtn.last.addEventListener("click", () => gotoStep(steps.length));
  document.addEventListener("keydown", (e) => {
    if (phase !== "replay" || e.altKey || e.ctrlKey || e.metaKey) return;
    if (e.target.closest("input, textarea, select, [contenteditable]")) return;
    if (e.key === "ArrowLeft") gotoStep(stepIdx - 1);
    else if (e.key === "ArrowRight") gotoStep(stepIdx + 1);
    else if (e.key === "Home") gotoStep(0);
    else if (e.key === "End") gotoStep(steps.length);
    else return;
    e.preventDefault();
  });

  // ---- skipping (members) ----
  // Only the held puzzle can be skipped; the daily and retries can't.
  function skipButtons() {
    if (daily || !held || !skipInfo) return [];
    if (!skipInfo.member) return ["skipLocked"];
    btn.skip.disabled = skipInfo.left <= 0;
    btn.skip.textContent = skipInfo.left > 0
      ? "Skip (" + skipInfo.left + " left today)"
      : "No skips left today";
    return ["skip"];
  }

  // ---- hints (members) ----
  // One per puzzle, on the move the solver is on: the piece, then its square.
  const hintNow = () => !!hint && phase === "playing" && hint.move === moves.length;

  function hintButtons() {
    if (daily || !hintInfo || !hintInfo.available) return [];
    if (!hintInfo.member) return ["hintLocked"];
    if (!hint) {
      btn.hint.disabled = hintInfo.left <= 0;
      btn.hint.textContent = hintInfo.left > 0
        ? "💡 Hint (" + hintInfo.left + " left today)"
        : "No hints left today";
      return ["hint"];
    }
    // Taken: its square, once, on the same move, unless it's a one-mover.
    if (hint.step === 1 && hintNow() && !hintInfo.single) {
      btn.hint.disabled = false;
      btn.hint.textContent = "💡 Show the square";
      return ["hint"];
    }
    return [];
  }
  const playingButtons = () => ["giveUp", ...skipButtons(), ...hintButtons()];

  function sayHint() {
    const piece = chess.squares[hint.from];
    const name = piece ? (piece.t === "k" ? "your king" : "your " + PIECE_NAMES[piece.t]) : "the marked piece";
    setStatus(hint.step >= 2 ? "Hint: move " + name + " to " + alg(hint.to) + "."
      : "Hint: move " + name + ".", "info");
  }

  btn.hint.addEventListener("click", async () => {
    if (phase !== "playing" || btn.hint.disabled) return;
    const step = hint && hint.move === moves.length ? 2 : 1;
    btn.hint.disabled = true;
    let data;
    try { data = await api("POST", "/" + puzzle.id + "/hint", { moves, step }); }
    catch (err) { btn.hint.disabled = false; return setStatus(err.message, "bad"); }
    hint = data.hint;
    hintInfo = data.hints;
    showButtons(playingButtons());
    sayHint();
    render();
  });

  btn.skip.addEventListener("click", async () => {
    if (phase !== "playing" || btn.skip.disabled) return;
    phase = "waiting";
    let data;
    try { data = await api("POST", "/" + puzzle.id + "/skip"); }
    catch (err) { phase = "playing"; return setStatus(err.message, "bad"); }
    resultEl.style.display = "none";
    showStream(data);
    later(() => setStatus("Skipped — no rating change. " +
      (data.skip.left === 1 ? "1 skip" : data.skip.left + " skips") + " left today.", "info"), 750);
  });

  // ---- loading ----
  function showStream(data) {
    puzzle = data.puzzle;
    // Keep refresh and sharing attached to the puzzle now on screen, whether
    // it came from a pinned link, Next, Skip, or the ordinary rated stream.
    const url = new URL(location.href);
    url.searchParams.set("id", puzzle.id);
    history.replaceState(null, "", url);
    me.rating = data.rating;
    held = !!data.held;
    skipInfo = data.skip || null;
    hintInfo = data.hints || null;
    hint = hintInfo && hintInfo.shown;
    triesLeft = data.triesLeft ?? null;
    renderHead();
    begin();
  }

  async function loadRated() {
    let data;
    try { data = await api("GET", "/next"); }
    catch (err) { return setStatus(err.message, "bad"); }
    showStream(data);
    if (data.repeat) later(() => setStatus("You've seen every puzzle near your rating — this one is a repeat (unrated).", "info"), 750);
    // The server holds a rated puzzle until it is finished (see /next).
    else if (data.resumed) later(() => setStatus("Still your puzzle — solve it or give up to get a new one.", "info"), 750);
  }

  // One specific puzzle by id. Falls back to the rated stream if it's gone.
  async function loadPinned(id) {
    let data;
    try { data = await api("GET", "/" + encodeURIComponent(id)); }
    catch (err) { setStatus(err.message, "bad"); return loadRated(); }
    showStream(data);
    if (data.daily) {
      later(() => setStatus("This one has been a daily puzzle — it is unrated.", "info"), 750);
    } else if (data.repeat) {
      later(() => setStatus("You've already attempted this one — this attempt is unrated.", "info"), 750);
    }
  }

  async function loadDaily() {
    let data;
    try { data = await api("GET", "/daily"); }
    catch (err) { return setStatus(err.message, "bad"); }
    dailyInfo = data;
    puzzle = data.puzzle;
    me.rating = data.rating; me.streak = data.streak;
    triesLeft = data.triesLeft ?? null;
    renderHead();
    if (!data.done) return begin();
    // Already done today: show the outcome and let them replay it unrated.
    clearTimers();
    chess.loadFen(puzzle.fen); play(puzzle.firstMove);
    moves = []; selected = null; legal = []; wrongSq = null;
    phase = "idle";
    setTask();
    setStatus(data.solved ? "You solved today's puzzle. ✓" : "You attempted today's puzzle.", data.solved ? "ok" : "info");
    puzzle.solution = data.solution;
    showResult({ ...data, rating: null, puzzleRating: data.puzzleRating }, data.solved);
    resultEl.querySelector(".muted") && (resultEl.querySelector(".muted").textContent = "Come back tomorrow for a new one.");
    showButtons(["retry", "solution"]);
    render();
  }

  btn.giveUp.addEventListener("click", async () => {
    if (phase !== "playing") return;
    if (daily && triesLeft != null &&
        !confirm("Give up today's puzzle? Only a solved daily puzzle counts for your streak.")) return;
    phase = "waiting";
    try {
      const resp = await api("POST", "/" + puzzle.id + "/giveup");
      phase = "failed";
      finish(resp, false);
      showSolution(resp.solution, "Gave up.");
    } catch (err) { phase = "playing"; setStatus(err.message, "bad"); }
  });
  btn.retry.addEventListener("click", () => { resultEl.style.display = "none"; begin(); later(() => setStatus("Your move (unrated retry).", ""), 750); });
  btn.solution.addEventListener("click", () => { if (puzzle.solution) showSolution(puzzle.solution); });
  btn.next.addEventListener("click", () => { if (!daily) loadRated(); });

  $("pageTitle").textContent = daily ? "Daily puzzle" : "Puzzles";
  document.title = "LorChess — " + (daily ? "Daily puzzle" : "Puzzles");
  render();
  if (daily) loadDaily();
  else if (pinnedId) loadPinned(pinnedId);
  else loadRated();
})();
