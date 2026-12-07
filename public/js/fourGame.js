'use strict';

// The game page for four-player chess on the cross board (fourPlayer.js,
// fourBoardView.js): Teams, Red and Yellow against Blue and Green, or
// free-for-all, everyone for themselves. A page of its own rather than a
// mode of ui.js, whose every part — two names, two clocks, PGN, material,
// undo, AI games, draws and rematches — is for two players. game.html sends a
// four-player game here.
//
// Free-for-all adds: each player's points on their plate; a player who is
// out (player:out, or a mate inside a move) greyed, their army grey on the
// board, and on their own page watching from then on; a Claim the win button
// when the engine allows it (four:claim); the move list a line a move, each
// with its player, since turns skip whoever is out; and the result as
// placings by points.
//
// The server decides everything, as for any PvP game (src/game/socket.js): a
// move is sent with move:make and drawn only when move:made comes back, for
// the mover as for everyone. The page keeps its own engine, replayed from the
// game's moves, to know whose turn it is, where a piece may go, and who is in
// check. Each player sees the board from their own side; a spectator from
// Red's. The four plates sit in the board's empty corners, each by its
// player's king, with the name and the clock.
//
// One premove may be queued while anyone else is on move, as on the game
// page: a piece picked up off your turn offers every square it could reach on
// an empty board (FourPlayer.reachOf), and the move waits through the other
// three's turns, to be played the moment yours comes if it is legal then,
// and dropped if not. A promotion takes a queen. Any click cancels it.
//
//   four.html?id=<game>     play (a seat in the game)
//   four.html?watch=<game>  watch

const COLORS = FourPlayer.COLORS;
const NAMES = FourPlayer.NAMES;
const TEAM_NAMES = ['Red & Yellow', 'Blue & Green'];
const params = new URLSearchParams(location.search);
const watchId = parseInt(params.get('watch'), 10);
const spectating = Number.isInteger(watchId);
const gameId = spectating ? watchId : parseInt(params.get('id'), 10);

let game = new FourPlayer();
let ffa = false;             // a free-for-all game (variant 'fourplayer_ffa')
let me = null;               // my colour; null when watching
let seats = null;            // { r: { id, name, member }, ... } from the server
let sans = [];
let result = null;           // { result, termination } once the game is over
let clocks = null;           // the last snapshot, { r: ms, ... }
let clockBase = 0;           // when it was taken
let running = false;
let selected = null;
let targets = [];            // the selected piece's legal moves, or its premove squares
let premove = null;          // { from, to } queued for my next turn, or null
let premoveSelecting = false; // picking a premove: targets are reach, not legal moves
let lastMove = null;
let anim = null;
let socket = null;

const boardEl = document.getElementById('board');
const statusEl = document.getElementById('status');
const turnEl = document.getElementById('turn');
const promoEl = document.getElementById('promo');
const reducedMotion = window.matchMedia && window.matchMedia('(prefers-reduced-motion: reduce)').matches;

const view = FourBoardView.create(boardEl, {
  pieceSrc: (p) => Theme.pieceSrc(p.c, p.t),
  onSquareClick,
  // Right-button drags draw arrows (boardArrows.js); no browser menu. A
  // right-click also drops the selection and any queued premove.
  onContextMenu: (e) => {
    e.preventDefault();
    if (selected === null && !premove) return;
    premove = null;
    clearSelection();
    render();
  },
  canDrag: canPick,
  onPick: select,
  onDrop: (from, to) => {
    if (to == null || to === from) return render();
    attempt(from, to);
  },
});
window.addEventListener('theme:changed', () => render());

// ---- moving ----

// Still playing: a seat, a game going on, and (in free-for-all) not out.
function playing() {
  return !!me && !result && !game.isGameOver() && !game.out[me];
}

function myTurn() {
  return playing() && game.turn === me;
}

// Someone else is on move in a game still going: what I pick up is a premove.
function canPremove() {
  return playing() && game.turn !== me;
}

function canPick(sq) {
  const p = game.squares[sq];
  return (myTurn() || canPremove()) && !promoEl.classList.contains('show') && !!p && p.c === me;
}

function select(sq) {
  selected = sq;
  premoveSelecting = !myTurn();
  targets = premoveSelecting
    ? game.reachOf(sq).map((to) => ({ from: sq, to }))
    : game.legalMoves().filter((m) => m.from === sq);
  render();
}

