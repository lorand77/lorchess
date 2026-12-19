"use strict";

// The rules engine: chess.js, or infinite chess's or WWII Chess's own
// once a game says so (useVariant swaps it, with the board view).
let chess = new Chess();
let humanColor = W;
// AI games: chosen in the lobby (or restored from the saved game) and fixed for
// the game, including every worker request. New Game and Load FEN keep both.
let aiLevel = DEFAULT_AI_LEVEL;
let selected = null;
let legalFromSelected = [];
let lastMove = null;
let promotionPending = null;
let thinking = false;
let moveHistory = [];
// Premove: one move queued while the opponent is on move, played the instant
// their move lands if it turns out to be legal, discarded otherwise. While the
// player is choosing it, `selected`/`legalFromSelected` describe premove
// targets rather than legal moves (premoveSelecting).
let premove = null;             // { from, to }, a pre-drop { drop, to }, or null
let premoveSelecting = false;
// Crazyhouse: the type of the pocket piece picked up to drop ('n'), or null.
// While it is set, `selected` is null and `legalFromSelected` holds its drops.
// Only on your own move: there are no pre-drops.
let dropSelected = null;
// Antichess: the piece just picked up can't move because a capture elsewhere is
// compulsory. The status line says so and the pieces that can capture are
// marked, until the selection changes.
let captureHint = false;
// Elemental Chess: the ability picked, its targets marked, waiting for one
// ({ type, targets: Set }); then the ability aimed, already on the board for
// the move to be chosen after it ({ ability, rec }, rec to take it back).
let abilityPick = null;
let abilityArmed = null;
// Fullmove number and side-to-move at the start of the current PGN body,
// plus the FEN string if the game was set up from one (null if standard start).
let startFullmove = 1;
let startTurn = W;
let startFen = null;

// Opponent abstraction + mode. moveSource is assigned in initAi()/initPvp().
let moveSource = null;
let pvpMode = false;
let spectating = false;   // watching someone else's PvP game (?watch=<id>)
let pvpResult = null;            // {result, termination} once a PvP game ends
let whiteName = 'Human';
let blackName = 'LorFish';
let whiteMember = false; // PvP only: these come from the server's game state
let blackMember = false;
let whiteFlair = null;    // PvP only: the flair after each name ({ icon, title }), or null
let blackFlair = null;
let whiteId = null;       // null in AI games: LorFish has no profile to link to
let blackId = null;
let pgnEvent = 'Human vs LorFish';
// The game's variant as the catalogue names it (PvP only; AI games are
// standard). Not chess.variant: Chess960 is played by the standard rules.
let gameVariant = 'standard';

// PvP clock state (server-authoritative; we render a smooth local countdown
// between server updates). clocks holds the last snapshot {w,b} in ms.
let clocks = null;
let clockBase = 0;          // Date.now() when the snapshot was taken
let clockRunning = false;
let clockTimer = null;

const boardEl       = document.getElementById('board');
const turnEl        = document.getElementById('turn');
const statusEl      = document.getElementById('status');
const checksLineEl  = document.getElementById('checksLine');
const dealBadgeEl   = document.getElementById('dealBadge');
const historyEl     = document.getElementById('history');
const promoEl       = document.getElementById('promo');
const promoOpts     = document.getElementById('promoOptions');
const whiteLabelEl  = document.getElementById('whiteLabel');
const blackLabelEl  = document.getElementById('blackLabel');
const capturedTopEl    = document.getElementById('capturedTop');
const capturedBottomEl = document.getElementById('capturedBottom');
const loadFenBtn    = document.getElementById('loadFenBtn');
const fenPanel      = document.getElementById('fenPanel');
const fenText       = document.getElementById('fenText');
const fenLoadBtn    = document.getElementById('fenLoadBtn');
const fenCancelBtn  = document.getElementById('fenCancelBtn');
const fenError      = document.getElementById('fenError');

function setThinking(v) {
  thinking = v;
  if (v) hideEngineError(); // a new request supersedes an old failure
  render();
}

// The current game's level: its key, depth and temperature.
function getLevel() {
  return aiLevelOf(aiLevel);
}

function gameIsOver() {
  return chess.isGameOver() || !!pvpResult;
}

// Server-side persistence of the AI game (best-effort; never blocks play).
// Unused in PvP, where the server is authoritative and persists moves itself.
const gameStore = createGameStore();

// Shared environment handed to whichever move source is active.
const env = {
  getHumanColor: () => humanColor,
  getTurn:       () => chess.turn,
  isGameOver:    () => chess.isGameOver(),
  getLevel,
  getPosition:   () => ({
    startFen,
    variant: gameVariant,
    // As they are stored (formatUci): castling by the rook square, which the
    // worker resolves on any back rank, and a drop as "N@e4".
    moves: chess.history.map(h => formatUci(h.move)),
    // Gambling Madness: the type LorFish was dealt, which the worker's replay
    // can't know.
    dealt: chess.dealt || null,
  }),
  applyMove,
  setThinking,
  onEngineError: (msg) => showEngineError(msg),
  onReject: (msg) => {
    statusEl.textContent = msg || 'Move rejected.';
    statusEl.className = 'check-text';
  },
};

// Apply a move to the board: the single path for engine moves, the player's own
// confirmed moves, and the opponent's moves. `record` persists client-side
// (AI mode only); in PvP the server already persisted it.
function applyMove(rmove, record, opts) {
  // Elemental Chess: an ability waiting for its move is put back first.
  disarmAbility();
  if (opts && opts.view) return applyFogMove(rmove, opts);
  // Elemental Chess: the ability used before the move, checked with it.
  let move = rmove.drop
    ? chess.findDrop(rmove.drop, rmove.to)
    : rmove.ability ? chess.findTurn(rmove.from, rmove.to, rmove.promo, rmove.ability)
      : chess.findMove(rmove.from, rmove.to, rmove.promo);
  // Duck Chess: the duck's square goes with the move (none after taking the
  // king); withDuck checks it.
  if (chess.isDuck) move = chess.withDuck(move, rmove.duck == null ? null : rmove.duck);
  // Hand and Brain Duel: the type named for the other side goes with it
  // (against LorFish; between people the server sends it as the deal).
  if (move && chess.isHandBrainDuel && rmove.name) move = { ...move, name: rmove.name };
  if (!move) {
    console.error('Move is not legal here:', rmove);
    return;
  }
  const san = chess.moveToSan(move);
  planMoveAnimation(move);
  // Fog of War against LorFish: its move slides only if both ends are seen.
  const hidden = aiFogOn() && chess.turn !== humanColor;
  const seenBefore = hidden ? chess.visibleSquares(humanColor) : null;
  chess.makeMove(move);
  if (hidden && !(seenBefore.has(move.from) && aiFogOn() && chess.visibleSquares(humanColor).has(move.to))) moveAnim = null;
  dealTurn(opts && opts.dealt);
  lastMove = move;
  moveHistory.push(san);
  playMoveSound();
  selected = null;
  dropSelected = null;
  captureHint = false;
  legalFromSelected = [];
  premoveSelecting = false;
  // Our turn now: the queued premove is consumed here, played or not.
  const queued = chess.turn === humanColor ? premove : null;
  if (queued) premove = null;
  // Recorded before anything is drawn: a page that fails to draw must not
  // also lose the move, or the end of the game, from the record.
  if (record) recordApplied(san, move, !!(opts && opts.premove));
  render();
  syncUndoButton();
  // A premove played at once leaves no turn to spin the wheel for.
  if (!(queued && playPremove(queued))) spinDeal();
}

// Fog of War between people: the server sends each move with the position as
// this side now sees it (`opts.view`), and that view becomes the board; the
// page never holds the real one. Our own move comes whole, with its SAN; the
// other side's only as far as we could see it, `from` and `to` null where we
// couldn't, and no SAN ("?" in the move list until the game ends).
function applyFogMove(rmove, opts) {
  const mine = opts.san != null;
  const ownBefore = chess.squares.filter((p) => p && p.c === humanColor).length;
  // Our own move slides as any move does. Theirs slides only if we saw both
  // ends of it; seen at one end, the piece just appears or goes.
  const move = mine ? chess.findMove(rmove.from, rmove.to, rmove.promo) : null;
  if (move) planMoveAnimation(move);
  else if (rmove.from != null && rmove.to != null && chess.squares[rmove.from]) planMoveAnimation({ from: rmove.from, to: rmove.to });
  else moveAnim = null;
  loadView(opts.view);
  lastMove = rmove.from != null || rmove.to != null ? { from: rmove.from, to: rmove.to } : null;
  moveHistory.push(opts.san);
  // A capture sounds as one: ours, or one of our pieces gone.
  const ownAfter = chess.squares.filter((p) => p && p.c === humanColor).length;
  play(mine && /x/.test(opts.san) || ownAfter < ownBefore ? sounds.capture : sounds.move);
  selected = null;
  captureHint = false;
  legalFromSelected = [];
  premoveSelecting = false;
  const queued = chess.turn === humanColor ? premove : null;
  if (queued) premove = null;
  render();
  if (queued) playPremove(queued);
}

// A view the server sent: Fog of War's, or Hidden Armies'.
function loadView(view) {
  if (view.hidden) chess.loadHiddenView(view);
  else chess.loadFogView(view);
}

// Hidden Armies against LorFish: the page holds the whole game (LorFish
// itself plays only from what it sees: LorFish.hiddenGuess), so while it is
// on the page draws LorFish's army as tokens, but for the pieces that have
// captured, and its quiet moves as "?". Between people the board is already
// the server's view (hiddenSeen); once the game is over everything shows.
function aiHiddenOn() {
  return !pvpMode && !!chess.isHidden && !chess.hiddenSeen && !setupMode && !gameIsOver();
}

// Fog of War against LorFish: the page holds the whole game (LorFish sees
// it all), so while the game is on it draws only what the player's side sees:
// the pieces and squares in sight, LorFish's moves as "?" and unanimated
// unless seen at both ends. Between people the board is already the server's
// view (fogVisible), and once the game is over everything shows.
function aiFogOn() {
  return !pvpMode && !!chess.isFog && !chess.fogVisible && !gameIsOver();
}

// Fog of War: the whole game, once it is over (game:over's `final`): the
// board, every move and every SAN, in place of the view.
function revealFog(final) {
  if (!final) return;
  // Hidden Armies: the start, which only now may be seen.
  if (final.startFen) startFen = final.startFen;
  rebuildFromRecord({ moves: final.moves, startFen, fen: final.fen, variant: gameVariant });
  moveHistory = final.sans.slice();
}

// Gambling Madness: deal the side now to move its piece type. Against LorFish
// the page deals, at random; in a game between people only the server does,
// and `fromServer` is what it sent with the move or the game state. Before
// any premove is tried: the dealt type decides whether it is legal.
function dealTurn(fromServer) {
  if (!chess.hasDeal) return;
  // Hand and Brain Duel against LorFish: the move itself named the type.
  if (chess.isHandBrainDuel && !pvpMode) return;
  chess.dealt = null;
  if (pvpMode) {
    if (fromServer) chess.deal(fromServer);
    return;
  }
  if (!chess.isGameOver()) chess.dealRandom();
}

// Gambling Madness: the type dealt to the side to move, its piece shown. The
// wheel shows it first, while it spins. Apart from render() so the wheel can
// bring the badge back without rebuilding the board under a click.
function renderDealBadge() {
  const dealt = chess.hasDeal && !gameIsOver() ? chess.dealt : null;
  dealBadgeEl.hidden = !dealt || (typeof DealWheel !== 'undefined' && DealWheel.spinning());
  renderBrainPicker();
  if (!dealt) return;
  document.getElementById('dealPiece').src = pieceImgSrc({ c: chess.turn, t: dealt });
  const piece = dealt === 'k' ? 'the king' : 'a ' + PIECE_NAMES[dealt];
  const ours = !spectating && chess.turn === humanColor;
  // Hand and Brain Duel: the type the other side named, its 🧠.
  document.getElementById('dealIcon').textContent = chess.isGambling ? '🎲' : '🧠';
  const mover = ours ? 'You' : chess.turn === W ? 'White' : 'Black';
  document.getElementById('dealText').textContent = chess.isHandBrainDuel
    ? `${mover} must move ${piece}: ${spectating ? (chess.turn === W ? "Black's" : "White's") + ' choice' : ours ? 'your opponent\'s choice' : 'your choice'}`
    : `${mover} must move ${piece}`;
}

// Hand and Brain Duel: after your move, the row of piece types to name the one
// your opponent must move, from those offered (duckPick, kind 'name').
function renderBrainPicker() {
  const el = document.getElementById('brainPicker');
  if (!el) return;
  const show = !!(duckPick && duckPick.kind === 'name');
  el.hidden = !show;
  if (!show) return;
  const movable = new Set(duckPick.types);
  const colour = humanColor === W ? B : W;
  const box = document.getElementById('brainPieces');
  box.innerHTML = '';
  for (const t of ['p', 'n', 'b', 'r', 'q', 'k']) {
    const b = document.createElement('button');
    b.type = 'button';
    b.dataset.type = t;
    b.title = PIECE_NAMES[t];
    b.disabled = !movable.has(t);
    const img = document.createElement('img');
    img.src = pieceImgSrc({ c: colour, t });
    img.alt = PIECE_NAMES[t];
    b.appendChild(img);
    b.addEventListener('click', () => finishNamePick(t));
    box.appendChild(b);
  }
}

// Spin the wheel (dealWheel.js) for the deal just made: a show only, the deal
// is already made. The badge waits until the wheel has gone.
function spinDeal() {
  if (!chess.isGambling || !chess.dealt || gameIsOver() || typeof DealWheel === 'undefined') return;
  const color = chess.turn;
  DealWheel.spin(boardEl.parentElement, boardEl, {
    types: chess.movableTypes(),
    dealt: chess.dealt,
    src: (t) => pieceImgSrc({ c: color, t }),
    onDone: renderDealBadge,
  });
  renderDealBadge();
}

// Play a queued premove if it is legal in the position that just arrived. A
// promotion premove always takes a queen: there is no dialog for a move that
// was decided before the position existed. A pre-drop needs its square empty
// by then.
function playPremove(pm) {
  if (gameIsOver() || !canMoveNow()) return false;
  const move = pm.drop ? chess.findDrop(pm.drop, pm.to)
    : chess.findMove(pm.from, pm.to) || chess.findMove(pm.from, pm.to, 'q');
  if (!move) return false;
  doHumanMove(move, { premove: true });
  return true;
}

// Record the move just applied to `chess`, and finalize the game if it ended
// (AI mode — client is authoritative and drives persistence).
function recordApplied(san, move, premove) {
  const ply = chess.history.length;
  // The stored spelling, castling by the rook square: on a shuffled back rank
  // the king may move one square (or none) when castling, so only the rook
  // square says which move it was. formatUci is shared with the server.
  const uci = formatUci(move);
  const fenAfter = chess.fen();
  const byColor = opp(chess.turn);   // the mover = side that just moved (turn has flipped)
  gameStore.recordMove({ ply, san, uci, fenAfter, byColor, premove: !!premove });
  if (chess.isGameOver()) {
    // The server evaluates achievements when it records the end of the game
    // and answers with anything newly earned.
    gameStore.endGame(chess.result(), terminationReason()).then((resp) => {
      if (resp && resp.achievements && typeof AchievementToast !== 'undefined') {
        AchievementToast.show(resp.achievements);
      }
      if (resp && resp.achievements && typeof ResultCard !== 'undefined') ResultCard.addBadges(resp.achievements);
    });
    // Once the board has caught up with the move (render runs next).
    setTimeout(() => showResultCard({ result: chess.result(), termination: terminationReason() }), 0);
    playOutcomeSound(chess.result());
    showReviewLink(gameStore.currentId());
    showStar(gameStore.currentId());
  }
}

// How the game ended, named by the engine as the server names PvP endings.
function terminationReason() {
  return chess.termination();
}

// Custom piece images (theme.js) win over the bundled set.
function pieceImgSrc(piece) {
  if (piece.t === 'u') return `/assets/token-${piece.c}.svg`;
  // Capture the Flag and Hidden Fortress: the king is a flag, a piece of its
  // own; Hidden Fortress's mine is one too.
  if (piece.t === 'k' && flagGame()) return `/assets/flag-${piece.c}.svg`;
  if (piece.t === 'm') return '/assets/mine.svg';
  // Elemental Chess's stone, nobody's.
  if (piece.t === 's') return '/assets/stone.svg';
  // A variant with pieces of its own (looks.js): WWII Chess's army.
  const own = variantPieceUrl(gameVariant, piece.c, piece.t);
  if (own) return own;
  if (window.Theme) return Theme.pieceSrc(piece.c, piece.t);
  return `assets/${piece.c}_${PIECE_NAMES[piece.t]}_1x_ns.png`;
}

const PIECE_VAL = { p: 1, n: 3, b: 3, r: 5, q: 9, k: 0, m: 0, s: 0 };
// Shatranj's ferz and alfil borrow the queen's and bishop's letters.
const SHATRANJ_VAL = { p: 1, n: 3, b: 1, r: 5, q: 2, k: 0 };
const CAPTURE_ORDER = ['p', 'n', 'b', 'r', 'q'];

