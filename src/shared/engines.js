"use strict";

// Which rules engine plays a variant. Every variant but three is chess.js with
// its rule set chosen by setVariant(); infinite chess, whose board has no
// edges, is infiniteChess.js, four-player chess fourPlayer.js, in its Teams
// mode ('fourplayer') or its free-for-all ('fourplayer_ffa'), and Rifle Chess
// 10x10 ('rifle10') rifle10.js. They share
// what a game needs of them — findMove, makeMove, moveToSan, fen and loadFen,
// reset, turn, history, isGameOver, result, and (but for four-player chess,
// where a flag always loses) hasMatingMaterial — so the server and the pages
// ask here for an engine and need not know which one they got.
//
// Also here: a variant's setup rules (setupRules), for the variants whose
// players set up their own (the catalogue's `freeSetup`).
//
// Loaded as a browser <script> after chess.js and infiniteChess.js (their
// globals are used there), and as a Node `require`. fourPlayer.js and
// rifle10.js are looked for only when their engine is asked for, so a page
// without them is fine.

const createEngine = (function () {
  const node = typeof module !== 'undefined' && module.exports;
  const classes = () => (node
    ? { Chess: require('./chess').Chess, InfiniteChess: require('./infiniteChess').InfiniteChess }
    : { Chess, InfiniteChess });

  // A fresh engine for `variant`, at its own start position. Anything that
  // is not infinite chess is a chess.js rule set, which itself turns an
  // unknown name into standard chess.
  return function createEngine(variant) {
    if (variant === 'fourplayer' || variant === 'fourplayer_ffa') {
      return new (node ? require('./fourPlayer').FourPlayer : FourPlayer)(variant === 'fourplayer' ? 'teams' : 'ffa');
    }
    if (variant === 'rifle10') return new (node ? require('./rifle10').Rifle10 : Rifle10)();
    const { Chess: ChessEngine, InfiniteChess: InfiniteEngine } = classes();
    if (variant === 'infinite') return new InfiniteEngine();
    const engine = new ChessEngine().setVariant(variant);
    engine.reset();
    return engine;
  };
})();

// The setup rules of a variant whose players set up their own, so the
// server and the pages need not ask which engine holds them: the usual setup,
// why one is refused (or null), the start from White's and Black's, whether a
// FEN is such a start, and a random one (`pick(n)` gives a whole number below
// n). Rifle Chess 10x10's are rifle10.js's; Hidden Armies', Hidden Fortress'
// and Elemental Chess's are chess.js's, by variant.
function setupRules(variant) {
  const node = typeof module !== 'undefined' && module.exports;
  if (variant === 'rifle10') {
    const R = node ? require('./rifle10').Rifle10 : Rifle10;
    return {
      standardSetup: () => R.standardSetup(),
      setupError: (setup) => R.setupError(setup),
      setupFen: (white, black) => R.setupFen(white, black),
      isSetupFen: (fen) => R.isSetupFen(fen),
      randomSetup: (pick) => R.randomSetup(pick),
    };
  }
  const C = node ? require('./chess').Chess : Chess;
  return {
    standardSetup: () => C.standardSetup(variant),
    setupError: (setup) => C.setupError(variant, setup),
    setupFen: (white, black) => C.setupFen(variant, white, black),
    isSetupFen: (fen) => C.isSetupFen(variant, fen),
    randomSetup: (pick) => C.randomSetup(variant, pick),
  };
}

if (typeof module !== 'undefined' && module.exports) {
  module.exports = { createEngine, setupRules };
}
