"use strict";

// The achievement catalogue: what exists, what it's called, and what it takes.
// Shared the same way timeControls.js is — one file, loaded as a browser
// <script> (served at /js/achievements.js, for the achievements page) and as a
// Node `require` (the evaluator in src/achievements/service.js).
//
// This file holds DISPLAY data only. The checks that decide whether something
// was earned live server-side; nothing here is trusted from a client.
//
// Fields:
//   key        stable id, stored in user_achievements.key
//   name       display name
//   icon       an emoji
//   group      'milestones' | 'formats' | 'feats' | 'hidden' | 'seasonal'
//   desc       description; tiered entries use {n} for the tier's threshold
//   tiers      thresholds for tiered achievements (Bronze/Silver/Gold/Diamond);
//              omitted for one-shot achievements
//   tierDescs  per-tier descriptions when the tiers aren't a single number
//   hidden     not shown (name/description) until earned
//   hard       hard to get, set by hand, and drawn in its own colour: `true`
//              for a one-shot achievement (or every tier), or the first tier
//              that is hard (3: Gold and above); see isHard()
//   season     seasonal challenges only: the SEASONS key whose window it can
//              be earned in, and shown in (once earned, always shown); its
//              tiers are how much of it is done within one season
//              (seasonal() below)

const TIER_NAMES = ["Bronze", "Silver", "Gold", "Diamond"];

// When the seasonal challenges can be earned, by UTC date: the four seasons
// by month, and events of a few days on top. `from` and `to` are MM-DD, both
// days included; a window whose `to` comes before its `from` runs over New
// Year. (Seasons are named the northern hemisphere's way.)
const SEASONS = {
  winter: { label: "Winter", icon: "❄️", from: "12-01", to: "02-29" },
  spring: { label: "Spring", icon: "🌱", from: "03-01", to: "05-31" },
  summer: { label: "Summer", icon: "☀️", from: "06-01", to: "08-31" },
  autumn: { label: "Autumn", icon: "🍂", from: "09-01", to: "11-30" },
  christmas: { label: "Christmas", icon: "🎄", from: "12-24", to: "12-26", event: true },
  newyear: { label: "New Year", icon: "🎆", from: "12-31", to: "01-02", event: true },
  // A one-day occasion gets the week around it, so a player has a chance to
  // be here for it.
  piday: { label: "Pi Day", icon: "🥧", from: "03-11", to: "03-17", event: true },
  aprilfools: { label: "April Fools' Day", icon: "🤪", from: "03-29", to: "04-04", event: true },
  chessday: { label: "International Chess Day", icon: "🌐", from: "07-17", to: "07-23", event: true },
  halloween: { label: "Halloween", icon: "👻", from: "10-25", to: "10-31", event: true },
};

// A seasonal challenge: Bronze, Silver and Gold for doing more of it within
// one season, `tiers` the amounts and `say(n)` the words for each. A tier
// reached is kept; a season that falls short of the next can be beaten in a
// later one. Its top tier is hard: one season to do it in.
function seasonal(key, name, icon, season, tiers, say) {
  return {
    key, name, icon, group: "seasonal", season, hard: tiers.length,
    desc: `${say(tiers[0])}.`,
    tiers,
    tierDescs: tiers.map((n) => `${say(n)}.`),
  };
}
// "a game" or "3 games".
const games = (n, one = "game") => (n === 1 ? `a ${one}` : `${n} ${one}s`);