function renderCaptured() {
  if (chess.pockets) return renderPockets();
  // Fog of War: a view has no history to count captures from, and its
  // material is only what is in sight, so no strips until the game is shown.
  if (chess.fogVisible) {
    capturedTopEl.innerHTML = '';
    capturedBottomEl.innerHTML = '';
    return;
  }
  const byWhite = [];
  const byBlack = [];
  // Hidden Armies between people: the view says what each side has lost,
  // which both know (a capture shows the victim); its board can't say.
  const taken = chess.hiddenSeen ? chess.hiddenSeen.taken : null;
  if (taken) {
    for (const t of taken[B]) byWhite.push({ t, c: B });
    for (const t of taken[W]) byBlack.push({ t, c: W });
  }
  for (const h of taken ? [] : chess.history) {
    // Elemental Chess: a piece Fire or Lightning struck off is lost as one
    // taken is; a pawn Growth brought back is no longer lost.
    const { struck, grown } = Chess.abilityTook(h);
    if (struck) (struck.c === B ? byWhite : byBlack).push(struck);
    if (grown) {
      const lost = grown === B ? byWhite : byBlack;
      const i = lost.findIndex((x) => x.t === 'p');
      if (i !== -1) lost.splice(i, 1);
    }
    // (WWII Chess: a barricade shot down was no one's.)
    if (!h.captured || h.captured.t === 'x') continue;
    (h.captured.c === B ? byWhite : byBlack).push(h.captured);
  }
  const sortFn = (a, b) => CAPTURE_ORDER.indexOf(a.t) - CAPTURE_ORDER.indexOf(b.t);
  byWhite.sort(sortFn);
  byBlack.sort(sortFn);

  let whiteMat = 0, blackMat = 0;
  const values = chess.isShatranj ? SHATRANJ_VAL : PIECE_VAL;
  if (taken) {
    for (const p of byBlack) whiteMat -= values[p.t];
    for (const p of byWhite) blackMat -= values[p.t];
  } else for (const p of chess.squares || chess.board.values()) {
    // (an Elemental Chess stone, or a WWII Chess barricade, is nobody's)
    if (!p || p.t === 's' || p.t === 'x') continue;
    if (p.c === W) whiteMat += values[p.t];
    else           blackMat += values[p.t];
  }
  // In Antichess the side with less material is the one doing well, so a
  // "+4" would mislead: show what was taken, but no count. In Fog of War the
  // count would tell of a promotion out of sight.
  const whiteAdv = chess.isAntichess || aiFogOn() ? 0 : whiteMat - blackMat;

  const topColor    = humanColor === W ? B : W;
  const bottomColor = humanColor;
  const byTop    = topColor    === W ? byWhite : byBlack;
  const byBottom = bottomColor === W ? byWhite : byBlack;
  const topAdv    = topColor    === W ? whiteAdv : -whiteAdv;
  const bottomAdv = bottomColor === W ? whiteAdv : -whiteAdv;

  fillCaptured(capturedTopEl,    byTop,    topAdv);
  fillCaptured(capturedBottomEl, byBottom, bottomAdv);
}

function fillCaptured(el, pieces, adv) {
  el.innerHTML = '';
  const groups = {};
  for (const p of pieces) {
    if (!groups[p.t]) groups[p.t] = [];
    groups[p.t].push(p);
  }
  for (const t of CAPTURE_ORDER) {
    if (!groups[t]) continue;
    const group = document.createElement('span');
    group.className = 'cap-group';
    for (const p of groups[t]) {
      const img = document.createElement('img');
      img.src = pieceImgSrc(p);
      img.className = 'cap-piece';
      img.draggable = false;
      img.alt = p.c + p.t;
      group.appendChild(img);
    }
    el.appendChild(group);
  }
  if (adv > 0) {
    const badge = document.createElement('span');
    badge.className = 'cap-adv';
    badge.textContent = '+' + adv;
    el.appendChild(badge);
  }
}

// Crazyhouse: the strips show what each side holds in hand rather than what it
// has taken (the two differ: a captured piece is dropped back). The opponent's
// pocket is at the top, yours at the bottom, and yours can be picked up — by a
// click or a drag — on your move, or as a pre-drop on theirs. No material
// count: nothing is lost.
function renderPockets() {
  fillPocket(capturedTopEl, humanColor === W ? B : W);
  fillPocket(capturedBottomEl, humanColor);
}

function fillPocket(el, color) {
  el.innerHTML = '';
  for (const t of CAPTURE_ORDER) {
    const n = chess.pockets[color][t];
    if (!n) continue;
    const holder = document.createElement('span');
    holder.className = 'pocket-piece';
    holder.title = PIECE_NAMES[t] + (n > 1 ? ' ×' + n : '') + ' in hand';
    // Only your own pieces can be dragged (boardDrag.js's `sources`).
    if (color === humanColor) holder.dataset.dragFrom = '@' + t;
    if (color === humanColor && canPickUpDrop(t)) holder.classList.add('usable');
    if (color === humanColor && dropSelected === t) holder.classList.add('selected');
    if (color === humanColor && premove && premove.drop === t) holder.classList.add('premove');
    const img = document.createElement('img');
    img.src = pieceImgSrc({ c: color, t });
    img.draggable = false;
    img.alt = color + t;
    holder.appendChild(img);
    if (n > 1) {
      const count = document.createElement('span');
      count.className = 'pocket-count';
      count.textContent = n;
      holder.appendChild(count);
    }
    el.appendChild(holder);
  }
}

// === Sound effects ===
const sounds = {
  move:      new Audio('assets/Move.mp3'),
  capture:   new Audio('assets/Capture.mp3'),
  check:     new Audio('assets/Check.mp3'),
  checkmate: new Audio('assets/Checkmate.mp3'),
  draw:      new Audio('assets/Draw.mp3'),
  explosion: new Audio('assets/Explosion.mp3'),
  victory:   new Audio('assets/Victory.mp3'),
  defeat:    new Audio('assets/Defeat.mp3'),
  lowTime:   new Audio('assets/LowTime.mp3'),
};
Object.values(sounds).forEach(a => { a.preload = 'auto'; a.volume = 0.6; });

function play(a) {
  if (!a) return;
  a.currentTime = 0;
  a.play().catch(() => {});
}

// Set when playMoveSound already announced the end of the game, so the outcome
// cue below knows not to repeat a draw it just played.
let endingAnnouncedByMove = false;

// Pick a sound based on the position AFTER the most recent makeMove.
function playMoveSound() {
  const last = chess.history[chess.history.length - 1];
  // WWII Chess: a shot that only damages its target sounds like a capture.
  const captured = last ? last.captured || last.damaged : null;
  if (chess.isCheckmate()) {
    endingAnnouncedByMove = true;
    return play(sounds.checkmate);
  }
  if (chess.isGameOver()) {
    endingAnnouncedByMove = true;
    return play(sounds.draw);
  }
  if (captured && captured.t === 'q') return play(sounds.explosion);
  if (chess.inCheck())                return play(sounds.check);
  if (captured)                       return play(sounds.capture);
  play(sounds.move);
}

// === Outcome fanfare ===
// Move sounds answer "what just happened on the board"; this answers "did I
// win". The two layer: a checkmate plays the Checkmate stab on the mating move
// and then Victory/Defeat, delayed so the fanfare lands after the stab instead
// of muddying it. Called from both the AI path (client-authoritative, no
// game:over event exists there) and the PvP game:over event — so endings that
// are NOT moves (resign, timeout, disconnect forfeit, abort) are covered too.
const OUTCOME_DELAY_MS = 400;
let outcomePlayed = false;

// `result` is '1-0' | '0-1' | '1/2-1/2' | '*'. An abort ('*') has no winner, so
// it gets the neutral draw cue rather than a fanfare one side would find wrong.
function playOutcomeSound(result) {
  if (outcomePlayed) return;
  outcomePlayed = true;
  const drawish = result === '1/2-1/2' || result === '*';
  // A draw reached on the board already sounded via playMoveSound.
  if (drawish && endingAnnouncedByMove) return;
  const sound = drawish
    ? sounds.draw
    : (result === '1-0') === (humanColor === W) ? sounds.victory : sounds.defeat;
  setTimeout(() => play(sound), OUTCOME_DELAY_MS);
}

// Low-time warning on your OWN clock. Latched so the 200ms clock tick fires it
// once rather than fifty times; unlatches if an increment lifts you back over
// the line, so a long game can warn again.
const LOW_TIME_MS = 10000;
let lowTimeWarned = false;

function checkLowTime(ms, isYourTurn) {
  if (ms > LOW_TIME_MS) {
    lowTimeWarned = false;
    return;
  }
  if (!isYourTurn || lowTimeWarned) return;
  lowTimeWarned = true;
  play(sounds.lowTime);
}

// Clear the per-game sound latches: new game, resumed game, or an undo that
// takes the position back out of a finished state.
function resetSoundState() {
  endingAnnouncedByMove = false;
  outcomePlayed = false;
  lowTimeWarned = false;
}

// === Move animation ===
// A move is applied to `chess` instantly; the board then shows the piece on
// its destination and slides it in from where it came. Planned here, played
// by the board view (gridBoardView.js). It is kept as state rather than fired
// once because render() rebuilds the whole board and is called again almost
// immediately after a move (e.g. setThinking in AI mode): each render hands it
// to the view, which picks it up at its current elapsed time, until the view
// says it has finished.
const reducedMotion = window.matchMedia
  && window.matchMedia('(prefers-reduced-motion: reduce)').matches;
// { start, pieces: [{from, to}], captured: {sq, piece} | null, dropped: sq | undefined,
//   shot: {from, to, by?, damage?} | undefined } (`by`, WWII Chess: the
//   shooter's type, which says how the shot looks)
let moveAnim = null;

// A move made by dragging needs no slide: the user carried the piece there
// themselves, so animating it out of the origin square again reads as lag. Set
// by the drop handler, consumed by the next planMoveAnimation.
let noAnimMove = null;

// Call BEFORE chess.makeMove(move): it inspects the current squares to find
// the captured piece (which vanishes once the move is made).
function planMoveAnimation(move) {
  const dragged = noAnimMove
    && sameSquare(noAnimMove.from, move.from) && sameSquare(noAnimMove.to, move.to);
  noAnimMove = null; // one move only; never let a stale flag outlive it
  // Rifle Chess: a capture is a shot, the shooter never leaves its square,
  // so it shows the same however the move was made: a line, and the target
  // fading.
  if (chess.isRifle && (move.capture || move.enpassant)) {
    if (reducedMotion) { moveAnim = null; return; }
    const capSq = move.enpassant ? sqIdx(fileOf(move.to), rankOf(move.from)) : move.to;
    // WWII Chess: a shot that only damages leaves its target standing.
    const capPiece = move.damage ? null : chess.squares[capSq];
    const shooter = chess.squares[move.from];
    moveAnim = {
      start: performance.now(),
      pieces: [],
      captured: capPiece ? { sq: capSq, piece: capPiece } : null,
      shot: chess.isRifle10 && shooter
        ? { from: move.from, to: capSq, by: shooter.t, damage: !!move.damage }
        : { from: move.from, to: capSq },
    };
    return;
  }
  if (dragged) {
    moveAnim = null;
    return;
  }
  if (reducedMotion) return;
  if (move.from && typeof move.from === 'object') return planInfiniteAnimation(move);
  if (move.drop) {
    // A dropped piece comes from no square, so it fades in where it lands.
    moveAnim = { start: performance.now(), pieces: [], captured: null, dropped: move.to };
    return;
  }
  const pieces = [{ from: move.from, to: move.to }];
  if (move.castle) {
    // The rook comes from wherever it stood — a corner in standard chess, any
    // file on the home rank in Chess960 — and lands beside the king.
    const home = rankOf(move.from);
    pieces.push({ from: castlingRookFrom(move), to: sqIdx(move.castle === 'K' ? 5 : 3, home) });
  }
  const capSq = move.enpassant ? sqIdx(fileOf(move.to), rankOf(move.from)) : move.to;
  const capPiece = chess.squares[capSq];
  moveAnim = {
    start: performance.now(),
    pieces,
    captured: capPiece ? { sq: capSq, piece: capPiece } : null,
  };
}

// The same for infinite chess, whose squares are { x, y } and whose board
// view knows them as "x,y".
function planInfiniteAnimation(move) {
  const key = (p) => p.x + ',' + p.y;
  const pieces = [{ from: key(move.from), to: key(move.to) }];
  if (move.castle) pieces.push({ from: key(move.castle.rookFrom), to: key(move.castle.rookTo) });
  const capAt = move.enpassant ? { x: move.to.x, y: move.from.y } : move.to;
  const capPiece = move.capture ? chess.pieceAt(capAt.x, capAt.y) : null;
  moveAnim = {
    start: performance.now(),
    pieces,
    captured: capPiece ? { sq: key(capAt), piece: capPiece } : null,
  };
}

// Undo slides the pieces back the way they came. `moves` are the history
// entries being reverted (one or two).
function planUndoAnimation(moves) {
  if (reducedMotion || moves.length === 0) return;
  const pieces = [];
  for (const move of moves) {
    // Infinite chess: squares are { x, y }, which its board view knows as
    // "x,y", and a castling move carries both of the rook's squares.
    if (move.from && typeof move.from === 'object') {
      const key = (p) => p.x + ',' + p.y;
      pieces.push({ from: key(move.to), to: key(move.from) });
      if (move.castle) pieces.push({ from: key(move.castle.rookTo), to: key(move.castle.rookFrom) });
      continue;
    }
    // Rifle Chess: a shot moved nothing.
    if (chess.isRifle && (move.capture || move.enpassant)) continue;
    pieces.push({ from: move.to, to: move.from });
    if (move.castle) {
      const home = rankOf(move.from);
      pieces.push({ from: sqIdx(move.castle === 'K' ? 5 : 3, home), to: castlingRookFrom(move) });
    }
  }
  moveAnim = { start: performance.now(), pieces, captured: null };
}

// Where the rook stood before a castling move: the engine records it on the
// move; older records without it can only have been standard-chess corners.
function castlingRookFrom(move) {
  if (move.rookFrom != null) return move.rookFrom;
  return sqIdx(move.castle === 'K' ? 7 : 0, rankOf(move.from));
}

// Where the selected piece (or pocket piece) may go, for the board's hint
// dots: 'premove' while choosing a premove, 'capture' onto a piece or en
// passant, otherwise 'move'. Castling is offered on the rook's square too:
// in Chess960 that is sometimes the only square that can express it.
function selectionHints() {
  const hints = new Map();
  if (selected === null && !dropSelected) return hints;
  for (let sq = 0; sq < chess.squares.length; sq++) {
    const m = legalFromSelected.find(x => x.to === sq)
      || legalFromSelected.find(x => x.castle && x.rookFrom === sq);
    if (!m) continue;
    hints.set(sq, premoveSelecting ? 'premove' : chess.squares[sq] || m.enpassant ? 'capture' : 'move');
  }
  return hints;
}

// Infinite chess's hints: its moves can't be listed, so the board asks, for
// each square it shows, whether the selected piece may go there — or, picking
// a premove, whether it could reach it on an empty board (InfiniteChess
// reaches), which a slider can as far as the board goes.
function infiniteHints() {
  if (!selected) return new Map();
  const from = selected;
  const piece = chess.pieceAt(from.x, from.y);
  if (!piece) return new Map();
  if (premoveSelecting) {
    return {
      get(key) {
        const [x, y] = key.split(',').map(Number);
        return chess.reaches(from, { x, y }) ? 'premove' : undefined;
      },
    };
  }
  return {
    get(key) {
      const [x, y] = key.split(',').map(Number);
      const promo = piece.t === 'p' && y === (piece.c === W ? 8 : 1) ? 'q' : null;
      const m = chess.findMove(from, { x, y }, promo);
      return m ? (m.capture ? 'capture' : 'move') : undefined;
    },
  };
}

// Racing Kings: the eighth rank, where a king wins the race.
const GOAL_SQUARES = new Set([56, 57, 58, 59, 60, 61, 62, 63]);

