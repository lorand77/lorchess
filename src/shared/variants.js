"use strict";

// The catalogue of chess variants, shared by the server and the browser the
// same way timeControls.js is. One list, so nothing can drift: adding a variant
// here makes it selectable, validatable, labelled and matchmade without
// touching anything else. The exceptions are its win badge (a `<key>_wins`
// entry in achievements.js and its check in the achievements service) and its
// rules (a section in public/rules.html): a test fails until each exists.
//
// This file exists because the knowledge WAS duplicated — an allowlist in the
// lobby, a separate ternary in matchmaking, a label map in the client — and the
// copies fell out of step, silently turning Atomic games into standard ones.

const VARIANTS = [
  {
    key: 'standard',
    label: 'Standard',
    // Does the game open from the ordinary chess setup? A handicap edits that
    // setup, so it only means anything where this is true.
    standardSetup: true,
    // Can the game review (Stockfish) handle it? It only knows the ordinary
    // rules; Chess960 differs only in the starting position, so that one is fine.
    reviewable: true,
    // May a game of it be rated? Every variant moves the same Elo, so one whose
    // games are not yet trusted to say who is stronger stays casual.
    rateable: true,
    // Do the achievements that read the material on the board (a comeback from
    // a deficit, a sacrifice, every piece still standing) mean anything? Not
    // where a captured piece comes back, nor where losing material is the aim.
    materialBadges: true,
    // Can the achievements that replay a game's moves (mates, en passant,
    // smothered mate, ...) run on it at all? They read an 8x8 board.
    moveBadges: true,
    // Does LorFish play it? A variant is switched on here once the bot both
    // keeps to its rules and plays it with some sense.
    bot: true,
  },
  // Draws a fresh back rank for every game (chess960.js has the generator).
  { key: 'chess960', label: 'Chess960', standardSetup: false, reviewable: true, rateable: true,
    materialBadges: true, moveBadges: true, bot: true, shuffled: true },
  { key: 'atomic', label: 'Atomic', standardSetup: true, reviewable: false, rateable: true,
    materialBadges: true, moveBadges: true, bot: true },
  // Its own fixed start: pawns only, on the outermost ranks. The same FEN as
  // PAWN_WARS_START in chess.js (a test holds them together); repeated here
  // because this file also loads in the browser without chess.js.
  { key: 'pawnwars', label: 'Pawn Wars', standardSetup: false, reviewable: false, rateable: true,
    materialBadges: true, moveBadges: true, bot: true, startFen: 'pppppppp/8/8/8/8/8/8/PPPPPPPP w - - 0 1' },
  // Captured pieces change sides and can be dropped back on the board. It opens
  // from the standard setup, but takes no handicap until odds have been tried
  // with pockets, so standardSetup is false. Casual while it is new.
  { key: 'crazyhouse', label: 'Crazyhouse', standardSetup: false, reviewable: false, rateable: false,
    materialBadges: false, moveBadges: true, bot: true },
  // The aim is to lose every piece, captures are compulsory and there is no
  // castling: the ordinary setup without castling rights, ANTICHESS_START in
  // chess.js (a test holds them together). Casual while it is new.
  { key: 'antichess', label: 'Antichess', standardSetup: false, reviewable: false, rateable: false,
    materialBadges: false, moveBadges: true, bot: true, startFen: 'rnbqkbnr/pppppppp/8/8/8/8/PPPPPPPP/RNBQKBNR w - - 0 1' },
  // Ordinary chess, and a king that reaches the centre (d4, e4, d5, e5) wins.
  // It opens from the standard setup and a handicap leaves the rule alone.
  // Stockfish's review only knows the ordinary win. Casual while it is new.
  { key: 'kingofthehill', label: 'King of the Hill', standardSetup: true, reviewable: false, rateable: false,
    materialBadges: true, moveBadges: true, bot: true },
  // Ordinary chess, and giving check a third time wins. Opens from the standard
  // setup (with no checks given, which its FEN writes as "3+3"), and a
  // handicap leaves the rule alone. Casual while it is new.
  { key: 'threecheck', label: 'Three-check', standardSetup: true, reviewable: false, rateable: false,
    materialBadges: true, moveBadges: true, bot: true },
  // 36 white pawns and no white king against Black's army: Black wins by
  // taking them all, White by mating (chess.js isHorde, Lichess's rules). Its
  // own fixed start, HORDE_START in chess.js (a test holds them together). The
  // sides are unequal by design, so no material badges. Casual while new.
  { key: 'horde', label: 'Horde', standardSetup: false, reviewable: false, rateable: false,
    materialBadges: false, moveBadges: true, bot: true,
    startFen: 'rnbqkbnr/pppppppp/8/1PP2PP1/PPPPPPPP/PPPPPPPP/PPPPPPPP/PPPPPPPP w kq - 0 1' },
  // No pawns, both armies on the first two ranks, and the first king to the
  // eighth rank wins; no move may give check (chess.js isRacingKings,
  // Lichess's rules). Its own fixed start, RACING_KINGS_START in chess.js (a
  // test holds them together). Material counts as usual. Casual while new.
  { key: 'racingkings', label: 'Racing Kings', standardSetup: false, reviewable: false, rateable: false,
    materialBadges: true, moveBadges: true, bot: true, startFen: '8/8/8/8/8/8/krbnNBRK/qrbnNBRQ w - - 0 1' },
  // Ordinary chess, but each turn a piece type is dealt at random, from the
  // types that can move, and only that type may move (chess.js isGambling).
  // The server deals in a game between people, the page against LorFish.
  // Opens from the standard setup; a handicap leaves the rule alone. Casual:
  // luck decides too much to move anyone's rating.
  { key: 'gambling', label: 'Gambling Madness', standardSetup: true, reviewable: false, rateable: false,
    materialBadges: true, moveBadges: true, bot: true },
  // Ours: Hand and Brain for two, each the other's Brain. After your move
  // you name the type of piece your opponent must move next (chess.js
  // isHandBrainDuel). Opens from the standard setup; a handicap leaves the
  // rule alone. Not reviewable: Stockfish's best move may be one the name
  // didn't allow. Casual while new.
  { key: 'handbrainduel', label: 'Hand and Brain Duel', standardSetup: true, reviewable: false, rateable: false,
    materialBadges: true, moveBadges: true, bot: true },
  // Each side sees only its own pieces and the squares they can move to, and
  // taking the king wins (chess.js isFog, chess.com's rules). The server sends
  // each player, and each spectator, only the side they see (socket.js). Opens
  // from the standard setup; a handicap leaves the rule alone. No review
  // (Stockfish plays ordinary chess). Casual while it is new. LorFish plays
  // it seeing the whole board: against it the page holds the whole game
  // anyway, and only draws what your side sees.
  //
  // A variant still being built may say `lobby: false`: kept out of the
  // lobby's pickers and out of "Jack of All Trades", while the server already
  // plays it (for the tests).
  { key: 'fog', label: 'Fog of War', standardSetup: true, reviewable: false, rateable: false,
    materialBadges: true, moveBadges: true, bot: true },
  // Ours: a piece leaves a shadow on the square it left, which no piece may
  // land on until its owner has moved again (chess.js isShadow). Opens from
  // the standard setup; a handicap leaves the rule alone. Casual while new.
  { key: 'shadow', label: 'Shadow Chess', standardSetup: true, reviewable: false, rateable: false,
    materialBadges: true, moveBadges: true, bot: true },
  // Ours: each king is a flag that never moves, and taking it wins; no check,
  // and a side with no move has lost (chess.js isCaptureFlag). Opens from the
  // standard setup, without castling rights; a handicap leaves the rule alone.
  // Casual while new.
  { key: 'captureflag', label: 'Capture the Flag', standardSetup: true, reviewable: false, rateable: false,
    materialBadges: true, moveBadges: true, bot: true },
  // Ours: each player sets up their army on their own three ranks, in secret,
  // and sees the other's only as blank tokens until one captures; taking the
  // king wins (chess.js isHidden). The start is the two setups (`freeSetup`:
  // startOf says 'setup', and the server holds a setup phase). Each player is
  // sent only their side's view, as in Fog of War. No review; casual while new.
  // LorFish plays from what it sees (LorFish.hiddenGuess).
  { key: 'hidden', label: 'Hidden Armies', standardSetup: false, reviewable: false, rateable: false,
    materialBadges: true, moveBadges: true, bot: true, freeSetup: true, hidesArmies: true },
  // Ours: Hidden Armies with an army bought on points, the king a hidden flag
  // that never moves (taking it wins), and two hidden mines a side (chess.js
  // isFortress). Set up in secret like Hidden Armies (`freeSetup`). The
  // armies differ by design, so no material badges. Casual while new.
  { key: 'fortress', label: 'Hidden Fortress', standardSetup: false, reviewable: false, rateable: false,
    materialBadges: false, moveBadges: true, bot: true, freeSetup: true, hidesArmies: true },
  // A move, then the duck to an empty square; the duck blocks every piece, and
  // taking the king wins (chess.js isDuck, chess.com's rules). Opens from the
  // standard setup; a handicap leaves the rule alone. Casual while new.
  { key: 'duck', label: 'Duck Chess', standardSetup: true, reviewable: false, rateable: false,
    materialBadges: true, moveBadges: true, bot: true },
  // Ours: each player drafts three of nine abilities (Shield, Shadow, Wind,
  // Water, Stone, Ice, Growth, Fire, Lightning) and may use one before a
  // move, paid for in energy that grows by a point a turn; check and mate
  // count them (chess.js isElemental). The
  // draft is the setup phase (`freeSetup`), from the standard position, so
  // no handicap. LorFish weighs its abilities at its root. Casual while new.
  { key: 'elemental', label: 'Elemental Chess', standardSetup: false, reviewable: false, rateable: false,
    materialBadges: true, moveBadges: true, bot: true, freeSetup: true },
  // Chess as played in Persia and the Arab world a thousand years ago: a ferz
  // for the queen (one step diagonally), an alfil for each bishop (a jump of
  // two diagonally), pawns that step one square and promote to a ferz, no
  // castling, and a stalemate or a bare king loses (chess.js isShatranj).
  // The ferz and alfil keep the queen's and bishop's letters and pictures.
  // Its own start, SHATRANJ_START in chess.js, the ordinary setup without
  // castling rights (a test holds them together), so no handicap. The
  // material badges count a queen as nine, so they're off. Casual while new.
  { key: 'shatranj', label: 'Shatranj', standardSetup: false, reviewable: false, rateable: false,
    materialBadges: false, moveBadges: true, bot: true, startFen: 'rnbqkbnr/pppppppp/8/8/8/8/PPPPPPPP/RNBQKBNR w - - 0 1' },
  // Ordinary chess, but a capture is a shot: the piece that captures stays
  // where it stands and its target is removed (chess.js isRifle). A pawn
  // that shoots onto the last rank doesn't promote. Opens from the standard
  // setup and a handicap leaves the rule alone. No review (Stockfish plays
  // ordinary chess). Casual while new.
  { key: 'rifle', label: 'Rifle Chess', standardSetup: true, reviewable: false, rateable: false,
    materialBadges: true, moveBadges: true, bot: true },
  // Ours: a piece that has moved and is then left standing too long melts
  // away, leaving a puddle no piece may land on for a while; a piece never
  // moved, and the king, never melt (chess.js isChocolate). Opens from the standard setup; a handicap
  // leaves the rule alone. Material melts away without a capture, so no
  // material badges. No review (Stockfish plays ordinary chess). Casual
  // while new.
  { key: 'chocolate', label: 'Chocolate Chess', standardSetup: true, reviewable: false, rateable: false,
    materialBadges: false, moveBadges: true, bot: true },
  // Ours: Rifle Chess on a 10x10 board, in its own engine (rifle10.js), with
  // Hidden Fortress's army bought on points (53 here, the usual army's price;
  // its own prices, the heavy tank 15)
  // and Hidden Armies' rules: shooting the king wins, no check, no castling,
  // no en passant, no move loses. Each side sets up in secret (`freeSetup`),
  // then both armies are on show. The armies differ by design (no material
  // badges), and the move badges replay an 8x8 board. LorFish plays it
  // (lorfish10.js). No handicap, no review; casual while new.
  { key: 'rifle10', label: 'WWII Chess', standardSetup: false, reviewable: false, rateable: false,
    materialBadges: false, moveBadges: false, bot: true, freeSetup: true },
  // Two boards, two teams of two: a capture goes to the partner on the other
  // board (src/shared/bughouse.js, src/game/matches.js). `teams` keeps it out
  // of everything that seats two players — the lobby's pickers, quick match,
  // seeks and challenges — and out of "Jack of All Trades". Each board is its
  // own games row, so it can't be replayed alone (no move badges); pieces
  // change hands (no material badges). LorFish plays its seats on the server,
  // not as an AI game, so `bot` is off; `seatBots` says it may fill a
  // table's empty seats. Always casual.
  { key: 'bughouse', label: 'Bughouse', standardSetup: false, reviewable: false, rateable: false,
    materialBadges: false, moveBadges: false, bot: false, teams: true, seatBots: true },
  // Four players on one cross-shaped board, Red and Yellow against Blue and
  // Green (chess.com's Teams rules), in its own engine (fourPlayer.js). Its
  // start is the engine's, in FEN4 (a test holds them together). A team game,
  // seated at a table of four, LorFish taking any seats left empty (played on
  // the server by lorfishFour.js); not an AI game, so `bot` is off. No 8x8
  // board for the move badges, no material badges. Always casual.
  { key: 'fourplayer', label: 'Four-Player Chess', standardSetup: false, reviewable: false, rateable: false,
    materialBadges: false, moveBadges: false, bot: false, teams: true, seatBots: true,
    startFen: 'R-0,0,0,0-1,1,1,1-1,1,1,1-0,0,0,0-0-3,yR,yN,yB,yK,yQ,yB,yN,yR,3/3,yP,yP,yP,yP,yP,yP,yP,yP,3/14/bR,bP,10,gP,gR/bN,bP,10,gP,gN/bB,bP,10,gP,gB/bQ,bP,10,gP,gK/bK,bP,10,gP,gQ/bB,bP,10,gP,gB/bN,bP,10,gP,gN/bR,bP,10,gP,gR/14/3,rP,rP,rP,rP,rP,rP,rP,rP,3/3,rR,rN,rB,rQ,rK,rB,rN,rR,3' },
  // The same board and engine (fourPlayer.js, mode 'ffa'), chess.com's
  // free-for-all: everyone for themselves, for points, the most points
  // winning. `teams` as for the two above — four at a table, never one to
  // one — and `freeForAll` that nobody there partners anyone. LorFish takes
  // empty seats (lorfishFfa.js). Always casual.
  { key: 'fourplayer_ffa', label: 'Four-Player Free-for-All', standardSetup: false, reviewable: false, rateable: false,
    materialBadges: false, moveBadges: false, bot: false, teams: true, seatBots: true, freeForAll: true,
    startFen: 'R-0,0,0,0-1,1,1,1-1,1,1,1-0,0,0,0-0-3,yR,yN,yB,yK,yQ,yB,yN,yR,3/3,yP,yP,yP,yP,yP,yP,yP,yP,3/14/bR,bP,10,gP,gR/bN,bP,10,gP,gN/bB,bP,10,gP,gB/bQ,bP,10,gP,gK/bK,bP,10,gP,gQ/bB,bP,10,gP,gB/bN,bP,10,gP,gN/bR,bP,10,gP,gR/14/3,rP,rP,rP,rP,rP,rP,rP,rP,3/3,rR,rN,rB,rQ,rK,rB,rN,rR,3' },
  // A board with no edges (infinitechess.org's Classical rules), played by its
  // own engine (engines.js). Its start is an ICN position, the same as
  // infiniteChess.js's Classical setup (a test holds them together). Casual
  // while it is new; no handicap, no review, and no achievement that replays
  // moves on an 8x8 board.
  { key: 'infinite', label: 'Infinite Chess', standardSetup: false, reviewable: false, rateable: false,
    materialBadges: false, moveBadges: false, bot: true,
    startFen: 'w 0/100 1 (8|1) checkmate B3,1|B6,1|K5,1+|N2,1|N7,1|P1,2+|P2,2+|P3,2+|P4,2+|P5,2+|P6,2+|P7,2+|P8,2+|Q4,1|R1,1+|R8,1+|b3,8|b6,8|k5,8+|n2,8|n7,8|p1,7+|p2,7+|p3,7+|p4,7+|p5,7+|p6,7+|p7,7+|p8,7+|q4,8|r1,8+|r8,8+' },
];