const ACHIEVEMENTS = [
  // ---- milestones (tiered counters) ----
  { key: "games_played", name: "Games Played", icon: "♟️", group: "milestones", hard: 4,
    desc: "Finish {n} games.", tiers: [1, 10, 100, 1000] },
  { key: "wins", name: "Victorious", icon: "🏆", group: "milestones", hard: 4,
    desc: "Win {n} games.", tiers: [1, 10, 100, 500] },
  { key: "checkmates", name: "Checkmate!", icon: "♚", group: "milestones", hard: 4,
    desc: "Win {n} games by checkmate.", tiers: [1, 25, 100, 500] },
  { key: "moves", name: "Move Machine", icon: "🔁", group: "milestones", hard: 4,
    desc: "Play {n} moves.", tiers: [100, 1000, 10000, 100000] },
  { key: "puzzles_solved", name: "Puzzle Solver", icon: "🧩", group: "milestones", hard: 4,
    desc: "Solve {n} puzzles.", tiers: [10, 100, 1000, 5000] },
  { key: "puzzle_rating", name: "Puzzle Climber", icon: "📈", group: "milestones", hard: 3,
    desc: "Reach a puzzle rating of {n}.", tiers: [1400, 1600, 1800, 2100] },
  { key: "rating", name: "Rated Climber", icon: "🚀", group: "milestones", hard: 3,
    desc: "Reach a game rating of {n}, in any rated variant.", tiers: [1300, 1500, 1700, 2000] },
  { key: "daily_streak", name: "Daily Devotee", icon: "🔥", group: "milestones", hard: 4,
    desc: "Keep a daily puzzle streak of {n} days.", tiers: [3, 7, 30, 100] },
  { key: "sharpshooter", name: "Sharpshooter", icon: "🎯", group: "milestones", hard: 3,
    desc: "Solve {n} puzzles in a row on the first try.", tiers: [10, 25, 50] },
  { key: "anniversary", name: "Anniversary", icon: "🎂", group: "milestones",
    desc: "One year since you joined LorChess." },

  // ---- modes and formats ----
  { key: "bullet_wins", name: "Bullet Brawler", icon: "💨", group: "formats",
    desc: "Win {n} bullet games (under 3 minutes).", tiers: [1, 10, 50] },
  { key: "blitz_wins", name: "Blitz Boss", icon: "⚡", group: "formats",
    desc: "Win {n} blitz games (3 to 8 minutes).", tiers: [1, 10, 50] },
  { key: "rapid_wins", name: "Rapid Regular", icon: "⏱️", group: "formats",
    desc: "Win {n} rapid games (8 to 25 minutes).", tiers: [1, 10, 50] },
  { key: "well_rounded", name: "Well Rounded", icon: "🧭", group: "formats",
    desc: "Win a game at every speed: bullet, blitz, rapid and classical." },
  // One per variant in variants.js except Standard, which "Victorious" covers;
  // a unit test holds the two lists together.
  { key: "chess960_wins", name: "Shuffle Master", icon: "🔀", group: "formats",
    desc: "Win {n} Chess960 games.", tiers: [1, 10, 50] },
  { key: "atomic_wins", name: "Chain Reaction", icon: "💥", group: "formats",
    desc: "Win {n} Atomic games.", tiers: [1, 10, 50] },
  { key: "pawnwars_wins", name: "Pawn Storm", icon: "🪖", group: "formats",
    desc: "Win {n} Pawn Wars games.", tiers: [1, 10, 50] },
  { key: "crazyhouse_wins", name: "Drop Zone", icon: "🪂", group: "formats",
    desc: "Win {n} Crazyhouse games.", tiers: [1, 10, 50] },
  { key: "antichess_wins", name: "Giving It All Away", icon: "🎁", group: "formats",
    desc: "Win {n} Antichess games.", tiers: [1, 10, 50] },
  { key: "kingofthehill_wins", name: "King of the Castle", icon: "⛰️", group: "formats",
    desc: "Win {n} King of the Hill games.", tiers: [1, 10, 50] },
  { key: "threecheck_wins", name: "Hat Trick", icon: "🎩", group: "formats",
    desc: "Win {n} Three-check games.", tiers: [1, 10, 50] },
  { key: "horde_wins", name: "Sea of Pawns", icon: "🌊", group: "formats",
    desc: "Win {n} Horde games.", tiers: [1, 10, 50] },
  { key: "racingkings_wins", name: "Photo Finish", icon: "🏁", group: "formats",
    desc: "Win {n} Racing Kings games.", tiers: [1, 10, 50] },
  { key: "gambling_wins", name: "High Roller", icon: "🎲", group: "formats",
    desc: "Win {n} Gambling Madness games.", tiers: [1, 10, 50] },
  { key: "handbrainduel_wins", name: "Mind Games", icon: "🎭", group: "formats",
    desc: "Win {n} Hand and Brain Duel games.", tiers: [1, 10, 50] },
  { key: "fog_wins", name: "Into the Fog", icon: "🌫️", group: "formats",
    desc: "Win {n} Fog of War games.", tiers: [1, 10, 50] },
  { key: "shadow_wins", name: "Shadow Walker", icon: "🌑", group: "formats",
    desc: "Win {n} Shadow Chess games.", tiers: [1, 10, 50] },
  { key: "captureflag_wins", name: "Flag Snatcher", icon: "🏴", group: "formats",
    desc: "Win {n} Capture the Flag games.", tiers: [1, 10, 50] },
  { key: "hidden_wins", name: "Ambush", icon: "🥷", group: "formats",
    desc: "Win {n} Hidden Armies games.", tiers: [1, 10, 50] },
  { key: "fortress_wins", name: "Siege Breaker", icon: "🏰", group: "formats",
    desc: "Win {n} Hidden Fortress games.", tiers: [1, 10, 50] },
  { key: "duck_wins", name: "Odd Duck", icon: "🦆", group: "formats",
    desc: "Win {n} Duck Chess games.", tiers: [1, 10, 50] },
  { key: "elemental_wins", name: "Elementalist", icon: "🌀", group: "formats",
    desc: "Win {n} Elemental Chess games.", tiers: [1, 10, 50] },
  { key: "shatranj_wins", name: "Elephant Walk", icon: "🐘", group: "formats",
    desc: "Win {n} Shatranj games.", tiers: [1, 10, 50] },
  { key: "rifle_wins", name: "Marksman", icon: "🏹", group: "formats",
    desc: "Win {n} Rifle Chess games.", tiers: [1, 10, 50] },
  { key: "chocolate_wins", name: "Chocolatier", icon: "🍫", group: "formats",
    desc: "Win {n} Chocolate Chess games.", tiers: [1, 10, 50] },
  { key: "rifle10_wins", name: "Field Marshal", icon: "🎖️", group: "formats",
    desc: "Win {n} WWII Chess games.", tiers: [1, 10, 50] },
  { key: "bughouse_wins", name: "Tag Team", icon: "🤝", group: "formats",
    desc: "Win {n} Bughouse games.", tiers: [1, 10, 50] },
  { key: "fourplayer_wins", name: "Four Corners", icon: "🍀", group: "formats",
    desc: "Win {n} Four-Player Chess games.", tiers: [1, 10, 50] },
  { key: "fourplayer_ffa_wins", name: "Lone Wolf", icon: "🐺", group: "formats",
    desc: "Finish first in {n} Four-Player Free-for-All games.", tiers: [1, 10, 50] },
  { key: "infinite_wins", name: "Beyond the Edge", icon: "♾️", group: "formats",
    desc: "Win {n} Infinite Chess games.", tiers: [1, 10, 50] },
  { key: "every_variant", name: "Jack of All Trades", icon: "🃏", group: "formats", hard: true,
    desc: "Win a game in every two-player variant, Standard included." },
  { key: "beat_fish_2", name: "Fish Food", icon: "🐟", group: "formats",
    desc: "Beat LorFish at Intermediate." },
  { key: "fish_slayer", name: "Fish Slayer", icon: "🔱", group: "formats", hard: true,
    desc: "Beat LorFish at Advanced, its strongest level." },
  { key: "giving_odds", name: "Giving Odds", icon: "⚖️", group: "formats", hard: 4,
    tiers: [1, 2, 3, 4],
    tierDescs: [
      "Win a game after giving pawn odds.",
      "Win a game after giving a minor piece.",
      "Win a game after giving a rook.",
      "Win a game after giving your queen.",
    ] },
  { key: "handicap_hustler", name: "Handicap Hustler", icon: "😎", group: "formats", hard: true,
    desc: "Beat another player after giving queen odds." },
  { key: "both_colours", name: "Both Colours", icon: "☯️", group: "formats",
    desc: "Win a game as White and a game as Black." },
  { key: "black_is_ok", name: "Black Is OK", icon: "♞", group: "formats", hard: 3,
    desc: "Win {n} games with the black pieces.", tiers: [5, 25, 100] },
  { key: "iron_man", name: "Iron Man", icon: "🦾", group: "formats",
    desc: "Play a game that lasts 100 moves or more." },
  { key: "blitzkrieg", name: "Blitzkrieg", icon: "🌩️", group: "formats",
    desc: "Win a game in 20 moves or fewer." },

  // ---- in-game feats ----
  { key: "fools_mate", name: "Fool's Mate", icon: "🤡", group: "feats", hard: true,
    desc: "Deliver checkmate on move 2." },
  { key: "scholars_mate", name: "Scholar's Mate", icon: "🎓", group: "feats",
    desc: "Deliver checkmate by move 4 with your queen on f7 (or f2)." },
  { key: "underdog", name: "Underdog", icon: "🐕", group: "feats",
    desc: "Win a rated game against an opponent rated 200 or more above you." },
  { key: "giant_slayer", name: "Giant Slayer", icon: "🗡️", group: "feats", hard: true,
    desc: "Win a rated game against an opponent rated 400 or more above you." },
  { key: "comeback_kid", name: "Comeback Kid", icon: "🔄", group: "feats",
    desc: "Win a game after being down a queen's worth of material." },
  { key: "pawn_power", name: "Pawn Power", icon: "👑", group: "feats",
    desc: "Promote a pawn and go on to win." },
  { key: "underpromotion", name: "Underpromotion", icon: "🐴", group: "feats",
    desc: "Promote a pawn to something other than a queen." },
  { key: "knight_rider", name: "Knight Rider", icon: "🏇", group: "feats", hard: true,
    desc: "Deliver checkmate by promoting to a knight." },
  { key: "en_passant", name: "En Passant", icon: "🫣", group: "feats",
    desc: "Capture en passant." },
  { key: "holy_hell", name: "Holy Hell", icon: "😱", group: "feats", hard: true,
    desc: "Win a game in which you captured en passant with check." },
  { key: "castled_both_ways", name: "Castled Both Ways", icon: "↔️", group: "feats",
    desc: "Castle kingside in one game and queenside in another." },
  { key: "long_castle", name: "Long Castle", icon: "🏯", group: "feats",
    desc: "Castle queenside 10 times." },
  { key: "smothered_mate", name: "Smothered Mate", icon: "🐎", group: "feats", hard: true,
    desc: "Checkmate with a knight while the king is boxed in by its own pieces." },
  { key: "back_rank", name: "Back Rank Blunder… Theirs", icon: "🧱", group: "feats",
    desc: "Win by back-rank mate." },
  { key: "two_bishops", name: "Two Bishops", icon: "⛪", group: "feats", hard: true,
    desc: "Checkmate with king and two bishops against a bare king." },
  { key: "the_grinder", name: "The Grinder", icon: "⚙️", group: "feats",
    desc: "Win from a king and pawn versus king endgame." },
  { key: "flag_bearer", name: "Flag Bearer", icon: "🚩", group: "feats",
    desc: "Win on time." },
  { key: "down_to_wire", name: "Down to the Wire", icon: "⏳", group: "feats", hard: true,
    desc: "Win with under a second left on your own clock." },
  { key: "escape_artist", name: "Escape Artist", icon: "🪄", group: "feats", hard: true,
    desc: "Draw by stalemate while down at least a rook's worth of material." },
  { key: "fortress", name: "Fortress", icon: "🛡️", group: "feats",
    desc: "Draw by repetition while behind on material." },
  { key: "perpetual_check", name: "Perpetual Check", icon: "🔂", group: "feats", hard: true,
    desc: "Draw by repetition where your last six moves all gave check." },
  { key: "pacifist", name: "Pacifist", icon: "🕊️", group: "feats", hard: true,
    desc: "Win a game without capturing a single piece." },
  { key: "queen_sacrifice", name: "Queen Sacrifice", icon: "‼️", group: "feats", hard: true,
    desc: "Give up your queen and win within the next 10 moves." },
  { key: "full_house", name: "Full House", icon: "🏠", group: "feats", hard: true,
    desc: "Win a game with all 16 of your pieces still on the board at move 20." },
  { key: "no_time_wasted", name: "No Time Wasted", icon: "🏃", group: "feats",
    desc: "Win a game where every one of your moves took under 5 seconds." },
  { key: "clairvoyant", name: "Clairvoyant", icon: "🔮", group: "feats", hard: true,
    desc: "Win a game in which every move after your first was a premove." },
  // Mate by piece: the piece that made the mating move.
  { key: "mate_pawn", name: "Pawn Mate", icon: "♙", group: "feats",
    desc: "Deliver checkmate with a pawn." },
  { key: "mate_knight", name: "Knight Mate", icon: "♘", group: "feats",
    desc: "Deliver checkmate with a knight." },
  { key: "mate_bishop", name: "Bishop Mate", icon: "♗", group: "feats",
    desc: "Deliver checkmate with a bishop." },
  { key: "mate_rook", name: "Rook Mate", icon: "♖", group: "feats",
    desc: "Deliver checkmate with a rook." },
  { key: "mate_queen", name: "Queen Mate", icon: "♕", group: "feats",
    desc: "Deliver checkmate with your queen." },
  { key: "mate_king", name: "King Mate", icon: "♔", group: "feats", hard: true,
    desc: "Deliver checkmate by moving your king (a discovered mate)." },

  // ---- hidden ----
  { key: "oops", name: "Oops", icon: "🙈", group: "hidden", hidden: true,
    desc: "Resign on move 1." },
  { key: "hasty", name: "Hasty", icon: "🐌", group: "hidden", hidden: true,
    desc: "Lose on time in a rapid game with fewer than 10 moves played." },
  { key: "bongcloud", name: "Bongcloud", icon: "☁️", group: "hidden", hidden: true,
    desc: "Play Ke2 (or Ke7) on move 2 and win." },
  { key: "mirror_match", name: "Mirror Match", icon: "🪞", group: "hidden", hidden: true,
    desc: "Play a game where both sides' first 10 moves are symmetrical." },
  { key: "stalemate_sadness", name: "Stalemate Sadness", icon: "😭", group: "hidden", hidden: true,
    desc: "Stalemate your opponent while up a queen or more." },
  { key: "draw_master", name: "Draw Master", icon: "🟰", group: "hidden", hard: true, hidden: true,
    desc: "Draw 10 games in a row." },
  { key: "rating_rollercoaster", name: "Rating Rollercoaster", icon: "🎢", group: "hidden", hidden: true,
    desc: "Gain and then lose 100 rating points in a single day." },
  { key: "chatty", name: "Chatty", icon: "💬", group: "hidden", hidden: true,
    desc: "Send 100 chat messages." },
  { key: "rage_quit", name: "Rage Quit", icon: "😤", group: "hidden", hidden: true,
    desc: "Resign within two seconds of losing a piece." },
  { key: "mate_en_passant", name: "En Passant Mate", icon: "🫢", group: "hidden", hard: true, hidden: true,
    desc: "Deliver checkmate by capturing en passant." },
  { key: "mate_castle", name: "Castle Mate", icon: "🤯", group: "hidden", hard: true, hidden: true,
    desc: "Deliver checkmate by castling." },

  // ---- seasonal: only earned, and only shown, in their season ----
  seasonal("snowball", "Snowball", "⛄", "winter", [3, 5, 8], (n) => `Win ${n} games in a row this winter`),
  seasonal("deep_freeze", "Deep Freeze", "🧊", "winter", [1, 3, 5],
    (n) => `Win ${games(n, "game")} of Elemental Chess this winter in which you used Ice twice`),
  seasonal("under_the_tree", "Under the Tree", "🎄", "christmas", [1, 3, 5],
    (n) => `Win ${games(n)} at Christmas (24–26 December)`),
  seasonal("countdown", "Countdown", "🎇", "newyear", [12, 20, 30],
    (n) => `Play ${n} games over New Year (31 December – 2 January)`),
  seasonal("blossom", "Blossom", "🌸", "spring", [1, 2, 3],
    (n) => (n === 1 ? "Promote three pawns in one game this spring" : `Promote three pawns in one game, in ${n} games this spring`)),
  seasonal("spring_cleaning", "Spring Cleaning", "🧹", "spring", [1, 3, 5],
    (n) => `Win ${games(n)} this spring with every one of your opponent's pawns captured`),
  seasonal("pi_day", "Pi Day", "🥧", "piday", [1, 2, 3],
    (n) => `Win ${games(n)} that end${n === 1 ? "s" : ""} on move 31 or 41, in the week of Pi Day (11–17 March)`),
  seasonal("fools_gold", "Fool's Gold", "🤪", "aprilfools", [1, 3, 5],
    (n) => `Win ${games(n)} of Antichess, Gambling Madness or Duck Chess in the week of April Fools' Day (29 March – 4 April)`),
  seasonal("heatwave", "Heatwave", "🥵", "summer", [5, 15, 30], (n) => `Win ${n} bullet games this summer`),
  seasonal("long_days", "Long Days", "🌞", "summer", [30, 50, 70], (n) => `Play on ${n} different days this summer`),
  seasonal("chess_day", "Chess Day", "🌐", "chessday", [1, 3, 5],
    (n) => `Play ${games(n)} against a friend in the week of International Chess Day (17–23 July)`),
  seasonal("beach_read", "Beach Read", "📖", "summer", [50, 150, 300], (n) => `Solve ${n} puzzles this summer`),
  seasonal("harvest", "Harvest", "🌾", "autumn", [100, 250, 500], (n) => `Capture ${n} pieces this autumn`),
  seasonal("falling_leaves", "Falling Leaves", "🍁", "autumn", [1, 3, 5],
    (n) => (n === 1 ? "Checkmate a bare king this autumn" : `Checkmate a bare king in ${n} games this autumn`)),
  seasonal("haunted", "Haunted", "👻", "halloween", [1, 3, 5],
    (n) => `Win ${games(n)} of Fog of War, Hidden Armies, Hidden Fortress or Shadow Chess at Halloween`),
  seasonal("trick_or_treat", "Trick or Treat", "🎃", "halloween", [1, 2, 3],
    (n) => `Win ${games(n)} after being a queen down, at Halloween`),
];