function render() {
  // Duck Chess: a move waiting for its duck lapses once the game is over (a
  // flag, a resignation) or a new board is up. So does an Elemental Chess
  // ability waiting for its move, or for its target.
  if (duckPick && (gameIsOver() || chess.turn !== humanColor)) duckPick = null;
  if ((abilityArmed || abilityPick) && (gameIsOver() || !canMoveNow())) disarmAbility();
  const inCheckNow = chess.inCheck();
  // The board shows what this describes (gridBoardView.js draws it), and
  // says whether the move it was asked to animate is still moving.
  const infinite = chess instanceof InfiniteChess;
  const king = inCheckNow && (infinite ? chess.kingOf(chess.turn) : chess.findKing(chess.turn));
  // Fog of War against LorFish: only what the player's side sees.
  const seen = !infinite && aiFogOn() ? chess.visibleSquares(humanColor) : null;
  // Hidden Armies: LorFish's army as tokens against it; your draft while
  // setting up.
  const masked = aiHiddenOn() ? chess.squares.map((p) => (p && p.c !== humanColor && !p.revealed ? { t: 'u', c: p.c } : p)) : null;
  const animating = boardView.render({
    pieces: infinite ? chess.board : setupMode && !draftOnly() ? setupPieces() : duckPick ? duckPick.preview
      : masked || (seen ? chess.squares.map((p, sq) => (seen.has(sq) ? p : null)) : chess.squares),
    zone: setupMode && !draftOnly() ? new Set(setupSquares(humanColor)) : null,
    flip: humanColor === B,
    lastMove: duckPick ? duckPick.move : seen && lastMove
      ? { from: seen.has(lastMove.from) ? lastMove.from : null, to: seen.has(lastMove.to) ? lastMove.to : null }
      : lastMove,
    premove,
    selected: setupMode && !draftOnly() ? (setupMode.picked == null ? null : setupSquares(humanColor)[setupMode.picked]) : selected,
    check: !inCheckNow ? null : infinite ? king.x + ',' + king.y : king,
    // Antichess: where the compulsory captures can be made from.
    mustCapture: captureHint ? new Set(chess.legalMoves().map(m => m.from)) : null,
    // King of the Hill: the four squares a king wins on.
    hill: infinite ? null : chess.isKingOfTheHill ? new Set(HILL_SQUARES) : chess.isRacingKings ? GOAL_SQUARES : null,
    // Fog of War: the squares this side sees.
    fog: infinite ? null : seen || chess.fogVisible || null,
    // Shadow Chess: the squares no piece may land on, for now.
    shadows: infinite ? null : chess.shadowList ? chess.shadowList() : null,
    hints: infinite ? infiniteHints() : duckPick ? new Map([...duckPick.squares].map((sq) => [sq, 'duck']))
      : abilityPick ? new Map([...abilityPick.targets].map((sq) => [sq, 'target'])) : selectionHints(),
    // Duck Chess: the duck, where it stands until this turn moves it.
    duck: !infinite && chess.isDuck ? chess.duck : null,
    // Elemental Chess: frozen and shielded pieces, and the stones' time.
    elements: !infinite && chess.elementList ? chess.elementList() : null,
    animation: moveAnim,
  });
  if (!animating) moveAnim = null;

  // Turn / thinking line
  renderSetupPanel();
  if (setupMode) {
    const draft = draftOnly();
    turnEl.textContent = spectating ? (draft ? 'The players are picking their abilities…' : 'The players are setting up their armies…')
      : setupMode.sent ? (draft ? 'Your abilities are picked' : 'Your army is ready') + ' — waiting for your opponent…'
        : draft ? 'Pick your three abilities'
          : gameVariant === 'fortress' ? 'Set up your fortress: pick from the palette and click a square, or click two squares to swap them'
            : gameVariant === 'rifle10' ? 'Set up your army: pick from the palette and click a square, or click two squares to swap them'
            : 'Set up your army: click two squares in your three ranks to swap them';
    turnEl.className = '';
  } else if (thinking) {
    turnEl.textContent = 'LorFish is thinking…'
      + (premove ? ' · premove ' + premoveText(premove) : '');
    turnEl.className = 'thinking';
  } else if (gameIsOver()) {
    turnEl.textContent = '';
    turnEl.className = '';
  } else if (duckPick && duckPick.kind === 'name') {
    turnEl.textContent = '🧠 Now name the piece your opponent must move — or click the board to take the move back';
    turnEl.className = 'duck-turn';
  } else if (duckPick) {
    turnEl.textContent = '🦆 Now put the duck on a marked square — or click elsewhere to take the move back';
    turnEl.className = 'duck-turn';
  } else if (abilityPick) {
    const e = ELEMENTS.find((x) => x.type === abilityPick.type);
    turnEl.textContent = abilityPick.targets.size
      ? `${e.icon} ${e.name}: click a marked square — or click elsewhere to keep your energy`
      : `${e.icon} ${e.name} has no target right now`;
    turnEl.className = 'duck-turn';
  } else if (abilityArmed) {
    const e = ELEMENTS.find((x) => x.type === abilityArmed.ability.type);
    turnEl.textContent = `${e.icon} ${e.name} on ${algOf(abilityArmed.ability.sq)} — now make your move (Escape takes it back)`;
    turnEl.className = 'duck-turn';
  } else {
    let t = 'Turn: ' + (chess.turn === W ? 'White' : 'Black');
    if (pvpMode && !spectating) t += chess.turn === humanColor ? ' — your move' : ' — waiting…';
    if (premove) t += ' · premove ' + premoveText(premove);
    turnEl.textContent = t;
    turnEl.className = '';
  }

  // Three-check: the checks given so far (once a position is loaded: the
  // rules are set before it, and the count comes with it).
  const counted = !infinite && chess.isThreeCheck && !!chess.checks;
  checksLineEl.hidden = !counted;
  if (counted) checksLineEl.textContent = `Checks: White ${chess.checks[W]} of 3 · Black ${chess.checks[B]} of 3`;

  renderDealBadge();
  renderElementBar();

  // Status line
  if (chess.isGameOver()) {
    let s = `Game Over: ${chess.result()}`;
    if (chess.isRifle10) {
      // WWII Chess: a king shot, a side out of moves, or a draw.
      const end = chess.termination();
      // The king is the HQ of its WWII army.
      if (end === 'king captured') s += ` — ${chess.kingMissing(B) ? 'White' : 'Black'} wins: HQ destroyed!`;
      else if (end === 'out of moves') s += ` — ${chess.turn === W ? 'Black' : 'White'} wins: ${chess.turn === W ? 'White' : 'Black'} is out of moves!`;
      else s += { insufficient: ' — Only the two HQs are left', threefold: ' — Threefold repetition', 'fifty-move': ' — 50-move rule' }[end] || '';
    } else if (chess.isPawnWars && (chess.pawnCount(W) === 0 || chess.pawnCount(B) === 0)) {
      // Pawn Wars is won by taking every pawn the other side has.
      const winner = chess.pawnCount(W) ? 'White' : 'Black';
      s += chess.pawnCount(W) || chess.pawnCount(B) ? ` — ${winner} wins: no ${winner === 'White' ? 'black' : 'white'} pawns left!` : ' — no pawns left on either side';
    } else if (chess.isThreeCheck && chess.threeCheckWinner() && !chess.isCheckmate()) {
      // Three-check: the third check has won (a mating one reads as mate).
      s += ` — ${chess.threeCheckWinner() === W ? 'White' : 'Black'} wins: three checks!`;
    } else if (chess.isKingOfTheHill && chess.kingOnHill()) {
      // King of the Hill: a king in the centre has won, ahead of any check.
      s += ` — ${chess.kingOnHill() === W ? 'White' : 'Black'} wins: king in the centre!`;
    } else if (chess.isAntichess && chess.legalMoves().length === 0) {
      // Antichess is won by running out: the side to move has won.
      const how = chess.pieceCount(chess.turn) === 0 ? 'no pieces' : 'no moves';
      s += ` — ${chess.turn === W ? 'White' : 'Black'} wins with ${how} left!`;
    } else if ((chess.isFog || chess.isDuck || chess.isHidden) && (chess.kingMissing(W) || chess.kingMissing(B))) {
      // Fog of War and Duck Chess are won by taking the king.
      s += ` — ${chess.kingMissing(B) ? 'White' : 'Black'} wins: ${chess.isFortress ? 'flag' : 'king'} captured!`;
    } else if (chess.isFog && chess.legalMoves().length === 0) {
      s += ' — no moves left';
    } else if (chess.isDuck && chess.legalMoves().length === 0) {
      // Duck Chess: the side with no move has won.
      s += ` — ${chess.turn === W ? 'White' : 'Black'} wins: no moves left!`;
    } else if (chess.isCaptureFlag && (chess.kingMissing(W) || chess.kingMissing(B))) {
      s += ` — ${chess.kingMissing(B) ? 'White' : 'Black'} wins: flag captured!`;
    } else if ((chess.isCaptureFlag || chess.isHidden) && !chess.isInsufficientMaterial() && chess.legalMoves().length === 0) {
      // A side with no move has lost.
      s += ` — ${chess.turn === W ? 'Black' : 'White'} wins: ${chess.turn === W ? 'White' : 'Black'} is out of moves!`;
    } else if (chess.isHorde && chess.hordeCaptured()) {
      s += ' — Black wins: the horde is captured!';
    } else if (chess.isRacingKings && chess.raceOutcome()) {
      // Racing Kings: a king on the eighth rank, or both.
      const race = chess.raceOutcome();
      s += race === 'draw' ? ' — Both kings reached the eighth rank' : ` — ${race === W ? 'White' : 'Black'} wins the race!`;
    } else if (chess.isShatranj && chess.bareKingWinner()) {
      // Shatranj: a bare king has lost.
      const winner = chess.bareKingWinner();
      s += ` — ${winner === W ? 'White' : 'Black'} wins: ${winner === W ? 'Black' : 'White'}'s king is bare!`;
    } else if (chess.isCheckmate()) {
      s += ` — ${chess.turn === W ? 'Black' : 'White'} wins!`;
    } else if (chess.isShatranj && chess.isStalemate()) {
      // Shatranj: the stalemated side has lost.
      s += ` — ${chess.turn === W ? 'Black' : 'White'} wins by stalemate!`;
    } else if (chess.isStalemate()) {
      s += ' — Stalemate';
    } else if (chess.isInsufficientMaterial()) {
      s += ' — Insufficient material';
    } else if (chess.isThreefoldRepetition()) {
      s += ' — Threefold repetition';
    } else if (chess.halfmove >= 100) {
      s += ' — 50-move rule';
    }
    statusEl.textContent = s;
    statusEl.className = 'game-over';
  } else if (pvpResult) {
    let s = `Game Over: ${pvpResult.result}`;
    if (pvpResult.termination) s += ` — ${pvpResult.termination}`;
    if (pvpResult.match && pvpResult.match.result) s += ' · ' + matchOutcome(pvpResult.match.result);
    statusEl.textContent = s;
    statusEl.className = 'game-over';
  } else if (pvpMode && !spectating && chess.isBughouse && chess.turn === humanColor && chess.isWaiting()) {
    // Bughouse: nothing to play until the partner sends a piece.
    statusEl.textContent = 'No move: wait for your partner to send a piece. Your clock is running.';
    statusEl.className = 'check-text';
  } else if (captureHint) {
    statusEl.textContent = 'You must capture';
    statusEl.className = 'check-text';
  } else if (inCheckNow) {
    statusEl.textContent = 'Check!';
    statusEl.className = 'check-text';
  } else {
    statusEl.textContent = '';
    statusEl.className = '';
  }

  historyEl.textContent = isInfinite() ? buildIcn() : buildPgn();
  historyEl.scrollTop = historyEl.scrollHeight;

  renderCaptured();
}

// Infinite chess has no PGN; ICN is its counterpart: tags, then the start
// position (always given), then the moves in ICN's compact form, numbered.
// The Variant tag names infinitechess.org's ruleset, "Classical", so the game
// pastes into their site as these rules; our own label is "Infinite Chess".
function buildIcn() {
  const result = chess.isGameOver() ? chess.result() : (pvpResult ? pvpResult.result : '*');
  const tags = [['Event', pgnEvent], ['White', whiteName], ['Black', blackName],
    ['Result', result], ['Variant', 'Classical']];
  let text = tags.map(([k, v]) => `[${k} "${v}"]`).join('\n') + '\n';
  text += (startFen || new InfiniteChess().fen()) + '\n\n';
  const moves = chess.history.map((h) => formatUci(h.move));
  let fm = startFullmove, turn = startTurn;
  moves.forEach((m, i) => {
    if (turn === W) text += (i ? ' ' : '') + fm + '. ' + m;
    else { text += (i ? ' | ' : fm + '. ... ') + m; fm++; }
    turn = turn === W ? B : W;
  });
  return text;
}

function buildPgn() {
  const d = new Date();
  const dateStr = d.getFullYear() + '.'
    + String(d.getMonth() + 1).padStart(2, '0') + '.'
    + String(d.getDate()).padStart(2, '0');
  const result = chess.isGameOver() ? chess.result()
    : (pvpResult ? pvpResult.result : '*');

  let pgn = '';
  pgn += `[Event "${pgnEvent}"]\n`;
  pgn += `[Date "${dateStr}"]\n`;
  pgn += `[White "${whiteName}"]\n`;
  pgn += `[Black "${blackName}"]\n`;
  pgn += `[Result "${result}"]\n`;
  // Without it a reader takes the game for standard chess, and a Crazyhouse
  // drop or an Atomic capture reads as an illegal move.
  if (gameVariant !== 'standard') pgn += `[Variant "${variantLabel(gameVariant)}"]\n`;
  // Hidden Armies against LorFish: the start shows LorFish's army, so not
  // until the game is over.
  if (startFen && !aiHiddenOn()) {
    pgn += '[SetUp "1"]\n';
    pgn += `[FEN "${startFen}"]\n`;
  }
  pgn += '\n';

  let body = '';
  let fm = startFullmove;
  let turn = startTurn;
  const masked = aiFogOn();
  const hiddenOn = aiHiddenOn();
  for (let i = 0; i < moveHistory.length; i++) {
    // Fog of War: the other side's moves are unknown ("?") until the end.
    // Hidden Armies: unless they captured, which shows the piece.
    const quiet = hiddenOn && !(chess.history[i] && chess.history[i].captured);
    const san = ((masked || quiet) && turn !== humanColor) ? '?' : moveHistory[i] || '?';
    if (turn === W) {
      body += fm + '. ' + san + ' ';
    } else {
      if (i === 0) body += fm + '... ' + san + ' ';
      else        body += san + ' ';
      fm++;
    }
    turn = turn === W ? B : W;
  }
  body += result;
  return pgn + body;
}

// Infinite chess: its engine, its squares ({ x, y }) and its board view.
const isInfinite = () => chess instanceof InfiniteChess;
const sameSquare = (a, b) =>
  a === b || (!!a && !!b && typeof a === 'object' && a.x === b.x && a.y === b.y);
// The piece on a square, whichever engine holds it.
const pieceOn = (sq) => (isInfinite() ? chess.pieceAt(sq.x, sq.y) : chess.squares[sq]);
// A square's name on the board in play: "e4", or "j10" on the 10x10 board.
const squareName = (sq) => (chess.isRifle10 ? Rifle10.nameOf(sq) : algOf(sq));

// Set the board up for `variant`'s rules, before any position is loaded:
// loading never changes them. Infinite chess is another engine and another
// board, a window onto a board with no edges; WWII Chess another
// engine on a grid ten squares across; every other variant is chess.js with
// its rule set chosen (Atomic, say, changes what a capture does). A page
// holds one game, so the swap only ever goes the one way.
function useVariant(variant) {
  const historyTitle = document.getElementById('historyTitle');
  if (historyTitle) historyTitle.textContent = variant === 'infinite' ? 'ICN' : 'PGN';
  if (variant === 'infinite') {
    if (!isInfinite()) {
      chess = createEngine('infinite');
      boardView.destroy();
      boardView = InfiniteBoardView.create(boardEl, boardHandlers);
    }
  } else if (variant === 'rifle10') {
    if (!chess.isRifle10) {
      chess = createEngine('rifle10');
      boardView.destroy();
      boardView = GridBoardView.create(boardEl, { ...boardHandlers, size: 10 });
      // Its WWII army (looks.js, styles.css), on the player's own board.
      boardEl.classList.add(variantLook(variant).board);
    }
  } else {
    chess.setVariant(variant || 'standard');
  }
}

// May the user pick up whatever is standing on this square right now? Shared by
// click-to-move and drag-and-drop, so the two can never disagree.
function canPickUp(sq) {
  if (setupMode || promotionPending || duckPick || gameIsOver()) return false;
  if (!canMoveNow() && !canPremove()) return false;
  const piece = pieceOn(sq);
  if (!piece || piece.c !== humanColor) return false;
  // Gambling Madness: on your turn, only the type dealt. A premove may be any
  // piece: the next deal isn't known yet.
  if ((chess.isGambling || chess.isHandBrainDuel) && chess.dealt && canMoveNow() && piece.t !== chess.dealt) return false;
  return true;
}

// May the user pick up a piece of this type from their pocket (Crazyhouse,
// Bughouse)? On their own move, or on the opponent's as a pre-drop.
function canPickUpDrop(t) {
  if (!chess.pockets || promotionPending || gameIsOver()) return false;
  return (canMoveNow() || canPremove()) && chess.pockets[humanColor][t] > 0;
}

// It is our turn and the source will take a move right now.
function canMoveNow() {
  return !thinking && !!moveSource && moveSource.canHumanMoveNow(chess.turn);
}

// The opponent is on move, so anything we pick up becomes a premove.
function canPremove() {
  if (spectating || !moveSource || moveSource.kind === 'spectator') return false;
  if (promotionPending || gameIsOver()) return false;
  return chess.turn !== humanColor;
}