function clearSelection() {
  selected = null;
  targets = [];
  premoveSelecting = false;
}

function onSquareClick(sq) {
  // A click anywhere withdraws a queued premove; picking up a piece may then
  // start a new one.
  const cancelled = premove !== null;
  premove = null;
  if (selected !== null && selected !== sq && targets.some((m) => m.to === sq)) return attempt(selected, sq);
  if (canPick(sq) && sq !== selected) return select(sq);
  if (selected !== null || cancelled) {
    clearSelection();
    render();
  }
}

// A move to `to`: queued as a premove off my turn; otherwise straight to the
// server, or through the promotion dialog when the pawn reaches its 11th rank.
function attempt(from, to) {
  if (premoveSelecting) {
    const ok = targets.some((m) => m.to === to);
    clearSelection();
    if (ok) premove = { from, to };
    return render();
  }
  const moves = game.legalMoves().filter((m) => m.from === from && m.to === to);
  clearSelection();
  if (!moves.length) return render();
  if (moves.length > 1) return askPromotion(moves);
  send(moves[0]);
}

function send(m, opts) {
  render();
  const queued = !!(opts && opts.premove);
  socket.emit('move:make', { gameId, from: m.from, to: m.to, promo: m.promo || null, premove: queued }, (resp) => {
    if (!resp || !resp.ok) notice((resp && resp.error) || 'Move refused.');
  });
}

function askPromotion(moves) {
  const opts = document.getElementById('promoOptions');
  opts.innerHTML = '';
  for (const t of FourPlayer.PROMOTIONS) {
    const m = moves.find((x) => x.promo === t);
    const b = document.createElement('div');
    b.className = 'opt';
    const img = document.createElement('img');
    img.src = Theme.pieceSrc('w', t);
    img.className = 'four-' + me;
    img.alt = t;
    b.appendChild(img);
    b.addEventListener('click', () => {
      promoEl.classList.remove('show');
      send(m);
    });
    opts.appendChild(b);
  }
  promoEl.classList.add('show');
  render();
}

// A move the server made: played on our engine, animated, sounded.
function applyServerMove(m) {
  if (m.ply <= game.history.length) return;               // already have it
  if (m.ply > game.history.length + 1) return rejoin();   // missed one
  const move = game.findMove(m.from, m.to, m.promo);
  if (!move) return rejoin();
  game.makeMove(move);
  const entry = game.history[game.history.length - 1];
  lastMove = move;
  sans.push(m.san);
  anim = reducedMotion ? null : {
    start: performance.now(),
    pieces: [{ from: move.from, to: move.to }].concat(move.castle ? [{ from: move.castle.rookFrom, to: move.castle.rookTo }] : []),
    captured: entry.captured ? { sq: entry.capturedAt, piece: entry.captured } : null,
  };
  moveSound(entry);
  afterChange();
}

// Free-for-all: a player left the game (resigned, out of time, forfeited,
// claimed the win), recorded like a move: played on our engine too.
function applyPlayerOut(info) {
  if (info.ply <= game.history.length) return;
  if (info.ply > game.history.length + 1 || !game.playText(info.uci)) return rejoin();
  sans.push(info.san);
  notice(info.san + '.', 'info', 4000);
  afterChange();
}

// After a move or a player out: a selection that no longer makes sense goes;
// my turn now, a selection made for a premove is stale, and the queued
// premove is played or dropped; out, there is nothing left to queue.
function afterChange() {
  if (selected !== null && !canPick(selected)) clearSelection();
  if (game.turn === me && premoveSelecting) clearSelection();
  if (!playing()) premove = null;
  const queued = myTurn() ? premove : null;
  if (queued) premove = null;
  render();
  if (queued) playPremove(queued);
}

// The queued premove, if it is legal now: as it was picked, or as a queen if
// it is a promotion.
function playPremove(pm) {
  if (!myTurn()) return;
  const moves = game.legalMoves().filter((m) => m.from === pm.from && m.to === pm.to);
  const move = moves.find((m) => !m.promo) || moves.find((m) => m.promo === 'q');
  if (move) send(move, { premove: true });
}

// ---- drawing ----

// The four colours from the bottom, clockwise, and the corner each plate takes.
function around() {
  const bottom = me || 'r';
  const order = [bottom];
  for (let i = 0; i < 3; i++) order.push(FourPlayer.nextColor(order[i]));
  return [[order[0], 'br'], [order[1], 'bl'], [order[2], 'tl'], [order[3], 'tr']];
}