// A Map, not a plain object: these keys come off the wire, and a lookup of
// "__proto__" on an object literal returns Object.prototype — truthy, and
// therefore accepted as a real variant. Named for this file: as browser
// globals, achievements.js's lookup table must not clash with it.
const VARIANTS_BY_KEY = new Map(VARIANTS.map((v) => [v.key, v]));

// Anything unrecognised becomes a standard game rather than an error: a variant
// is a preference, not an instruction that can fail.
function resolveVariant(name) {
  return VARIANTS_BY_KEY.has(name) ? name : 'standard';
}

function variantLabel(name) {
  return VARIANTS_BY_KEY.get(resolveVariant(name)).label;
}

function usesStandardSetup(name) {
  return !!VARIANTS_BY_KEY.get(resolveVariant(name)).standardSetup;
}

function isReviewable(name) {
  return !!VARIANTS_BY_KEY.get(resolveVariant(name)).reviewable;
}

function isRateable(name) {
  return !!VARIANTS_BY_KEY.get(resolveVariant(name)).rateable;
}

function hasMaterialBadges(name) {
  return !!VARIANTS_BY_KEY.get(resolveVariant(name)).materialBadges;
}

function hasMoveBadges(name) {
  return !!VARIANTS_BY_KEY.get(resolveVariant(name)).moveBadges;
}

