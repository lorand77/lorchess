"use strict";

// A move's animation on a board drawn as squares (a div per square, found by
// its data-sq, the piece an <img>): the game page's board view
// (gridBoardView.js) and the replay (replay.js) both play it. The page plans
// it (plan, before the move is made, while the captured piece is still on its
// square) and hands it to play after each redraw, which starts every part at
// the time already gone by, so a redraw in the middle carries on where it was.
//
//   BoardAnimation.plan(chess, move)  -> { start, pieces: [{from, to}],
//       captured: {sq, piece} | null, dropped: sq | undefined,
//       shot: {from, to, by?, damage?} | undefined }
//     (`by`, WWII Chess: the shooter's type, which says how the shot looks)
//   BoardAnimation.play(boardEl, anim, pieceSrc) -> whether it is still running
//     pieceSrc(piece) is the image URL for { t, c }, for the piece shot or taken

window.BoardAnimation = (function () {
  // How long a move takes to slide (or a dropped piece to appear).
  const MOVE_ANIM_MS = 200;
  // A WWII Chess shot, in three parts: the flash at the gun, the flight
  // (longer the further it goes), the hit. About 0.45 s for a shot three or
  // four squares long.
  const SHOT_FLASH_MS = 60;
  const SHOT_HIT_MS = 260;
  const shotFlightMs = (squares) => 90 + 25 * squares;

  // The animation of `move` on a board of chess.js's squares (64, or WWII
  // Chess's 100). Call BEFORE chess.makeMove(move): it reads the captured
  // piece off its square.
  function plan(chess, move) {
    const N = chess.isRifle10 ? 10 : 8;
    const at = (f, r) => r * N + f;
    const fileOf = (sq) => sq % N, rankOf = (sq) => Math.floor(sq / N);
    const capSq = move.enpassant ? at(fileOf(move.to), rankOf(move.from)) : move.to;
    // Rifle Chess: a capture is a shot, the shooter never leaves its square:
    // a line, and the target fading. WWII Chess: the shot as its unit fires
    // it, and one that only damages leaves its target standing.
    if (chess.isRifle && (move.capture || move.enpassant)) {
      const capPiece = move.damage ? null : chess.squares[capSq];
      const shooter = chess.squares[move.from];
      return {
        start: performance.now(),
        pieces: [],
        captured: capPiece ? { sq: capSq, piece: capPiece } : null,
        shot: chess.isRifle10 && shooter
          ? { from: move.from, to: capSq, by: shooter.t, damage: !!move.damage }
          : { from: move.from, to: capSq },
      };
    }
    // A dropped piece comes from no square, so it fades in where it lands.
    if (move.drop) return { start: performance.now(), pieces: [], captured: null, dropped: move.to };
    const pieces = [{ from: move.from, to: move.to }];
    if (move.castle) {
      // The rook comes from wherever it stood (a corner in standard chess,
      // any file on the home rank in Chess960) and lands beside the king.
      const home = rankOf(move.from);
      const rookFrom = move.rookFrom != null ? move.rookFrom : at(move.castle === 'K' ? 7 : 0, home);
      pieces.push({ from: rookFrom, to: at(move.castle === 'K' ? 5 : 3, home) });
    }
    const capPiece = chess.squares[capSq];
    return { start: performance.now(), pieces, captured: capPiece ? { sq: capSq, piece: capPiece } : null };
  }

  // A move is applied to the position at once; the board then shows the
  // piece on its destination and slides it in from where it came (FLIP-style,
  // via the Web Animations API). render() rebuilds the DOM, and is called
  // again almost straight after a move, so each render re-attaches the
  // animation at its current elapsed time, and the slide carries on.
  function play(boardEl, anim, pieceSrc) {
    if (!anim) return false;
    const sqEl = (sq) => boardEl.querySelector(`.square[data-sq="${sq}"]`);
    const elapsed = performance.now() - anim.start;
    if (anim.shot && anim.shot.by) return playWarShot(boardEl, sqEl, anim, elapsed, pieceSrc);
    if (elapsed >= MOVE_ANIM_MS) return false;

    for (const p of anim.pieces) {
      const fromEl = sqEl(p.from);
      const toEl = sqEl(p.to);
      const img = toEl && toEl.querySelector('img.piece');
      if (!fromEl || !img) continue;
      const a = fromEl.getBoundingClientRect();
      const b = toEl.getBoundingClientRect();
      const dx = a.left - b.left;
      const dy = a.top - b.top;
      toEl.classList.add('animating');   // paint above the squares it crosses
      const slide = img.animate(
        [{ transform: `translate(${dx}px, ${dy}px)` }, { transform: 'translate(0, 0)' }],
        { duration: MOVE_ANIM_MS, easing: 'ease-out' }
      );
      slide.currentTime = elapsed;
      slide.finished.then(() => toEl.classList.remove('animating'), () => {});
    }

    if (anim.dropped != null) {
      const toEl = sqEl(anim.dropped);
      const img = toEl && toEl.querySelector('img.piece');
      if (img) {
        const appear = img.animate(
          [{ opacity: 0, transform: 'scale(1.25)' }, { opacity: 1, transform: 'scale(1)' }],
          { duration: MOVE_ANIM_MS, easing: 'ease-out' }
        );
        appear.currentTime = elapsed;
      }
    }

    // Rifle Chess: a shot is a line from the shooter to its target, which
    // fades as the target does; nothing slides.
    if (anim.shot) {
      const fromEl = sqEl(anim.shot.from);
      const toEl = sqEl(anim.shot.to);
      if (fromEl && toEl) {
        const box = boardEl.getBoundingClientRect();
        const a = fromEl.getBoundingClientRect();
        const b = toEl.getBoundingClientRect();
        const x1 = a.left + a.width / 2 - box.left, y1 = a.top + a.height / 2 - box.top;
        const dx = b.left + b.width / 2 - box.left - x1, dy = b.top + b.height / 2 - box.top - y1;
        const line = document.createElement('div');
        line.className = 'shot-line';
        line.style.left = x1 + 'px';
        line.style.top = y1 + 'px';
        line.style.width = Math.hypot(dx, dy) + 'px';
        line.style.transform = `rotate(${Math.atan2(dy, dx)}rad)`;
        boardEl.appendChild(line);
        const fade = line.animate([{ opacity: 1 }, { opacity: 0 }], { duration: MOVE_ANIM_MS, easing: 'ease-in' });
        fade.currentTime = elapsed;
        fade.finished.then(() => line.remove(), () => {});
      }
    }

    // The captured piece stays visible under the arriving piece and fades
    // out, rather than blinking away before the capturer has landed.
    if (anim.captured) {
      const capEl = sqEl(anim.captured.sq);
      if (capEl) {
        const ghost = document.createElement('img');
        ghost.src = pieceSrc(anim.captured.piece);
        ghost.className = 'ghost';
        if (anim.captured.piece.t === 'p') ghost.classList.add('pawn');
        ghost.draggable = false;
        ghost.alt = '';
        capEl.insertBefore(ghost, capEl.firstChild);
        const fade = ghost.animate(
          [{ opacity: 1 }, { opacity: 0 }],
          { duration: MOVE_ANIM_MS, easing: 'ease-in' }
        );
        fade.currentTime = elapsed;
        fade.finished.then(() => ghost.remove(), () => {});
      }
    }
    return true;
  }

  // WWII Chess: a shot drawn as the unit that fired it would fire. Every
  // part is an animation started at `elapsed`, as a slide is, so a render
  // in the middle of it carries on where it was. Returns whether it is
  // still running.
  function playWarShot(boardEl, sqEl, anim, elapsed, pieceSrc) {
    const { from, to, by, damage } = anim.shot;
    const fromEl = sqEl(from), toEl = sqEl(to);
    if (!fromEl || !toEl) return false;
    const box = boardEl.getBoundingClientRect();
    const a = fromEl.getBoundingClientRect(), b = toEl.getBoundingClientRect();
    const sq = a.width;
    const x1 = a.left + a.width / 2 - box.left, y1 = a.top + a.height / 2 - box.top;
    const x2 = b.left + b.width / 2 - box.left, y2 = b.top + b.height / 2 - box.top;
    const len = Math.hypot(x2 - x1, y2 - y1), ux = (x2 - x1) / len, uy = (y2 - y1) / len;
    const angle = Math.atan2(uy, ux);
    const flight = shotFlightMs(Math.round(len / sq));
    const hitAt = SHOT_FLASH_MS + flight;
    const total = hitAt + SHOT_HIT_MS;
    if (elapsed >= total) return false;
    const heavy = by === 'r' || by === 'q';

    // An element of its own on the board, played from `delay` for
    // `duration`, and gone when done.
    const overlay = (cls, frames, delay, duration, easing) => {
      const el = document.createElement('div');
      el.className = 'war-fx ' + cls;
      boardEl.appendChild(el);
      const run = el.animate(frames, { delay, duration, easing: easing || 'linear', fill: 'both' });
      run.currentTime = elapsed;
      run.finished.then(() => el.remove(), () => {});
      return el;
    };
    const at = (x, y, extra) => `translate(${x}px, ${y}px) ${extra || ''}`;

    // The flash at the gun (none for artillery's shell, which just leaves).
    if (by !== 'b') {
      const size = heavy ? 0.7 : 0.4;
      const flash = overlay('war-flash', [
        { opacity: 1, transform: at(x1 + ux * sq * 0.35, y1 + uy * sq * 0.35, 'scale(0.3)') },
        { opacity: 0, transform: at(x1 + ux * sq * 0.35, y1 + uy * sq * 0.35, 'scale(1.2)') },
      ], 0, SHOT_FLASH_MS + 80, 'ease-out');
      flash.style.width = flash.style.height = sq * size + 'px';
      flash.style.margin = `${-sq * size / 2}px 0 0 ${-sq * size / 2}px`;
    }
    // A tank rocks back as it fires.
    if (heavy) {
      const gun = fromEl.querySelector('img.piece');
      if (gun) {
        const kick = gun.animate([
          { transform: 'translate(0, 0)' },
          { transform: `translate(${-ux * sq * 0.09}px, ${-uy * sq * 0.09}px)`, offset: 0.2 },
          { transform: 'translate(0, 0)' },
        ], { duration: 260, easing: 'ease-out' });
        kick.currentTime = elapsed;
      }
    }

    if (by === 'b') {
      // Artillery: a shell lobbed over whatever is between, seen from
      // above: it swells as it climbs towards the eye and shrinks as it
      // falls, bowed a little to one side, while its shadow runs along
      // the ground beneath it.
      let px = -uy, py = ux;
      if (py > 0 || (py === 0 && px > 0)) { px = -px; py = -py; }
      const bow = sq * 0.35;
      const shellFrames = [], shadowFrames = [];
      for (let i = 0; i <= 16; i++) {
        const t = i / 16, h = 4 * t * (1 - t);
        const x = x1 + (x2 - x1) * t, y = y1 + (y2 - y1) * t;
        shellFrames.push({ transform: at(x + px * bow * h, y + py * bow * h, `scale(${1 + 1.2 * h})`), opacity: 1 });
        shadowFrames.push({ transform: at(x, y, `scale(${1 - 0.4 * h})`), opacity: 0.45 });
      }
      shellFrames[0].opacity = shadowFrames[0].opacity = 0;
      const shadow = overlay('war-shadow', shadowFrames, SHOT_FLASH_MS, flight);
      const shell = overlay('war-shell', shellFrames, SHOT_FLASH_MS, flight);
      for (const [el, size] of [[shadow, 0.2], [shell, 0.2]]) {
        el.style.width = el.style.height = sq * size + 'px';
        el.style.margin = `${-sq * size / 2}px 0 0 ${-sq * size / 2}px`;
      }
    } else {
      // A tracer: one round, a thick one from a tank, or a burst of three
      // from a jeep or the HQ.
      const rounds = by === 'n' || by === 'k' ? [0, 0.22, 0.44] : [0];
      const long = sq * (heavy ? 0.7 : 0.45);
      for (const lag of rounds) {
        const tail = (x, y) => at(x - ux * long, y - uy * long, `rotate(${angle}rad)`);
        const tracer = overlay('war-tracer' + (heavy ? ' heavy' : ''), [
          { opacity: 1, transform: tail(x1, y1) },
          { opacity: 1, transform: tail(x2, y2), offset: 0.9 },
          { opacity: 0, transform: tail(x2, y2) },
        ], SHOT_FLASH_MS + flight * lag, flight * (1 - lag * 0.6));
        tracer.style.width = long + 'px';
      }
    }

    // The hit: a burst of fire and a puff of smoke rising off it.
    const blast = sq * (damage ? 0.55 : heavy || by === 'b' ? 1 : 0.8);
    const fire = overlay('war-blast', [
      { opacity: 0, transform: at(x2, y2, 'scale(0.2)') },
      { opacity: 1, transform: at(x2, y2, 'scale(0.8)'), offset: 0.25 },
      { opacity: 0, transform: at(x2, y2, 'scale(1.1)') },
    ], hitAt, SHOT_HIT_MS, 'ease-out');
    fire.style.width = fire.style.height = blast + 'px';
    fire.style.margin = `${-blast / 2}px 0 0 ${-blast / 2}px`;
    const smoke = overlay('war-smoke', [
      { opacity: 0, transform: at(x2, y2, 'scale(0.4)') },
      { opacity: 0.8, transform: at(x2, y2 - sq * 0.1, 'scale(0.8)'), offset: 0.3 },
      { opacity: 0, transform: at(x2, y2 - sq * 0.4, 'scale(1.3)') },
    ], hitAt + 40, SHOT_HIT_MS - 40, 'ease-out');
    smoke.style.width = smoke.style.height = blast * 0.8 + 'px';
    smoke.style.margin = `${-blast * 0.4}px 0 0 ${-blast * 0.4}px`;

    const shake = (x) => ({ transform: `translateX(${x * sq * 0.05}px)` });
    if (anim.captured) {
      // What was hit stands until the shot lands, then darkens, shakes and goes.
      const ghost = document.createElement('img');
      ghost.src = pieceSrc(anim.captured.piece);
      ghost.className = 'ghost';
      ghost.draggable = false;
      ghost.alt = '';
      toEl.insertBefore(ghost, toEl.firstChild);
      const k = hitAt / total;
      const go = ghost.animate([
        { opacity: 1, filter: 'none', transform: 'none', offset: 0 },
        { opacity: 1, filter: 'none', transform: 'none', offset: k },
        { opacity: 1, filter: 'brightness(0.35)', ...shake(-1), offset: k + (1 - k) * 0.25 },
        { opacity: 0.8, filter: 'brightness(0.2)', ...shake(1), offset: k + (1 - k) * 0.5 },
        { opacity: 0, filter: 'brightness(0.1)', ...shake(0), offset: 1 },
      ], { duration: total, fill: 'both' });
      go.currentTime = elapsed;
      go.finished.then(() => ghost.remove(), () => {});
    } else if (damage) {
      // Damaged, not destroyed: it shakes, and stays.
      const hit = toEl.querySelector('img.piece');
      if (hit) {
        const jolt = hit.animate([shake(0), shake(-1), shake(1), shake(0)], { delay: hitAt, duration: 200 });
        jolt.currentTime = elapsed;
      }
    }
    return true;
  }

  return { plan, play };
})();