function checked() {
  return COLORS.filter((c) => game.kingOf(c) !== -1 && game.inCheck(c));
}

function render() {
  const kind = (m) => (premoveSelecting ? 'premove' : m.capture ? 'capture' : 'move');
  const hints = new Map(targets.map((m) => [m.to, kind(m)]));
  const still = view.render({
    pieces: game.squares,
    bottom: me || 'r',
    lastMove,
    premove,
    selected,
    check: new Set(checked().map((c) => game.kingOf(c))),
    hints,
    animation: anim,
    dead: new Set(COLORS.filter((c) => game.out[c])),
  });
  if (!still) anim = null;
  renderPlates();
  renderStatus();
  renderMoves();
}

const teamOf = (c) => TEAM_NAMES[FourPlayer.teamOf(c)];

function renderPlates() {
  for (const [c, corner] of around()) {
    const plate = document.getElementById('plate-' + corner);
    plate.innerHTML = '';
    plate.dataset.color = c;
    plate.style.setProperty('--seat', FourBoardView.COLOURS[c]);
    const who = document.createElement('div');
    who.className = 'four-who';
    const dot = document.createElement('span');
    dot.className = 'four-dot';
    dot.title = NAMES[c];
    who.appendChild(dot);
    const s = seats && seats[c];
    // LorFish has no profile to link to.
    if (s && s.bot) who.appendChild(document.createTextNode(s.name));
    else if (s) {
      who.appendChild(playerLink(s.id, s.name, { newTab: true }));
      if (s.member) who.appendChild(memberBadge());
      if (s.flair) who.appendChild(flairBadge(s.flair));
    }
    if (c === me) who.appendChild(document.createTextNode(' (you)'));
    else if (!ffa && me && c === FourPlayer.partnerOf(me)) who.appendChild(document.createTextNode(' (partner)'));
    plate.appendChild(who);
    // Free-for-all: the points, and how a player who is out went.
    plate.classList.toggle('out', ffa && !!game.out[c]);
    if (ffa) {
      const score = document.createElement('div');
      score.className = 'four-points';
      score.dataset.points = c;
      score.textContent = pointsText(game.points[c]) + (game.out[c] ? ' · ' + OUT_WORDS[game.out[c].how || 'out'] : '');
      plate.appendChild(score);
    }
    const clock = document.createElement('div');
    clock.className = 'clock';
    clock.dataset.clock = c;
    plate.appendChild(clock);
  }
  renderClocks();
}

const pointsText = (n) => n + (n === 1 ? ' pt' : ' pts');
// How a free-for-all player went out, on their plate.
const OUT_WORDS = {
  checkmate: 'checkmated', stalemate: 'stalemated', 'king captured': 'king taken', resign: 'resigned',
  timeout: 'out of time', disconnect: 'left', claim: 'claimed the win', out: 'out',
};

function fmtClock(ms) {
  ms = Math.max(0, ms);
  if (ms < 10000) return (ms / 1000).toFixed(1);
  const sec = Math.ceil(ms / 1000);
  return Math.floor(sec / 60) + ':' + String(sec % 60).padStart(2, '0');
}

function setClocks(snap, run) {
  if (!snap) return;
  clocks = Object.assign({}, snap);
  clockBase = Date.now();
  running = !!run;
  renderClocks();
}

function renderClocks() {
  if (!clocks) return;
  const live = running && !result;
  for (const el of document.querySelectorAll('.four-plate .clock')) {
    const c = el.dataset.clock;
    const active = live && game.turn === c;
    const ms = clocks[c] - (active ? Date.now() - clockBase : 0);
    el.textContent = fmtClock(ms);
    el.classList.toggle('active', active);
    el.classList.toggle('low', ms <= 10000);
    el.parentElement.classList.toggle('to-move', !result && game.turn === c);
  }
}
setInterval(renderClocks, 200);

const list = (cs) => cs.map((c) => NAMES[c]).join(' and ');

// How a free-for-all game ended: by its last player out, a claim or a draw.
const FFA_ENDINGS = {
  checkmate: 'the last player checkmated', stalemate: 'the last player stalemated',
  'king captured': 'the last king taken', resign: 'the last player resigned',
  timeout: 'the last player out of time', disconnect: 'the last player left',
  threefold: 'threefold repetition', 'fifty-move': 'the fifty-move rule', insufficient: 'bare kings',
};

