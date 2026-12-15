"use strict";

// LorFish runs a synchronous, main-thread-blocking search. Hosting it in this
// Web Worker keeps the UI responsive — no more setTimeout paint hacks or
// "scanner" sound to mask a freeze, because the freeze no longer happens.
//
// Pick a move — { id, startFen, moves, depth, temperature, grab, missMate, missThreat }
//   startFen : starting position FEN (ICN for infinite chess), or null for
//              the variant's own start
//   variant  : the catalogue key; infinite chess has an engine and a LorFish
//              of its own (infiniteChess.js, lorfishInfinite.js), and so
//              has Rifle Chess 10x10 (rifle10.js, lorfish10.js)
//   moves    : the moves since startFen as stored ("e2e4", "N@e4",
//              "5,2>5,4"), replayed here so positionCounts / threefold
//              repetition is rebuilt correctly (loadFen and reset both wipe it).
//   depth, temperature : the game's level (src/shared/aiLevels.js); a
//              temperature of 0 is the plain search with its tiebreak jitter.
//   grab, missMate, missThreat : the level's beginner habits, if it has them (Novice;
//              see LorFish.humanPick).
//   dealt    : Gambling Madness, the piece type LorFish was dealt, which only
//              the page knows; its search then moves only that type at the
//              root, and expects the other side may move anything after.
// Reply: { id, move|null, error? }  move = {from,to,promo,drop}, squares as
// the variant's engine numbers them: 0-63, 0-99 on the 10x10 board, or
// { x, y } in infinite chess.
//
// Game review used to run here too; it is Stockfish's job now (gameReview.js).

importScripts("/js/chess.js", "/js/infiniteChess.js", "/js/rifle10.js", "/js/engines.js", "/js/uci.js",
  "/js/lorfish.js", "/js/lorfishInfinite.js", "/js/lorfish10.js");

self.onmessage = (e) => {
  const { id, startFen, variant, moves, depth, temperature, grab, missMate, missThreat, dealt } = e.data || {};
  try {
    // The variant's engine, at its own start, then the game's start if it has
    // one: loading never changes the rules.
    const chess = createEngine(variant || "standard");
    if (startFen) chess.loadFen(startFen);
    const bot = variant === "infinite" ? LorFishInfinite : variant === "rifle10" ? LorFish10 : LorFish;

    for (const text of moves || []) {
      const match = moveFromUci(chess, text);
      if (!match) {
        self.postMessage({ id, move: null, error: "illegal move during replay" });
        return;
      }
      chess.makeMove(match);
    }
    if (dealt) chess.deal(dealt);

    const move = bot.getBestMove(chess, depth, { temperature, grab, missMate, missThreat });
    self.postMessage({
      id,
      // Castling spelled by the rook square: on a shuffled back rank the king's
      // destination alone can also be a plain king step (see Chess.findMove).
      // A Crazyhouse drop names its piece and has no square it leaves. An
      // infinite-chess castling is the king's two-square step, which its
      // findMove reads as castling (it has no rookFrom). Duck Chess moves
      // replay with their ducks ("g1f3@d5").
      move: move
        ? {
            from: move.from,
            to: move.castle && move.rookFrom != null ? move.rookFrom : move.to,
            promo: move.promo || null,
            drop: move.drop || null,
            // Duck Chess: where LorFish puts the duck (none after taking the king).
            ...(move.duck != null ? { duck: move.duck } : {}),
            // Hand and Brain Duel: the type LorFish names for the player.
            ...(move.name ? { name: move.name } : {}),
            // Elemental Chess: the ability LorFish uses before its move.
            ...(move.ability ? { ability: move.ability } : {}),
          }
        : null,
    });
  } catch (err) {
    self.postMessage({ id, move: null, error: String(err && err.message || err) });
  }
};
