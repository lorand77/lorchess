"use strict";

// The game page's board as the familiar 8x8 grid, or a 10x10 one (Rifle Chess
// 10x10: handlers.size 10). ui.js decides what the board
// should show — the pieces, which squares to highlight, where the selected
// piece may go, which move to animate — and what a click or a drag means; this
// decides how that looks and which square the pointer is on. Nothing in ui.js
// touches the board's DOM. A board of another shape (infinite chess, with no
// edges) is another view with the same interface.
//
//   const view = GridBoardView.create(boardEl, handlers)
//     handlers.pieceSrc(piece)       image URL for { t, c }
//     handlers.onSquareClick(sq)     a square was clicked (taps; drags below)
//     handlers.onContextMenu(event)  a right-click on the board
//     handlers.canDrag / onPick / onDrop, handlers.dragSources
//                                    passed to BoardDrag (see boardDrag.js)
//     handlers.size                  squares across: 8, or 10 (the board
//                                    gets the class "ten"; squares are then
//                                    numbered rank * 10 + file)
//
//   view.render(state) redraws the board from scratch:
//     pieces       the 64 squares (100 on a 10x10 board), index 0 = a1,
//                  each { t, c } or null
//     flip         Black at the bottom
//     lastMove     { from, to } or null; premove the same
//     selected     the selected square, or null
//     check        the square of a king in check, or null
//     mustCapture  squares to ring (Antichess), or null
//     hill         the squares a king wins on, to mark: the centre (King of
//                  the Hill) or the eighth rank (Racing Kings), or null
//     fog          the squares seen (Fog of War): every other one is fogged,
//                  or null for none
//     shadows      Shadow Chess's shadows, [{ sq, piece, left }]: a faded copy
//                  of the piece that left, with the moves it still blocks
//     duck         Duck Chess's duck: its square, or null
//     zone         Hidden Armies: the squares being set up, to outline, or null
//     elements     Elemental Chess's effects, { frozen: { w, b }, shield:
//                  { w, b }, stones: [{ sq, c, left }] } (chess.js
//                  elementList), or null: a frozen piece is iced over, a
//                  shielded one ringed, and a stone (a piece, t 's') shows
//                  the moves it still stands for
//   hints may also mark 'duck': a square the duck may be put on; and
//   'target': a square an ability may be aimed at.
//     hints        Map of square -> 'move' | 'capture' | 'premove'
//     animation    the move to animate, as ui.js planned it, or null
//   and returns whether that animation is still running.
//
//   view.destroy() takes its handlers off the board, so another view can
//   take it over (an infinite-chess game swaps this one out).
//
// Squares are looked up by their data-sq attribute (boardDrag.js and
// boardArrows.js rely on it), and the board is redrawn wholesale on every
// change, so nothing here holds on to an element between renders.