// "Game over — the last player resigned: 1st Red 41 · 2nd Blue 20 · 3rd
// Yellow 10 · 3rd Green 10 · you finish 2nd". The points are the engine's,
// replayed like everything else.
function ffaOutcome() {
  if (result.result === '*') return 'Game over: aborted';
  const places = game.standings().sort((a, b) => a.place - b.place);
  const claimer = COLORS.find((c) => game.out[c] && game.out[c].how === 'claim');
  const how = result.termination === 'claim' && claimer ? `${NAMES[claimer]} claimed the win`
    : FFA_ENDINGS[result.termination] || result.termination;
  let text = `Game over${how ? ' — ' + how : ''}: ` +
    places.map((s) => `${FourPlayer.placeText(s.place)} ${NAMES[s.color]} ${s.points}`).join(' · ');
  const mine = me && places.find((s) => s.color === me);
  if (mine) text += ` · you finish ${FourPlayer.placeText(mine.place)}`;
  return text;
}

// The finished game's star (starButton.js), shown once: asks the server
// whether it is starred already, as a game watched after it ended may be.
let starShown = false;
async function showStar() {
  if (starShown) return;
  starShown = true;
  let starred = false;
  try {
    const res = await fetch('/api/games/' + gameId + '/star', { credentials: 'same-origin' });
    if (res.ok) starred = !!(await res.json()).starred;
  } catch (e) { /* shown unstarred; a click still sets it */ }
  const msg = document.getElementById('starMsg');
  StarButton.attach(document.getElementById('starBtn'), gameId, starred, {
    label: true,
    onError: (e) => { msg.textContent = e; },
    onChange: () => { msg.textContent = ''; },
  });
  document.getElementById('starLine').hidden = false;
}

function renderStatus() {
  document.getElementById('controls').style.display = playing() ? '' : 'none';
  document.getElementById('claimBtn').style.display = ffa && playing() && game.canClaimWin(me) ? '' : 'none';
  // Once it is over, the game can be stepped through on its replay page.
  document.getElementById('replayLine').style.display = result && result.result !== '*' ? '' : 'none';
  document.getElementById('replayLink').href = '/fourReplay.html?id=' + gameId;
  if (result) showStar();
  if (result && ffa) {
    turnEl.textContent = '';
    statusEl.textContent = ffaOutcome();
    statusEl.className = 'game-over';
    return;
  }
  if (result) {
    turnEl.textContent = '';
    const winners = result.result === '1-0' ? 0 : result.result === '0-1' ? 1 : null;
    let s = winners === null ? 'Game over: no result' : `Game over: ${TEAM_NAMES[winners]} win`;
    // The board says who was mated; a resignation or a flag is the team's.
    const how = game.isCheckmate() ? `${NAMES[game.turn]} is checkmated` : result.termination;
    if (how) s += ` — ${how}`;
    if (me && winners !== null) s += FourPlayer.teamOf(me) === winners ? ' · your team wins' : ' · your team loses';
    statusEl.textContent = s;
    statusEl.className = 'game-over';
    return;
  }
  const t = game.turn;
  let line = `Turn: ${NAMES[t]}`;
  if (me && ffa && game.out[me]) line += ` — you are out (${OUT_WORDS[game.out[me].how || 'out']}), watching`;
  else if (me) line += t === me ? ' — your move' : !ffa && t === FourPlayer.partnerOf(me) ? ' — your partner' : ' — waiting…';
  if (!running && !game.history.length) line = 'Waiting for all four players…';
  if (premove) line += ` · premove ${FourPlayer.nameOf(premove.from)}${FourPlayer.nameOf(premove.to)}`;
  turnEl.textContent = line;
  const inCheck = checked();
  statusEl.textContent = !inCheck.length ? ''
    : me && inCheck.includes(me) ? (inCheck.length > 1 ? `Check! (${list(inCheck)})` : 'Check!')
      : `Check: ${list(inCheck)}`;
  statusEl.className = inCheck.length ? 'check-text' : '';
}