// Where a premove from `sq` may be aimed: every square the piece could reach
// on an empty board (the opponent's move may clear a path or offer a capture,
// so blockers and legality are only judged when the premove is played).
function premoveTargets(sq) {
  const piece = chess.squares[sq];
  if (!piece || piece.c !== humanColor) return [];
  // WWII Chess: its engine knows its own board.
  if (chess.isRifle10) return chess.premoveTargets(sq);
  const f = fileOf(sq), r = rankOf(sq);
  const out = [];
  const add = (nf, nr) => { if (inBoard(nf, nr)) out.push(sqIdx(nf, nr)); };
  const ray = (df, dr) => {
    let nf = f + df, nr = r + dr;
    while (inBoard(nf, nr)) { out.push(sqIdx(nf, nr)); nf += df; nr += dr; }
  };
  const diag = [[-1,-1],[-1,1],[1,-1],[1,1]];
  const ortho = [[-1,0],[1,0],[0,-1],[0,1]];
  switch (piece.t) {
    case 'p': {
      const dir = piece.c === W ? 1 : -1;
      add(f, r + dir);
      // A double step from the starting rank — the outermost rank in Pawn Wars,
      // and in Horde White's first rank as well as its second.
      const startRank = chess.isPawnWars ? (piece.c === W ? 0 : 7) : (piece.c === W ? 1 : 6);
      // (Never in Shatranj.)
      if (!chess.isShatranj && (r === startRank || (chess.isHorde && piece.c === W && r === 0))) add(f, r + 2 * dir);
      add(f - 1, r + dir);
      add(f + 1, r + dir);
      break;
    }
    case 'n':
      for (const [df, dr] of [[-2,-1],[-2,1],[-1,-2],[-1,2],[1,-2],[1,2],[2,-1],[2,1]]) add(f + df, r + dr);
      break;
    // Shatranj: the alfil jumps two squares diagonally, the ferz steps one.
    case 'b':
      if (chess.isShatranj) for (const [df, dr] of diag) add(f + 2 * df, r + 2 * dr);
      else for (const [df, dr] of diag) ray(df, dr);
      break;
    case 'r': for (const [df, dr] of ortho) ray(df, dr); break;
    case 'q':
      if (chess.isShatranj) for (const [df, dr] of diag) add(f + df, r + dr);
      else for (const [df, dr] of diag.concat(ortho)) ray(df, dr);
      break;
    case 'k': {
      // Capture the Flag: the flag never moves.
      if (chess.isCaptureFlag) break;
      for (const [df, dr] of diag.concat(ortho)) add(f + df, r + dr);
      // Castling, for whichever rights are still held and from wherever the
      // king stands (Chess960): the king's destination, and the rook itself as
      // a drop target, since findMove accepts either spelling.
      const home = piece.c === W ? 0 : 7;
      if (r === home) {
        const rights = piece.c === W ? [['K', 6], ['Q', 2]] : [['k', 6], ['q', 2]];
        for (const [right, kingFile] of rights) {
          if (!chess.castling[right]) continue;
          add(kingFile, home);
          add(chess.castleRook[right], home);
        }
      }
      break;
    }
  }
  return [...new Set(out)];
}

// Where a pre-drop of `t` may be aimed: any square that could be empty when
// the turn comes — not one of your own pieces, which can't move off it before
// then (a capture only puts an enemy piece there) — and never a pawn on the
// first or last rank. Whether it is empty, and the drop legal, is judged when
// it is played.
function preDropTargets(t) {
  const out = [];
  for (let sq = 0; sq < 64; sq++) {
    const p = chess.squares[sq];
    if (p && p.c === humanColor) continue;
    if (t === 'p' && (rankOf(sq) === 0 || rankOf(sq) === 7)) continue;
    out.push(sq);
  }
  return out;
}

// "e2e4", a pre-drop's "N@e4", or infinite chess's "5,2>5,4", for the turn line.
function premoveText(pm) {
  if (pm.drop) return pm.drop.toUpperCase() + '@' + algOf(pm.to);
  if (typeof pm.from === 'object') return `${pm.from.x},${pm.from.y}>${pm.to.x},${pm.to.y}`;
  return squareName(pm.from) + squareName(pm.to);
}

function selectSquare(sq) {
  selected = sq;
  dropSelected = null;
  captureHint = false;
  if (isInfinite()) {
    // Its moves can't be listed; the hints ask the engine square by square,
    // off our turn about a premove.
    premoveSelecting = !canMoveNow();
    legalFromSelected = [];
    render();
    return;
  }
  if (canMoveNow()) {
    premoveSelecting = false;
    const all = chess.legalMoves();
    legalFromSelected = all.filter(m => m.from === sq);
    // In Antichess, when there is a capture every legal move is one: a piece
    // with nothing to take has no move at all, and that needs saying.
    captureHint = chess.isAntichess && !legalFromSelected.length && all.some(m => m.capture);
  } else {
    premoveSelecting = true;
    legalFromSelected = premoveTargets(sq).map(to => ({ from: sq, to }));
  }
  render();
}

// Pick up a pocket piece: its hints are every square it may be dropped on,
// or, on the opponent's move, every square a pre-drop may be aimed at.
function selectDrop(t) {
  selected = null;
  captureHint = false;
  dropSelected = t;
  if (canMoveNow()) {
    premoveSelecting = false;
    legalFromSelected = chess.legalMoves().filter(m => m.drop === t);
  } else {
    premoveSelecting = true;
    legalFromSelected = preDropTargets(t).map(to => ({ drop: t, to }));
  }
  render();
}

function clearSelection() {
  selected = null;
  dropSelected = null;
  captureHint = false;
  legalFromSelected = [];
  premoveSelecting = false;
}

function cancelPremove() {
  if (!premove) return false;
  premove = null;
  return true;
}

// Commit a human move between two squares, opening the promotion dialog when
// the move needs one. Returns false when there is no legal move from -> to, so
// the caller can fall back to its own reselect / deselect behaviour.
// `viaDrag` only affects the animation (see planMoveAnimation).
function attemptMove(from, to, viaDrag) {
  if (isInfinite()) return attemptInfiniteMove(from, to, viaDrag);
  if (premoveSelecting) {
    if (!premoveTargets(from).includes(to)) return false;
    premove = { from, to };
    clearSelection();
    render();
    return true;
  }
  const moves = chess.legalMoves().filter(m => m.from === from);
  // Resolve the GESTURE, which hasn't chosen a promotion piece yet — so match
  // without one. (chess.findMove is for a move that already knows exactly what
  // it is, and requires the promotion to match; using it here silently swallows
  // every promotion.) The ordering mirrors findMove: an ordinary move wins the
  // exact match, then a castle by its rook's square — the Chess960 gesture of
  // dropping the king on its own rook — then a castle by the king's destination.
  const candidate =
    moves.find(m => !m.castle && m.to === to) ||
    moves.find(m => m.castle && m.rookFrom === to) ||
    moves.find(m => m.castle && m.to === to);
  if (!candidate) return false;
  const piece = chess.squares[from];
  // A Shatranj pawn can only become a ferz: nothing to ask. A Rifle Chess
  // pawn that shoots onto the last rank stays where it is, a pawn.
  if (piece && piece.t === 'p' && candidate.promo && !chess.isShatranj) {
    selected = from;
    legalFromSelected = moves;
    promotionPending = { from, to, viaDrag: !!viaDrag };
    showPromotionDialog();
    return true;
  }
  if (viaDrag) noAnimMove = { from, to };
  doHumanMove(candidate);
  return true;
}

// The same for infinite chess: ask the engine about the one move. A pawn
// arriving on its last rank opens the promotion dialog first. Off our turn
// the move is queued as a premove, if the piece could reach the square.
function attemptInfiniteMove(from, to, viaDrag) {
  if (premoveSelecting) {
    if (!chess.reaches(from, to)) return false;
    premove = { from: { x: from.x, y: from.y }, to: { x: to.x, y: to.y } };
    clearSelection();
    render();
    return true;
  }
  const piece = chess.pieceAt(from.x, from.y);
  if (piece && piece.t === 'p' && to.y === (piece.c === W ? 8 : 1)) {
    if (!chess.findMove(from, to, 'q')) return false;
    selected = from;
    promotionPending = { from, to, viaDrag: !!viaDrag };
    showPromotionDialog();
    return true;
  }
  const move = chess.findMove(from, to);
  if (!move) return false;
  if (viaDrag) noAnimMove = { from, to };
  doHumanMove(move);
  return true;
}

// Drop the pocket piece `t` on `to`, if that is legal, or queue it as a
// pre-drop on the opponent's move. Returns false otherwise, like attemptMove,
// so the caller can reselect or deselect.
function attemptDrop(t, to, viaDrag) {
  if (premoveSelecting) {
    if (!preDropTargets(t).includes(to)) return false;
    premove = { drop: t, to };
    clearSelection();
    render();
    return true;
  }
  const move = chess.findDrop(t, to);
  if (!move) return false;
  if (viaDrag) noAnimMove = { from: null, to };
  doHumanMove(move);
  return true;
}

// The board itself: drawn by gridBoardView.js, which hands back clicks,
// drags and right-clicks. A drag is a real drag only: taps fall through to
// onSquareClick. A Crazyhouse pocket piece arrives as "@n" (see
// renderPockets) rather than a square.
const boardHandlers = {
  pieceSrc: pieceImgSrc,
  onSquareClick: (sq) => onSquareClick(sq),
  // Right-click: drop the selection and any queued premove (chess.com habit).
  onContextMenu(e) {
    if (duckPick) { e.preventDefault(); cancelDuckPick(); return; }
    if (abilityPick || abilityArmed) { e.preventDefault(); disarmAbility(); clearSelection(); render(); return; }
    if (selected === null && !dropSelected && !premove && !promotionPending) return;
    e.preventDefault();
    cancelPromotion();
    cancelPremove();
    clearSelection();
    render();
  },
  dragSources: [capturedTopEl, capturedBottomEl],
  canDrag: (from) => (typeof from === 'string' ? canPickUpDrop(from.slice(1)) : canPickUp(from)),
  onPick: (from) => (typeof from === 'string' ? selectDrop(from.slice(1)) : selectSquare(from)),
  onDrop(from, to) {
    // Cancelled, or put back where it came from: leave it selected so the hints
    // stay up and a tap can finish the move instead.
    if (typeof from === 'string') {
      if (to != null) attemptDrop(from.slice(1), to, true);
      return;
    }
    if (to == null || sameSquare(to, from)) return;
    attemptMove(from, to, true);
  },
};
let boardView = GridBoardView.create(boardEl, boardHandlers);
// Gambling Madness: a click on the board stops the wheel, and goes on to the
// square as usual.
boardEl.addEventListener('pointerdown', () => {
  if (typeof DealWheel !== 'undefined') DealWheel.skip();
}, true);

// A pocket piece is picked up by a click too, and put down by a second one.
// Like a click on the board, it withdraws a queued premove.
capturedBottomEl.addEventListener('click', (e) => {
  const holder = e.target.closest && e.target.closest('[data-drag-from]');
  if (!holder) return;
  const t = holder.dataset.dragFrom.slice(1);
  const cancelled = cancelPremove();
  if (dropSelected === t) { clearSelection(); render(); }
  else if (canPickUpDrop(t)) selectDrop(t);
  else if (cancelled) render();
});

function onSquareClick(sq) {
  // Hidden Armies: arranging your army. (Elemental Chess's draft is no board.)
  if (setupMode) return draftOnly() ? undefined : setupClick(sq);
  // Elemental Chess: aiming an ability, or keeping the energy.
  if (abilityPick) {
    if (abilityPick.targets.has(sq)) armAbility(sq);
    else { abilityPick = null; render(); }
    return;
  }
  // Duck Chess: putting the duck down, or taking the move back.
  if (duckPick) {
    if (duckPick.squares.has(sq)) finishDuckPick(sq);
    else cancelDuckPick();
    return;
  }
  if (promotionPending || gameIsOver()) return;
  if (!canMoveNow() && !canPremove()) return;

  // A click anywhere withdraws a queued premove; picking up a piece may then
  // start a new one.
  const cancelled = cancelPremove();

  if (dropSelected) {
    if (attemptDrop(dropSelected, sq, false)) return;
    if (canPickUp(sq)) selectSquare(sq);
    else { clearSelection(); render(); }
    return;
  }

  if (selected === null) {
    if (canPickUp(sq)) selectSquare(sq);
    else if (cancelled) render();
    return;
  }

  if (attemptMove(selected, sq, false)) return;

  // Reselect or deselect
  const piece = pieceOn(sq);
  if (piece && piece.c === humanColor) selectSquare(sq);
  else { clearSelection(); render(); }
}

// Hand the human's chosen move to the active source. The source owns what
// happens next (AI: apply + engine reply; PvP: emit and await server echo).
function doHumanMove(move, opts) {
  // Elemental Chess: the move was chosen with the ability already on the
  // board; it goes with the move, as one turn, from the position before it.
  if (abilityArmed) {
    const { ability } = abilityArmed;
    disarmAbility();
    move = { ...move, ability };
  }
  // Duck Chess: a move that doesn't take the king waits for its duck.
  if (chess.isDuck && move.duck == null && !takesKing(move)) return startDuckPick(move, opts);
  // Hand and Brain Duel: a move waits for the type it names, unless there is
  // only one to name, or none.
  if (chess.isHandBrainDuel && move.name == null) {
    const types = chess.nameTypes(move);
    if (types.length > 1) return startNamePick(move, opts, types);
    if (types.length === 1) move = { ...move, name: types[0] };
  }
  if (moveSource) moveSource.submitMove(move, opts || {});
}

// ---- Hidden Armies: setting up ----
// Before move 1 each player arranges their sixteen pieces on their own three
// nearest ranks: click one square and another to swap them, or start from the
// usual setup or a random one. The draft is 24 characters, the back rank
// first (the variant's setupRules). Against LorFish, Ready starts the game with
// a random army for LorFish; between people it is sent to the server, which
// starts the game once both are in (setup:done) or the setup time is up, and
// the page sends whatever it has as its own clock runs out.
// Hidden Fortress sets up the same way, plus a palette to buy pieces with
// (a type, the flag "k", a mine "*", or "." to clear) on its 39 points.
// WWII Chess the same again, on its board ten files wide: the draft
// is its three nearest ranks, 30 squares, bought on 53 points with a king
// (setupRules has its rules).
let setupMode = null;   // { draft, picked: index or null, tool, ai, sent, ready: { w, b }, endsAt }
let setupSend = null;   // (draft) => void: sends it to the server (initPvp sets it)
let setupTimer = null;

// The board squares of `c`'s setup, in the draft's order: its three nearest
// ranks, each from the a-file, on a board 8 or 10 squares across.
function setupSquares(c) {
  const n = chess.isRifle10 ? 10 : 8;
  const out = [];
  for (let i = 0; i < 3 * n; i++) {
    const f = i % n, off = Math.floor(i / n);
    out.push((c === W ? off : n - 1 - off) * n + f);
  }
  return out;
}

// The board while setting up: your draft, and nothing of the other side's.
function setupPieces() {
  const pieces = new Array(chess.squares.length).fill(null);
  if (spectating) return pieces;
  setupSquares(humanColor).forEach((sq, i) => {
    const t = setupMode.draft[i];
    // Hidden Fortress: a mine ("*" in the draft) is a piece, type "m";
    // WWII Chess: a barricade, no one's.
    if (t === '*' && chess.isRifle10) pieces[sq] = { t: 'x', c: 'n' };
    else if (t !== '.') pieces[sq] = { t: t === '*' ? 'm' : t, c: humanColor };
  });
  return pieces;
}


function setupClick(sq) {
  if (spectating || setupMode.sent) return;
  const i = setupSquares(humanColor).indexOf(sq);
  if (i >= 0 && setupMode.tool) {
    // Hidden Fortress: place what the palette holds (or clear the square).
    const d = setupMode.draft.split('');
    d[i] = setupMode.tool;
    setupMode.draft = d.join('');
    setupMode.picked = null;
  } else if (i < 0) setupMode.picked = null;
  else if (setupMode.picked == null) setupMode.picked = i;
  else {
    const d = setupMode.draft.split('');
    [d[setupMode.picked], d[i]] = [d[i], d[setupMode.picked]];
    setupMode.draft = d.join('');
    setupMode.picked = null;
  }
  render();
}

function renderSetupPanel() {
  const el = document.getElementById('setupPanel');
  if (!el) return;
  el.hidden = !setupMode;
  if (!setupMode) return;
  const error = setupRules(gameVariant).setupError(setupMode.draft);
  const theirs = humanColor === W ? B : W;
  const fortress = gameVariant === 'fortress';
  const ten = gameVariant === 'rifle10';
  const draft = draftOnly();
  const task = draft
    ? 'Pick three of the nine abilities. Each turn you gain 1 energy, and may spend it on one ability before your move.'
    : fortress
      ? 'Buy your army on 39 points and place it, your flag and two mines on your three nearest ranks — no pawn on the back rank.'
      : ten
        ? `Buy your army on ${Rifle10.BUDGET} points and place it with your HQ on your three nearest ranks — no infantry on the back rank, and up to four barricades. Both armies are shown once you are both ready.`
        : 'Arrange your sixteen pieces on your three nearest ranks — no pawn on the back rank.';
  document.getElementById('setupText').textContent = spectating
    ? (draft ? 'Each player picks their abilities in secret.' : 'Each player arranges their army in secret.')
    : setupMode.ai ? `${task} LorFish ${draft ? 'picks' : 'sets up'} at random.`
      : `${task} Your opponent ${setupMode.ready[theirs] ? 'is ready' : draft ? 'is still picking' : 'is still setting up'}.`;
  renderSetupPalette((fortress || ten) && !spectating && !setupMode.sent);
  if (draft) renderAbilityDraft(!spectating && !setupMode.sent);
  document.getElementById('setupError').textContent = setupMode.sent ? '' : error || '';
  for (const id of ['setupStandardBtn', 'setupRandomBtn', 'setupReadyBtn']) {
    const b = document.getElementById(id);
    b.hidden = spectating;
    b.disabled = setupMode.sent;
  }
  document.getElementById('setupReadyBtn').disabled = setupMode.sent || !!error;
  renderSetupClock();
}