const GROUPS = [
  { key: "milestones", title: "Milestones" },
  { key: "formats", title: "Modes & formats" },
  { key: "feats", title: "Feats" },
  { key: "hidden", title: "Hidden" },
  { key: "seasonal", title: "Seasonal" },
];

const BY_KEY = {};
for (const a of ACHIEVEMENTS) BY_KEY[a.key] = a;

function maxTier(a) {
  return a.tiers ? a.tiers.length : 1;
}

// Human description of one tier of an achievement.
// Named for this file: as browser globals, handicap.js's describe() must not
// clash with it.
function describeAchievement(a, tier) {
  if (!a.tiers) return a.desc;
  const t = Math.max(1, Math.min(tier || 1, a.tiers.length));
  if (a.tierDescs) return a.tierDescs[t - 1];
  return a.desc.replace("{n}", String(a.tiers[t - 1]));
}

// The run of a season (a SEASONS key) that `ymd` (a UTC 'YYYY-MM-DD') falls
// in, as { start, end } dates, both included; or null if out of season.
function seasonWindow(season, ymd) {
  const s = SEASONS[season];
  if (!s || typeof ymd !== "string") return null;
  const year = Number(ymd.slice(0, 4));
  const md = ymd.slice(5, 10);
  // The last day of February is the 28th in most years.
  const day = (y, m) => (m === "02-29" && new Date(Date.UTC(y, 1, 29)).getUTCMonth() !== 1 ? `${y}-02-28` : `${y}-${m}`);
  if (s.from <= s.to) return md >= s.from && md <= s.to ? { start: day(year, s.from), end: day(year, s.to) } : null;
  if (md >= s.from) return { start: day(year, s.from), end: day(year + 1, s.to) };
  if (md <= s.to) return { start: day(year - 1, s.from), end: day(year, s.to) };
  return null;
}

// The seasonal challenges that can be earned on `ymd`.
function activeSeasonal(ymd) {
  return ACHIEVEMENTS.filter((a) => a.season && seasonWindow(a.season, ymd));
}

// Whether `tier` of an achievement (1 for a one-shot one) is one of the hard
// ones, drawn in their own colour.
function isHard(a, tier) {
  if (a.hard === true) return true;
  return typeof a.hard === "number" && (tier || 1) >= a.hard;
}

// "Gold" etc. for a tiered achievement, or null for a one-shot one.
function tierName(a, tier) {
  if (!a.tiers) return null;
  return TIER_NAMES[Math.max(1, Math.min(tier, a.tiers.length)) - 1];
}

if (typeof module !== "undefined" && module.exports) {
  module.exports = {
    ACHIEVEMENTS, GROUPS, BY_KEY, TIER_NAMES, SEASONS, maxTier, describeAchievement, tierName, isHard, seasonWindow, activeSeasonal,
  };
}