// One line a round, Red's move first, as chess.com writes them. In
// free-for-all, where turns skip whoever is out, one line a move, its player
// named (a player leaving names itself: "Blue resigned").
function renderMoves() {
  const el = document.getElementById('history');
  el.innerHTML = '';
  if (ffa) {
    sans.forEach((san, i) => {
      const h = game.history[i];
      const line = document.createElement('div');
      line.textContent = h && h.move ? `${i + 1}. ${NAMES[h.turn]}: ${san}` : `${i + 1}. ${san}`;
      el.appendChild(line);
    });
    el.scrollTop = el.scrollHeight;
    return;
  }
  for (let i = 0; i < sans.length; i += 4) {
    const line = document.createElement('div');
    line.textContent = `${i / 4 + 1}. ${sans.slice(i, i + 4).join('  ')}`;
    el.appendChild(line);
  }
  el.scrollTop = el.scrollHeight;
}

// ---- sounds ----

const sounds = {};
for (const k of ['Move', 'Capture', 'Check', 'Checkmate', 'Victory', 'Defeat', 'Draw']) {
  sounds[k] = new Audio('/assets/' + k + '.mp3');
  sounds[k].volume = 0.6;
}
function play(a) {
  a.currentTime = 0;
  a.play().catch(() => {});
}
function moveSound(entry) {
  if (game.isCheckmate()) return play(sounds.Checkmate);
  if (checked().length) return play(sounds.Check);
  play(entry.captured ? sounds.Capture : sounds.Move);
}
// The result card (resultCard.js) at the end: your team's result, or in
// free-for-all your place, each seat with its player (and points), and what
// next: play again with the same four (again.js on the server), say no, a new
// table in the lobby, or the replay. Watching: the replay only.
function showResultCard(info) {
  if (typeof ResultCard === 'undefined' || !info) return;
  let outcome = 'over', headline;
  const players = COLORS.map((c) => ({ label: NAMES[c], name: (seats && seats[c] && seats[c].name) || '?' }));
  if (info.result === '*') headline = 'Game aborted';
  else if (ffa) {
    const places = game.standings();
    const mine = me && places.find((x) => x.color === me);
    const first = places.filter((x) => x.place === 1).map((x) => NAMES[x.color]);
    if (mine) {
      outcome = mine.place === 1 ? 'win' : 'loss';
      headline = mine.place === 1 ? (first.length > 1 ? 'You shared first!' : 'You won!') : `You finished ${FourPlayer.placeText(mine.place)}`;
    } else headline = `${first.join(' and ')} won`;
    for (const p of players) {
      const st = places.find((x) => NAMES[x.color] === p.label);
      if (st) p.name += ` · ${FourPlayer.placeText(st.place)}, ${pointsText(st.points)}`;
    }
  } else {
    const winners = info.result === '1-0' ? 0 : info.result === '0-1' ? 1 : null;
    if (winners === null) { outcome = 'draw'; headline = 'Draw'; }
    else if (me) {
      outcome = FourPlayer.teamOf(me) === winners ? 'win' : 'loss';
      headline = outcome === 'win' ? 'Your team won!' : 'Your team lost';
    } else headline = `${TEAM_NAMES[winners]} won`;
  }
  const buttons = [];
  if (me) {
    buttons.push({ label: 'Play again', primary: true, id: 'resultAgainBtn', onClick: (btn) => teamAgain('again:request', btn) });
    buttons.push({ label: 'No thanks', id: 'resultNoBtn', onClick: (btn) => teamAgain('again:decline', btn) });
    buttons.push({ label: 'New game', href: '/lobby.html?' + new URLSearchParams({ variant: ffa ? 'fourplayer_ffa' : 'fourplayer' }) });
  }
  if (info.result !== '*') buttons.push({ label: 'Replay', href: '/fourReplay.html?id=' + gameId });
  ResultCard.show({ outcome, headline, how: ResultCard.howText(info.termination), players, buttons });
}