// Hidden Fortress: the palette (each piece with its price, the flag, a mine,
// and Remove) and what the army costs so far. A tool picked is placed with a
// click on a square; picked again, it is put down, and clicks swap again.
// WWII Chess buys the same pieces, with a king and no mines, on 53, at its
// own prices (Rifle10.COST: the heavy tank costs 15), each named for the
// WWII unit it is (Rifle10.UNIT_NAMES): "Tank 5"; and barricades ("*", as a
// mine is here) at a point each.
const PALETTE = [['p', 1], ['n', 3], ['b', 3], ['r', 5], ['q', 9], ['k', 0], ['*', 0], ['.', 0]];
function renderSetupPalette(on) {
  const ten = gameVariant === 'rifle10';
  const box = document.getElementById('setupPalette');
  const budget = document.getElementById('setupBudget');
  box.hidden = !on;
  budget.hidden = !on;
  if (!on) return;
  box.innerHTML = '';
  for (const [t, cost] of PALETTE) {
    const price = ten && t in Rifle10.COST ? Rifle10.COST[t] : cost;
    const b = document.createElement('button');
    b.type = 'button';
    b.dataset.tool = t;
    b.classList.toggle('on', setupMode.tool === t);
    if (t === '*' && !ten) b.textContent = '💣 Mine';
    else if (t === '.') b.textContent = '✕ Remove';
    else {
      const img = document.createElement('img');
      img.src = t === '*' ? pieceImgSrc({ c: 'n', t: 'x' }) : pieceImgSrc({ c: humanColor, t });
      img.alt = ten ? Rifle10.UNIT_NAMES[t === '*' ? 'x' : t] : t === 'k' ? 'flag' : PIECE_NAMES[t];
      b.appendChild(img);
      b.appendChild(document.createTextNode(ten ? (t === 'k' ? 'HQ' : `${Rifle10.UNIT_NAMES[t === '*' ? 'x' : t]} ${price}`)
        : t === 'k' ? 'Flag' : String(price)));
    }
    b.addEventListener('click', () => {
      setupMode.tool = setupMode.tool === t ? null : t;
      setupMode.picked = null;
      render();
    });
    box.appendChild(b);
  }
  const d = setupMode.draft;
  const count = (ch) => [...d].filter((x) => x === ch).length;
  budget.textContent = ten
    ? `Army: ${Rifle10.setupCost(d)} of ${Rifle10.BUDGET} points · HQ ${count('k') === 1 ? '✓' : count('k')}`
      + (count('*') ? ` · barricades ${count('*')} of ${Rifle10.BARRICADES}` : '')
    : `Army: ${Chess.fortressCost(d)} of 39 points · flag ${count('k') === 1 ? '✓' : count('k')} · mines ${count('*')} of 2`;
}

function renderSetupClock() {
  const el = document.getElementById('setupClock');
  if (!el || !setupMode) return;
  if (setupMode.endsAt == null) { el.textContent = ''; return; }
  const left = Math.max(0, setupMode.endsAt - Date.now());
  el.textContent = fmtClock(left) + ' left';
  // Out of time: send what is on the board, or the usual setup if that
  // can't stand.
  if (left === 0 && !setupMode.sent && !spectating && setupSend) {
    const rules = setupRules(gameVariant);
    setupReady(rules.setupError(setupMode.draft) ? rules.standardSetup() : setupMode.draft);
  }
}

function setupReady(draft) {
  if (!setupMode || setupMode.sent || setupRules(gameVariant).setupError(draft)) return;
  setupMode.draft = draft;
  setupMode.picked = null;
  if (setupMode.ai) return beginHiddenAiGame(draft);
  setupMode.sent = true;
  if (setupSend) setupSend(draft);
  render();
}

// Against LorFish: the game starts from your setup and a random one for
// LorFish, and is stored like any AI game from its start position.
function beginHiddenAiGame(draft) {
  const rules = setupRules(gameVariant);
  const lorfish = rules.randomSetup();
  const fen = humanColor === W ? rules.setupFen(draft, lorfish) : rules.setupFen(lorfish, draft);
  setupMode = null;
  chess.loadFen(fen);
  startFullmove = chess.fullmove;
  startTurn = chess.turn;
  startFen = fen;
  persistNewAiGame(fen);
  refreshGameState();
}

// Between people: the server's setup state (`state.setup`), or none.
function applySetupState(setup) {
  if (!setup) { setupMode = null; return; }
  setupMode = {
    draft: setup.mine || setupRules(gameVariant).standardSetup(), picked: null, tool: null, ai: false, sent: !!setup.mine,
    ready: { ...setup.ready }, endsAt: Date.now() + setup.msLeft,
  };
}

document.getElementById('setupStandardBtn').addEventListener('click', () => {
  if (!setupMode || setupMode.sent) return;
  setupMode.draft = setupRules(gameVariant).standardSetup();
  setupMode.picked = null;
  render();
});
document.getElementById('setupRandomBtn').addEventListener('click', () => {
  if (!setupMode || setupMode.sent) return;
  setupMode.draft = setupRules(gameVariant).randomSetup();
  setupMode.picked = null;
  render();
});
document.getElementById('setupReadyBtn').addEventListener('click', () => setupMode && setupReady(setupMode.draft));
setupTimer = setInterval(() => { if (setupMode && setupMode.endsAt != null) renderSetupClock(); }, 500);

// ---- Elemental Chess: the draft, and abilities in play ----
// The setup phase is the draft: three of the nine abilities (the draft is
// their letters), picked in the setup panel rather than on the board, which
// shows the standard setup meanwhile.
function draftOnly() {
  return gameVariant === 'elemental';
}

// The game starts (setup:done): Hidden Armies' view for this side, or
// Elemental Chess's start, which everyone may see.
function loadSetupDone(info) {
  if (info.view) return loadView(info.view);
  chess.loadFen(info.startFen);
  startFen = info.startFen;
}

const ABILITY_TEXT = {
  h: 'One of your pieces, not the king, can\'t be captured or touched by an ability until your next turn. It stays where it is this turn.',
  w: 'Push an enemy piece, not the king, one square back towards its side, onto an empty square. It can\'t be captured this turn.',
  s: 'A stone on an empty square for your move, theirs, yours and theirs: nothing lands on it or passes it.',
  i: 'An enemy piece, not the king, can\'t move on its next turn. It still attacks.',
  f: 'Burn an enemy pawn off the board — not one giving check.',
  d: 'Aim it at the enemy king: your opponent loses up to 2 of their stored energy.',
  t: 'Pull an enemy piece, not the king, one square towards your side, onto an empty square. It can\'t be captured this turn.',
  g: 'One of your pawns back, on an empty square of your second rank, while you have fewer than eight.',
  l: 'Strike an enemy pawn, knight or bishop off the board — not one giving check.',
};

// The draft's abilities, each a button that picks or drops it.
function renderAbilityDraft(on) {
  const box = document.getElementById('setupPalette');
  const count = document.getElementById('setupBudget');
  box.hidden = !on;
  count.hidden = !on;
  if (!on) return;
  box.innerHTML = '';
  for (const e of ELEMENTS) {
    const b = document.createElement('button');
    b.type = 'button';
    b.dataset.ability = e.type;
    b.className = 'ability-btn';
    b.classList.toggle('on', setupMode.draft.includes(e.type));
    b.textContent = `${e.icon} ${e.name} · ${e.cost}`;
    b.title = ABILITY_TEXT[e.type];
    b.addEventListener('click', () => {
      const d = setupMode.draft;
      if (d.includes(e.type)) setupMode.draft = d.replace(e.type, '');
      else if (d.length < 3) setupMode.draft = d + e.type;
      render();
    });
    box.appendChild(b);
  }
  count.textContent = `Picked ${setupMode.draft.length} of 3 · energy: 1 a turn, up to ${ENERGY_CAP}`;
}

// Above the board's foot: each side's energy and abilities, yours to click on
// your turn (a spectator's, and the other side's, only to read).
function renderElementBar() {
  const bar = document.getElementById('elementBar');
  if (!bar) return;
  const on = !isInfinite() && !!chess.isElemental && !setupMode;
  bar.hidden = !on;
  if (!on) return;
  bar.innerHTML = '';
  const mine = canMoveNow() && !spectating && chess.turn === humanColor;
  const sides = humanColor === W ? [B, W] : [W, B];
  for (const c of sides) {
    const row = document.createElement('div');
    row.className = 'element-row';
    const who = document.createElement('span');
    who.className = 'element-who';
    who.textContent = spectating ? (c === W ? 'White' : 'Black') : c === humanColor ? 'You' : 'Opponent';
    const energy = document.createElement('span');
    energy.className = 'element-energy';
    energy.textContent = `⚡ ${chess.energy[c]}/${ENERGY_CAP}`;
    energy.title = 'Energy: 1 more at the start of each turn';
    row.append(who, energy);
    for (const e of chess.abilitiesOf(c)) {
      const b = document.createElement('button');
      b.type = 'button';
      b.className = 'ability-btn';
      b.dataset.ability = e.type;
      b.textContent = `${e.icon} ${e.name} · ${e.cost}`;
      b.title = ABILITY_TEXT[e.type];
      const ours = c === humanColor && !spectating;
      const active = ours && ((abilityPick && abilityPick.type === e.type) || (abilityArmed && abilityArmed.ability.type === e.type));
      b.classList.toggle('on', !!active);
      b.disabled = !(ours && mine && (active || (!abilityArmed && chess.canUseAbility(e.type))));
      b.addEventListener('click', () => pickAbility(e.type));
      row.appendChild(b);
    }
    bar.appendChild(row);
  }
}

// An ability button: pick it (its targets marked), or, picked or aimed
// already, take it back.
function pickAbility(type) {
  const again = (abilityPick && abilityPick.type === type) || (abilityArmed && abilityArmed.ability.type === type);
  disarmAbility();
  clearSelection();
  cancelPremove();
  if (!again && canMoveNow() && chess.canUseAbility(type)) abilityPick = { type, targets: new Set(chess.abilityTargets(type)) };
  render();
}

// Aim the picked ability at `sq`: it goes on the board now, so the move is
// chosen as it will be played, after it; doHumanMove sends the two together.
function armAbility(sq) {
  const ability = { type: abilityPick.type, sq };
  abilityPick = null;
  abilityArmed = { ability, rec: chess.applyAbility(ability) };
  clearSelection();
  render();
}

// Take back an ability waiting for its target or its move, and say whether
// there was one.
function disarmAbility() {
  const had = !!(abilityPick || abilityArmed);
  if (abilityArmed) chess.revertAbility(abilityArmed.rec);
  abilityPick = null;
  abilityArmed = null;
  return had;
}

// ---- Duck Chess: putting the duck down ----
// A chosen move is shown on the board, the game itself untouched (so the turn
// and the clocks stay put), and the squares the duck may go to are marked. A
// click on one sends the move and the duck as one turn; any other click, a
// right-click or Escape takes the move back. A premove waits here too: the
// duck is always placed by hand.
// Hand and Brain Duel's naming works the same way (`kind` 'name'): the move
// shown, the types the opponent could be named in the picker under the turn
// line, and any click on the board taking the move back.
let duckPick = null;   // { kind, move, opts, squares: Set, types, preview: the 64 squares after the move }

const takesKing = (move) => !!(chess.squares[move.to] && chess.squares[move.to].t === 'k');

function startDuckPick(move, opts) {
  chess.makeMove(move, false);
  const preview = chess.squares.slice();
  chess.undoMove();
  planMoveAnimation(move);
  duckPick = { kind: 'duck', move, opts: opts || {}, squares: new Set(chess.duckSquares(move)), preview };
  clearSelection();
  render();
}

function startNamePick(move, opts, types) {
  chess.makeMove(move, false);
  const preview = chess.squares.slice();
  chess.undoMove();
  planMoveAnimation(move);
  duckPick = { kind: 'name', move, opts: opts || {}, squares: new Set(), types, preview };
  clearSelection();
  render();
}

function finishNamePick(t) {
  if (!duckPick || duckPick.kind !== 'name') return;
  const { move, opts } = duckPick;
  duckPick = null;
  noAnimMove = { from: move.from, to: move.to };
  doHumanMove({ ...move, name: t }, opts);
  render();
}

function finishDuckPick(sq) {
  const { move, opts } = duckPick;
  duckPick = null;
  // It has slid into place already: don't slide it again when it comes back.
  noAnimMove = { from: move.from, to: move.to };
  doHumanMove(chess.withDuck(move, sq), opts);
  render();
}

function cancelDuckPick() {
  if (!duckPick) return false;
  duckPick = null;
  moveAnim = null;
  render();
  return true;
}

function showPromotionDialog() {
  promoOpts.innerHTML = '';
  // An Antichess pawn may also become a king.
  for (const t of chess.isAntichess ? ['q','r','b','n','k'] : ['q','r','b','n']) {
    const opt = document.createElement('div');
    opt.className = 'opt';
    opt.title = PIECE_NAMES[t];
    const img = document.createElement('img');
    img.src = pieceImgSrc({ c: humanColor, t });
    opt.appendChild(img);
    opt.addEventListener('click', () => {
      const move = isInfinite()
        ? chess.findMove(promotionPending.from, promotionPending.to, t)
        : legalFromSelected.find(m => m.to === promotionPending.to && m.promo === t);
      const viaDrag = promotionPending.viaDrag;
      promoEl.classList.remove('show');
      promotionPending = null;
      if (!move) return;
      if (viaDrag) noAnimMove = { from: move.from, to: move.to };
      doHumanMove(move);
    });
    promoOpts.appendChild(opt);
  }
  promoEl.classList.add('show');
}

// Put the pawn back: Escape, a right-click or a click beside the dialog
// withdraws the move, as does the game ending while the dialog is up.
function cancelPromotion() {
  if (!promotionPending && !promoEl.classList.contains('show')) return;
  promotionPending = null;
  promoEl.classList.remove('show');
  clearSelection();
  render();
}
promoEl.addEventListener('click', (e) => { if (e.target === promoEl) cancelPromotion(); });
promoEl.addEventListener('contextmenu', (e) => { e.preventDefault(); cancelPromotion(); });

function undo() {
  // No undo in authoritative PvP games, nor once an AI game is over: its
  // result has been recorded (and achievements handed out), and the record
  // must not be rewritten from the board. A new game starts afresh.
  if (thinking || pvpMode || chess.isGameOver()) return;
  if (cancelDuckPick()) return;   // Duck Chess: first, the move waiting for its duck
  disarmAbility();               // Elemental Chess: an ability waiting for its move
  hideEngineError(); // the failure was about a position that is being taken back
  promotionPending = null;
  promoEl.classList.remove('show');

  const before = chess.history.length;
  const undone = [];
  if (chess.turn === humanColor && chess.history.length >= 2) {
    undone.push(chess.history[before - 1].move, chess.history[before - 2].move);
    chess.undoMove();
    chess.undoMove();
    moveHistory.splice(-2);
  } else if (chess.turn !== humanColor && chess.history.length >= 1) {
    undone.push(chess.history[before - 1].move);
    chess.undoMove();
    moveHistory.splice(-1);
  }
  planUndoAnimation(undone);
  if (aiFogOn()) moveAnim = null;   // Fog of War: LorFish's piece would slide back into sight
  if (typeof DealWheel !== 'undefined') DealWheel.skip(); // the deal undone back to was spun already
  if (chess.history.length < before) {
    play(sounds.move);
    resetSoundState(); // undone past the end: let a later mate sound again
  }
  lastMove = chess.history.length > 0
    ? chess.history[chess.history.length - 1].move
    : null;
  clearSelection();
  premove = null;
  render();
  gameStore.truncate(chess.history.length, chess.fen());
}

// Undo is offered while an AI game is in play, and greyed out once it is over.
function syncUndoButton() {
  document.getElementById('undoBtn').disabled = pvpMode || chess.isGameOver();
}

function setLabels() {
  const youW = humanColor === W;
  const you = (isYou) => (isYou && !spectating ? ' (you)' : '');
  fillLabel(whiteLabelEl, 'White: ', whiteName, whiteId, whiteMember, whiteFlair, you(youW));
  fillLabel(blackLabelEl, 'Black: ', blackName, blackId, blackMember, blackFlair, you(!youW));
}

function fillLabel(node, prefix, name, userId, member, flair, suffix) {
  node.textContent = prefix;
  node.appendChild(userId
    ? playerLink(userId, name, { newTab: true, cls: 'player-link' })
    : document.createTextNode(name));
  if (member) node.appendChild(memberBadge());
  if (flair) node.appendChild(flairBadge(flair));
  node.appendChild(document.createTextNode(suffix));
}

// ---- AI mode ----
async function persistNewAiGame(fen) {
  // The old game's bookmark stops applying as soon as a new board starts. Until
  // the new one has an id, the URL still says how to set it up again.
  const url = new URL(location.href);
  url.searchParams.delete('id');
  url.searchParams.set('mode', 'ai');
  url.searchParams.set('level', aiLevel);
  url.searchParams.set('color', humanColor === B ? 'b' : 'w');
  if (gameVariant !== 'standard') url.searchParams.set('variant', gameVariant);
  else url.searchParams.delete('variant');
  history.replaceState(null, '', url);
  const id = await gameStore.newGame({ humanColor, level: aiLevel, startFen: fen, variant: gameVariant });
  // A later New Game may already own the board when this request completes.
  if (id && gameStore.currentId() === id) {
    const current = new URL(location.href);
    current.searchParams.set('id', id);
    history.replaceState(null, '', current);
  }
}

