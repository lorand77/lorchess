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