// "Play again": ask, or say no; the answers come as again:status and again:off.
function teamAgain(event, btn) {
  socket.emit(event, { gameId }, (resp) => {
    if (!resp || !resp.ok) return ResultCard.setNote((resp && resp.error) || 'Could not ask.');
    btn.disabled = true;
    if (event === 'again:request') ResultCard.setNote('Waiting for the others…');
  });
}
function againNote(info) {
  if (!info) return;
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

function outcomeSound(res) {
  if (ffa) {
    const mine = me && game.standings().find((s) => s.color === me);
    if (!mine) return play(sounds.Draw);
    return setTimeout(() => play(mine.place === 1 ? sounds.Victory : sounds.Defeat), 400);
  }
  const winners = res === '1-0' ? 0 : res === '0-1' ? 1 : null;
  if (!me || winners === null) return play(sounds.Draw);
  setTimeout(() => play(FourPlayer.teamOf(me) === winners ? sounds.Victory : sounds.Defeat), 400);
}

// ---- notices, spectators, chat ----

let noticeTimer = null;
function notice(text, kind, ttlMs) {
  const el = document.getElementById('pvpNotice');
  el.textContent = text || '';
  el.className = kind === 'info' ? 'pvp-info' : 'check-text';
  clearTimeout(noticeTimer);
  if (ttlMs) noticeTimer = setTimeout(() => { el.textContent = ''; }, ttlMs);
}

function showSpectators(info) {
  const el = document.getElementById('watchInfo');
  const n = (info && info.count) || 0;
  el.textContent = n ? '👁 ' + n + (n === 1 ? ' spectator' : ' spectators') : '';
  el.style.display = n ? '' : 'none';
}

// As on the game page: players and spectators have separate conversations,
// kept apart by the server; this only labels which one you are in. A
// player's line is coloured by their team ('w' Red and Yellow, 'b' Blue and
// Green, as the server stores it).
function chatLine(m) {
  const line = document.createElement('div');
  line.className = 'chat-msg chat-' + (m.role || 's');
  const who = document.createElement('span');
  who.className = 'chat-who';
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
function setChatHistory(msgs) {
  const log = document.getElementById('chatLog');
  log.innerHTML = '';
  for (const m of msgs || []) log.appendChild(chatLine(m));
  log.scrollTop = log.scrollHeight;
}
function appendChat(m) {
  const log = document.getElementById('chatLog');
  const atBottom = log.scrollHeight - log.scrollTop - log.clientHeight < 24;
  log.appendChild(chatLine(m));
  if (atBottom) log.scrollTop = log.scrollHeight;
  const mine = window.currentUser && m.userId === window.currentUser.id;
  if (!mine && typeof ChatToast !== 'undefined') ChatToast.show(m);
}
function initChat() {
  document.getElementById('chatTitle').textContent = spectating ? 'Spectator chat' : 'Chat';
  document.getElementById('chatAudience').textContent = spectating
    ? 'Other spectators only — the players cannot see this.'
    : 'All four players — spectators cannot see this.';
  const form = document.getElementById('chatForm');
  const input = document.getElementById('chatInput');
  const errEl = document.getElementById('chatError');
  form.addEventListener('submit', (e) => {
    e.preventDefault();
    const text = input.value.trim();
    if (!text) return;
    input.value = '';
    socket.emit('chat:send', { gameId, text }, (resp) => {
      if (resp && resp.ok) return;
      errEl.textContent = (resp && resp.error) || 'Message not sent.';
      setTimeout(() => { errEl.textContent = ''; }, 3000);
      if (!input.value) input.value = text;
    });
  });
  socket.on('chat:message', appendChat);
}

// ---- the game, from the server ----

function applyState(state) {
  me = spectating ? null : state.yourColor;
  seats = state.seats;
  ffa = isFreeForAll(state.variant);
  // Replayed from the moves (and free-for-all's players leaving), so the
  // engine has the repetition counts a FEN can't carry; the FEN only if the
  // record won't replay.
  game = new FourPlayer(ffa ? 'ffa' : 'teams');
  if (state.startFen) game.loadFen(state.startFen);
  lastMove = null;
  for (const text of state.moves) {
    if (!game.playText(text)) {
      game.loadFen(state.fen);
      lastMove = null;
      break;
    }
    const h = game.history[game.history.length - 1];
    if (h.move) lastMove = h.move;
  }
  sans = state.sans.slice();
  result = state.status !== 'active' ? { result: state.result || '*', termination: state.termination || null } : null;
  anim = null;
  clearSelection();
  premove = null;
  promoEl.classList.remove('show');
  document.getElementById('tcLine').textContent = `${state.timeControl} · casual · ${variantLabel(state.variant)}`;
  document.getElementById('gameTitle').textContent = variantLabel(state.variant);
  document.title = variantLabel(state.variant) + ' · LorChess';
  document.getElementById('teams').textContent = ffa
    ? (me ? `You play ${NAMES[me]}. ` : '') + 'Everyone for themselves: the most points wins.'
    : me ? `You play ${NAMES[me]}, with ${NAMES[FourPlayer.partnerOf(me)]}: ${teamOf(me)}.`
      : 'Red & Yellow against Blue & Green.';
  document.getElementById('rulesNote').textContent = ffa
    ? 'Everyone plays for themselves: any piece but your own may be taken. Points for captures, checks of two or three kings and mates; a player out is greyed.'
    : "Red and Yellow play Blue and Green; a partner's pieces can't be taken.";
  document.getElementById('rulesLink').href = '/rules.html#' + state.variant;
  document.querySelector('.four-wrap').classList.toggle('ffa', ffa);
  document.getElementById('resignBtn').disabled = false;
  setChatHistory(state.chat);
  showSpectators({ count: state.spectators });
  setClocks(state.clocks, state.running);
  render();
}

function rejoin() {
  if (!socket) return;
  socket.emit(spectating ? 'game:watch' : 'game:join', { gameId }, (resp) => {
    if (!resp || !resp.ok) {
      // A player who opened the watch link gets sent to their seat.
      if (resp && resp.player) { location.replace('/four.html?id=' + gameId); return; }
      statusEl.textContent = (resp && resp.error) || 'Cannot open this game.';
      statusEl.className = 'check-text';
      return;
    }
    applyState(resp.state);
    if (spectating) notice('You are watching this game.', 'info');
  });
}

function start() {
  if (!Number.isInteger(gameId)) {
    statusEl.textContent = 'No game given.';
    return;
  }
  statusEl.textContent = 'Connecting…';
  socket = connectSocket({
    onError: (err) => notice('Connection error: ' + err.message),
    onDisconnect: () => { if (!result) notice('Disconnected — reconnecting…'); },
  });
  // (Re)join on every (re)connect: the reply carries the whole game.
  socket.on('connect', () => {
    notice('');
    rejoin();
  });
  socket.on('clock:started', (info) => {
    setClocks(info.clocks, true);
    render();   // the turn line stops waiting for players
  });
  socket.on('move:made', (m) => {
    applyServerMove(m);
    setClocks(m.clocks, true);
  });
  socket.on('player:out', (info) => {
    applyPlayerOut(info);
    setClocks(info.clocks, true);
  });
  socket.on('game:over', (info) => {
    result = { result: info.result, termination: info.termination };
    promoEl.classList.remove('show');
    clearSelection();
    premove = null;
    if (info.clocks) setClocks(info.clocks, false);
    outcomeSound(info.result);
    render();
    showResultCard(info);
  });
  socket.on('again:status', againNote);
  socket.on('again:off', againNote);
  const seatName = (c) => (!ffa && me && c === FourPlayer.partnerOf(me) ? 'Your partner' : NAMES[c] || 'A player');
  socket.on('opponent:disconnected', (info) => {
    const secs = Math.round((info.graceMs || 0) / 1000);
    notice(`${seatName(info.color)} disconnected — ${secs}s to reconnect…`);
  });
  socket.on('opponent:reconnected', (info) => notice(`${seatName(info && info.color)} reconnected.`, 'info', 3000));
  socket.on('spectators', showSpectators);
  socket.on('lobby:error', (info) => notice((info && info.error) || 'Request refused.'));
  socket.on('achievements:earned', (info) => {
    if (info && typeof AchievementToast !== 'undefined') AchievementToast.show(info.list);
    if (info && typeof ResultCard !== 'undefined') ResultCard.addBadges(info.list);
  });
  // A player on this page who opens another game elsewhere goes there.
  socket.on('game:start', (info) => {
    if (info && info.gameId && info.gameId !== gameId) location.href = '/game.html?id=' + info.gameId;
  });
  document.getElementById('resignBtn').addEventListener('click', () => {
    const ask = ffa ? "Resign? You're out of the game, and keep your points." : 'Resign? Your team loses the game.';
    if (result || !window.confirm(ask)) return;
    socket.emit('game:resign', { gameId });
  });
  document.getElementById('claimBtn').addEventListener('click', () => {
    const other = game.active().find((c) => c !== me);
    if (!game.canClaimWin(me) || !window.confirm(`Claim the win? The game ends now, and ${NAMES[other]} gets 20 points.`)) return;
    socket.emit('four:claim', { gameId }, (resp) => {
      if (!resp || !resp.ok) notice((resp && resp.error) || 'Claim refused.');
    });
  });
  initChat();
}

start();