function refreshGameState() {
  resetSoundState();
  whiteName = humanColor === W ? 'Human' : 'LorFish';
  blackName = humanColor === W ? 'LorFish' : 'Human';
  setLabels();
  moveHistory = [];
  lastMove = null;
  clearSelection();
  premove = null;
  promotionPending = null;
  promoEl.classList.remove('show');
  thinking = false;
  hideEngineError();
  hideReviewLink(); // it pointed at the game just left
  render();
  syncUndoButton();
  if (!setupMode) moveSource.kickIfEngineTurn();
}

async function startNewGame() {
  disarmAbility();
  abandonCurrentGame();
  moveSource.cancel();
  // The variant's own start: a fresh Chess960 back rank every game, a fixed
  // start of its own, or the standard setup.
  const opening = startOf(gameVariant);
  // Hidden Armies: the player sets up first (beginHiddenAiGame starts it).
  if (opening === 'setup') {
    chess.reset();
    startFen = null;
    setupMode = { draft: setupRules(gameVariant).standardSetup(), picked: null, tool: null, ai: true, sent: false, ready: { w: false, b: false }, endsAt: null };
    refreshGameState();
    return Promise.resolve();
  }
  setupMode = null;
  const fen = opening === 'shuffled' ? randomFen() : opening;
  if (fen) chess.loadFen(fen);
  else chess.reset();
  dealTurn();
  startFullmove = chess.fullmove;
  startTurn = chess.turn;
  startFen = fen || null;
  const ready = persistNewAiGame(fen || null);
  refreshGameState();
  spinDeal();
  return ready;
}

// LorFish failed to produce a move (the worker crashed, or could not replay the
// game). The turn is still its own, so the board would wait for ever: say so
// and offer to ask again. Hidden again as soon as a new request goes out.
function showEngineError(message) {
  const el = document.getElementById('engineNotice');
  if (!el) return;
  document.getElementById('engineNoticeText').textContent = `LorFish could not move (${message}). `;
  el.hidden = false;
}
function hideEngineError() {
  const el = document.getElementById('engineNotice');
  if (el) el.hidden = true;
}

// Walking away from a game that is still going (New Game or Load FEN): tell
// the server, so it does not sit "in progress" for ever. A finished game was
// already recorded by recordApplied.
function abandonCurrentGame() {
  if (!chess.isGameOver()) gameStore.abandon();
}

// ---- AI-only control wiring (these controls are hidden in PvP) ----
document.addEventListener('keydown', e => {
  const tag = e.target && e.target.tagName;
  if (tag === 'INPUT' || tag === 'TEXTAREA') return; // typing in chat / FEN box
  if (e.key === 'Escape' && promotionPending) { cancelPromotion(); return; }
  if (e.key === 'Escape' && duckPick) { cancelDuckPick(); return; }
  if (e.key === 'Escape' && (abilityPick || abilityArmed)) { disarmAbility(); clearSelection(); render(); return; }
  if (fenPanel.classList.contains('show')) {
    if (e.key === 'Escape') fenPanel.classList.remove('show');
    return;
  }
  if (e.key === 'r' || e.key === 'R') undo();
});
// Custom pieces may arrive after the first paint (theme fetched from the
// server); redraw so the board picks them up.
window.addEventListener('theme:changed', () => { if (!moveAnim) render(); });
document.getElementById('undoBtn').addEventListener('click', undo);
document.getElementById('engineRetry').addEventListener('click', () => {
  hideEngineError();
  moveSource.kickIfEngineTurn();
});
document.getElementById('resetBtn').addEventListener('click', startNewGame);

loadFenBtn.addEventListener('click', () => {
  fenText.value = '';
  fenError.textContent = '';
  fenPanel.classList.add('show');
  fenText.focus();
});
fenCancelBtn.addEventListener('click', () => {
  fenPanel.classList.remove('show');
});
fenLoadBtn.addEventListener('click', async () => {
  const fen = fenText.value.trim();
  if (!fen) { fenError.textContent = 'Paste a FEN string first.'; return; }
  const unfinished = !chess.isGameOver(); // of the game being left, not the new position
  try {
    const candidate = new Chess();
    candidate.loadFen(fen);
    if (candidate.isGameOver()) throw new Error('That position is already over. Load an unfinished position.');
    chess.loadFen(fen);
  } catch (e) {
    fenError.textContent = e.message;
    return;
  }
  if (unfinished) gameStore.abandon();
  moveSource.cancel();
  startFullmove = chess.fullmove;
  startTurn = chess.turn;
  startFen = fen;
  fenPanel.classList.remove('show');
  const ready = persistNewAiGame(fen);
  refreshGameState();
  return ready;
});

// AI games get their own header, and drop the White/Black name lines: the
// "You play as" line already says who is who. Call once humanColor and
// aiLevel are settled; nothing on the page changes them afterwards.
function showAiLayout() {
  document.getElementById('gameTitle').textContent = 'LorFish AI';
  whiteLabelEl.style.display = 'none';
  blackLabelEl.style.display = 'none';
  document.getElementById('aiLevelText').textContent = aiLevelLabel(aiLevel, gameVariant)
    + (gameVariant !== 'standard' ? ' · ' + variantLabel(gameVariant) : '');
  // A pasted position is a standard-chess thing: a variant starts from its own.
  loadFenBtn.disabled = gameVariant !== 'standard';
  loadFenBtn.title = loadFenBtn.disabled ? variantLabel(gameVariant) + ' games start from their own position' : '';
  document.getElementById('humanColorText').textContent = humanColor === B ? 'Black' : 'White';
}

// A fresh game, set up by the lobby's ?level=&color=. Anything missing or
// unrecognised plays the defaults, White at the default level, the way
// resolveAiLevel treats an unknown level.
function initAi(params) {
  humanColor = params.get('color') === 'b' ? B : W;
  aiLevel = resolveAiLevel(params.get('level'));
  // Only a variant LorFish plays; anything else is a standard game.
  const variant = resolveVariant(params.get('variant'));
  gameVariant = hasBot(variant) ? variant : 'standard';
  useVariant(gameVariant);
  showAiLayout();
  moveSource = createAiMoveSource(env);
  startNewGame();
}

// Restore an unfinished AI game from its stored move list and hand the board
// back to the player. The engine picks up from wherever the game left off.
function resumeAiGame(game) {
  // The human plays whichever side the AI doesn't.
  humanColor = game.ai_color === 'w' ? B : W;

  // Restore the level, if the game has one: a game from before levels whose
  // depth matched none plays the default.
  if (AI_LEVELS_BY_KEY.has(game.ai_level)) aiLevel = game.ai_level;
  gameVariant = game.variant || 'standard';
  useVariant(gameVariant);

  showAiLayout();
  resetSoundState();
  moveSource = createAiMoveSource(env);

  if (game.start_fen && game.start_fen !== STANDARD_START) {
    chess.loadFen(game.start_fen);
    startFen = game.start_fen;
  } else {
    chess.reset();
    startFen = null;
  }
  startFullmove = chess.fullmove;
  startTurn = chess.turn;

  // REPLAY the moves rather than jumping to current_fen: replaying rebuilds
  // positionCounts, so threefold repetition still works in the resumed game
  // (both loadFen and reset wipe it).
  moveHistory = [];
  lastMove = null;
  let replayed = true;
  for (const m of game.moves) {
    // findMove takes castling spelled either way: by the rook square (how
    // moves are stored now) or by the king's destination (older AI games).
    const mv = moveFromUci(chess, m.uci);
    if (!mv) { replayed = false; break; }
    chess.makeMove(mv);
    moveHistory.push(m.san);
    lastMove = mv;
  }
  if (!replayed) {
    // Incomplete or inconsistent move list. Fall back to the stored position:
    // repetition history and the PGN move list are lost, but the game is
    // still playable from here.
    console.warn('Move replay failed; falling back to current_fen.');
    chess.loadFen(game.current_fen);
    startFen = game.current_fen;
    startFullmove = chess.fullmove;
    startTurn = chess.turn;
    moveHistory = [];
    lastMove = null;
  }

  // Gambling Madness: the turn keeps the type it was dealt when the game was
  // left (stored with the position), so coming back is no second deal.
  if (chess.isGambling) {
    const kept = Chess.dealtIn(game.current_fen);
    if (!(kept && chess.deal(kept))) dealTurn();
  }
  // Hand and Brain Duel: the type named for the side to move, kept the same
  // way (the moves are stored without it).
  if (chess.isHandBrainDuel) {
    const kept = Chess.dealtIn(game.current_fen);
    if (kept) chess.deal(kept);
  }

  whiteName = humanColor === W ? 'Human' : 'LorFish';
  blackName = humanColor === W ? 'LorFish' : 'Human';
  setLabels();

  gameStore.resume(game.id);

  clearSelection();
  premove = null;
  promotionPending = null;
  promoEl.classList.remove('show');
  thinking = false;
  render();
  syncUndoButton();
  // If we quit while the engine was on move, let it move now.
  moveSource.kickIfEngineTurn();
}

// ---- PvP mode ----
// `ttlMs` makes the notice fade by itself — but only if nothing newer has
// replaced it meanwhile, so an expiring "reconnected" never wipes out a fresh
// "disconnected" or the rating line.
let noticeSeq = 0;
function pvpNotice(text, kind, ttlMs) {
  const el = document.getElementById('pvpNotice');
  if (!el) return;
  const seq = ++noticeSeq;
  el.textContent = text || '';
  el.className = kind === 'info' ? 'pvp-info' : 'check-text';
  if (ttlMs && text) setTimeout(() => { if (noticeSeq === seq) pvpNotice(''); }, ttlMs);
}

// ---- offers (draw / rematch) ----
// A single prompt strip is reused for both kinds of offer; the accept/decline
// callbacks are swapped each time it is shown.
let offerAccept = null;
let offerDecline = null;
let drawOfferedByMe = false;

function showOffer(text, accept, decline) {
  const el = document.getElementById('offerPrompt');
  const txt = document.getElementById('offerText');
  if (!el || !txt) return;
  txt.textContent = text;
  offerAccept = accept;
  offerDecline = decline;
  el.style.display = '';
}

function hideOffer() {
  const el = document.getElementById('offerPrompt');
  if (el) el.style.display = 'none';
  offerAccept = null;
  offerDecline = null;
}

// Draw is only offerable while the game runs; rematch only once it's finished.
function setOfferButtons(over) {
  const drawBtn = document.getElementById('drawBtn');
  const rematchBtn = document.getElementById('rematchBtn');
  // No draw offers or rematches in Bughouse yet: they would need all four.
  const team = !!(lastPvpState && lastPvpState.match);
  if (drawBtn) drawBtn.style.display = over || team ? 'none' : '';
  if (rematchBtn) rematchBtn.style.display = over && !team ? '' : 'none';
}

// ---- Bughouse: the partner's board, passed pieces, calls ----
// A Bughouse board is played here like any PvP board, plus the other board,
// shown small beside it from the partner's side and kept current by
// bughouse:partner; the pieces that arrive from it (bughouse:received); and
// the calls a player can make to their partner (Bughouse.CALLS).
const bughousePanelEl = document.getElementById('bughousePanel');
let partner = null;     // the other board as last sent, or null
let partnerBase = 0;    // when it was sent, so its clocks can tick
let heardTimer = null;

function applyPartner(view) {
  partner = view || null;
  partnerBase = Date.now();
  renderPartner();
}

// The side shown at the bottom of the other board: the partner's, the colour
// other than yours. A spectator sees both boards from White's side.
const partnerSide = () => (spectating ? W : humanColor === W ? B : W);

function renderPartner() {
  if (!bughousePanelEl) return;
  bughousePanelEl.hidden = !partner;
  if (!partner) return;
  const bottom = partnerSide();
  const top = bottom === W ? B : W;
  const name = (c) => (c === W ? partner.white : partner.black);
  document.getElementById('partnerTopWho').textContent = name(top);
  document.getElementById('partnerBottomWho').textContent = name(bottom);
  MiniBoard.render(document.getElementById('partnerBoard'), partner.fen, { flip: bottom === B, lastMove: partner.lastMove });
  document.getElementById('partnerPockets').textContent = pocketLine(partner.fen);
  document.getElementById('bughouseCalls').hidden = spectating || gameIsOver();
  renderPartnerClocks();
}

function renderPartnerClocks() {
  if (!partner) return;
  const running = partner.running && !gameIsOver();
  const valOf = (c) => partner.clocks[c] - (running && partner.turn === c ? Date.now() - partnerBase : 0);
  const bottom = partnerSide();
  const top = bottom === W ? B : W;
  paintClock('partnerTopClock', valOf(top), running && partner.turn === top);
  paintClock('partnerBottomClock', valOf(bottom), running && partner.turn === bottom);
}

// "In hand: White ♘♙ · Black nothing", from a FEN's pockets.
const POCKET_GLYPHS = {
  w: { q: '♕', r: '♖', b: '♗', n: '♘', p: '♙' },
  b: { q: '♛', r: '♜', b: '♝', n: '♞', p: '♟' },
};
function pocketLine(fen) {
  const m = /\[([A-Za-z]*)\]/.exec(fen || '');
  const held = { w: '', b: '' };
  for (const ch of m ? m[1] : '') {
    const c = ch === ch.toUpperCase() ? W : B;
    held[c] += POCKET_GLYPHS[c][ch.toLowerCase()] || '';
  }
  return `In hand: White ${held.w || 'nothing'} · Black ${held.b || 'nothing'}`;
}

// "your team wins the match" — or, for a spectator, which team did.
function matchOutcome(result) {
  if (result === 'draw') return 'match drawn';
  const team = lastPvpState && lastPvpState.match && lastPvpState.match.team;
  if (!team) return `team ${result} wins the match`;
  return result === team ? 'your team wins the match' : 'your team loses the match';
}

// A piece arrived from the other board, for one side of this one.
function receivePiece(info) {
  if (!info || !info.piece || !chess.isBughouse) return;
  chess.receive(info.piece.c, info.piece.t);
  const what = PIECE_NAMES[info.piece.t];
  if (!spectating) {
    pvpNotice(info.piece.c === humanColor ? `Your partner sent you a ${what}.` : `Your opponent got a ${what}.`, 'info', 4000);
  }
  render();
}

// A capture of yours, or your opponent's, has gone to the other board.
function notePassed(m) {
  if (!m || !m.passed || spectating) return;
  const what = PIECE_NAMES[m.passed.t];
  pvpNotice(m.passed.c === humanColor ? `A ${what} goes to your opponent's partner.` : `A ${what} goes to your partner.`, 'info', 4000);
}

// The calls to your partner, as buttons (once: a reconnect runs this again).
function initBughouseCalls(socket, gameId) {
  const box = document.getElementById('bughouseCalls');
  if (!box || box.childElementCount) return;
  for (const call of Bughouse.CALLS) {
    const b = document.createElement('button');
    b.type = 'button';
    b.textContent = call.text;
    b.dataset.call = call.key;
    b.addEventListener('click', () => {
      socket.emit('bughouse:call', { gameId, call: call.key }, (resp) => {
        if (!resp || !resp.ok) pvpNotice((resp && resp.error) || 'Call not sent.', null, 3000);
        else showCall({ from: 'You', call: call.key });
      });
    });
    box.appendChild(b);
  }
}

// A call, yours or your partner's, shown under the buttons for a few seconds
// (not in the notice line, which the pieces passing to and fro keep busy).
function showCall(info) {
  const el = document.getElementById('bughouseHeard');
  if (!el || !info) return;
  el.textContent = `${info.from}: ${Bughouse.callText(info.call)}`;
  clearTimeout(heardTimer);
  heardTimer = setTimeout(() => { el.textContent = ''; }, 8000);
}

// ---- clocks ----
function fmtClock(ms) {
  ms = Math.max(0, ms);
  if (ms < 10000) return (ms / 1000).toFixed(1);          // tenths under 10s
  const sec = Math.ceil(ms / 1000);
  return Math.floor(sec / 60) + ':' + String(sec % 60).padStart(2, '0');
}

function setClocks(snap, running) {
  if (!snap) return;
  clocks = { w: snap.w, b: snap.b };
  clockBase = Date.now();
  clockRunning = !!running;
  renderClocks();
}

function paintClock(id, ms, active) {
  const el = document.getElementById(id);
  if (!el) return;
  el.textContent = fmtClock(ms);
  el.classList.toggle('active', active);
  el.classList.toggle('low', ms <= 10000);
}

function renderClocks() {
  renderPartnerClocks();
  if (!pvpMode || !clocks) return;
  const youColor = humanColor;                 // 'w' | 'b'
  const oppColor = youColor === W ? B : W;
  const running = clockRunning && !gameIsOver();
  const valOf = (color) => {
    let ms = clocks[color];
    if (running && chess.turn === color) ms -= Date.now() - clockBase; // smooth tick
    return ms;
  };
  const youMs = valOf(youColor);
  const yourTurn = running && chess.turn === youColor;
  paintClock('clockTop', valOf(oppColor), running && chess.turn === oppColor);
  paintClock('clockBottom', youMs, yourTurn);
  if (!spectating) checkLowTime(youMs, yourTurn);
}