window.GridBoardView = (function () {
  // How long a move takes to slide (or a dropped piece to appear).
  const MOVE_ANIM_MS = 200;
  // A WWII Chess shot, in three parts: the flash at the gun, the flight
  // (longer the further it goes), the hit. About 0.45 s for a shot three or
  // four squares long.
  const SHOT_FLASH_MS = 60;
  const SHOT_HIT_MS = 260;
  const shotFlightMs = (squares) => 90 + 25 * squares;

  function create(boardEl, handlers) {
    const N = handlers.size || 8;
    boardEl.classList.toggle('ten', N === 10);
    // Drag-and-drop (mouse, touch and stylus alike). Taps fall through to the
    // squares' own click handlers untouched; only a real drag is handled there.
    const detachDrag = BoardDrag.attach(boardEl, {
      sources: handlers.dragSources || [],
      canDrag: handlers.canDrag,
      onPick: handlers.onPick,
      onDrop: handlers.onDrop,
    });
    // Right-button arrows and circles (Lichess / chess.com style). Local to
    // the page; the opponent never sees them.
    const detachArrows = BoardArrows.attach(boardEl);
    const onContextMenu = (e) => handlers.onContextMenu(e);
    boardEl.addEventListener('contextmenu', onContextMenu);

    const sqEl = (sq) => boardEl.querySelector(`.square[data-sq="${sq}"]`);


    function render(state) {
      boardEl.innerHTML = '';
      const { pieces, flip, lastMove, premove, selected, check, mustCapture, hill, fog, shadows, duck, zone, hints, elements } = state;
      const shadowOn = new Map((shadows || []).map((s) => [s.sq, s]));
      const frozenOn = new Set(), shieldOn = new Set();
      const stoneOn = new Map(elements ? elements.stones.map((s) => [s.sq, s]) : []);
      if (elements) {
        for (const c of ['w', 'b']) {
          if (elements.frozen[c] != null) frozenOn.add(elements.frozen[c]);
          if (elements.shield[c] != null) shieldOn.add(elements.shield[c]);
        }
      }
      for (let row = 0; row < N; row++) {
        for (let col = 0; col < N; col++) {
          // row/col are visual indices (0=top/left). Translate to board r/f.
          const r = flip ? row : N - 1 - row;
          const f = flip ? N - 1 - col : col;
          const sq = r * N + f;
          const div = document.createElement('div');
          div.className = 'square ' + ((r + f) % 2 === 0 ? 'dark' : 'light');
          div.dataset.sq = sq;

          if (lastMove && (lastMove.from === sq || lastMove.to === sq)) div.classList.add('last-move');
          if (mustCapture && mustCapture.has(sq)) div.classList.add('must-capture');
          if (hill && hill.has(sq)) div.classList.add('hill');
          if (zone && zone.has(sq)) div.classList.add('setup-zone');
          if (fog && !fog.has(sq)) div.classList.add('fog');
          if (premove && (premove.from === sq || premove.to === sq)) div.classList.add('premove');
          if (selected === sq) div.classList.add('selected');
          if (check === sq) div.classList.add('check');
          if (frozenOn.has(sq)) div.classList.add('frozen');
          if (shieldOn.has(sq)) div.classList.add('shielded');

          // Coordinate colour comes from CSS (opposite square colour, themeable).
          if (col === 0) {
            const c = document.createElement('div');
            c.className = 'coord rank';
            c.textContent = r + 1;
            div.appendChild(c);
          }
          if (row === N - 1) {
            const c = document.createElement('div');
            c.className = 'coord file';
            c.textContent = String.fromCharCode(97 + f);
            div.appendChild(c);
          }

          const shade = shadowOn.get(sq);
          if (shade) {
            div.classList.add('shadow');
            const ghost = document.createElement('img');
            ghost.src = handlers.pieceSrc(shade.piece);
            ghost.className = 'shadow-piece' + (shade.piece.t === 'p' ? ' pawn' : '');
            ghost.draggable = false;
            ghost.alt = '';
            div.appendChild(ghost);
            const n = document.createElement('span');
            n.className = 'shadow-left';
            n.textContent = String(shade.left);
            n.title = shade.left === 1 ? 'Blocks one more move' : 'Blocks two more moves';
            div.appendChild(n);
          }

          if (duck === sq) {
            const d = document.createElement('img');
            d.src = '/assets/duck.svg';
            d.className = 'duck-piece';
            d.draggable = false;
            d.alt = 'duck';
            div.appendChild(d);
          }

          const piece = pieces[sq];
          if (piece) {
            const img = document.createElement('img');
            img.src = handlers.pieceSrc(piece);
            img.classList.add('piece');
            if (piece.t === 'p') img.classList.add('pawn');
            img.draggable = false;
            img.alt = piece.c + piece.t;
            div.appendChild(img);
            // WWII Chess: a damaged tank, smoking; one more hit destroys it.
            if (piece.hurt) {
              div.classList.add('hurt');
              div.title = 'Damaged: one more hit destroys it';
            }
          }
          // Elemental Chess: what an effect is, and how long a stone has.
          const badge = (text, cls, title) => {
            const b = document.createElement('span');
            b.className = 'element-badge ' + cls;
            b.textContent = text;
            b.title = title;
            div.appendChild(b);
          };
          if (frozenOn.has(sq)) badge('❄', 'frozen-badge', 'Frozen: it can\'t move this turn');
          if (shieldOn.has(sq)) badge('🛡', 'shield-badge', 'Shielded: it can\'t be captured or touched by an ability');
          const stone = stoneOn.get(sq);
          if (stone) badge(String(stone.left), 'stone-left', `Stands for ${stone.left === 1 ? 'one more move' : stone.left + ' more moves'}`);

          const hint = hints && hints.get(sq);
          if (hint) {
            const dot = document.createElement('div');
            dot.className = 'hint';
            if (hint !== 'move') dot.classList.add(hint);
            div.appendChild(dot);
          }

          div.addEventListener('click', () => handlers.onSquareClick(sq));
          boardEl.appendChild(div);
        }
      }
      return animate(state.animation);
    }

    // A move is applied to the position at once; the board then shows the
    // piece on its destination and slides it in from where it came (FLIP-style,
    // via the Web Animations API). render() rebuilds the DOM, and is called
    // again almost straight after a move, so each render re-attaches the
    // animation at its current elapsed time, and the slide carries on.
    function animate(anim) {
      if (!anim) return false;
      const elapsed = performance.now() - anim.start;
      if (anim.shot && anim.shot.by) return animateWarShot(anim, elapsed);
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
          ghost.src = handlers.pieceSrc(anim.captured.piece);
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
    function animateWarShot(anim, elapsed) {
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
        ghost.src = handlers.pieceSrc(anim.captured.piece);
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

    function destroy() {
      detachDrag();
      detachArrows();
      boardEl.removeEventListener('contextmenu', onContextMenu);
      boardEl.classList.remove('ten');
      boardEl.innerHTML = '';
    }

    return { render, destroy };
  }

  return { create };
})();
