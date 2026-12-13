"use strict";

// LorFish's playing levels, shared by the server and the browser the same way
// variants.js is. A level is what the player picks and what a game records;
// the search depth and temperature behind it are LorFish's business (see
// LorFish.searchRoot). The page builds its picker from this list, the API
// resolves the client's key against it, and achievements read the stored key.
//
// The ratings are rough chess.com equivalents, set 200 to 300 below what
// tools/lorfish/levels.js measured against Stockfish's UCI_Elo (see
// experiments/2026-10-ai-ratings/ and "Engine" in docs/design.md). Beginner
// and Casual share a depth, so a game stores the level, not just the depth.
// Novice also has a beginner's habits (LorFish.humanPick): it takes a free
// piece 80% of the time (`grab`), overlooks a mate half the time
// (`missMate`) and a mate in one against it half the time (`missThreat`),
// at a temperature that keeps it as strong as before
// (experiments/2026-12-human-novice/, experiments/2026-12-novice-threats/).

const AI_LEVELS = [
  { key: 'novice',       label: 'Novice',       elo: 200,  depth: 1, temperature: 335, grab: 0.8, missMate: 0.5, missThreat: 0.5 },
  { key: 'beginner',     label: 'Beginner',     elo: 600,  depth: 1, temperature: 120 },
  { key: 'casual',       label: 'Casual',       elo: 1000, depth: 1, temperature: 10 },
  { key: 'intermediate', label: 'Intermediate', elo: 1400, depth: 2, temperature: 0 },
  { key: 'advanced',     label: 'Advanced',     elo: 1800, depth: 4, temperature: 0 },
];

const DEFAULT_AI_LEVEL = 'intermediate';

// A Map, for the same reason as VARIANTS_BY_KEY: these keys come off the wire.
const AI_LEVELS_BY_KEY = new Map(AI_LEVELS.map((l) => [l.key, l]));

// How fast LorFish moves where the server plays it, in the seats of a team
// game (Bughouse, four-player chess). At the normal pace it takes about as
// long over a move as a person would, on its own clock (src/game/botPace.js);
// quick plays each move the moment the search has one. The same for every
// level. Chosen with the level, by a table's host or in "Play the computer".
const BOT_PACES = [
  { key: 'normal', label: 'Normal pace' },
  { key: 'quick',  label: 'Quick pace' },
];
const DEFAULT_BOT_PACE = 'normal';

function resolveBotPace(key) {
  return BOT_PACES.some((p) => p.key === key) ? key : DEFAULT_BOT_PACE;
}

// Anything unrecognised plays the default, as an unknown variant plays
// standard: a level is a preference, not an instruction that can fail.
function resolveAiLevel(key) {
  return AI_LEVELS_BY_KEY.has(key) ? key : DEFAULT_AI_LEVEL;
}

function aiLevelOf(key) {
  return AI_LEVELS_BY_KEY.get(resolveAiLevel(key));
}

// "Casual (~1000)". The number was measured against Stockfish in standard
// chess, so in any other variant — Chess960 included — the level goes by its
// name alone: "Casual".
function aiLevelLabel(key, variant) {
  const level = aiLevelOf(key);
  if (variant && variant !== 'standard') return level.label;
  return `${level.label} (~${level.elo})`;
}

// The level a bare depth stood for before levels existed: the picker offered 2
// and 4, and the strongest-setting achievement counted 4 and up. Anything else
// (an old picker also offered 3) matches no level and gets null.
function aiLevelForDepth(depth) {
  const d = Number(depth);
  if (d === 2) return 'intermediate';
  if (d >= 4) return 'advanced';
  return null;
}

if (typeof module !== 'undefined' && module.exports) {
  module.exports = {
    AI_LEVELS, AI_LEVELS_BY_KEY, DEFAULT_AI_LEVEL, resolveAiLevel, aiLevelOf, aiLevelLabel, aiLevelForDepth,
    BOT_PACES, DEFAULT_BOT_PACE, resolveBotPace,
  };
}