// Where the side panel stacks under the board (styles.css: narrow screens),
// its clocks would sit below the fold, out of sight of the board. There the
// two rows move into the board's column instead, the top one (the opponent,
// or Black for a spectator) above the board and yours below, as Lichess and
// chess.com do on a phone; back into the panel when there is room again. The
// layout itself says whether it has stacked, so no breakpoint is repeated
// here. PvP only: an AI game has no clocks.
function placeClocks() {
  const clocksEl = document.getElementById('clocks');
  const wrap = capturedTopEl.parentElement;
  const stacked = getComputedStyle(wrap.parentElement).flexDirection === 'column';
  const top = document.getElementById('clockTop').parentElement;
  const bottom = document.getElementById('clockBottom').parentElement;
  if (stacked && pvpMode) {
    if (top.parentElement !== wrap) {
      wrap.insertBefore(top, capturedTopEl);
      capturedBottomEl.after(bottom);
    }
  } else if (top.parentElement !== clocksEl) {
    clocksEl.append(top, bottom);
  }
}
window.addEventListener('resize', placeClocks);

// "👁 N watching" under the notices; hidden when nobody is.
function showSpectators(info) {
  const el = document.getElementById('watchInfo');
  if (!el) return;
  const n = (info && info.count) || 0;
  el.textContent = n ? '👁 ' + n + (n === 1 ? ' spectator' : ' spectators') : '';
  el.style.display = n ? '' : 'none';
}

const colorName = (c) => (c === 'w' ? 'White' : 'Black');

// ---- chat ----
// One panel, but two separate conversations: what a player sends reaches only
// the other player, and what a spectator sends reaches only other spectators.
// The split is enforced server-side (see socket.js handleChat) — this side just
// labels which room you are talking into. Listeners are bound once per socket
// (initChat); history is (re)painted from the join/watch ack on every
// (re)connect via setChatHistory, so a reconnect never duplicates lines.
let chatBound = null;

function chatLine(m) {
  const line = document.createElement('div');
  line.className = 'chat-msg chat-' + (m.role || 's');
  const who = document.createElement('span');
  who.className = 'chat-who';
  // No "(spectator)" marker needed: you only ever receive your own audience's
  // messages, so there is nothing to disambiguate.
  who.textContent = m.username;
  if (m.member) who.appendChild(memberBadge());
  if (m.flair) who.appendChild(flairBadge(m.flair));
  who.appendChild(document.createTextNode(':'));
  const text = document.createElement('span');
  text.className = 'chat-text';
  text.textContent = ' ' + m.text;
  line.append(who, text);
  return line;
}

function appendChat(m) {
  const log = document.getElementById('chatLog');
  if (!log) return;
  const atBottom = log.scrollHeight - log.scrollTop - log.clientHeight < 24;
  log.appendChild(chatLine(m));
  if (atBottom) log.scrollTop = log.scrollHeight;
  // Pop up what others say; your own message comes back here too, skip it.
  const mine = window.currentUser && m.userId === window.currentUser.id;
  if (!mine && typeof ChatToast !== 'undefined') ChatToast.show(m);
}

function setChatHistory(list) {
  const log = document.getElementById('chatLog');
  if (!log) return;
  log.innerHTML = '';
  for (const m of list || []) log.appendChild(chatLine(m));
  log.scrollTop = log.scrollHeight;
}

function initChat(socket, gameId) {
  const panel = document.getElementById('chat');
  const form = document.getElementById('chatForm');
  const input = document.getElementById('chatInput');
  const errEl = document.getElementById('chatError');
  if (!panel || !form || !input) return;
  panel.style.display = '';

  // Say plainly who can hear this. Spectators can see the live position, so
  // their channel is kept away from the players on purpose.
  const title = document.getElementById('chatTitle');
  const audience = document.getElementById('chatAudience');
  if (title) title.textContent = spectating ? 'Spectator chat' : 'Chat';
  if (audience) {
    audience.textContent = spectating
      ? 'Other spectators only — the players cannot see this.'
      : 'Your opponent only — spectators cannot see this.';
  }

  if (chatBound === socket) return;
  chatBound = socket;

  let errTimer = null;
  const showErr = (msg) => {
    errEl.textContent = msg || '';
    clearTimeout(errTimer);
    if (msg) errTimer = setTimeout(() => { errEl.textContent = ''; }, 3000);
  };

  form.addEventListener('submit', (e) => {
    e.preventDefault();
    const text = input.value.trim();
    if (!text) return;
    input.value = '';
    socket.emit('chat:send', { gameId, text }, (resp) => {
      if (!resp || !resp.ok) {
        showErr((resp && resp.error) || 'Message not sent.');
        if (!input.value) input.value = text; // give it back to retry
      }
    });
  });
  socket.on('chat:message', appendChat);
}

// ---- spectator mode ----
// Read-only view of a live PvP game. Shares applyPvpState and the board with
// the player view; differences are gated on `spectating`.
// Fog of War: the side a spectator watches through, White's to begin with.
let watchSide = 'w';

// Fog of War and Hidden Armies: the spectator's choice of whose eyes to watch through, shown
// while a game is on (`state` null, or a game that is over: hidden). `pick`
// is called with 'w' or 'b'; given once, it is kept for later calls.
let fogSidePick = null;
function showFogSides(state, pick) {
  const box = document.getElementById('fogSides');
  if (!box) return;
  if (pick) fogSidePick = pick;
  const on = !!state && (state.variant === 'fog' || hidesArmies(state.variant)) && state.status === 'active';
  box.hidden = !on;
  if (!on) return;
  for (const b of box.querySelectorAll('button[data-side]')) {
    b.classList.toggle('primary', b.dataset.side === state.sees);
    b.setAttribute('aria-pressed', b.dataset.side === state.sees ? 'true' : 'false');
    b.onclick = () => { if (b.dataset.side !== state.sees && fogSidePick) fogSidePick(b.dataset.side); };
  }
}

function initSpectate(gameId) {
  pvpMode = true;
  spectating = true;
  pgnEvent = 'LorChess PvP';
  for (const id of ['aiControls', 'gameButtons', 'pvpControls']) {
    const el = document.getElementById(id);
    if (el) el.style.display = 'none';
  }
  const clocksEl = document.getElementById('clocks');
  if (clocksEl) clocksEl.style.display = '';
  placeClocks();
  if (!clockTimer) clockTimer = setInterval(renderClocks, 200);
  statusEl.textContent = 'Connecting…';

  const socket = connectSocket({
    onError: (err) => pvpNotice('Connection error: ' + err.message),
    onDisconnect: () => { if (!gameIsOver()) pvpNotice('Disconnected — reconnecting…'); },
  });

  // (Re)subscribe whenever the socket (re)connects; the ack carries the board.
  // Fog of War: through the eyes of `watchSide`, which the buttons switch.
  socket.on('connect', () => {
    pvpNotice('');
    socket.emit('game:watch', { gameId, side: watchSide }, (resp) => {
      if (!resp || !resp.ok) {
        // A player who opened the watch link gets sent to the real game.
        if (resp && resp.player) { location.replace('/game.html?id=' + gameId); return; }
        statusEl.textContent = (resp && resp.error) || 'Cannot watch this game.';
        statusEl.className = 'check-text';
        return;
      }
      if (isFourPlayer(resp.state.variant)) { location.replace('/four.html?watch=' + gameId); return; }
      applyPvpState(socket, resp.state);
      initChat(socket, gameId);
      showSpectators({ count: resp.state.spectators });
      pvpNotice('You are watching this game.', 'info');
      showFogSides(resp.state, (side) => {
        watchSide = side;
        socket.emit('game:watch', { gameId, side }, (r) => {
          if (!r || !r.ok) return pvpNotice((r && r.error) || 'Cannot switch sides.');
          applyPvpState(socket, r.state);
          showFogSides(r.state);
        });
      });
    });
  });

  socket.on('clock:started', (info) => setClocks(info.clocks, true));
  // Hidden Armies: the players setting up, then the side watched through.
  socket.on('setup:ready', (info) => {
    if (!setupMode || !info || info.gameId !== gameId) return;
    setupMode.ready[info.color] = true;
    render();
  });
  socket.on('setup:done', (info) => {
    if (!info || info.gameId !== gameId) return;
    setupMode = null;
    loadSetupDone(info);
    render();
  });
  socket.on('move:made', (m) => {
    if (moveSource && moveSource.onServerMove) moveSource.onServerMove(m);
    setClocks(m.clocks, true);
  });
  socket.on('game:over', (info) => {
    pvpResult = info;
    clockRunning = false;
    revealFog(info.final);
    showFogSides(null);
    playOutcomeSound(info.result);
    if (info.clocks) setClocks(info.clocks, false);
    showRatingChange(info.ratings);
    render();
    renderPartner(); // no more calls; the other board's clocks stop
    showResultCard(info);
  });
  socket.on('opponent:disconnected', (info) => {
    const secs = Math.round((info.graceMs || 0) / 1000);
    pvpNotice(`${colorName(info.color)} disconnected — ${secs}s to reconnect…`);
  });
  socket.on('opponent:reconnected', (info) => {
    pvpNotice(`${colorName(info && info.color)} reconnected.`, 'info', 3000);
  });
  socket.on('spectators', showSpectators);
  socket.on('friends:changed', () => renderFriendRow());
  socket.on('bughouse:partner', applyPartner);
  socket.on('bughouse:received', receivePiece);
  // A spectator can still earn something — "Chatty", say — by talking here.
  socket.on('achievements:earned', (info) => {
    if (info && typeof AchievementToast !== 'undefined') AchievementToast.show(info.list);
  });
  // draw:offered / rematch:offered also reach this room; a spectator has
  // nothing to answer, so they are simply not listened for here.
}

// The Rematch button is disabled and relabelled while an offer is out; it
// comes back when the offer is declined, or refused by the server.
function resetRematchButton() {
  const b = document.getElementById('rematchBtn');
  if (!b) return;
  b.disabled = false;
  b.textContent = 'Rematch';
}

function initPvp(gameId) {
  pvpMode = true;
  pgnEvent = 'LorChess PvP';
  for (const id of ['aiControls', 'gameButtons']) {
    const el = document.getElementById(id);
    if (el) el.style.display = 'none';
  }
  const pvpControls = document.getElementById('pvpControls');
  if (pvpControls) pvpControls.style.display = '';
  const resignBtn = document.getElementById('resignBtn');
  const clocksEl = document.getElementById('clocks');
  if (clocksEl) clocksEl.style.display = '';
  placeClocks();
  if (!clockTimer) clockTimer = setInterval(renderClocks, 200);

  statusEl.textContent = 'Connecting…';

  const socket = connectSocket({
    onError: (err) => pvpNotice('Connection error: ' + err.message),
    onDisconnect: () => { if (!gameIsOver()) pvpNotice('Disconnected — reconnecting…'); },
  });

  if (resignBtn) {
    resignBtn.addEventListener('click', () => {
      if (gameIsOver()) return;
      if (!window.confirm('Resign this game?')) return;
      socket.emit('game:resign', { gameId });
    });
  }

  const drawBtn = document.getElementById('drawBtn');
  const rematchBtn = document.getElementById('rematchBtn');

  document.getElementById('offerAcceptBtn').addEventListener('click', () => {
    const fn = offerAccept;
    hideOffer();
    if (fn) fn();
  });
  document.getElementById('offerDeclineBtn').addEventListener('click', () => {
    const fn = offerDecline;
    hideOffer();
    if (fn) fn();
  });

  if (drawBtn) {
    drawBtn.addEventListener('click', () => {
      if (gameIsOver()) return;
      socket.emit('draw:offer', { gameId });
      drawBtn.disabled = true;
      drawOfferedByMe = true;
      pvpNotice('Draw offered — waiting for a reply…', 'info');
    });
  }

  if (rematchBtn) {
    rematchBtn.addEventListener('click', () => {
      socket.emit('rematch:offer', { gameId });
      rematchBtn.disabled = true;
      rematchBtn.textContent = 'Rematch offered…';
    });
  }

  // Clear our own "waiting for a reply" notice once the offer is resolved.
  function drawResolved() {
    hideOffer();
    if (drawBtn) drawBtn.disabled = false;
    if (drawOfferedByMe) {
      drawOfferedByMe = false;
      pvpNotice('');
    }
  }

  socket.on('draw:offered', () => {
    showOffer(
      'Opponent offers a draw.',
      () => socket.emit('draw:respond', { gameId, accept: true }),
      () => socket.emit('draw:respond', { gameId, accept: false })
    );
  });
  socket.on('draw:declined', () => {
    drawResolved();
    pvpNotice('Draw declined.', undefined, 3000);
  });
  // Broadcast when a move lapses the outstanding offer.
  socket.on('draw:cleared', drawResolved);

  socket.on('rematch:offered', (info) => {
    const who = (info && info.username) || 'Opponent';
    if (typeof ResultCard !== 'undefined') ResultCard.setNote(`${who} wants a rematch — press Rematch to accept.`);
    showOffer(
      who + ' wants a rematch.',
      // Offering back is what accepts: the server pairs on mutual offers.
      () => {
        socket.emit('rematch:offer', { gameId });
        if (rematchBtn) {
          rematchBtn.disabled = true;
          rematchBtn.textContent = 'Rematch offered…';
        }
      },
      () => socket.emit('rematch:decline', { gameId })
    );
  });
  // The server turns down a rematch (or anything else asked from this page)
  // with a reason when the player is in another live game.
  socket.on('lobby:error', (info) => {
    pvpNotice((info && info.error) || 'Request refused.');
    hideOffer();
    resetRematchButton(); // nothing was recorded, so they may try again later
  });
  socket.on('rematch:declined', () => {
    hideOffer();
    resetRematchButton();
    pvpNotice('Rematch declined.');
    if (typeof ResultCard !== 'undefined') ResultCard.setNote('Rematch declined.');
  });
  // Sent to both players once a rematch is agreed — jump into the new game.
  socket.on('game:start', (info) => {
    if (info && info.gameId) location.href = '/game.html?id=' + info.gameId;
  });

  // (Re)join whenever the socket (re)connects; the ack restores board state,
  // and on the server side cancels any pending forfeit timer.
  socket.on('connect', () => {
    pvpNotice('');
    socket.emit('game:join', { gameId }, (resp) => {
      if (!resp || !resp.ok) {
        statusEl.textContent = 'Cannot join game: ' + ((resp && resp.error) || 'unknown error');
        statusEl.className = 'check-text';
        return;
      }
      applyPvpState(socket, resp.state);
      initChat(socket, gameId);
      if (resp.state.match) initBughouseCalls(socket, gameId);
    });
  });

  // A team game's "Play again".
  teamAgain = (event, btn) => socket.emit(event, { gameId }, (resp) => {
    if (!resp || !resp.ok) return ResultCard.setNote((resp && resp.error) || 'Could not ask.');
    btn.disabled = true;
    if (event === 'again:request') ResultCard.setNote('Waiting for the others…');
  });
  socket.on('again:status', againNote);
  socket.on('again:off', againNote);

  // Hidden Armies: sending a setup, hearing the other is ready, and the start.
  setupSend = (draft) => socket.emit('setup:submit', { gameId, setup: draft }, (resp) => {
    if (resp && resp.ok) return;
    if (setupMode) setupMode.sent = false;
    pvpNotice((resp && resp.error) || 'Could not send your setup.', undefined, 4000);
    render();
  });
  socket.on('setup:ready', (info) => {
    if (!setupMode || !info || info.gameId !== gameId) return;
    setupMode.ready[info.color] = true;
    render();
  });
  socket.on('setup:done', (info) => {
    if (!info || info.gameId !== gameId) return;
    setupMode = null;
    loadSetupDone(info);
    lastMove = null;
    render();
  });

  // Bughouse: the other board, the pieces that arrive from it, and calls.
  socket.on('bughouse:partner', applyPartner);
  socket.on('bughouse:received', receivePiece);
  socket.on('bughouse:call', showCall);

  // Game-event listeners registered ONCE; they dispatch to the *current*
  // moveSource so a reconnect (which rebuilds the source) never stacks them.
  // Fired when the second player joins and the server starts the clock; the
  // first-joined player's join ack said `running: false`, so start it here.
  socket.on('clock:started', (info) => {
    setClocks(info.clocks, true);
  });
  socket.on('move:made', (m) => {
    if (moveSource && moveSource.onServerMove) moveSource.onServerMove(m);
    setClocks(m.clocks, true);
    notePassed(m);
  });
  socket.on('game:over', (info) => {
    pvpResult = info;
    cancelPromotion(); // nothing left to promote into
    clockRunning = false;
    revealFog(info.final);
    premove = null;
    playOutcomeSound(info.result);
    showReviewLink(gameId);
    showStar(gameId);
    if (info.clocks) setClocks(info.clocks, false);
    if (resignBtn) resignBtn.disabled = true;
    hideOffer();
    drawOfferedByMe = false;
    setOfferButtons(true);
    showRatingChange(info.ratings);
    render();
    renderPartner(); // no more calls; the other board's clocks stop
    showResultCard(info);
  });
  // Sent to each player individually once the result is in the database.
  socket.on('achievements:earned', (info) => {
    if (info && typeof AchievementToast !== 'undefined') AchievementToast.show(info.list);
    if (info && typeof ResultCard !== 'undefined') ResultCard.addBadges(info.list);
  });
  socket.on('opponent:disconnected', (info) => {
    const secs = Math.round((info.graceMs || 0) / 1000);
    pvpNotice(`Opponent disconnected — ${secs}s to reconnect…`);
  });
  socket.on('opponent:reconnected', () => {
    pvpNotice('Opponent reconnected.', 'info', 3000);
  });
  // The opponent accepted / requested / removed us: redraw the friend control.
  socket.on('friends:changed', () => renderFriendRow());
  socket.on('spectators', showSpectators);
}