function hasBot(name) {
  return !!VARIANTS_BY_KEY.get(resolveVariant(name)).bot;
}

// Played by four rather than by two players — two teams of two (Bughouse on
// two boards, four-player Teams on one), or four for themselves (four-player
// free-for-all): seated at a table of four, never offered or matched as a
// two-player game.
function isTeamGame(name) {
  return !!VARIANTS_BY_KEY.get(resolveVariant(name)).teams;
}

// Four at a table with no teams: four-player free-for-all.
function isFreeForAll(name) {
  return !!VARIANTS_BY_KEY.get(resolveVariant(name)).freeForAll;
}

// Played on the four-player board (fourPlayer.js): Teams or free-for-all.
function isFourPlayer(name) {
  return name === 'fourplayer' || name === 'fourplayer_ffa';
}

// May LorFish take a team game's empty seats? Then a table can start before
// four people sit, and "Play the computer" offers the game (both team games).
function hasSeatBots(name) {
  return !!VARIANTS_BY_KEY.get(resolveVariant(name)).seatBots;
}

// Does each player see only their own army while the game is on (Hidden
// Armies, Hidden Fortress)? Then nobody is shown the whole board, its start
// or its moves until it is over. (Elemental Chess has a setup too, its draft,
// but both drafts are on show once it starts.)
function hidesArmies(name) {
  return !!VARIANTS_BY_KEY.get(resolveVariant(name)).hidesArmies;
}

// Where a game of this variant opens: null means the standard setup (or a
// handicap built from it), a FEN is a fixed start of the variant's own,
// 'shuffled' tells the caller to draw one per game, and 'setup' that the
// players arrange their own (Hidden Armies). Matchmaking reads this, so a new
// variant with its own start needs no change there.
function startOf(name) {
  const v = VARIANTS_BY_KEY.get(resolveVariant(name));
  return v.shuffled ? 'shuffled' : v.freeSetup ? 'setup' : v.startFen || null;
}

if (typeof module !== 'undefined' && module.exports) {
  module.exports = {
    VARIANTS, VARIANTS_BY_KEY, resolveVariant, variantLabel, usesStandardSetup, isReviewable, isRateable,
    hasMaterialBadges, hasMoveBadges, hasBot, isTeamGame, isFreeForAll, isFourPlayer, hasSeatBots, startOf, hidesArmies,
  };
}
