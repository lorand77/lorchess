"use strict";

// How Chocolate Chess's timers and puddles look on a square, for the game
// page's board view (gridBoardView.js) and the replay (replay.js) alike, so
// the two can't drift. The rules, and the timers themselves, are chess.js's
// (isChocolate, meltList); this only draws them.
//
//   const marks = ChocolateMarks.index(chess.meltList())   // once per render
//   ChocolateMarks.draw(div, sq, marks)                     // per square,
//                                                           // after its piece
//
// A piece still wrapped (it has never moved, so it can't melt) has a foil
// glint; one unwrapped shows its timer once it is low (SHOW_AT moves or
// fewer), softening as it runs out, and every piece says where it stands in
// its tooltip; a puddle shows the moves before it dries; a square the last
// move melted drips once.

window.ChocolateMarks = (function () {
  const SHOW_AT = 3;

  // meltList() as lookups by square; null outside Chocolate Chess.
  function index(list) {
    if (!list) return null;
    return {
      left: new Map(list.pieces.map((p) => [p.sq, p.left])),
      wrapped: new Set(list.wrapped),
      puddles: new Map(list.puddles.map((p) => [p.sq, p.left])),
      melted: new Set(list.melted.map((m) => m.sq)),
    };
  }

  const moves = (n) => (n === 1 ? 'one more move' : n + ' more moves');

  function badge(div, cls, text) {
    const b = document.createElement('span');
    b.className = cls;
    b.textContent = text;
    div.appendChild(b);
  }

  function draw(div, sq, marks) {
    if (!marks) return;
    const puddle = marks.puddles.get(sq);
    if (puddle != null) {
      div.classList.add('puddle');
      const blob = document.createElement('div');
      blob.className = 'puddle-blob';
      div.appendChild(blob);
      badge(div, 'melt-left puddle-left', String(puddle));
      div.title = `A puddle: no piece may stop here. It dries after its owner's next ${puddle === 1 ? 'move' : puddle + ' moves'}.`;
    }
    if (marks.wrapped.has(sq)) {
      div.classList.add('wrapped');
      div.title = 'Still wrapped: it starts to melt once it moves';
    }
    const left = marks.left.get(sq);
    if (left != null) {
      div.title = left === 1 ? 'Melts away unless it moves next' : `Melts away if it stands still for ${moves(left)}`;
      if (left <= SHOW_AT) {
        div.classList.add('melting', 'melt-' + left);
        badge(div, 'melt-left', String(left));
      }
    }
    if (marks.melted.has(sq)) div.classList.add('just-melted');
  }

  return { index, draw, SHOW_AT };
})();