// The last PvP state we joined with — it carries both players' ids, which the
// friend control needs to know who the opponent is.
let lastPvpState = null;

// Show "+ Add friend" (or Requested / Accept / Friends) for the opponent.
function renderFriendRow() {
  const row = document.getElementById('friendRow');
  const state = lastPvpState;
  if (!row || !window.Friends || !state) return;
  // Players see a control for their opponent; spectators see one per player.
  const targets = spectating
    ? [{ id: state.whiteId, name: state.white }, { id: state.blackId, name: state.black }]
    : state.yourColor === 'w'
      ? [{ id: state.blackId, name: state.black }]
      : [{ id: state.whiteId, name: state.white }];
  if (!targets.some((t) => t.id)) { row.style.display = 'none'; return; }
  Friends.load()
    .then(() => {
      row.innerHTML = '';
      for (const t of targets) {
        if (!t.id) continue;
        const line = document.createElement('span');
        line.className = 'friend-line';
        const who = document.createElement('span');
        who.className = 'muted small';
        who.textContent = t.name + ': ';
        line.appendChild(who);
        line.appendChild(Friends.button(t.id, renderFriendRow, {
          onError: (msg) => pvpNotice(msg),
        }));
        row.appendChild(line);
      }
      row.style.display = '';
    })
    .catch(() => { /* the game works fine without it */ });
}

// Set the board to the game's current position by replaying its moves from the
// start position, as the engine worker and the server do, rather than loading
// the FEN the server also sends. Two things only a replay gets right: the
// repetition counts (a loaded FEN starts them afresh, so the board would never
// show a threefold draw after a rejoin) and Chess960 castling rights, which a
// plain FEN cannot always spell — fen() writes KQkq, and with two rooks on one
// side of the king that names the wrong one. The FEN stays as the fallback.
function rebuildFromRecord(state) {
  lastMove = null;
  // Fog of War, still being played: the position as this side sees it.
  if (state.view) { loadView(state.view); return; }
  // A Bughouse board can't be replayed alone: its pockets fill from the other
  // board. The position as sent carries them (and the board has no
  // repetition rule for a replay to keep).
  if (!Array.isArray(state.moves) || state.variant === 'bughouse') { chess.loadFen(state.fen); return; }
  if (state.startFen) chess.loadFen(state.startFen); else chess.reset();
  for (const uci of state.moves) {
    const mv = moveFromUci(chess, uci);
    if (!mv) {
      console.warn('The move record did not replay; showing the position as sent.');
      chess.loadFen(state.fen);
      lastMove = null;
      return;
    }
    chess.makeMove(mv);
    lastMove = mv;
  }
}

function applyPvpState(socket, state) {
  disarmAbility();
  // Spectators watch from White's side of the board; in Fog of War, from the
  // side whose eyes they watch through (`sees`).
  humanColor = spectating ? (state.sees === 'b' ? B : W) : state.yourColor === 'b' ? B : W;
  whiteName = state.white;
  blackName = state.black;
  whiteMember = !!state.whiteMember;
  blackMember = !!state.blackMember;
  whiteFlair = state.whiteFlair || null;
  blackFlair = state.blackFlair || null;
  whiteId = state.whiteId || null;
  blackId = state.blackId || null;
  lastPvpState = state;
  renderFriendRow();
  setChatHistory(state.chat);
  useVariant(state.variant);
  gameVariant = state.variant || 'standard';
  // Hidden Armies: setting up, before there is a position.
  applySetupState(state.setup || null);
  if (setupMode) chess.reset();
  else rebuildFromRecord(state);
  dealTurn(state.dealt);
  startFullmove = 1;
  startTurn = W;
  // Non-null for a handicap game, so the exported PGN carries SetUp/FEN. A
  // handicap position is always white-to-move on move 1, so the two above hold.
  startFen = state.startFen || null;
  moveHistory = state.sans.slice();
  clearSelection();
  premove = null;
  promotionPending = null;
  promoEl.classList.remove('show');
  thinking = false;
  // If we're (re)joining a game that's already over, show its real outcome.
  pvpResult = state.status !== 'active'
    ? { result: state.result || '*', termination: state.termination || null }
    : null;
  setLabels();

  // Restore the offer UI for whatever the server says is going on: a finished
  // game shows Rematch, and a draw offer made before we joined is re-surfaced.
  const over = state.status !== 'active';
  setOfferButtons(over);
  // Bughouse: the other board, beside this one.
  applyPartner(state.partner || null);
  hideOffer();
  drawOfferedByMe = false;
  const drawBtnEl = document.getElementById('drawBtn');
  if (drawBtnEl) drawBtnEl.disabled = false;
  if (!spectating && !over && state.drawOffer) {
    if (state.drawOffer === state.yourColor) {
      if (drawBtnEl) drawBtnEl.disabled = true;
      drawOfferedByMe = true;
      pvpNotice('Draw offered — waiting for a reply…', 'info');
    } else {
      showOffer(
        'Opponent offers a draw.',
        () => socket.emit('draw:respond', { gameId: state.gameId, accept: true }),
        () => socket.emit('draw:respond', { gameId: state.gameId, accept: false })
      );
    }
  }

  // Time control + rating, e.g. "Blitz 5+3 · rated".
  const tcLine = document.getElementById('tcLine');
  if (tcLine && state.timeControl) {
    let line = state.timeControl + ' · ' + (state.rated ? 'rated' : 'casual');
    if (state.variant && state.variant !== 'standard') line += ' · ' + variantLabel(state.variant);
    if (state.handicap) line += ' · handicap: ' + state.handicap;
    tcLine.textContent = line;
  }

  // Clock labels (top = opponent, bottom = you; for a spectator top = Black,
  // bottom = White, or the other way up watching Fog of War through Black's
  // eyes) + initial snapshot.
  const oppName = humanColor === W ? blackName : whiteName;
  const topWho = document.getElementById('clockTopWho');
  const botWho = document.getElementById('clockBottomWho');
  if (topWho) topWho.textContent = oppName;
  if (botWho) botWho.textContent = spectating ? (humanColor === W ? whiteName : blackName) : 'You';
  setClocks(state.clocks, state.running);

  // Build (or rebuild, on reconnect) the source bound to this socket.
  moveSource = spectating
    ? createSpectatorMoveSource(env)
    : createRemoteMoveSource(env, { socket, gameId: state.gameId, yourColor: state.yourColor });
  render();
  if (over) showStar(state.gameId);
  else hideStar();
  // Gambling Madness: White's first deal, spun as the game opens (again on a
  // reload before the first move: the same deal, the server's).
  if (!over && state.sans.length === 0) spinDeal();
}

// Show the local player's rating change after a rated game, and update the
// user bar live: it shows the Standard rating, and each rated variant has its
// own (ratings.variant says which this game moved).
function showRatingChange(ratings) {
  if (!ratings) return;
  if (spectating) {
    // Both players' changes, e.g. "alice 1230 → 1246 (+16) · bob 1170 → 1154 (−16)".
    const fmt = (name, r) => r && `${name} ${r.before} → ${r.after} (${r.delta >= 0 ? '+' : ''}${r.delta})`;
    const parts = [fmt(whiteName, ratings.w), fmt(blackName, ratings.b)].filter(Boolean);
    if (parts.length) pvpNotice(parts.join(' · '), 'info');
    return;
  }
  const mine = ratings[humanColor]; // humanColor is 'w' | 'b'
  if (!mine) return;
  const sign = mine.delta >= 0 ? '+' : '';
  const which = ratings.variant && ratings.variant !== 'standard' ? `${variantLabel(ratings.variant)} rating` : 'Rating';
  pvpNotice(`${which}: ${mine.before} → ${mine.after} (${sign}${mine.delta})`, 'info');
  if (ratings.variant && ratings.variant !== 'standard') return;
  const rEl = document.getElementById('ubRating');
  if (rEl) rEl.textContent = '(' + mine.after + ')';
  if (window.currentUser) window.currentUser.rating = mine.after;
}

// Offer a Stockfish review of the game that just ended. The replay viewer owns
// the analysis; this is only the way in. Not shown to spectators, who can't
// fetch the game record.
function hideReviewLink() {
  const wrap = document.getElementById('reviewLinkWrap');
  if (wrap) wrap.style.display = 'none';
  hideStar();
}

// The finished game's star (starButton.js), for finding it again under
// "Starred only" on the Games tab. Asks the server whether it is starred
// already: a game rejoined or watched after it ended may be.
let starFor = null;   // the game the star line is showing, or is being fetched for
async function showStar(id) {
  if (!id || starFor === id) return;
  starFor = id;
  let starred = false;
  try {
    const res = await fetch('/api/games/' + id + '/star', { credentials: 'same-origin' });
    if (res.ok) starred = !!(await res.json()).starred;
  } catch (e) { /* shown unstarred; a click still sets it */ }
  if (starFor !== id) return;   // a new game began meanwhile
  const msg = document.getElementById('starMsg');
  msg.textContent = '';
  StarButton.attach(document.getElementById('starBtn'), id, starred, {
    label: true,
    onError: (e) => { msg.textContent = e; },
    onChange: () => { msg.textContent = ''; },
  });
  document.getElementById('starLine').hidden = false;
}
function hideStar() {
  starFor = null;
  document.getElementById('starLine').hidden = true;
}

function showReviewLink(id) {
  const wrap = document.getElementById('reviewLinkWrap');
  const link = document.getElementById('reviewLink');
  if (!wrap || !link || !id) return;
  // The engine can't review a game whose rules it doesn't know, so don't dangle a
  // link that the replay viewer will only refuse.
  // The game's variant, not the engine's: infinite chess's engine has none.
  if (!isReviewable(gameVariant)) return;
  // authGuard resolved window.currentUser long before any game could end, so
  // membership is already known here — no extra request.
  const member = !!(window.currentUser && window.currentUser.member_since);
  if (member) {
    link.textContent = '🔍 Review this game';
    link.href = '/replay.html?id=' + id + '&review=1';
  } else {
    link.textContent = '🔒 Review this game with Stockfish — members only';
    link.href = '/membership.html';
  }
  wrap.style.display = '';
}

// Is the king a flag here (Capture the Flag, Hidden Fortress)? Asked of the
// game, not the engine, which may still be the previous game's while a page
// sets up.
function flagGame() {
  return gameVariant === 'captureflag' || gameVariant === 'fortress';
}

// ---- the result card (resultCard.js) ----
// What the card says at the end of a game, from this page's side: the
// headline and how it ended, both players (with their ratings in a rated
// game), and what to do next. `info` is the PvP game:over ({ result,
// termination, ratings, match }); against LorFish it is built from the board.
// Bughouse reads as the match: your team's result, decided on either board.
function showResultCard(info) {
  if (typeof ResultCard === 'undefined' || !info || !info.result) return;
  const gameId = pvpMode ? (lastPvpState && lastPvpState.gameId) : gameStore.currentId();
  const match = info.match && info.match.result ? info.match : null;
  let outcome = 'over', headline;
  if (info.result === '*') headline = 'Game aborted';
  else if (match) {
    const team = !spectating && lastPvpState && lastPvpState.match ? lastPvpState.match.team : null;
    if (match.result === 'draw') { outcome = 'draw'; headline = 'Match drawn'; }
    else if (!team) headline = `Team ${match.result} won the match`;
    else { outcome = match.result === team ? 'win' : 'loss'; headline = outcome === 'win' ? 'Your team won!' : 'Your team lost'; }
  } else if (info.result === '1/2-1/2') { outcome = 'draw'; headline = 'Draw'; }
  else {
    const whiteWon = info.result === '1-0';
    if (spectating) headline = whiteWon ? 'White won' : 'Black won';
    else { outcome = whiteWon === (humanColor === W) ? 'win' : 'loss'; headline = outcome === 'win' ? 'You won!' : 'You lost'; }
  }
  const rating = (c) => (info.ratings && info.ratings[c] ? info.ratings[c] : {});
  const players = [
    { label: 'White', name: whiteName, ...rating('w') },
    { label: 'Black', name: blackName, ...rating('b') },
  ];
  ResultCard.show({
    outcome,
    headline,
    how: ResultCard.howText(match ? match.termination : info.termination, gameVariant),
    players,
    buttons: resultButtons(gameId, !!match),
  });
}

// The card's buttons. Against LorFish: a new game with the same settings,
// the review and the replay. Between two people: a rematch (the same offer
// as the Rematch button), a new game in the lobby with the same time control
// and variant, the review and the replay. Bughouse: play again with the same
// four (teamAgain), or a new table in the lobby. Watching: the replay.
function resultButtons(gameId, team) {
  const out = [];
  const replay = gameId ? { label: 'Replay', href: '/replay.html?id=' + gameId } : null;
  const member = !!(window.currentUser && window.currentUser.member_since);
  const review = gameId && isReviewable(gameVariant)
    ? { label: member ? '🔍 Review' : '🔒 Review', href: member ? '/replay.html?id=' + gameId + '&review=1' : '/membership.html' }
    : null;
  const lobby = () => {
    const q = new URLSearchParams({ variant: gameVariant });
    if (lastPvpState && lastPvpState.initialMs != null) q.set('tc', `${lastPvpState.initialMs / 60000}+${lastPvpState.incrementMs / 1000}`);
    return '/lobby.html?' + q;
  };
  if (spectating) return replay ? [replay] : [];
  if (!pvpMode) {
    out.push({ label: 'New game', primary: true, onClick: () => { ResultCard.hide(); startNewGame(); } });
  } else if (team) {
    out.push({ label: 'Play again', primary: true, id: 'resultAgainBtn', onClick: (btn) => teamAgain('again:request', btn) });
    out.push({ label: 'No thanks', id: 'resultNoBtn', onClick: (btn) => teamAgain('again:decline', btn) });
    out.push({ label: 'New game', href: lobby() });
  } else {
    const rematchBtn = document.getElementById('rematchBtn');
    if (rematchBtn) out.push({ label: 'Rematch', primary: true, onClick: (btn) => { btn.disabled = true; rematchBtn.click(); ResultCard.setNote('Rematch offered…'); } });
    out.push({ label: 'New game', href: lobby() });
  }
  if (review) out.push(review);
  if (replay) out.push(replay);
  return out;
}

// A team game's "Play again" (again.js on the server): ask, or say no. Set
// by initPvp with its socket; the answers arrive as again:status and
// again:off, which say on the card who is in and what happened.
let teamAgain = () => {};
function againNote(info) {
  if (!info || typeof ResultCard === 'undefined') return;
  if (info.reason !== undefined) {
    ResultCard.setNote(info.reason + (info.table ? ' Your table is open in the lobby, with the seats of those who said yes.' : ''));
    for (const id of ['resultAgainBtn', 'resultNoBtn']) {
      const b = document.getElementById(id);
      if (b) b.disabled = true;
    }
    return;
  }
  ResultCard.setNote(`Playing again: ${info.accepted.join(', ')}` + (info.waiting.length ? ` · waiting for ${info.waiting.join(', ')}` : ''));
}

// ---- entry point ----
// ?id=<gameId> is either a live PvP game or an unfinished AI game to resume;
// the server tells us which. No id means start a fresh AI game.
async function openGame(gameId) {
  let game;
  try {
    const res = await fetch('/api/games/' + gameId, { credentials: 'same-origin' });
    if (res.status === 401) { location.replace('/login.html'); return; }
    if (!res.ok) {
      statusEl.textContent = res.status === 403
        ? "That isn't your game." : 'Game not found.';
      statusEl.className = 'check-text';
      return;
    }
    game = await res.json();
  } catch (e) {
    statusEl.textContent = 'Could not load that game.';
    statusEl.className = 'check-text';
    return;
  }

  // Four-player chess has a page of its own: four seats round a cross board.
  if (isFourPlayer(game.variant)) { location.replace('/four.html?id=' + gameId); return; }
  if (game.mode === 'pvp') { initPvp(gameId); return; }
  // A finished AI game isn't playable — send them to the replay viewer.
  if (game.status !== 'active') { location.replace('/replay.html?id=' + gameId); return; }
  resumeAiGame(game);
}

// ?watch=<gameId> spectates a live PvP game (no ownership check needed: the
// socket handler decides). ?id=<gameId> plays; no id starts a fresh AI game.
const _params = new URLSearchParams(location.search);
const _gameId = parseInt(_params.get('id'), 10);
const _watchId = parseInt(_params.get('watch'), 10);
if (Number.isInteger(_watchId)) initSpectate(_watchId);
else if (Number.isInteger(_gameId)) openGame(_gameId);
else initAi(_params);
