# LorChess — Design Notes

What the code does and, more importantly, why. This describes the **current
state**, not a plan: when a decision changes, change it here in the same
commit. How to install and run is in `setup.md`, how to deploy and
maintain it in `operations.md`; conventions for working in the
repo are in `docs/CLAUDE.md`.

LorChess is a chess web app. Signed-in users play **LorFish** (the built-in
engine) or **each other in real time**, with server-side clocks and Elo, in
standard chess, Chess960, Atomic, Pawn Wars, Crazyhouse, Antichess, King of
the Hill, Three-check, Horde, Racing Kings, Gambling Madness, Hand and Brain Duel, Fog of War, Shadow Chess, Capture the Flag, Hidden Armies, Hidden Fortress, Duck Chess, Shatranj, Rifle Chess, Chocolate Chess, WWII Chess or infinite chess, on a board with no edges, and in
teams of two: Bughouse and four-player chess. Around the games: puzzles, an
analysis board, achievements, friends, a leaderboard, spectating, in-game chat
and a promo-code membership. Node.js + SQLite on the server, vanilla JS in the
browser, no build step.

## Tech stack

- **Express 5** — static pages + REST API.
- **Socket.IO** — rooms, auto-reconnect, acks for real-time PvP (vs hand-rolling `ws`).
- **better-sqlite3** — single-file, synchronous, zero-ops. Schema written to port to Postgres later.
- **Raw SQL** via prepared statements in `src/db/queries.js`; no ORM.
- **express-session** + `better-sqlite3-session-store` — one session cookie serves REST and the Socket.IO handshake.
- **argon2** for password hashing.
- **Stockfish 19 (WebAssembly)**, vendored in `public/js/vendor/stockfish/`, for game review and the analysis board; it runs in the browser.
- **No bundler, no framework.** Static HTML pages with their scripts in `public/js/`.

## Engine: one file, three runtimes

`src/shared/chess.js` is a framework-agnostic `Chess` class: move generation,
legality, FEN, SAN, draw/mate detection, Chess960 castling from arbitrary
squares, and the Atomic, Pawn Wars, Crazyhouse, Antichess, King of the Hill,
Three-check, Horde, Racing Kings, Gambling Madness, Hand and Brain Duel, Fog of War, Shadow Chess, Capture the Flag, Hidden Armies, Hidden Fortress, Duck Chess, Shatranj, Rifle Chess, Chocolate Chess and Bughouse rule sets.
Infinite chess, whose board has no edges, has an engine of its own,
`src/shared/infiniteChess.js`; `src/shared/engines.js` gives each game the one
its variant needs. Four-player chess has a third, `src/shared/fourPlayer.js`, and WWII Chess, on a board ten squares across, a fourth, `src/shared/rifle10.js`. `src/shared/lorfish.js` is **LorFish**, a synchronous search
engine ported from a sunfish-derived Python original; its five levels are
labelled from about 200 to 1800 (see below). It depends tightly on `chess.js`.

Weaker play comes from choosing, not from a broken search. The root already
scores every move exactly, so a `temperature` option picks among them at random,
weighted by exp(−loss / T): small slips are common, dropped pieces rare, and a
mate the search sees is never passed up. Depth sets what the bot can see at all;
at depth 1 it never notices an opponent's quiet threat, the classic beginner
miss. `tools/lorfish/levels.js` plays settings against each other (`match`),
breaks down the mistakes each one makes (`profile`), and rates the levels
(`tournament`, then `fit`). The settings were chosen with small `match` runs;
the ratings come from one larger run.

Two things make the search faster without changing a move it plays, so the
ratings still stand. With no temperature, only a root move within the
tiebreak jitter's reach of the best so far (±10) can be picked, so only those
get an exact score. Every other move is searched in a window it quickly fails
low out of, and its score is then only an upper bound (`prune`, which
`getBestMove` turns on and `analyse` and the rating tools leave off). Killer
moves (`addKiller`) try the quiet move that last cut the search off at a ply
right after the captures. That reorders the search, never changes a score
that counts. Self-play checks against the full search found the same move at
every ply, depth 4 included. Advanced's median move in standard chess fell from
about 7 s to 3 s and its slowest from 51 s to 22 s (one game, Node). The
random tiebreak draws can come out in a different order after the search finds
a mate, so a seeded game run with and without `prune` can diverge after that
point. The move chosen from any one position never does.

Every rated game is a LorFish level against the vendored Stockfish, never two
LorFish settings or two Stockfish settings: players that share one evaluation
exaggerate the gaps between them (self-play, taking depth 2 as 1400, first
spread the levels far wider than Stockfish does). `sf<elo>` is Stockfish with
`UCI_LimitStrength` at that `UCI_Elo`, pinned at its label. Stockfish goes no
lower than 1320, so below it `sf1320r<pct>` plays a random legal move pct% of
the time: stepping stones with no rating of their own, linking a chain sf1320 –
Casual – r10 – Beginner – r35 – Novice. Games start from openings by a hot
depth-1 bot that full-strength Stockfish scores within ±50 cp
(`tools/lorfish/openings.txt`), each played twice with colours swapped, the
same ones for every pairing. `tools/lorfish/eloFit.js` fits every rating at
once by maximum likelihood, with intervals from resampling the openings. The
full report, the plans and every game are in
[`experiments/2026-10-ai-ratings/`](../experiments/2026-10-ai-ratings/README.md).

The run (Oct 2026, 7,740 games, Stockfish 100 ms a move) gave, with 95%
intervals: Novice 383 (338–428), Beginner 822 (785–858), Casual 1323
(1305–1343), Intermediate 1626 (1592–1662) and Advanced 1971 (1919–2026):
each 80–170 above what earlier runs of 20 games a level gave. The ratings are
on Stockfish's engine scale rather than a human one, so the labels in
`src/shared/aiLevels.js` are set 200 to 300 lower, closer to what the levels
would be rated on chess.com: Novice (~200, depth 1 at T=300), Beginner (~600,
depth 1 at T=120), Casual (~1000, depth 1 at T=10), Intermediate (~1400,
depth 2) and Advanced (~1800, depth 4). That offset is a judgement, not a
measurement. The lite build probably plays below its `UCI_Elo`, which would
make the measured ratings read high. The intervals grow down the chain, and
they leave out how far Stockfish's own labels are off. Games still going at
300 plies count as draws; 104 did, 67 of them Novice's, and dropping them puts
Novice at 364 and moves no other level more than 4.

Novice was then made to err more like a beginner (December 2026,
`experiments/2026-12-human-novice/`). Sampling alone never missed a mate it
saw, and left a free piece about as often as it took it, both unlike a
200-rated player. `LorFish.humanPick` adds two habits for a level that sets
them: `grab`, the chance it takes a free piece (a knight or more, scoring at
least 75% of its value above the best move that captures nothing), and
`missMate`, the chance it overlooks every mate that turn. Novice takes free
pieces 80% of the time (85% measured, against 31% before) and overlooks mates
half the time. With them, at T=300 it beat the old Novice by 68 Elo, and at
T=400 lost by 45; T=360 was +30, so it plays at T=375, between them, to stay
the old Novice's strength (interpolated, not measured). A third habit came
after that match: `missThreat`, the chance it overlooks a mate in one it sees
coming that turn. Each move that allows one is then scored by the board it
leaves (the static evaluation), as if the mating reply weren't there. Before
it, a mate the search saw coming was always dodged; a 200-rated player walks
into many. Novice overlooks them half the time. That cost it about 26 Elo
(`experiments/2026-12-novice-threats/`): at T=300 it now beat the old Novice
by 42 and at T=360 lost by 27, so it plays at T=335, where a line between
them crosses zero (interpolated, not measured). The four-player and
infinite-chess searches have no `humanPick`: their Novice is only the hotter
sample.

Dead-material detection follows the variant: in Atomic, opposing bishops on
the same square colour can explode a king and must not trigger the standard
bishop-ending draw. The Atomic material cases follow the
[python-chess variant reference](https://python-chess.readthedocs.io/en/latest/_modules/chess/variant.html#AtomicBoard.has_insufficient_material).

Repetition keys include en passant only when a legal capture exists. An
uncapturable FEN target, including one blocked by a pin, does not distinguish
otherwise identical positions; FEN output still preserves the original target.

**Crazyhouse** keeps captured pieces in `chess.pockets`, to be dropped back on
the board. Like the rest of the position, the pockets are set up by `reset()`
and `loadFen()`, never by `setVariant()`. A captured promoted piece goes back
as a pawn, so promotions carry `promoted: true`. FEN writes both as
python-chess does: the pockets in brackets after the board (`…/RNBQKBNR[Qnp]`,
White's pieces first) and `~` after a promoted piece. No brackets means empty
pockets, so the standard start FEN opens a Crazyhouse game. The pockets and the
promoted marks are part of the repetition key.

`legalMoves()` adds a drop (`{ from: null, to, drop }`) for every piece in hand
on every empty square, never a pawn on the first or last rank; in check only
blocking drops are legal. Drops are reached through `findDrop(type, to)`, never
`findMove`, and written `N@e4` in both UCI and SAN, pawns as `P@e4`. A pawn
drop resets the 50-move count, like a pawn move. Nothing leaves the game, so
the material is dead only in a set-up position with bare kings or one minor
piece between both sides, and a flag always loses otherwise: a bare king can
capture something and mate with it.

Crazyhouse is casual only for now (`rateable: false` in `variants.js`,
enforced by the lobby's offers, by quick match and again in `startMatch`,
where every game is created): a rated variant gets a rating of its own (see
"Ratings" under "Real-time PvP"), and a new one shouldn't until its games are
trusted. It opens from the standard setup but
takes no handicap yet (`standardSetup: false`) until odds have been tried with
pockets.

On the game page the two captured-piece strips show the pockets instead
(opponent's on top, yours below; no material count, since nothing is lost).
Your own pocket pieces are picked up by a click or a drag: `boardDrag.js`
takes optional `sources`, elements outside the board whose pieces carry a
`data-drag-from` key (`"@n"`), handed to the page in place of a square. On
the opponent's move a pocket piece can be queued as a pre-drop (see
"Premoves"). Spectators see the
same strips, unusable; the replay shows each side's pocket as it stood at the
ply on show; the lobby's thumbnails (`miniBoard.js`) draw only the board. The
game page's PGN carries a `[Variant "…"]` tag for every variant but Standard,
so a reader doesn't take a drop, or an Atomic capture, for an illegal move.

**Antichess** follows Lichess's rules. A capture is compulsory whenever there
is one: `antichessMoves()` keeps only the captures when there are any. The king
is an ordinary piece (no check, no mate, it can be taken), pawns may also
promote to a king (`k` in UCI, `=K` in SAN), and there is no castling, whatever
a FEN claims. The engine matches Lichess's own perft counts (scalachess's
`antichess.perft`, in `test/unit/antichess.test.js`).

The side to move wins with no piece or no legal move left, ahead of any draw;
the server records those wins as `"all pieces lost"` or `"no moves"`
(`terminationOf` in `socket.js`). Otherwise the 50-move rule and threefold
repetition draw as usual. Dead material is the clear-cut case only: nothing
but bishops, each side's on one square colour and the two sides on opposite
colours, so nothing can ever be taken. Lichess also counts some positions with
blocked pawns, and draws some knight endings on a flag; here those play on, and
a flag otherwise loses.

Like Crazyhouse it is casual only for now (`rateable: false`) and takes no
handicap. It opens from `ANTICHESS_START`, the ordinary setup without castling
rights, which the catalogue repeats as its `startFen`.

On the game page the promotion dialog offers a king too. Picking up a piece
that can't move because a capture elsewhere is compulsory sets `captureHint`
in `ui.js`: the status line says "You must capture" and the pieces that can are
ringed (`.must-capture`) until the selection changes. A win reads "White wins
with no pieces left" / "with no moves left" on the game page and in the replay,
and neither page shows a material count, since being up material is no help.

**King of the Hill** follows Lichess's rules: ordinary chess, and a king that
reaches the centre (d4, e4, d5 or e5, `HILL_SQUARES`) by a legal move wins on
the spot, recorded as `"king in the centre"`. The move list ends there, so the
game is over ahead of any draw, and a check the king uncovers on its way in is
written `+`, not `#`: it is not mate. Mate still wins and the usual draws
apply, except that material never runs out, since a bare king can still walk
to the centre: `isInsufficientMaterial` is always false, and a flag always
loses. Move generation is standard chess's (the perft counts match until a
king can reach the centre). It opens from the standard setup and takes a
handicap like Atomic, since a handicap leaves the rule alone. It is casual
while it is new, and Stockfish's review can't judge it. The game page rings
the four centre squares in gold (`.hill`) and says "White wins: king in the
centre!".

**Three-check** follows Lichess's rules: ordinary chess, and giving check a
third time wins, recorded as `"three checks"`. Mate still wins, and names the
ending when the third check also mates, as on Lichess. The checks are part of
the position. `checks` counts each side's, `makeMove` adds one whenever a move
leaves the other side in check, `undoMove` takes it back, and `positionKey`
includes them, so one check from winning is not a repetition of the same board
with none. FEN writes the checks each side has left to give, Lichess's way, as
a field after the en passant square (`… KQkq - 3+3 0 1`). A FEN without the
field has none given, so the standard start opens a game, and a malformed one
is refused. Once the third check is given the move list is empty, like any
finished game's; `isCheckmate` asks for the moves there would have been
(`movesPastTheEnd`) to tell a mating third check from a plain one, and SAN
writes `+` for the plain one. Any piece but a king can give check, so only bare
kings are dead material, and a side with one can still win on a flag. It
opens from the standard setup and takes a handicap, is casual while new, and
can't be reviewed. The game page shows "Checks: White 1 of 3 · Black 0 of 3"
under the turn line.

**Horde** follows Lichess's rules: Black's usual army against 36 white pawns
and no white king (`HORDE_START`, its own fixed start). Black wins by taking
every white piece, promoted ones included, recorded as `"horde captured"`
(`hordeCaptured`); White wins by mate. White has no king, so it is never in
check and every one of its pseudo-legal moves is legal; only Black castles. A
white pawn on the first rank may step two, as on the second, but sets no en
passant square, which is what Lichess (and python-chess, whose `horde.perft`
counts the tests match) does. A side with no move is stalemated, White as well
as Black. Lichess also draws some thin endings as insufficient material, and
spares a flagging side's opponent there; here material never runs out and a
flag always loses, leaving those endings to the fifty-move rule. The sides
are unequal by design, so no material badges; casual while new, no review,
and no handicap (`standardSetup` is false). The game page says "Black wins:
the horde is captured!", the replay "Black wins by capturing the horde".

**Racing Kings** follows Lichess's rules: no pawns, both armies on the first
two ranks (`RACING_KINGS_START`, its own fixed start, which `reset` builds),
and the first king to the eighth rank wins, recorded as `"race won"`. No move
may give check, so the legality test also asks whether the move attacks the
other king; no king is ever in check and nothing is mate. White moves first,
so a white king there first leaves Black one move: the game goes on only if
Black's king has a legal move onto the eighth rank, and ends drawn
(`"race drawn"`) if it takes one. `raceOutcome` decides all of it, and while
it asks for Black's moves it sets `ignoreRace` so `legalMoves` doesn't ask
it back; once the race is decided the move list is empty. The perft counts
match python-chess's `racingkings.perft`. A FEN with a pawn is refused, and
castling rights are ignored. A side with no move is stalemated; material
never runs out, as a bare king can still race, so a flag always loses. It is
casual while new and can't be reviewed. The game page rings the eighth rank
as King of the Hill rings its centre (`hill`) and says "White wins the
race!"; the replay "White wins the race".

**Shatranj** is chess as it was played in Persia and the Arab world about a
thousand years ago, by its usual modern rules. It opens from the ordinary
setup with no castling (`SHATRANJ_START`, which the catalogue repeats as its
`startFen`). The ferz, where the queen stands, steps one square diagonally;
the alfil, where each bishop stands, jumps exactly two squares diagonally,
over anything, so it can only ever reach 8 squares. Pawns step one square,
never two (so there is no en passant), and promote only to a ferz. Both keep
the queen's and bishop's letters (`q`, `b`), so FEN, UCI, SAN, the move
history and the piece pictures need nothing new; only move generation
(`pseudoMovesFrom`) and `isAttacked` read them differently, and the game
page's premove shapes. Mate wins; so does stalemate, for the side that gives
it; and so does baring the other king (`bareKingWinner`, recorded as
`"bare king"`). A side whose king is bared has its one move to bare the
other's back, which leaves two bare kings, dead material, a draw; if it can't,
or doesn't, it has lost. `bareKingWinner` asks for that move with `ignoreBare`
set, so `legalMoves` doesn't ask back. Once a bare king has lost the move list
is empty, and the check that bared it is written `+`, not `#`. Any piece can
still bare a king, so only two bare kings are dead material, and only a bare
king can't win on a flag. LorFish values the ferz at 150 and the alfil at 110
(`shatranjValues`, `valuesOf`), and doesn't drive at a lone-king mate, since a
lone king has lost already. The game page and the replay count material with
the ferz as 2 and the alfil as 1. A promotion needs no dialog, as it can only
be to a ferz. The material badges count a queen as nine, so they're off, and a
ferz or alfil mate isn't a queen or bishop mate for the badges. Casual while
new; no handicap, no review.

**Rifle Chess** is ordinary chess in which a capture is a shot: the piece
that captures stays on its square and its target is removed. `makeMove`
leaves the shooter where it is and marks the history entry `shot`, which
`undoMove` reads to put the target back; en passant shoots the pawn that
passed. A pawn that shoots onto the last rank stays a pawn, so a pawn's
capture onto it has no promotion. Everything else is the usual chess: the
squares a piece attacks are the ones it could shoot, so check, mate,
castling through check and dead material need nothing new. A king may shoot
a defended piece next to it, since it never stands on that square, and a
pinned piece may shoot along its pin. A shot is still a move by its piece,
so a king or rook that shoots gives up castling. Moves are written as
usual: `Bxe5` is a bishop shooting e5 and staying put. LorFish needed no
change: it has no static exchange shortcut, and its capture search makes
each capture, so it sees that a shooter can't be taken back. The game page
draws a shot as a line from the shooter to its target (`shot` in the move
animation, `.shot-line`), with the target fading; nothing slides, and the
promotion dialog opens only for a move that has one. It opens from the
standard setup and takes a handicap; casual while new; no review.

**Chocolate Chess** is ours: a piece left standing melts. Every piece starts
wrapped and can't melt until its first move, which starts its timer of its
owner's moves, 8 (12 for a pawn); every later move with it refills it
(castling starts or refills the rook's, a promotion starts the new piece's).
Each move counts down the mover's other unwrapped pieces, and one that
reaches 0 melts away whole, into a puddle; the king never melts. No piece
may land on a puddle, though sliders cross it and knights jump it, and it
blocks no line; it dries after its owner's next three moves.
- *Why wrapped, and why whole.* The first rules melted every piece from the
  start, a step at a time (queen to rook to bishop to pawn to puddle). Since
  only one piece moves a turn, everything left on the back rank melted
  together around each side's eighth move, whoever played well. Wrapping
  makes melting the price of developing a piece, which is a choice, and a
  melt that takes the whole piece leaves one thing to watch, its timer.
- *When a piece melts* is the one real choice. At the start of its owner's
  turn would let a melting pawn open a line onto the *other* king while it
  is the owner's move, a position chess can't have. So melts are part of the
  move that runs the timer out, and the usual legality test (make the move,
  is the mover's king attacked?) covers them: a melting piece that shields
  your king must be moved, or the line covered, and a melt that opens a line
  onto the other king is a discovered check, which can mate.
- *In the engine* (`isChocolate`): `melt` holds each square's timer (null
  for a piece still wrapped, a king or an empty square), `puddles`
  `[{ sq, c, left }]`. `meltAfter`, called by `makeMove` before the turn
  passes, does the counting and the melting, and keeps the old timers,
  puddles and each melted piece on the history entry for `undoMove`. No
  castling right needs ending: a rook with a timer has moved. A melt
  resets the fifty-move count, as a capture does. `legalMoves` is the
  ordinary list less the moves that land on a puddle (a castling king's and
  rook's squares both count). Timers and puddles are part of `positionKey`.
  A FEN carries neither (a loaded position has every piece wrapped), so,
  as in Shadow Chess, a game is always replayed from its moves.
  `meltList()` gives the timers, the pieces still wrapped, the puddles and
  what the last move melted, for drawing.
- *The boards* (`gridBoardView.js`, `replay.js`) draw through
  `chocolateMarks.js`: a piece still wrapped has a gold foil glint, one with
  3 moves or fewer left goes soft and brown with its timer in the corner
  (every piece says where it stands in its tooltip), a puddle is a pool of chocolate with its time, and a square the
  last move melted drips once. Thumbnails, drawn from a FEN, show the
  pieces as they are but no puddles.
- *LorFish* plays it through `legalMoves`, so it sees a melt as far as it
  searches. Beyond that, `LorFish.meltTerm`
  charges a piece with 1, 2 or 3 moves left MELT% (50), a quarter of that or
  a ninth of its value, so it keeps the timers apart rather than letting
  several run out at once. Under the first rules (a step down, no wrapping)
  it scored 62-63% against itself without it, at 25, 50 and 100 alike, over
  100 depth-2 games each, and 65% over 48 at depth 3
  (`experiments/2026-12-chocolate-melt`); it has not been measured again
  under the present ones.
- Casual, from the standard setup, a handicap allowed (every piece starts
  wrapped), no review; no material badges, since material melts away without
  a capture. Its badge is `chocolate_wins`, "Chocolatier". Tested in
  `test/unit/chocolate.test.js`, `test/integration/chocolate.games.test.js`
  (the server melting, and refusing a move onto a puddle) and
  `test/browser/chocolate.test.cjs`.

**WWII Chess** (the key `rifle10`: it was Rifle Chess 10x10 at first, and kept its key) is ours: Rifle Chess on a board of ten files (a–j)
and ten ranks, with the army bought and set up as in Hidden Fortress and
played by Hidden Armies' rules, but in the open. It has an engine of its own,
`src/shared/rifle10.js` (`Rifle10`), as chess.js reads an 8x8 board
throughout; `engines.js` gives it to the variant key `rifle10`.

- **Rules.** A capture is a shot, as in Rifle Chess: the target goes, the
  shooter stays (`makeMove` leaves it; the history entry keeps the target for
  `undoMove`). Shooting the king wins (`"king captured"`); there is no check,
  so every move is legal and `inCheck` is always false; no castling and no
  en passant; a pawn steps two from its own second rank only, promotes by
  stepping onto the last rank, and one that shoots onto it stays a pawn. A
  side with no legal move has lost (`"out of moves"`); threefold, fifty moves
  and two bare kings draw. A flag loses unless the other side has only its
  king (`hasMatingMaterial`: any piece besides the king).
- **The board.** Squares are numbered `rank * 10 + file` (a1 = 0, j10 = 99).
  A FEN has ten ranks of ten, a run of ten empty squares written `10`, and
  always `-` for castling and en passant. Moves are stored as names, like
  everyone else's, `e2e4` or `j9j10q`, which can't be told from an 8x8 move
  by the text: `formatUci` writes a move that says it is on a board 10 files
  wide (`files: 10`, set by the engine on each move), `moveFromUci` hands the
  text to the engine's own reader (`moveFromText`, as four-player chess has),
  and `parseUci(text, 10)` reads one without an engine (the seasonal
  "blossom" count).
- **The army.** Bought on 53 points (pawn 1, knight and bishop 3, rook 5,
  queen 15; the king free): the usual army here, ten pawns, three knights,
  three bishops, two rooks and a queen (`rnbnqkbnbr` behind the pawns),
  costs exactly that. A setup is the three nearest ranks, 30 characters, the
  back rank first, files a to j (`Rifle10.setupError`: one king, the cost
  within the budget, a piece besides the king, no pawn on the back rank). A
  random one is one of a few armies, the king on the back rank behind pawns.
- **Setting up** is the setup phase of Hidden Armies (the catalogue's
  `freeSetup`, two minutes, `setup:submit`, `setup:done`), without
  `hidesArmies`: once both are in, everyone is sent the start, as for
  Elemental Chess's drafts. The server and the pages ask
  `setupRules(variant)` in `engines.js` for a variant's setup rules, so they
  need not know which engine holds them. The page's setup board is Hidden
  Fortress's palette with a king for the flag and no mines, at the
  variant's prices (`Rifle10.COST`; "Army: 51 of 53 points · HQ ✓").
- **The WWII army.** The pieces are WWII units (`Rifle10.UNIT_NAMES`): the
  king the HQ, the queen a heavy tank, a rook a tank, a bishop an artillery
  gun, a knight a jeep, a pawn infantry: all ground forces. Moves are
  written with chess's letters and the engine's keys (`"king captured"`)
  stay. Four units move unlike their piece, so that each fights as it
  would on a battlefield:
  - *Infantry* shoots forward up to two squares (`RIFLE_RANGE`), straight
    ahead or diagonally, the nearer one empty for the further shot: a
    rifle's reach, so infantry threatens without having to close in. It
    shot only diagonally at first, as a pawn takes; a rifleman fires where
    he faces, so two infantry face to face are a firefight, not a locked
    pair, and whoever moves first shoots. It still steps forward only onto
    an empty square. It may also
    step one square left or right onto an empty
    square, never back: it can sidestep a tank's line or a barricade, and
    every advance still commits it. Only a step forward or a shot restarts
    the fifty-move count, so stepping to and fro can't stretch a game. Two
    infantry may now step to the same square (one aside, one forward), so
    such a step is written with its file (`ef4`), as a shot is.
  - *Artillery* steps one square any way onto an empty square, and shoots
    only from afar: an enemy exactly two or three squares away
    (`ARTILLERY_RANGE`) along a rank, file or diagonal, over anything in
    between, never one beside it. Indirect fire: a wall of pieces doesn't
    stop it, and it is helpless up close.
  - The *heavy tank* shoots as a queen, at most three squares
    (`HEAVY_RANGE`), and moves as one, at most two (`HEAVY_MOVE`). It was a
    bomber first, which flew over a ground war; a slow, armoured queen fits
    it. It moved three squares at first, and decided the game by raiding
    the HQ ([experiments/2026-12-wwii-unit-values](../experiments/2026-12-wwii-unit-values/README.md));
    slowed to two, it still shoots as far.
  - A *tank* moves and shoots as a rook, but at most four squares
    (`TANK_RANGE`): unlimited, armoured and cheap, it outreached the heavy
    tank and won games alone.
  - *Tanks and the heavy tank* are armoured. A tank, heavy tank or
    artillery destroys one with a shot; infantry, a jeep or the HQ only
    damages it (`Rifle10.damages`), and a second shot, from anything,
    destroys it. At first armour stopped light guns altogether, which made
    tanks all but untouchable. Damage is never repaired and changes nothing
    else; the piece carries it (`hurt`), the move says it (`damage`), and
    the history entry keeps the damaged piece (`damaged`, with `captured`
    null) for `undoMove`. A FEN gets a seventh field, the damaged units'
    squares (`e5,c7`), only when there are any, so every other FEN is as
    before; `positionKey` includes them. A damaging shot is written as any
    shot (`dxe6`) and starts the fifty-move count again; the seasonal
    "harvest" count, which counts the `x` in a move, counts it too. The
    board darkens a damaged unit, with smoke over it (`.square.hurt`), and
    so do the replay and the lobby's thumbnails (`MiniBoard.hurtOf` reads the
    FEN's seventh field; `.mini-square.hurt`).
  - *Barricades* are bought at setup, a point each, at most four
    (`Rifle10.BARRICADES`), and placed on the player's three ranks. They are
    no one's: a piece `{ t: 'x', c: 'n' }`, written `*` in a setup and a FEN
    (as Hidden Fortress writes its mine in a setup), drawn `wwii/nX.svg`, a
    Czech hedgehog on sandbags. Nothing moves onto or through one, and a
    line shot stops at it; artillery fires over it, as over anything. A
    tank, heavy tank or artillery may shoot one down (a capture, which the
    captured trays leave out); infantry, jeeps and the HQ can't. They count
    as no material: two HQs and barricades draw. `setupOf` reads a side's
    barricades back off its own ranks, so `isSetupFen` holds with them. A
    random setup buys two, one army in five, for two infantry, and puts
    them on the front rank; LorFish counts one beside its HQ as shelter.
    It shoots barricades down when the line behind them is worth having
    (each side about once in two games with two barricades each); a term
    counting a barricade against the side whose shot it blocks
    (`LorFish10.BLOCKED`, off) played no better
    ([experiments/2026-12-wwii-barricade-shots](../experiments/2026-12-wwii-barricade-shots/README.md)).

  The prices are chess's but for the heavy tank, 15 rather than 9, and the
  budget went from 47 to 53 with it, so the usual army still costs exactly
  the budget. LorFish's self-play ([experiments/2026-12-wwii-unit-values](../experiments/2026-12-wwii-unit-values/README.md))
  found the heavy tank decided the game: four games in five ended with one
  taking the HQ, a side without it scored 6%, and at 9 points an army of
  five beat the usual one 95% of the time (90% at depth 3). At 15, a
  second heavy tank in place of three jeeps and two artillery scores about
  50% at depth 3; at depth 2, where LorFish plays little but the heavy
  tank, buying more of them still pays. The other prices are untested
  beyond that: a tank, a jeep, an artillery and three infantry each cost
  about 50 Elo at depth 3, too close to tell apart. One random army buys two
  heavy tanks. These rules came
  in place, a day after the variant was added, so a game played under the
  first rules may not replay. The words a player reads say the units: the
  setup palette ("Tank 5", "Barricade 1"), the setup errors, the status line and the result
  card ("HQ destroyed": `ResultCard.HOW_BY_VARIANT`), the replay, the rules.
  The pictures are the variant's own look (`VARIANT_LOOKS` in `looks.js`,
  under "Look and feel"), whatever set the player has chosen; the board is
  the player's own style.
- **The page.** `useVariant` swaps in the engine and a grid board view ten
  squares across (`GridBoardView` with `size: 10`; `.board.ten`); the
  replay draws the same, and the lobby's thumbnails read a 10-rank FEN
  (`.mini-board.ten`), all with the class `wwii` for its look. Premoves go where the piece could reach on an empty
  board (`Rifle10.premoveTargets`).
- **Shots on the page.** A shot is drawn as the unit that fired it would
  fire (`playWarShot` in `boardAnimation.js`; the plan carries the shooter's
  type as the animation's `shot.by`): a flash at the gun, then a tracer
  (infantry), a burst of three (a jeep or the HQ), a thick tracer and a
  recoil (a tank or the heavy tank), or a shell lobbed in an arc over what
  is between (artillery, which fires over pieces: a straight line would say
  otherwise); then a burst of fire and smoke where it lands, and what it
  destroyed darkens and shakes before it goes, or what it damaged shakes
  and stays. The flight takes longer the further the shot goes, the whole
  about 0.45 s for three or four squares; other moves still slide in
  0.2 s. Rifle Chess keeps its plain line, and reduced motion still shows
  no animation. The replay plays a shot the same way, stepping one move
  forward.
- **LorFish** (`src/shared/lorfish10.js`, `LorFish10`) is LorFish's search
  over this engine, as `LorFishInfinite` is over infinite chess's: negamax
  with alpha-beta, a capture search of shots, killer moves, the pruned root,
  the jitter and the temperature (no `humanPick`). A king gone or no move
  left scores as mate. Its evaluation: material (a damaged unit at 0.7 of
  its value), pawns by their advance
  (more when passed), jeeps and artillery nearer the middle (the heavy tank
  counts 1400, about three tanks as self-play measured it; at 1400 LorFish10
  beat itself at 800 by 58 Elo at depth 2 and 78 at depth 3,
  [experiments/2026-12-wwii-lorfish-values](../experiments/2026-12-wwii-lorfish-values/README.md)),
  and the king's ranks and files left open
  to enemy tanks (they shoot four squares), its shelter, enemy
  artillery and heavy tanks within four squares (a step from shooting it,
  over the shelter for artillery), and how far up the board it has come. Its Advanced
  (depth 4) takes about 0.35 s a move (Node, at most about 1 s in ten
  moves; about 0.17 s now, as artillery and the heavy tank have fewer moves
  than a bishop and a queen).
  Before artillery and armour, in
  self-play, from random setups, Beginner beat Novice 16.5/20, Casual
  Beginner 16.5/20, Intermediate Casual 13.5/20 and Advanced Intermediate
  9/10. After, a short check (depths without jitter) kept the order: depth 2
  beat depth 1 10/10, 3 beat 2 19.5/24, 4 beat 3 3/4 (with the tank's four
  squares); with damage, 7/10, 15/16 and 4/6, with a damaging shot about
  every 2 games; with barricades in the random setups, 12/12, 15.5/16 and
  11/18 (it was thought then that LorFish never shoots one down; it does,
  a side about once in two games with two each, once a game with four:
  experiments/2026-12-wwii-barricade-shots); with
  infantry stepping aside, 10/12, 14.5/16 and 18.5/32: depth 4's edge over
  3 is thin now, and worth a longer run. With the rifle's two squares,
  10.5/12, 15/16 and 11.5/20; depth 4 averages 0.22 s a move, its slowest
  2.9 s. With the slow heavy tank, the straight shot and the heavy tank at
  1400: 38/40, 52.5/60 and 27/30, so depth 4 is clearly ahead again. Timed
  move by move on an idle machine, depth 4 averages 0.88 s, its slowest
  3 s; the same measure gave 0.72 s before those changes, so the 0.22 s
  above was measured another way.
- Casual, no handicap, no review. No material badges (the armies differ by
  design) and no move badges (they replay an 8x8 board): its games earn the
  record's feats and the stats. Win badge: `rifle10_wins`, "Field Marshal".

**Gambling Madness** is ours: ordinary chess, but each turn the side to move is
dealt a piece type at random and may move only a piece of that type (castling
is a king move, a promotion a pawn's). The deal is drawn from the types with
a legal move (`movableTypes`), each as likely as the others, so a type with
nowhere to go is never dealt and a turn is never wasted. Check is ordinary:
in check only a type that can answer it has a legal move, so only such a type
is dealt, and with none it is mate. Every ending is ordinary chess's.
- *In the engine* (`isGambling`): `dealt` is the type, or null until the turn
  is dealt. While it is set, `legalMoves` for the side to move keeps that
  type's moves only, so everything that asks what may be played — `findMove`
  on the server and the page, the hints, premoves, LorFish's root — gets the
  rule without knowing it. `deal(t)` takes only a movable type; `dealRandom`
  draws one, given a picker (`pick(n)`, a whole number below n; the server
  passes crypto's `randomInt`). A move clears the deal and `undoMove` puts it
  back. What asks about the position rather than the turn ignores the deal
  (`movesIgnoringDeal`): the deal itself, and the repetition key, so the same
  board counts as a repetition whatever was dealt. Mate and stalemate need no
  care: a dealt type always has a move. FEN writes the deal as a seventh field
  (`… KQkq - 0 1 n`, `Chess.dealtIn`); `loadFen` takes it only if that type
  can move here, else leaves the turn undealt.
- *Who deals.* Between people, only the server (never trust the client):
  `rooms.dealTurn` as the game starts (`matchmaking.startMatch`) and after
  every move (`playMove`, before the position is written, so `current_fen`
  and `fen_after` carry it). `move:made` and the game state carry `dealt`. A
  move with another type is refused saying which was dealt ("This turn you
  must move a knight."). A room rebuilt after a restart keeps the stored deal
  (`Chess.dealtIn(current_fen)`), so a restart is no second deal; only a
  stored deal that can't move is dealt again. Against LorFish the page deals
  (`dealTurn` in `ui.js`, `Math.random`), for both sides, and a resumed game
  keeps the deal stored with its position; the worker is sent the deal with
  the moves, which can't carry it.
- *LorFish* needs nothing of its own: at its root `legalMoves` is the dealt
  type's, and after its move the deal is clear, so it assumes the other side
  may move anything. Averaging over the other side's possible deals would
  play better and cost about five times the search.
- *The game page* shows the deal in a badge under the turn line, the dealt
  piece in the mover's colour ("You must move a knight"), and on your turn
  only that type can be picked up. A premove may be any piece, since the next
  deal isn't known; it is played if it uses the type dealt when its turn
  comes and dropped if not, by the usual legality test. The replay needs no
  deal of its own: each move's piece is the type it was dealt.
- *The wheel* (`public/js/dealWheel.js`) spins over the board for each new
  deal, both sides' turns: one equal slice per movable type, so it shows the
  real odds, stopping on the type already dealt. It is only a show: the deal
  is made first, the board stays usable, a click on the board takes the wheel
  away (a capture-phase `pointerdown`, which redraws only the badge so the
  click still reaches its square), and the clock runs as usual; it spins for
  900 ms, under LorFish's quickest reply, so LorFish's wheel stops before its
  move lands. The badge appears once the wheel has gone. It doesn't spin for
  a premove played at once, for a deal restored by a reload (except White's
  first in a game between people, the server's own deal), after an undo, or
  with the system's "reduce motion"; a switch on the Customize page turns it
  off in that browser (`localStorage`, `lorchess.dealWheel`).
- Casual, from the standard setup, a handicap allowed; no review (Stockfish
  plays ordinary chess); material and move badges as in standard chess; its
  win badge is `gambling_wins`, "High Roller". Being a two-player variant, it
  is one more win "Jack of All Trades" asks for.
- Tested: the engine and LorFish (`test/unit/gambling.test.js`), the server's
  deals (`test/integration/gambling.games.test.js`), and in Chromium
  (`test/browser/gambling.test.cjs`) a game against LorFish and one between
  two people, premoves played and dropped.

**Fog of War** (chess.com's rules) hides from each side whatever its pieces
can't reach: it sees its own pieces and the squares they can move to, and
both squares each pawn attacks (chess.com's page says only "where their
pieces can legally move"; ours adds a pawn's diagonals, empty or not, since a
pawn takes where it doesn't move and its player should see what it guards
and whether it can take). There is no check or mate: a
king may step into attack and castle out of, through or into it, and taking
the king wins (`king captured`). Nor is there stalemate: chess.com's rule is
that a king with only attacked squares must step onto one. chess.com's page
leaves some things unsaid, and these are ours: en passant is played as usual,
the side that can take seeing both the square and the pawn; a side with no
move at all (every piece blocked) draws (`no moves`); threefold repetition
and the fifty-move rule draw as usual; and material never runs out, since a
bare king can still take a king that blunders into it.
- *In the engine* (`isFog`): `legalMoves` is every pseudo-legal move, none
  once a king is gone. `visibleSquares(c)` is what `c` sees on the real
  board, everything once a king is taken. `fogView(c)` is the position as `c`
  sees it, `{ fen, visible }`: unseen squares empty, `c`'s castling rights
  alone, an en passant square only if `c` can take there, the fifty-move
  count at nought (it would say when the other side last moved a pawn or
  captured). A FEN may lack a king, taken or out of sight.
- *The view is enough to move from.* `loadFogView` loads a view and sets
  `fogVisible`; the moves then go only to squares seen, and a pawn's double
  step only over a square seen. Those are exactly the real moves, with the
  same SAN: a square a piece passes over is one it could stop on, so seen if
  empty, and the first piece in its way is one it could take, so seen too.
  A hidden piece is only ever in the way of a pawn's step, which the two
  rules catch. So the game page never needs the real board to offer moves,
  hints or SAN, and the server never sends it. A view never ends the game
  (`isGameOver` is false on one): the server's real board does.
- *On the server* the real board never leaves it while a game between people
  is on. Everything that shows the position goes by side, never to
  `game:<id>`: each player's sockets join `game:<id>:sees:<colour>` (their
  own), each spectator's the side they chose with `game:watch` (`side`,
  White's unless Black's is asked for; asking again switches). `move:made`
  goes to each side as it sees the move (`fogMoveFor`): the mover's own in
  full; the other side's with the square it left only if that side saw a
  piece there, the square it went to only if that side sees it now, and no
  promotion or SAN; the position as `view` (and `fen`, the view's), never the
  real FEN. The game state on join or watch (`fogState`) is the side's view,
  its own moves' SAN with null for the other side's, and no move list to
  replay (each move is a whole board). `game:over` carries `final`, the whole
  game (FEN, SAN, moves), and a finished game's state is whole like any
  other's. What carries no position (clocks, draw offers, the spectator
  count, chat) goes to the game room as ever. A rebuilt room after a restart
  is the same real board, so nothing changes there.
- *Around the board*: `GET /api/games/:id` for a live game (asked by one of
  its players: no one else may read it) returns that player's view as
  `current_fen` and `fog_view`, and no moves, each of which holds the whole
  board; the game lists null a live game's `current_fen`; the lobby lists it
  without a preview (`fen` and `last` null). Against LorFish none of this
  applies: the page holds the whole game anyway.
- *The game page* (`ui.js`) never holds the real board of a game between
  people: the board is the last view the server sent (`loadFogView`), so
  the hints, premoves and SAN of your own moves come from it. Each
  `move:made` loads the new view (`applyFogMove`): your own move slides as
  any move does; the other side's slides only if both ends were seen, else
  its piece just appears or goes, and its square is marked where seen. The
  board view (`gridBoardView.js`, `fog`) greys every square not seen. The
  other side's moves are "?" in the PGN; no captured-pieces strip, which a
  view has no history to count from; a capture sounds when you take or lose
  a piece. A spectator watches through White's eyes, the board that way up,
  and "Watching through White's / Black's eyes" switches (a fresh
  `game:watch`). `game:over`'s `final` replaces the view with the whole game
  (`revealFog`), on every page.
- Casual, from the standard setup, a handicap allowed, no review; its win
  badge is `fog_wins`, "Into the Fog", which "Jack of All Trades" now asks
  for too. While a variant is being built the catalogue's `lobby: false` can
  keep it out of the lobby's pickers and out of "Jack of All Trades"; this
  one was, until the game page drew the fog.
- *LorFish sees the whole board.* Against it the page holds the whole game
  anyway (the AI game is the browser's, and its record is whole), so a fog
  that LorFish respected would hide nothing from anyone who opened the
  developer tools; playing from its own fog would be a problem of imperfect
  information, a different engine. Its search needs almost nothing: once a
  king is taken the rules engine has no moves and a result, which `endScore`
  scores as a mate; a king capture is ordered first (`orderMoves`); and
  `legalCaptures` takes fog's pseudo-legal moves, as it does Atomic's. The
  page (`aiFogOn` in `ui.js`) draws only what the player's side sees until
  the game is over: the pieces in sight, the squares fogged, LorFish's moves
  as "?" in the PGN, its move unanimated and its last-move marks hidden where
  unseen, no material count (it would tell of a promotion out of sight).
- *The replay* (`replay.js`) shows a finished game whole, or with "White's
  view" / "Black's view" as that side saw it at each move (`visibleSquares`
  on the replayed position), that side at the bottom.
- Tested in `test/unit/fog.test.js`: the rules, what each side sees, and in
  forty seeded random games that the moves and SAN from the side to move's
  view are the real ones and that the view holds nothing it can't see. Over
  the socket (`test/integration/fog.games.test.js`): seeded random games to
  the end between two players and two spectators, one through each side's
  eyes, every `move:made` checked field by field against a replay and every
  board in every message before the end checked to be one its side could
  see; then rejoining, switching sides, the API, the lists, the lobby, a
  restart and a resignation; a game against LorFish created, recorded whole
  and ended by taking the king. LorFish taking a king, and not leaving its
  own to be taken, in `test/unit/fog.test.js`. In Chromium
  (`test/browser/fog.test.cjs`): two players and a spectator, each board
  fogged as its side sees it, "?" for the other side's moves, the spectator
  switching sides, and the whole game on every page once it ends; a game
  against LorFish drawn as your side sees it; the replay whole and as each
  side saw it; the lobby offering it in both pickers.

**Shadow Chess** is ours: a piece that moves leaves a shadow on the square it
left (castling leaves two, the king's and the rook's), and no piece may land
on a shadow, though sliders pass through and knights over it. A shadow lasts
through the other side's reply and its owner's next move, then lifts. Check,
mate, stalemate and the draws are ordinary chess's with shadows counted, so
a king can't escape onto one, nor a piece block a check there, and a shadow
can help mate.
- *In the engine* (`isShadow`): `shadows` holds each side's from its last
  move, `{ w: [{ sq, t }], b: [...] }` (the type, to draw it). `legalMoves`
  is the ordinary list less the moves that land on one, a castling rook's
  square included. `makeMove` replaces the mover's shadows with the squares it
  leaves and keeps the old ones, with their colour, for `undoMove`: the side
  not on move has its moves tried too, and its undo must restore its own. A
  shadow's square is always empty, since nothing lands there. The shadows are
  part of `positionKey`, so the same pieces with other shadows are no
  repetition. A FEN carries none: every game, the server's rooms, the page,
  the worker and the replay, is replayed from its moves, which rebuild them.
  `shadowList()` gives `{ sq, piece, left }` for drawing, `left` the moves a
  shadow still blocks (2 on the other side's turn, 1 on its owner's).
- *The boards* (`gridBoardView.js`, `replay.js`) draw a shadow as a faded,
  greyed copy of the piece that left, with `left` in its corner. LorFish
  needs nothing: it searches `legalMoves`.
- Casual, from the standard setup, a handicap allowed, no review; its badge
  is `shadow_wins`, "Shadow Walker", and "Jack of All Trades" asks for it.
  Tested in `test/unit/shadow.test.js` (lifetime, sliding through, castling,
  a mate a shadow makes, undo, repetition, LorFish),
  `test/integration/shadow.games.test.js` (the server refusing a move onto a
  shadow until it lifts) and `test/browser/shadow.test.cjs`.

**Hand and Brain Duel** is ours: Hand and Brain for two, each player the
other's Brain. A turn is a move and then the type the opponent must move
next, sent and checked as one (`move:make` with `name`; `withName`). The
types offered are those the opponent can move then (`nameTypes`), never the
king unless it is all they can move, and never the one you named last time
(the type they just moved, `piece` on the history entry) unless nothing else
is left, the king rule coming first; a single type is named for you, and
nothing after a move that ends the game. White's first move is free. The
type named is Gambling Madness's deal, so the FEN's seventh field carries it
and a restart keeps it; stored moves don't carry it, since the piece moved
next says what it was. On the game page a move waits for its name like Duck
Chess's for its duck (the same `duckPick`, kind `name`), the types offered in
a row of piece buttons under the turn line. LorFish plays the type named and names one a ply
deep (`pickName`): the type whose best reply, answered by the capture
search, is worst for the other side, a repeated position counting 150 in
their favour (`NAME_CONTEMPT`); a level with a temperature names with it too,
as it moves. Casual, not reviewable (Stockfish's best may not have been
allowed). Win badge: `handbrainduel_wins`, "Mind Games".

Why the two naming rules: the namer can always pick a harmless type. With no
rule, LorFish against itself named the other side's rook with its one move
back and forth, to threefold repetition within 12 to 25 moves. Barring the
type named last time alone, it named the king and a boxed-in rook in turn,
and 0 of 6 games ended in mate (most reached the fifty-move rule or 100
moves). Barring the king too, 3 of 6 did in a trial, and with the rule in
place most games against each other end in mate. With it, Beginner beat
Novice 8/10, Casual Beginner 7.5/10, Intermediate Casual 15.5/24 and
Advanced Intermediate 4.5/8 (about 0.7 s a move). Naming alike at every
level kept the levels together until the weaker ones named with their
temperature: Beginner scored 5.5/10 against Novice before.

**Hidden Armies** is ours: each player sets up the usual sixteen pieces
anywhere on their own three nearest ranks, in secret, no pawn on the back
rank, and sees the other army only as blank tokens until a piece captures.

- **Rules** (`isHidden`): taking the king wins (`"king captured"`); no check,
  no castling, and no en passant, which would say which token is a pawn; a
  pawn steps two from its own second rank only; a side with no legal move
  has lost (`"out of moves"`); threefold, fifty moves and two bare kings
  draw. A setup is 24 characters, the back rank first
  (`Chess.hiddenSetupError`, `hiddenSetupFen`, `isHiddenSetupFen`,
  `randomHiddenSetup`).
- **What each side sees** (`hiddenView`): its own pieces, the other side's
  revealed ones, and tokens (`U`/`u` in the view's FEN, `{ t: 'u' }` on the
  board) for the rest; no en passant or fifty-move count (that would tell
  of a pawn move). A capture reveals the taker for good (`revealed` on the
  piece, which a promotion keeps and undo takes back) and the victim, so
  `taken`, what each side has lost, is known to both. A page loads a view
  with `loadHiddenView` (`hiddenSeen`), moves its own pieces against the
  tokens (the same moves as on the real board: only squares taken matter)
  and never ends the game.
- **Setting up** between people: the game is made with no start
  (`start_fen` NULL; `startOf` says `'setup'`) and a setup phase on the room
  (`rooms.newSetup`, two minutes). Each player sends their setup once
  (`setup:submit`, checked); everyone hears only `setup:ready`. When both
  have, or time is up plus three seconds (what isn't sent is the usual
  setup; a page sends its board as its own clock runs out), the start is
  written (`queries.updateGameStart`), each side gets `setup:done` with its
  view, and the clocks start as for any game. A restart mid-setup starts
  setting up again. Against LorFish the page sets up, and Ready starts the
  game from your setup and a random one for LorFish; the AI game route
  checks it is a pair of setups (`isHiddenSetupFen`).
- **On the wire** it goes through Fog of War's rooms (`sidesApart`): each
  side's sockets, and a spectator's chosen side, get that side's view
  (`hiddenState`, `hiddenMoveFor`): the other side's move as its squares
  (a token is seen to go) without promotion, and its SAN only if it
  captured. No moves, start or position in the join state, the game list or
  `GET /api/games/:id` while it is on (`hidden_view` there); the lobby has
  no preview. At the end `game:over` carries everything, the start
  included. Against LorFish the page holds the whole game and draws
  LorFish's army as tokens, its quiet moves as "?", and the PGN without its
  start until the end.
- **LorFish plays from what it sees.** Each piece keeps `could`, the types
  its quiet moves so far allow (`Chess.hiddenCould`: a knight's jump is a
  knight, a long diagonal a bishop or queen; nothing on its own back rank
  starts as a pawn), and `moves`. `LorFish.hiddenGuess` builds a board from
  that alone, never a token's type: the other side's sixteen less what is
  taken or shown, the king to the token that could be one and has moved
  least, deepest and most central, the pawns to the most advanced tokens
  that could be pawns, the rest strongest first to the tokens with fewest
  possibilities. It searches that board and plays the move found there,
  legal on the real one too. Its setups are random. Beginner beat Novice
  9/10, Casual Beginner 8/10, Intermediate Casual 7.5/10 and Advanced
  Intermediate 15.5/24 (about 0.6 s a move), with random setups for both.
- Casual, no review; tokens are `/assets/token-w.svg` and `token-b.svg`.
  Win badge: `hidden_wins`, "Ambush".

**Hidden Fortress** is ours: Hidden Armies with three things more. Each
player buys their army on 39 points (pawn 1, knight and bishop 3, rook 5,
queen 9; the usual army costs exactly that), their king is a flag that
never moves or captures and looks like any other token, and each side has
two mines, Stratego's bombs: hidden pieces that never move, block every
piece, and destroy whatever captures them.

- **Rules** (`isFortress`; `isHidden` is true for it too, so everything of
  Hidden Armies' applies: tokens, reveals, no check, castling or en passant,
  views, the setup phase, LorFish playing from what it sees). Taking the
  flag wins (`"flag captured"`); a side with nothing but its flag and
  mines, or no move, has lost. A mine is a piece of type `m` ("M"/"m" in a
  FEN): it has no moves, stands in the way like any piece (its owner's
  pieces can't land on it or pass it either), and to the other side is a
  token like the rest. A piece that captures one is destroyed with it
  (`histEntry.mineBlast`, which undo puts back; not `blast`, which is
  Atomic's). SAN marks it "^" (`Nxf6^`), and both see what happened: the
  piece lost and the mine taken (`taken` in the view, and the SAN, a
  capture's).
- **Setups** are Hidden Armies' 24 characters with `k` the flag and `*` a
  mine (`fortressSetupError`: one flag, two mines, the cost within the
  budget, a piece besides the flag, no pawn on the back rank), each mine an
  `M` or `m` in the start's FEN (`fortressSetupFen`). The server and the
  pages ask `Chess.setupError` / `setupFen` / `isSetupFen` /
  `standardSetup` / `randomSetup` with the variant, so the setup phase, the
  AI game route and the badges serve both hidden variants alike. A random
  setup is one of a few armies, the flag on the back rank with pawns before
  it (a flag in the open went in a few moves in self-play).
- **The page**: the setup board adds a palette (each piece with its price,
  the flag, a mine, Remove) and the running cost ("Army: 37 of 39 points ·
  flag ✓ · mines 2 of 2"); a tool picked is placed with a click. Mines and
  the flag are pieces with images of their own (`/assets/mine.svg`, and the
  flag as in Capture the Flag), so the board, the setup board and the
  replay draw them as any piece: your own as themselves, the other side's
  as tokens while the game is on, everything in the replay. The replay
  adds a 💥 on the square where a mine went off on the move shown.
- **LorFish**: its guess (`fortressGuess`) has no list of sixteen to share
  out, only the budget less what is taken and shown: the flag is a token
  that has never moved, deepest and most central; the rest are pawns where
  they could be and points are short, else the cheapest piece their moves
  allow; never a mine. Its own mines are on the board it searches. Charging
  a capture of an unmoved token for the chance it is a mine (two less those
  set off, over the unmoved tokens) made it much weaker: against itself
  without the charge it scored 8 of 40, though it set off 3 mines to the
  other's 44, as the flag is one of those tokens too and losing a piece to
  a mine costs less than not finding it. So there is no charge. The levels
  hardly part: with hidden flags among unmoved tokens that may be mines,
  and bought armies, the hunt is much luck, and deeper search on a guessed
  board adds little (Beginner–Novice 6/12, Casual–Beginner 14/24,
  Intermediate–Casual 12/24, Advanced–Intermediate 3/8).
- Casual, no review, no material badges (the armies differ by design). Win
  badge: `fortress_wins`, "Siege Breaker".

**Capture the Flag** is ours: each king is a flag that never moves,
captures or castles, and taking it wins, recorded as `"flag captured"`. There
is no check (`inCheck` is false, as in Fog of War and Duck Chess): a flag
under attack is a target to defend, and a piece may leave it to be taken. The
moves are every pseudo-legal move of every piece but the flag (`flagMoves`),
none once a flag is gone. A side with no legal move, its flag alone or every
piece blocked, has lost (`"out of moves"`), so a bare flag can't hide in a
stalemate. Threefold and fifty moves draw; material runs out only with the
two bare flags, and a flag loses unless the other side has nothing but its
own. It opens from the standard setup with no castling rights (`reset` and
`loadFen` clear them, whatever the FEN says) and takes a handicap, since
that leaves the rule alone. Casual while new; no review. The king is drawn
as a flag, a piece of its own in each colour (`/assets/flag-w.svg`,
`flag-b.svg`, drawn by `tools/pieces/build.js` in the LorChess Staunton
style, the same in every set: `pieceImgSrc` in `ui.js` and `replay.js`), and
a flag can't be picked up or premoved. LorFish tries taking a flag before
anything (as in Fog of War), drops the lone-king drive, and adds `flagTerm`:
30 for each square around a flag the enemy attacks, less 10 for each of the
flag's own pieces beside it. At depth 2 against itself without the term it
scored 33 of 60 (27 for the other side), half the term 17 of 36, twice it 13
of 36; at depth 3 it was even, 10 of 20. Beginner beat Novice 10/10, Casual
Beginner 9/10, Intermediate Casual 7/10 and Advanced Intermediate 6/6, at
about 0.4 s a move. Win badge: `captureflag_wins`, "Flag Snatcher" (the clock's "Flag Bearer" is
another badge).

**Duck Chess** (chess.com's rules): a turn is a move and then the duck, which
must go to an empty square other than the one it is on (the first turn puts
it on the board). The duck blocks every piece: none may land on it or slide
through it, nor take it, though a knight may jump it. There is no check or
mate: a king may step into attack and castle through it, and taking the king
wins (`king captured`, and that turn needs no duck). A side with no legal
move wins (`no moves`). Threefold and the fifty-move rule draw; material
never runs out.
- *In the engine* (`isDuck`): `duck` is its square, null before the first
  turn. `legalMoves` is the piece moves alone, generated with the duck on its
  square as a frozen piece of no side (`DUCK`), so the ordinary rules stop a
  slider there, keep everything off it and never take it; the castling path
  check sees it too. A move carries the duck's new square as `duck`:
  `duckSquares(m)` is where it may go after piece move `m`, and `withDuck(m,
  sq)` the whole turn or null. `makeMove` moves the duck if the move says
  where (a search's move without one leaves it) and `undoMove` puts it back.
  The duck is in `positionKey`. FEN writes it as `*` on the board; UCI as `@`
  and its square after the move (`g1f3@d5`), which `moveFromUci` checks
  through `withDuck` (any other variant refuses a duck); SAN likewise
  (`Nf3@d5`).
- *LorFish* searches with the duck still: a duck move a ply would multiply
  the tree some sixtyfold. Once it has its move, `placeDuck` tries every
  square the duck may go to and keeps the one that leaves the other side's
  best answer worst by the capture search, so it blocks a threat to its king
  or a piece first. No duck after taking the king.
- Tested in `test/unit/duck.test.js`: the duck blocking, placed and moved,
  the rules without check, the notation, twenty random games keeping the
  duck's rules with undo exact, and LorFish blocking a threat and taking a
  king.
- *On the server* a turn comes as one `move:make`, the move and `duck`
  together, and `withDuck` checks it whole: a missing duck (but after taking
  the king), one left where it was, or one on a piece is refused ("Put the
  duck on an empty square other than the one it is on."). `move:made` carries
  `duck`; the moves are stored as `g1f3@d5`, so a rebuilt room replays the
  duck with them, and the position's FEN has it as `*`.
- *The game page* (`ui.js`): a move chosen by click or drag (a promotion
  after its piece is picked, a premove when it plays) doesn't go yet unless it
  takes the king: `startDuckPick` shows it on the board from a copy of the
  squares, the game itself untouched so the turn and the clocks stay put, and
  marks the squares the duck may go to (`hints` 'duck'). A click on one sends
  the move and the duck as one turn (`doHumanMove` with `withDuck`; the move
  is not slid in again when it comes back); any other click, a right-click or
  Escape takes it back, and so does Undo. The duck (`/assets/duck.svg`, drawn
  by `tools/pieces/build.js`) is drawn by the board view (`duck`), the
  replay, and the lobby's previews (`*` in the FEN). A move from the server
  or from LorFish's worker carries its `duck`, and `applyMove` checks it with
  `withDuck`.
- Casual, from the standard setup, a handicap allowed, no review; its badge is
  `duck_wins`, "Odd Duck", and "Jack of All Trades" asks for it. Tested over
  the socket in `test/integration/duck.games.test.js` (refusals, the
  broadcast and the record, a restart, a king taken) and in Chromium in
  `test/browser/duck.test.cjs` (against LorFish: the duck marked, placed and
  moved, a move taken back; between people: the duck seen and blocking; the
  replay).

**Elemental Chess** is ours: chess, plus three abilities each, drafted from
nine before the game and paid for in energy. Each side starts with none and
gains 1 at the start of each of its turns, to at most 8 (so White has 1 on
move 1); a turn is a move, with at most one ability used before it. Shield
(2): one of your pieces, not the king, can't be captured or touched by an
ability until your next turn, and doesn't move this turn. It first could:
LorFish shielded its queen, put it next to the king and mated, the king
unable to take it; a shield now guards a piece where it stands. Wind (3):
push an enemy piece, not the king, one square straight back towards its own
side onto an empty square (a pawn not onto its own back rank); it can't be
captured that turn (`blown`), or Wind blew a queen onto a square a pawn
guarded and took it, for 3. Stone (3): a stone on an empty square that
nothing may land on, take or pass (a knight jumps it), for four moves: the placer's,
then theirs, the placer's, theirs. Ice (4): an enemy piece, not the king,
can't move on its next turn, but still attacks and gives check. Fire (5):
burn an enemy pawn off the board, not one giving check. The prices follow
strength: Fire is a pawn for good, Ice can decide a mate. Four more came
later, with the cap raised from 6 to 8 so the dearest can be paid for with
some left over: Shadow (3), aimed at the enemy king, drains up to 2 of the
other side's energy, gaining nothing (it would be free otherwise), against a
player saving up. It first cost 2, an even trade, so a player could keep
the other near empty all game (LorFish did, every game it had it); at 3
each drain costs more than it takes, and the drained side catches up. Water (3), Wind the other way, pulls an enemy piece one
square towards you (a pawn not onto its promotion rank), and like Wind's it
can't be captured that turn; Growth (4) puts one of your pawns back on an
empty square of your second rank while you have fewer than eight (counted
on the board, so a promoted pawn can be grown again); Lightning (6) strikes
an enemy pawn, knight or bishop off the board, not one giving check
(`givesCheck`, as Fire). New ones go into `ELEMENTS` by cost without
reordering what is there, so a draft stored before them reads the same
(Shadow, repriced, kept its place ahead of Wind for the same reason).
With Growth drafted, bare kings aren't dead material and a bare king can
still win on time.
- *In the engine* (`isElemental`): `picks` (three letters each, cheapest
  first, `ELEMENTS` naming them h d w t s i g f l), `energy`, `frozen` and `shield`
  (a square or null for each side: the piece of that side frozen for its
  coming turn, shielded until its next) and `stones` ([{ sq, c, left }], the
  square holding `STONE`, a frozen piece of no side, so the ordinary rules
  stop a slider there and keep everything off it, as the duck does). A move
  carries `ability: { type, sq }`; `findTurn(from, to, promo, ability)` is
  the whole turn or null: the ability drafted, paid for and aimed where it
  fits (`abilityFits`), then the move legal after it. `applyAbility` /
  `revertAbility` put one on and take it off; `makeMove` applies the move's
  ability first, and afterwards the mover's frozen piece thaws (and one of
  the other side's it took), the other side's shield lifts, the stones age
  and crumble, and the side now to move gains its energy; `undoMove` takes
  all of it back. `legalMoves` leaves out the moves of the frozen piece and
  of the piece just shielded (and castling with either) and captures of a
  shielded piece or of the piece just blown. `abilityTargets(type)` is
  where the side to move may aim one now with a move to make after it.
- *Check and mate* are chess's with the abilities counted (`hasTurn`: a
  move, or an ability and then a move): in check without one is mate, out of
  check stalemate. So a Stone in the line or a Wind that blows the checking
  piece away is a way out, and Ice, which leaves the attack, is not. A
  frozen piece still gives check. A king is never taken: an ability that
  uncovers one (a piece struck or moved out of the way, a pawn grown beside
  it) gives check, the move after it may not take the king (`elementAllows`),
  and the other side must answer the check; so Growth can mate (`🌱g2 Ra4#`).
  Until this, the move could take it, and the game was scored a stalemate.
  Only bare kings are dead material, since a
  stone can corner a king; a flag loses unless the other side has nothing
  but its king. SAN writes the ability's icon and square before the move as
  played after it (`❄c6 Bb5`), its `#` asking `isCheckmate`; UCI adds `/`,
  the letter and the square (`f1b5/ic6`), which `moveFromUci` reads through
  `findTurn` (any other variant refuses one). The effects and the energy are
  in `positionKey`; a FEN carries only the drafts and energy, as a seventh
  field (`hwi:1/sif:0`), and writes no stone, so a game is replayed from its
  moves, as Shadow Chess's is.
- *The draft* is the setup phase Hidden Armies has (`freeSetup`; `Chess.
  setupError` / `setupFen` / `isSetupFen` / `standardSetup` / `randomSetup`
  answer for it): three different letters, "hwi" if time runs out. Unlike
  those armies, both drafts are on show once the game starts, so the server's
  setup state is its own (`setupState`), and `setup:done` sends everyone the
  start; `hidesArmies` in the catalogue marks the variants that keep each
  side's army from the other. A restart before both have picked picks again.
  Against LorFish the page drafts for it at random.
- *On the server* a turn comes as one `move:make` with `ability`, checked
  whole by `findTurn` ("That ability can't be used there, or the move isn't
  legal after it."); `move:made` carries it; the moves are stored as
  `g1f3/he4`, so a rebuilt room replays them.
- *The game page*: the draft is nine buttons in the setup panel (Ready once
  three are picked), the board showing the standard setup. In play, the
  ability bar (`#elementBar`) shows each side's energy and abilities; yours
  are buttons on your turn, enabled when you can pay. Picking one marks its
  targets (`hints` 'target'); clicking one aims it, and the ability is then
  applied to the page's own board (`abilityArmed`), so the move is chosen,
  shown and checked as it will be played, after it; `doHumanMove` takes it
  off again and sends it with the move. Escape, a right-click, the button
  again, or anything that changes the position takes it back. The board
  view and the replay ice over a frozen piece, ring a shielded one and show
  a stone (`/assets/stone.svg`, by `tools/pieces/build.js`) with the moves
  it has left; a piece Fire or Lightning struck shows among the pieces
  taken, and a pawn Growth brought back leaves them (`Chess.abilityTook`).
- *LorFish* never uses an ability inside its search (one a ply would
  multiply the tree by the targets). At the root it tries each target of
  each ability it can pay for with a one-ply look, searches the two best as
  deeply as the plain move, and uses one only if its score, less 15
  centipawns for each point of energy it costs, beats the plain move's (a
  test holds it to burning a pawn it can't otherwise stop; in self-play it
  used Shield, Wind, Stone and Fire, and once Shield stopped moving with its
  piece, shielded pieces a knight forked). The search doesn't see the other
  side's abilities coming. At depth 2 a move took about 0.7 s in self-play,
  the abilities' searches included. The one-ply look is one ply exactly
  (`searchRoot`'s `exact`): deepened in an endgame as every search is, its
  look at each of a Stone's forty-odd squares once took a move to 18 s. With no plain move at all it still
  looks for an ability that opens one (it once stood still in check where
  only a Wind or a Stone got out). Shadow changes nothing on the board, so
  it is credited with the dearest ability it stops the other side paying
  for on its next turn (`denied`), at the same 15 a point, and nothing when
  it stops none: crediting drained energy as such had LorFish drain at
  every chance. Inside the search such a position, with
  no move but an ability's, scores as a draw: an approximation.
- Casual, no review, no handicap (its start is the draft's); its badge is
  `elemental_wins`, "Elementalist". Tested in `test/unit/elemental.test.js`,
  over the socket in `test/integration/elemental.games.test.js`, and in
  Chromium in `test/browser/elemental.test.cjs`.

**Bughouse** is a variant in the lobby like any other, picked from the same
Variant lists. Picked in "Play the computer" it starts a match at once, you
and LorFish against two more, with a clock instead of a colour. Picked in the
Play panel it turns Quick Match and Post Challenge into "Open a table" and
hides colour, Rated and handicap; the table (below) is listed with the open
challenges, and the players list's Challenge buttons are off. Its catalogue
entry has `teams: true` (`isTeamGame`), which is what the lobby page switches
on, and keeps it out of everything that seats two players on the server:
quick match, seeks and challenges refuse it, and `startMatch` throws. It is casual, has no move or material badges (a board can't
be replayed alone, and pieces change hands), and `bot` is off, since LorFish
plays its seats on the server rather than as an AI game. It has a
`bughouse_wins` badge, but "Jack of All Trades" skips team games, which need
three other people.
The rules are chess.com's. Pockets, drops and promoted pieces work as in
Crazyhouse (`hasPockets` covers both), but a capture is not the capturer's:
`makeMove` records it on the history entry (`passed: { t, c }`, a promoted
piece as a pawn) for the partner on the other board, who plays the other
colour, and takes it off this board. Pieces arrive from the other board by
`receive(c, t)`, an event from outside that `undoMove` never takes back. A
check that a dropped piece could block is not mate, even with an empty hand
(`dropCouldAnswerCheck` tries one of everything): the side waits for its
partner to send a piece, its clock running. Having no move and no check is
waiting too, not stalemate (`isWaiting`). No rule draws a board — threefold,
fifty moves and dead material all play on, since the pockets keep changing
from outside — so a board ends only in mate, and the rest (flag, resignation,
agreement, the result for both boards) is the match's, on the server. With
empty pockets a board moves exactly as standard chess, which the perft tests
hold it to.

The two boards are joined in `src/shared/bughouse.js`, shared by the server
and, later, the pages: team A plays White on board 0 and Black on board 1,
team B the other two seats (`teamOf`, `partnerOf`, `seatsOf`), so partners
always play opposite colours and a piece passed keeps its colour. `play`
makes a move and hands what it captured to the other board; `replay` rebuilds
both from a match's moves in the order they were made, and refuses a drop
that comes before the capture that supplied it. How a match is stored is
under "Database".

**Tables** (`src/game/lobby.js`) seat four people for a team game (Bughouse
or four-player chess, the table's `variant`), the way seeks offer a
two-player game: in memory, in every lobby's `lobby:state`, dying with their
owners' sockets. A Bughouse table's seats are named by team and board — A0 is
White on board 1 and A1 Black on board 2 (team A), B0 and B1 the other two —
and a four-player table's are the colours, `r`, `b`, `y` and `g`. Whoever
opens a table sits in its first seat (A0, or Red) and hosts it, choosing the
clock and the level and pace LorFish plays any empty seat at. Anyone else picks a seat; sitting in the
host's team is how a friend partners you. A player holds one seat anywhere,
sitting elsewhere gives up the old one (a host may move round their own
table), and a seat goes when its sitter leaves, goes offline or starts
another game (`dropOffersFor`). A host leaving closes the table. The fourth
person to sit starts the game. Where LorFish can take a seat (the catalogue's
`seatBots`: both team games), the host may start it sooner, LorFish taking
the empty seats; a team game without it would have no level and no "Start
now", and wait for four. Either way everyone seated
must still be online and free, or they lose the seat and the host hears why.
Events: `table:create` (with the `variant`, resolved against the catalogue;
anything but a team game, as an older page sends, opens a Bughouse table),
`table:sit`, `table:leave`, `table:start`. "Play the computer" offers the
team games LorFish can fill (`seatBots`) as a match against LorFish
(`bughouse:bots`, `fourplayer:bots`).

**Random seats.** The host may open a table with "Seats: Random" (`seating`
on the table). Where people sit is then only their place at it: when the
game starts, everyone seated and LorFish's empty seats are shuffled into the
seats with crypto's numbers (`lobby.shuffle`), which in Bughouse mixes the
teams as well as the boards and colours. "Play the computer" offers the same
for a team game ("Your seat: Random"): your board and colour, or your colour
in four-player chess, are drawn rather than White on board 1, or Red.

**Playing again** (`src/game/again.js`) is a team game's rematch, for
Bughouse and both kinds of four-player chess. At the end, any player may
ask (`again:request`); everyone who played hears who is in and who is still
to answer (`again:status`). Once every person at the table has said yes,
the next game starts at once, with the same time control and LorFish level
and pace, LorFish keeping its seats, and the seats turned round as a
rematch swaps colours: Bughouse partners swap boards (so each plays the
other colour, against the other opponent), four-player Teams swap colours,
Red & Yellow taking Blue & Green's seats, and in free-for-all everyone
moves one seat on in turn order. A no (`again:decline`), 60 seconds without
everyone's answer, or someone busy in another game by then calls it off
(`again:off`): those who said yes find the table open in the lobby, in their
new seats, the rest free (`lobby.openTable`). Nothing of it outlives a
restart.

On the server a match is two ordinary rooms, one per board, that know each
other (`matchId`, `board`, `boardIds`), so legality, clocks, premoves, chat
and spectating are a board's as for any game. `matchmaking.startBughouse`
creates one (from a table, or `bughouse:bots`) and sends each of the four
players their board, colour, opponent and partner. What joins the boards:

- After a capture is recorded, the piece goes into the other room's pocket
  (`receive`); that board's shown position is written and its players and
  watchers get `bughouse:received`. The move itself carries `passed`. Nothing
  else is stored for it: a restart passes it again by replaying both boards.
- Both boards' clocks start together, once all four players have joined.
- Every way a board ends goes through `concludeGame`, which for a board hands
  over to `concludeMatch`: the team that won there wins the match and both
  boards (`matches.finishMatch`), each board's room hears its own result and
  the match's, and both rooms go. A mate, a flag, a resignation and a forfeit
  for absence all end a match that way; before anyone has moved on either
  board (`pliesPlayed`), a resignation or a no-show aborts it.
- Loading either board's room rebuilds both (`rooms.loadMatchRoomsFromDb`), and
  the first player back starts the absence clock against the partner board's
  players too, since nobody may ever rejoin it. The restart sweep aborts a
  match whole.
- No draw offers yet: a draw would need all four players' word. A rematch
  is "Play again" (see "Playing again" below).

**LorFish in Bughouse seats** (and four-player seats, the same way: see
"Four-player chess") is the one place LorFish runs on the server: a
board between people can't trust a browser to play a seat, and three bots
need somewhere to run. The reserved `LorFish` account may hold any number of
a match's seats (a board can be LorFish against LorFish); every other player
sits once. Its level and pace are kept on the boards it plays
(`games.ai_level`, `games.bot_pace`), so a restart knows them. It takes
whatever seats are empty when a table's host starts the match (see "Tables"
above), at the table's level and pace; and the `bughouse:bots` socket event
("Play the computer" with Bughouse) starts one with it in all three other
seats: the player on board 0 with White, LorFish their partner, two more
against them, at a time control, level and pace from the allowlists.

- **Off the main thread.** Its search is synchronous and can take seconds, and
  the event loop runs every live game, so it runs in worker threads
  (`src/game/bots.js`, `botWorker.js`): `BOT_WORKERS` of them (2), started on
  first use, one job each, the rest queued, a dead one replaced, unref'd so
  they never hold the process open. A job is a FEN, pockets and all — a
  Bughouse board can't be replayed alone, and has no repetition to lose — and
  the search is `searchRoot` as `getBestMove` runs it, minus the console
  output. It never searches deeper than `BOT_MAX_DEPTH` (2) whatever its
  level, since up to three bots share the machine with every live game.
- **Moves like anyone's.** `handleMove` checks a player's move and hands it to
  `playMove`, which charges the clock, records it, passes a capture across,
  broadcasts and ends the game if it is over; a bot's move goes through
  `playMove` the same way, recorded as the AI's (`by_user` NULL).
- **When it thinks** (`botTurn`): whenever it is a bot seat's turn and the
  clock runs — when the clocks start, after every move on its board, and when
  a piece arrives from the other board, which may give a waiting bot a move.
  With no move it waits, as a player would. Its clock runs while it thinks.
  The position can't change under it meanwhile (it is its turn; pockets only
  fill), but the game can end, and then the answer is dropped.
- **Its pace** (`BOT_PACES` in `aiLevels.js`, picked with the level by a
  table's host or in "Play the computer"): its search takes a fraction of a
  second, and a move straight back is not how a person plays. It barely
  touches its clock, which in a team game is part of the game. So at the
  normal pace, the default, it holds the move it found until it has taken
  about as long as a person would, on its own clock, counted from when it
  could first move (`src/game/botPace.js` `thinkTime`):
  - an even share of the clock (a fiftieth of what is left) plus most of
    the increment, from half to one and a half times that at random: 3–9 s a
    move at 5+0, 0.6–1.8 s at 1+0;
  - a forced move or a recapture in 0.5–1 s;
  - never under 0.5 s or over 20 s, and short of time never more than a
    tenth of what is left, so it hurries as a person would.

  The pace is the same for every level, so a stronger LorFish doesn't also
  feel slower. At the quick pace it plays as soon as the search has a move,
  as it always did. A move it holds is a timer on the room (`botTimer`),
  cleared with the room's other timers when the game ends; the game is
  checked again before the move is played. Only the server's seats have a
  pace: an AI game in the browser is untimed and answers at once.
- **Always there.** A bot seat counts as joined from the start and is always
  in the room's online set, so the clocks start as soon as the people have
  joined and no absence clock ever runs against it.

Its play is the Crazyhouse search (`hasPockets` covers both), with no notion
of a partner: it neither asks for pieces nor stalls for one. A side with no
move scores level, as `result()` has the board undecided.

**On the game page** a Bughouse board is played like any PvP board, with
pockets and drops as in Crazyhouse, and loads from the FEN rather than by
replaying its moves (`rebuildFromRecord`), since its pockets fill from the
other board. Beside it:

- **The other board**, small, from the partner's side (a spectator sees both
  from White's), with both its players' names, ticking clocks and pockets.
  The join state carries it as `partner`, and `bughouse:partner` keeps it
  current: after a move there, when a capture changes its pockets, and when
  the clocks start. Players don't watch the other board as spectators: one
  socket in both boards' rooms would get both boards' `move:made`.
- **Pieces passing**: `bughouse:received` puts a piece in a pocket here, and
  the notice line says whose; a capture here says where its piece went.
- **Calls** to your partner: a fixed list (`Bughouse.CALLS`: "Need a knight",
  "Don't trade", "I'm stalling", …) rather than free text, so there is
  nothing to store or moderate. `bughouse:call` passes one on, live, to the
  partner's sockets alone (none to a LorFish partner), rate-limited like chat
  and never logged. Calls show under the buttons, out of the notice line,
  which the passing pieces keep busy.
- **Waiting**: with no move on your turn, the status line says to wait for a
  piece and that the clock is running. No draw button, and no Rematch:
  the result card's "Play again" gathers all four instead. A finished
  board's status adds the match's outcome ("your team loses the match").

**Watching and replaying.** A spectator watches one board and sees the other
beside it, as a player does (the `partner` view and its updates go to the
whole room), from White's side, with no calls. The lobby's live games list
both boards, each tagged with its number. A finished board's record
(`GET /api/games/:id`) carries its match: the outcome, both boards' players,
and both boards' moves in the order they were made. The replay page plays
both boards from the start in that order up to the move shown on this one
(`gotoInMatch`), captures passed across as they happened, so the pockets are
right and the other board appears beside it as it stood then, with a link to
replay it; the last step shows the end of the match. Before this board's first
move it may already hold pieces the other board passed. A board decided on the
other one reads "White wins on the other board", followed by the match's
outcome.

**Infinite chess** follows infinitechess.org's "Classical" variant, checked
against its source (`variantdictionary.ts`, `variant.ts`, `specialdetect.ts`,
`insufficientmaterial.ts`, `wincondition.ts` and `gamemanager.ts` in
github.com/Infinite-Chess/infinitechess.org). That code is AGPL-3.0, so none
of its code is copied: the engine is our own, `src/shared/infiniteChess.js`,
written from these rules.

- *The board* has no edges. Squares are integer coordinates `x,y`; the ordinary
  setup sits where it always does (a1 is `1,1`, e4 is `5,4`), and a square is
  dark when `x + y` is even. LorChess limits every coordinate to ±1,000,000: a
  slider stops at the limit, and the server refuses anything beyond it. No one
  plays that far out, and infinitechess.org's own code treats a board edge at
  that distance as out of reach (`boundForWorldBorderConsideration`).
- *Pieces and moves* are the ordinary ones, the sliders going as far as they
  like. Pawns promote on reaching y = 8 (White) or y = 1 (Black), to a queen,
  rook, bishop or knight; there is no promotion anywhere else. En passant is as
  usual. A pawn may step twice only while it holds its starting right.
- *Castling*: a king that still holds its right steps two squares towards the
  nearest piece on its rank, which must be friendly, not a pawn, still holding
  its own right and at least three squares away; that piece lands on the square
  the king passed over. Not out of check, through an attacked square or into
  one. In the Classical setup only the four rooks hold the right.
- *The end*: checkmate wins; stalemate, threefold repetition (with castling and
  double-step rights part of the position) and the 50-move rule (100 plies)
  draw automatically, checked after mate so a draw never takes a win away.
- *Dead material* is a table rather than a rule of thumb: on a board with no
  edges much less can mate than usual (a king and queen cannot mate a bare king,
  even with help), so infinitechess.org lists the combinations of pieces with
  which no mate is possible, and a position is dead when its material, seen
  from either side, fits within one of them. Pawns count as each piece they
  could promote to, for up to two pawns; with three or more promotable pawns
  the position is never called dead. The table records chess facts rather than
  code; it is entered by hand from their source, which it cites.
- *A flag* loses outright on infinitechess.org. LorChess keeps its own rule
  instead, the one every other variant here uses: a flag draws when the side
  still on time could not mate by any series of legal moves. The same table
  answers that question, asked of one side.
- *Notation* is ICN, infinitechess.org's Infinite Chess Notation
  (github.com/tsevasa/infinite-chess-notation), in the subset these rules need.
  A move is stored as `5,2>5,4`, with a promotion letter in the mover's case
  (`4,7>4,8Q`); `uci.js` reads and writes that form next to `e2e4` and
  `N@e4`. A position is an ICN position string, stored where FEN goes:
  `w 0/100 1 (8|1) checkmate P1,2+|…|K5,1+|k5,8+`, a `+` marking a piece's
  special right and an optional en passant square after the side to move.
  ICN's fairy pieces, extra win conditions and annotations are refused.
  The move list shows ICN's long form, the piece's letter in its colour's
  case: `P5,2>5,4`, `Q1,7x3,5+`, `p4,2>4,1=q#`. The engine's `fen()` and
  `loadFen()` write and read the ICN position (named for where they stand in
  the interface, not for the format), and `loadFen` refuses a position without
  the 100-ply move rule or the `(8|1)` promotion ranks, which in ICN would
  mean other rules; coordinates are written plainly (no leading zeros, no
  `-0`), so a square has one spelling. The spec's own example positions are in
  the tests and load as ours.
- *Which engine*: `src/shared/engines.js`'s `createEngine(variant)` gives the
  infinite engine for the key `infinite` and chess.js, its rule set chosen, for
  everything else. The two share what a game needs (`findMove`, `makeMove`,
  `moveToSan`, `fen`, `loadFen`, `turn`, `history`, `isGameOver`, `result`,
  `hasMatingMaterial`), so the server and pages need not know which they hold.
- *The server* builds every room through `createEngine`, and an infinite room
  checks a move's shape before its engine sees it (`isInfiniteMove` in
  `socket.js`): `from` and `to` exactly `{ x, y }`, whole numbers within the
  limit, a promotion that is a piece or nothing, no drop. `move:made` carries
  the engine's own squares, never the objects the client sent. Endings are
  recorded under the names every variant uses (checkmate, stalemate,
  insufficient, threefold, fifty-move, timeout).
- *The engine* never lists a position's moves, since a slider has infinitely
  many: `findMove(from, to, promo)` answers for one move, asking the finitely
  many pieces what stands between two squares or attacks one, never walking a
  ray square by square. Each piece carries its ICN special right. With every
  piece inside the 8x8 box, a move that stays in the box is legal here exactly
  when chess.js says so; `test/unit/infiniteChess.test.js` checks that on every
  perft position and on several hundred played out from them.
- *Whether any move is left* (`hasLegalMove()`, behind mate and stalemate)
  can't be asked of a move list either. Pawns, knights and kings have a few
  moves each and are tried. A slider whose king is safe with it lifted off the
  board can always take its first step along an open ray; one whose king isn't
  can only help by taking a piece still attacking the king or stepping between
  it and the king, which are finitely many squares, found by solving where each
  ray meets each attacking line. The tests hold it to brute force: in any
  position every kind of legal move has an example within two squares of the
  box the pieces occupy, so trying every square there gives the true answer,
  and the two agree on thousands of positions, half of them mates or
  stalemates.
- *Moves worth searching* (`candidateMoves()`, for the bot to come) is a
  finite list chosen from moves that can be infinitely many. It holds every
  pawn, knight and king move and every capture. In check it holds every legal
  move: only a king step, a capture or a block answers a check, and the last
  two are the squares `hasLegalMove` already solves for. Out of check a slider
  gets, along each ray (`rayTargets`): its first step, every square next to
  another piece, the enemy piece the ray runs into, and every square where the
  ray crosses a line through the enemy king or a square beside it, along which
  the slider would then attack. So it holds every check given from a new line,
  however far off, and every flight square it can take away. It leaves out a
  slide to an empty stretch with nothing near and no line onto the king, and
  part of a slide along a line it already checks on. Brute force over the same
  window as above holds it to those promises on several hundred positions, in
  check exactly. It is never empty while a move exists. In random games it
  runs median 81 moves, never more than 127, at about 0.4 ms a call.
- *The bot's search* (`src/shared/lorfishInfinite.js`) is
  LorFish's search over that list, since LorFish itself lists every move and
  reads a 64-square board. It has the same alpha-beta, mate scores in plies
  from the root, the pruned root and killer moves. Its interface
  (`searchRoot`, `getBestMove`, `analyse`) and its scores are LorFish's, and
  it borrows `LorFish.sample`, so a temperature means the same in both. Its
  capture search takes the engine's captures alone
  (`candidateMoves(true)`), every answer to a check, and stops eight deep. A
  position with no move left is mate or stalemate, read from whether the side
  is in check. Repetition, the 50-move rule and dead material are draws. The
  board is a `Map` whose order moves made and taken back change, so the root
  sorts its moves first: the same position always gets the same verdict.
- *The bot's evaluation* is built for a board without edges, each term one
  pass over the pieces. It never uses an attack test, since those walk every
  piece and the evaluation runs at every leaf.
  - Material: knights are worth less than usual (250), since they reach
    nothing far off. Rooks (600) and queens (1150), the pieces that mate
    here, are worth more.
  - A piece gone far from the enemy king loses value: a knight or bishop
    beyond 8 squares, a rook or queen beyond 16. The cost stops growing 40
    squares further on, since by then the piece is simply out of play.
  - King danger: each of a king's eight lines with no piece within two
    squares is an open road for an enemy slider from any distance. It counts
    only if the enemy has a slider for it, double for two. Pieces beside the
    king shelter it.
  - Pawns gain value with every rank towards promotion, more when no enemy
    pawn is ahead on their own or a neighbouring file.

  Against material alone at depth 2, over 18 games, it won 4 by mate and lost
  none. Of the games still going after 200 plies, it led on material in 7 and
  trailed in 5.
- *The bot's speed and levels.* The capture search checks its stand-pat
  before listing captures, since most capture-search nodes are cut off there
  and the list was most of the cost. `rayTargets` is plain arithmetic with no
  allocation. Repetition reuses the key `makeMove` stored. Together these took
  depth 4 from the opening from 9 s to 2 s. Over whole self-play games
  Advanced's median move is 2.1 s and its slowest 12 s, quicker than
  Advanced in standard chess, so the levels keep their usual depths. The
  levels play in order: each beat the one below in every game that was
  decided (Advanced over Intermediate 3 mates in 4 games, Intermediate over
  Casual 2 in 6, Casual over Beginner 4 in 6, Beginner over Novice 4 in 6),
  and of the undecided games the stronger level led on material or held a
  draw.
- *Mating a bare king.* A king can run for ever on a board without edges,
  and the mates that exist need it caged first: ranks and files held on
  every side, the cage made smaller, then the king brought up. That plan is
  far beyond the search's horizon. So once one side has a bare king and the
  other two rooks or queens or more (`loneKingMate`), the evaluation is
  material plus a bonus (`mateEval`):
  - 10 for every square the cage is smaller, measured as the distance from
    the lone king to the nearest rank or file a rook or queen holds, each way,
    a side with no wall counting as 16;
  - 8 for every square the mating king is nearer, within 48.

  It is a bonus, not a penalty, so a rook lost (and with it the mate) loses
  it too. A term for the lone king's flight squares was tried and made things
  worse. From scattered starts against a bare king defending at depth 2, over
  ten games each:

  | Material | Advanced | Intermediate | Before, either depth |
  |---|---|---|---|
  | Two queens | 10 mates | 10 mates | 2 of 6 games at depth 4 mated (both two-queen); 0 of 12 at depth 2 |
  | Queen and rook | 10 | 4 | |
  | Two rooks | 4 | 0 | |

  The two-rook mate needs the rooks to build artificial edges, a plan longer
  than the 50-move rule leaves room to find by search, so most of those end
  in a draw.
- *Contempt.* A draw scores 20 below level for the side LorFish plays
  (`CONTEMPT`, `drawScore`). On a board this open both sides can nearly
  always shuffle, so a level draw would otherwise be taken whenever nothing
  better showed. A worse position still takes a perpetual check.
- *Dead material* uses infinitechess.org's table, its 30 standard-piece rows
  checked against their source by a script, with their bishop colour pairing,
  their pawn expansion (up to two pawns, as every piece they could become) and
  their cut-off (more than ten pieces is never dead). For a flag the same table
  is read one way round, the side still on time as White; a bare king never
  mates.

**Four-player chess** (Teams; free-for-all below) follows chess.com's rules
(support.chess.com, "4 Player Chess"), in its own engine,
`src/shared/fourPlayer.js`, since four colours, two teams and a turn that
comes round in four are more than chess.js with more squares. It has its
board view (see "The board is a view"), the server's game, its own game and
replay pages (below), and is seated at a lobby table (see "Tables"). In
the catalogue it is `fourplayer`: a team game (`teams`), casual, no move or
material badges, no `bot` (it is never an AI game) but `seatBots` (LorFish
takes a table's empty seats, on the server), its start the engine's FEN4 (a
test holds them together). Its win badge is `fourplayer_wins`, "Four
Corners".

- *The board* is 14x14 with its 3x3 corners cut away, 160 squares numbered
  `y * 14 + x` (files a–n, ranks 1–14). Red sits at the bottom, Blue on the
  left, Yellow at the top, Green on the right; they move in that order,
  clockwise, and partners sit opposite: Red and Yellow against Blue and Green.
  Every king starts on its owner's right, the current standard setup (older
  sources such as Wikibooks show Blue's and Green's on the left).
- *One set of rules, turned.* Pawn direction, promotion rank, the back rank
  and castling are written once, for Red, and turned a quarter for each seat
  after it, so no colour's rules can drift from another's. The tests hold it
  to that: in random games, a position turned a quarter with its colours moved
  on one seat has exactly the turned moves.
- *Partners* can't take each other's pieces, which block like anyone's;
  check comes only from opponents. A partner's piece covering a square doesn't
  make castling across it illegal.
- *Pawns* step twice from their second rank and promote on their 11th (the
  8th is free-for-all's rule, not Teams'). En passant is as in ordinary chess,
  on the very next move only, which in Teams is always an opponent's: the
  sources say nothing either way.
- *Mate is decided on the mated player's turn*, so in between their partner
  may still block or take the checking piece. Stalemate draws. A king left
  where an opponent can take it — in check from one, its partner unable to
  help, the other next to move — may be taken, and that wins for the taker's
  team (`king captured`): the move is legal even if it leaves the taker's own
  king attacked. This is our choice where the rules are silent.
- *Draws by rule*: threefold repetition, the fifty-move rule counted as fifty
  moves by each player (200 plies), and dead material only when all four have
  nothing but their kings. Rule draws are checked before mate or stalemate,
  and never read as either.
- *Results* use the stored form every game has: `1-0` for Red and Yellow,
  `0-1` for Blue and Green.
- *Notation*: positions are chess.com's FEN4
  (`R-0,0,0,0-1,1,1,1-1,1,1,1-0,0,0,0-0-…`, ranks 14 to 1, squares
  comma-separated), and `loadFen` refuses what Teams can't have: eliminated
  players, points, pieces in the corners, a colour without exactly one king,
  a pawn already on its promotion rank, a promoted queen (free-for-all's
  `D`). Moves are stored as squares and a
  promotion letter (`e2e4`, `e10e11q`) and shown in chess.com's long form
  (`e2-e4`, `Ng3xh1`, `e10-e11=Q+`, `O-O`, `#` for mate).
- *Checked by*: perft from the start, 20, 395, 7800 and 152050. 395 rather
  than 400 because Red's f-pawn opening the g1 queen's diagonal pins Blue's
  b6 pawn to the king on a7, and d4 stops Blue's b4 from stepping twice.
- *Square colours*: light on the right for Red and Yellow (k1 and d14 are
  light), as in ordinary chess. A quarter turn of a board of even size swaps
  the colours, so Blue's and Green's right-hand corners are dark.
- *On the server* a game is one room with four seats.
  - `room.colors` is `["r", "b", "y", "g"]` where a two-player room's is
    `["w", "b"]`, and everything kept per colour (players, names, the online
    sockets, absence timers and notices, clocks, who has joined) is kept for
    each. The handlers in `socket.js` are the two-player ones, looping over
    the colours where they named White and Black: there is no second set of
    handlers to drift.
  - `matchmaking.startFourPlayer(io, seats)` creates the game and sends
    each person `game:start` with their colour and the four names. LorFish
    may hold any seats but all four, at a level and pace kept on the games
    row (`games.ai_level`, `games.bot_pace`), as in Bughouse: from a table
    its host starts early, or from "Play the computer" (`fourplayer:bots`:
    the player as Red,
    LorFish their partner as Yellow and the two opponents). The server plays
    its seats (`botTurn`, the worker pool) and the game state marks them
    (`seats[c].bot`), so the page shows LorFish's name without a profile
    link.
  - The clocks wait for all four, then run one at a time in turn order, with
    the increment after each move.
  - Moves come as squares, the engine's numbers or names (`e2`), and a
    promotion letter. Anything else is refused before the engine sees it, as
    infinite chess's are (`isFourMove`). `move:made` carries the engine's
    square numbers whatever was sent.
  - Losing is the team's: a resignation, a flag or a player gone past the
    reconnect grace ends the game for both teams (`FourPlayer.lossFor`).
    There is no dead-material rule for a flag: a flag always loses. A game
    nobody moved in, or that a player never joined, aborts.
  - Casual only, with no draw offers: they would need all four players'
    word. The rematch is "Play again" (see "Playing again"). The players' chat is shared by all four, and a
    spectator's is kept apart as in any game. Achievements are checked for
    the four seats, but only the stats run: the game and record feats read
    a game's white and black. A win is a seat on the winning team
    (`achievementWinsByVariant`), so the win badge goes to both partners.
  - One game at a time holds for every seat (`liveGameForUser` reads the
    seats), and the lobby shows all four as playing.
  - A restart rebuilds the room from its moves and the seats' clocks
    (`rooms.loadFourRoomFromDb`), like any game.
  - `GET /api/games/:id` lets any of the four seats read a game still in
    progress, and carries the `seats` (each colour's id and name, and `bot`
    for LorFish's).
- *The game page* is its own, `public/four.html` with `public/js/fourGame.js`,
  not a mode of `ui.js`: that page's names, clocks, PGN, captured material,
  undo, AI games, draws, rematches and review are all for two players, and
  the four-player page needs none of them. `game.html` sends a four-player
  game there, to play (`four.html?id=`, from the game's record) or to watch
  (`four.html?watch=`, from the watch reply), so any link into a game — the
  friends page, a player's "playing" badge in the lobby, the resume banner —
  works unchanged. The pages that list games link straight to the
  four-player pages.
  - The page uses the server's events as `ui.js` does (`game:join` or
    `game:watch`, `move:make`, `move:made`, `clock:started`, `game:over`,
    `game:resign`, `chat:send`). A move is drawn only when `move:made` comes
    back, for the mover too. Its own engine, replayed from the start position
    and the moves, says whose turn it is, where a piece may go and who is in
    check. A `move:made` out of step with it brings a fresh `game:join`.
  - Each player sees the board from their own side (`bottom`), a spectator
    from Red's. The four plates sit in the board's empty 3x3 corners, each by
    its player's king, on their right as they face the board: name (a profile
    link), "(you)" or "(partner)", and a clock, edged in the player's colour
    and lit while it is their move. On a phone a plate is about 60px square,
    so the clock keeps its room and the name gives way: two lines at most,
    cut short with "…", and no colour dot (the edge says it).
  - The turn line says whose move it is, and whether it is yours, your
    partner's, or an opponent's; until all four are in, that the game is
    waiting for them. The status line names everyone in check ("Check: Blue
    and Green"), or "Check!" when it is you. The result names the winning
    team and how, the checkmated colour read from the board, and tells a
    player whether their team won.
  - A pawn reaching its 11th rank opens the promotion dialog, its pieces in
    the player's colour. Moves are by click or drag. Off your turn a piece
    picked up queues one premove, as on the game page (see "Premoves"),
    which waits through the other three's turns. The move list has a line a
    round, Red's move first. Chat is
    one conversation for all four players, the spectators' kept apart; the
    sounds are the game page's.
- *Watching, history and replay.*
  - The lobby's live games list a four-player game with its `seats` in turn
    order (LorFish's marked `bot`, with no rating) in place of White and
    Black, and no preview, the little boards being 8x8. The card reads "Red &
    Yellow vs Blue & Green" by name, counts moves by rounds, and its Watch
    and Rejoin go to `four.html`.
  - A player's history (`listGamesForUser`) takes the games they hold a seat
    in, with `seat`, their colour, and the route adds the game's `seats`.
    The Games tab shows the colour, the two opponents "with" the partner,
    and the result from the team's side, and its links go to the
    four-player pages.
  - The replay is a page of its own as well, `public/fourReplay.html` with
    `public/js/fourReplay.js`, and `replay.html` sends a four-player game
    there, so the older links (achievements, a finished game opened on
    `game.html`) find it. It replays the stored moves from the start position
    on the game page's board view and corner plates, seen from your seat, else
    from the seat of the player whose profile you came from (`as`), else
    Red's; it steps by buttons, keys or a click on a move. There is no clock
    (only each seat's last time is kept) and no review: Stockfish plays
    two-player chess. The result says how it ended, the mated colour or the
    taken king read from the board. The game page links to it once the game
    is over.
  - The win badge, `fourplayer_wins`, goes to both partners. Like Bughouse
    it doesn't count towards "Jack of All Trades", which asks for the
    two-player variants.
- *LorFish* plays it with `src/shared/lorfishFour.js`, run in the server's
  worker pool (`botWorker.js` picks it for a FEN4) at the levels' depths,
  capped by `BOT_MAX_DEPTH` (2), their temperatures making the difference
  below that.
  - In Teams the turn goes one team, then the other, every ply, so to a
    search it is a two-sided game, and this is LorFish's search: negamax
    with alpha-beta, mate in plies from the root, repetition as a draw,
    killer moves, the pruned root, the jitter, and `LorFish.sample` for a
    temperature. Scores are from the side to move's team's point of view.
  - *The capture search* is where four players differ. Two plies from Red
    reach only Blue's reply, so a piece Red leaves where Green can take it
    would look safe; and ordinary standing pat ends the line before Green
    moves. Here standing pat is passing the turn on: each player may capture
    or pass, and the line is scored only once all four have passed in a row.
    In check there is no passing, and no answer is mate. Without this the
    tests' queen-for-a-pawn guarded by Green, and the mate that comes on
    Green's own turn, both go unseen.
  - It is bounded three ways, since every node offers a pass as well as its
    captures: a depth (6); only captures that can gain (the victim worth at
    least the capturer, or undefended, a king always), tested by legality on
    the captures alone (`legalCaptures`); and a node budget (60,000), shared
    evenly between the root moves so a late one is searched as hard as an
    early one, past which the position stands as it is. On positions from
    random play, the worst case, depth 2 took at most about 2 s; from the
    start, 0.06 s.
  - *Ends* as the engine decides them: no move left is mate in check (that
    player's team loses) and stalemate otherwise, on the player's own turn;
    a king left to be taken is taken, and wins; repetition, the 200-ply rule
    and bare kings draw.
  - *The evaluation*: material (pawn 100, knight 300, bishop 350, rook 500,
    queen 950); each pawn's progress in its own army's frame, more past the
    middle; knights and bishops towards the middle, where they reach all four
    armies; and own pawns sheltering each king. Per-square tables are worked
    out once. A test holds it to the board's symmetry: a position turned a
    quarter with every colour one seat on scores the same.
  - Checked against two random movers at depth 2, as Red and Yellow: it won
    both games by mate, in 23 and 27 plies, at 0.2 s a move on average and
    1.7 s at most.
- *Tests.* The engine (`test/unit/fourPlayer.test.js`: perft, the turned
  positions, every rule above) and LorFish (`lorfishFour.test.js`) in unit
  tests; the server's game and the tables in integration tests
  (`fourPlayer.games.test.js`, `fourPlayer.tables.test.js`). In Chromium: the
  board view, the game page, the lobby, the replay, and
  `fourPlayer.four.test.cjs`, the whole thing between four people in four
  browsers. A table fills and starts itself, every move is a click, Red mates
  Blue in thirteen plies, the winners get the badge, and the game is in the
  history and replays.
- *Free-for-all* is the same engine in its other mode,
  `new FourPlayer('ffa')`: the board, the pieces, the turned rules and the
  notation are shared, and Teams plays exactly as before (its tests are
  unchanged). It has the engine (`test/unit/fourPlayer.ffa.test.js`),
  LorFish, the server's game and the pages (all below). In the
  catalogue it is `fourplayer_ffa`, "Four-Player Free-for-All": `teams`
  like the two team games (four at a table, never one to one, out of "Jack
  of All Trades"), `freeForAll` that nobody partners anyone (`isFreeForAll`;
  `isFourPlayer` is either four-player mode), `seatBots`, casual. Its win
  badge is `fourplayer_ffa_wins`, "Lone Wolf", for finishing first. Chess.com's rules
  (support.chess.com, "4 Player Chess", and chess.com/terms/4-player-chess):
  - Everyone is everyone's opponent: any other player's piece may be taken,
    and any other player gives check (`hostile`, `foesOf`, `canTake` say who,
    for both modes).
  - Pawns promote on their 8th rank, the middle of the board, to a queen
    only, marked `promoted`: it is worth one point when taken, and FEN4 writes
    it `D` (`rD`), our own letter.
  - *Points* (`points`, kept on the board so `undoMove` takes them back):
    taking a live piece scores it (`POINTS`: pawn 1, knight 3, bishop and rook
    5, queen 9, king 20); mating a player 20 to the mater; a stalemated
    player 20 to themselves; one move checking two kings 5, three 20, or 1 and
    5 if a queen gives any of the checks; a draw by rule 10 to everyone still
    in. Scored in `makeMove` whether or not the move is tracked, except in
    the legality test, which only asks whether the mover's king is safe.
  - *Eliminations* (`out[c]`, `{ how, by }`): mated or stalemated (decided on
    their own turn, as in Teams), their king taken (a king left to be taken
    may be, as in Teams, and the player is out rather than the game over),
    resigned, flagged or forfeited (`eliminate`). The army goes grey and
    stands still, whole: it attacks nothing, blocks like anything, and is
    taken for no points; the turn skips it (`nextActive`). Chess.com instead
    keeps a resigned or flagged king moving at random, to be mated for
    points; a still army was our choice, simpler and with nothing played for
    a player who has gone.
  - A tracked move (and an elimination) *settles* the game (`settle`): a
    player now to move with no move is mated or stalemated, and the next
    checked in turn, so the player to move always has a move. A mate scores
    for whoever gave check most recently (`materOf`), where the rules don't
    say. Then the draws (`drawByRule`): bare kings among the players still
    in, threefold repetition, or fifty moves by each player still in.
  - *The end* (`ended`, `{ how }`): one player left, named by how the last
    one went (`termination`); a draw; or a claim (`claimWin`): with two left,
    one 21 points ahead may end it, and the other gets 20. The most points
    wins, and players level share a place (`standings`); `result()` is the
    colours from first to last, sharing joined by `=` (`b,r=y,g`).
  - A player leaving is kept in the history like a move, and stored as an
    event, how and who (`resign:b`, `timeout:g`, `disconnect:y`, `claim:r`),
    so a game replays from its stored texts alone (`playText`).
  - Checked by: the turned-position test in free-for-all games, every rule
    above on hand-built positions, and random games with resignations
    replayed from their texts and taken back to the start, points and all.
  - *LorFish* plays it with `src/shared/lorfishFfa.js`, in the server's
    worker pool like Teams' (`botWorker.js` picks the search by variant).
    Free-for-all is not two-sided, so Teams' negamax doesn't apply. It is a
    best-reply search (Schadd and Winands, 2011): LorFish's moves, then the
    single strongest reply of any one of the three opponents, the other two
    passing, then LorFish again. That is two-sided, so alpha-beta works; a
    threat from the third player to move is seen as soon as one from the
    first; and a depth reaches LorFish's next move in two layers, not four.
    What it gives up is opponents' moves combined, rarely deliberate in a
    free-for-all anyway.
    - Scores are LorFish's own: its worth less the average of the other
      three's, a player's worth being its points (a point is `POINT`, 50, half
      a pawn) and, while in, its pieces. So any opponent's loss is its gain,
      a dead army is worth nothing, and an opponent put out is worth about a
      third of an army.
    - The engine scores the points as the moves are made. An opponent with
      no move when the search comes to the opponents is out
      (`FourPlayer.concede`, taken back like an elimination): mated, 20 to
      the mater. LorFish out, by mate, stalemate or its king taken, is the
      worst score, sooner worse than later.
    - The capture search: LorFish's gaining captures or standing pat, then any
      one opponent's or all passing (in check LorFish may not stand pat),
      bounded by a depth (6) and a node budget (60,000) shared between the
      root moves, as in Teams. The evaluation: material as Teams', pawns
      going towards their 8th rank, minor pieces towards the middle, a king's
      shelter; held to the board's symmetry like Teams'.
    - Measured at depth 2, the server's cap: on positions from random play,
      0.3 s a move on average and 0.7 s at most, under 8,300 nodes (the budget
      is never reached). As Red against three random movers it won all three
      games, mating eight of the nine opponents (92 to 139 points to their
      25 at most), at 0.2–0.5 s a move on average and 2.4 s at most. Four
      LorFish played a game out to the last mate in 205 plies, 0.28 s a move
      on average and 1.05 s at most.
    - Tests (`test/unit/lorfishFfa.test.js`): the evaluation's symmetry, a
      queen taken whoever's it is, no queen for a pawn the third player to
      move defends, a piece moved out of any opponent's reach, a mate two
      players later, a king taken, the moves that let LorFish be mated
      scored as such, the position left as found, the budget, and sampling.
  - *The server's game* is the Teams game's — one room with four colours
    (`room.four`, and `room.ffa`), the same handlers, tables, seats and
    clocks — with these differences:
    - A resignation, a flag (also a move sent too late) or a player gone past
      the reconnect grace puts only that player out (`eliminateSeat`): the
      engine's `eliminate`, the others playing on. It is recorded as a row of
      `moves` like a move, its `uci` the engine's event (`resign:b`), its
      `san` the move list's line ("Blue resigned"), `by_user` NULL (it is no
      move of theirs, and the move stats leave it out), so a restart
      replays it (`FourPlayer.playText`). Their clock stops, charged for the
      time they had been thinking if it was their turn, which passes on.
      Everyone hears `player:out` (`color`, `how`, `san`, `uci`, `fen`,
      `turn`, `ply`, `clocks`). A mate, a stalemate or a king taken puts a
      player out inside a move; `move:made` carries it in its FEN.
    - A player out is free (`game_seats.eliminated`, written as it happens):
      no absence clock runs against them, `liveGameForUser` and the lobby's
      busy list leave them out, so they may start another game while the
      others play on. They may still open the game and chat.
    - `four:claim` claims the win (`FourPlayer.canClaimWin`), whosever turn
      it is; anything else is refused.
    - The game ends when the engine says so: the last player out, a claim,
      or a draw by rule. `games.result` is the engine's placings
      (`b,r=y,g`), each seat's `points` and `place` are stored, `game:over`
      adds `standings`, and achievements count a seat placed first as a win
      (shared first included). A game nobody moved in, or that a player never
      joined, still aborts.
    - The game state on joining adds `points` and `out` (each colour's
      `{ how, by }` or null), and its `moves` include the events. The
      lobby's live games add each seat's `points` and `out`;
      `GET /api/games` and `/api/games/:id` add each seat's `eliminated`,
      `points` and `place`.
    - LorFish: "Play the computer" (`fourplayer:bots` with `variant`) seats
      the player as Red against three LorFish. LorFish claims the win the
      moment it may, and once no person is still in its seats play at the
      quick pace, a move it was holding played at once (`room.botHurry`):
      nobody is waiting to see it think, and the people who were in are free.
  - Tests (`test/integration/fourPlayer.ffa.test.js`): resignation, a mate
    and a draw that follows from a resignation, flags, a forfeit, a restart
    with a player out, the claim and the badge, LorFish claiming and playing
    on, a free-for-all table.
  - *The pages* are Teams' — `four.html` and `fourReplay.html` on the same
    board view — reading the variant (`isFreeForAll`):
    - The game page runs its engine in free-for-all mode, replaying the
      record with `playText`, events and all, and applies `player:out` as it
      applies `move:made`. There are no partners. Each plate shows the
      player's points, and a player who is out is greyed (dashed edge,
      dimmed, how they went) with their army grey on the board (the view's
      `dead`). A player out watches from then on: no moves, premoves or
      buttons. "Claim the win" shows while `canClaimWin` allows it, behind a
      confirmation (`four:claim`). The move list is a line a move with its
      player ("3. Yellow: g13-g11", "2. Blue resigned"), since turns skip
      whoever is out. The result is the placings by points, how it ended,
      and the player's own place; the sounds are a win for first place. On a
      phone a plate gives the name one line, so the points fit.
    - The replay steps through the events like moves, the plates showing the
      points as they stood and anyone out greyed, and ends with the placings.
    - The lobby offers it in "Play the computer" (three LorFish) and as a
      table (two rows of two seats, in turn order). Its live card lists the
      four in turn order with their points, a player out struck through. The
      Games tab shows the other three and the owner's place and points ("1st
      · 30 pts"); first place sorts with the wins.
    - Tested in Chromium (`test/browser/fourPlayer.ffa.test.cjs`): a game
      with a player resigning, the lobby's card and picker, a claim, the
      placings on the game page, the replay and the Games tab. And
      `fourPlayer.ffa.four.test.cjs`, the whole thing between four people in
      four browsers: a free-for-all table fills and starts itself, every move
      is a click, Red mates Blue (Teams' line, which mates the same way here)
      and Blue is out while the others play on, Yellow resigns from its page,
      Red, 21 ahead of Green, claims the win, all four see the placings, Red
      earns "Lone Wolf", and the game is in the history and replays.
    - A piece taken by the move that puts its player out fades in its own
      colour, not grey: it was taken while its army was live.
- *Not done:* draw offers, and a preview in the lobby's live games.
  Rematches are "Play again" (see "Playing again").

The engine and the catalogues next to it (`achievements.js`, `aiLevels.js`,
`timeControls.js`, `variants.js`, `chess960.js`, `handicap.js`, `uci.js`,
which reads and writes stored moves, and `infiniteChess.js`, `fourPlayer.js`,
`rifle10.js` and `engines.js`)
live **only** in `src/shared/` and load three ways: as a browser `<script>`
global, via `importScripts` in the engine Web Worker, and as a Node `require`.
The UMD tail
(`if (typeof module !== 'undefined' && module.exports) module.exports = {...}`)
makes one file serve all three; Express mounts `src/shared/` at `/js/` ahead of
`public/`, so `/js/chess.js` resolves there while `/js/ui.js` falls through.

One copy means the server validates with exactly the rules the browser plays
by. The catalogues are **allowlists**: seeks, challenges and moves arrive over a
socket, and the server resolves the client's key (time control, variant,
handicap) against the shared table rather than trusting the payload. They exist
because this knowledge was once duplicated in three places and the copies
drifted (see the header of `variants.js`). They also carry what varies per
entry — a variant's start position (`startOf`) and a clock's speed class
(`speedOf`) — so matchmaking and the format badges read the catalogue instead
of keeping lists of their own that would drift the same way.

The time controls are Lichess's eleven: 1+0, 1+1 and 2+1 bullet; 3+0, 3+2,
5+0 and 5+3 blitz; 10+0, 10+5 and 15+10 rapid; 30+0 classical. The speed is
the estimated length, initial time plus forty increments (Lichess's rule):
under 3 minutes bullet, under 8 blitz, under 25 rapid, longer classical. A
unit test holds every label to `speedOf`. The badges count by speed, so a new
control needs no badge of its own; "Well Rounded" is a win at each of the four
speeds. It used to be a win at each of the four controls there were, which
covered every speed but classical; at eleven that would be a chore, not a feat.

**The Rules page** (`public/rules.html`, the rail's "Rules") has a tab for
what every game shares (clocks, flags, draws, disconnects, rated and casual,
odds, premoves) and one per variant. The rules are prose, written from the
engines rather than from other sites, so where LorChess differs it says so (a
flag in Infinite Chess, a mate decided on the mated player's turn). The tab
names and each variant's "at a glance" line (players, rated or casual,
LorFish, odds, review) are filled in from the catalogue by `rules.js`, so
they can't contradict the lobby. A tab opens from the hash
(`rules.html#atomic`). A unit test fails until a new variant has a section,
in the catalogue's order. The prose itself isn't tied to the engines by any
test: a rule change means editing the page by hand.

## Look and feel

Customize (`settings.html`, `settings.js`) previews every change live through
`Theme.apply` and saves colours, the board style, the piece set and the fog
style together with Save; uploaded images save as they upload. All of it is the player's
`users.prefs` JSON and `user_assets` rows (`src/settings/routes.js`), and
`theme.js` applies it on every page, from a localStorage copy first so the
page paints in the right colours before the fetch returns.

- *Piece sets and board styles* are an allowlist in `src/shared/looks.js`,
  which every themed page loads before `theme.js`; the server stores only a
  key found there. Pieces: "Classic" (Cburnett, the default, CC BY-SA) and
  "LorChess Staunton", our own SVGs drawn by `tools/pieces/build.js` from one
  set of shapes for both colours (ivory and near-black, both outlined dark).
  The board draws pieces at 75% of a square and pawns at 60% wide, sizes
  for the Classic images, which are drawn edge to edge; LorChess Staunton
  draws its own margin and its pawn already smaller, so under
  `<html data-piece-set="lorchess">` its pieces take 94% of the square,
  pawns as much as any.
  `Theme.pieceSrc` gives an uploaded piece first, then the chosen set's, and
  everything that draws a piece asks it (the boards, the mini boards, the
  position editor; the four-player board tints the white set).
- *Board styles*: Flat (the player's colours, as ever), Shaded (the same
  colours, each square its own shade), and Walnut, Marble and Slate, which
  bring textures of their own (`public/assets/boards/`, SVG noise filters
  drawn by `tools/boards/build.js`) and colours for the coordinates.
  `theme.js` sets `<html data-board-style>`, and styles.css does the rest
  with no help from the board code: each square's place among its board's
  squares, by `nth-child` modulo 3, 5 and 7, picks its patch of the texture
  (a fifth of it, across and down) and its shade, and those three repeat
  together only after 105 squares, so no two of a board's 64 match. It works
  on any board drawn as a row of squares, the mini boards included, and an
  uploaded square image still lies on top. The textures are sized by width
  alone (`500% auto`): a square stretched by a layout can't letterbox them.
- *A variant's own look* (`VARIANT_LOOKS` in `looks.js`) is worn in place of
  the player's piece set and uploaded pieces, because it is what that game's
  pieces are rather than a taste: Rifle Chess 10x10's WWII army
  (`public/assets/pieces/wwii/`, drawn by `tools/pieces/build.js` like
  LorChess Staunton, in its palette, margin and 94% size). The pages ask
  `variantPieceUrl(variant, c, t)` before `Theme.pieceSrc`, and put the
  look's class (`wwii`) on the board or mini board, which styles.css uses
  only to size the pictures. The board is the player's own style and square
  images: a battlefield of sand and olive camouflage was drawn at first, and
  dropped (2026-12-19) because its grey-green mottle read as Fog of War's
  fog. It is not offered under Customize.
- *Fog styles* (`<html data-fog-style>`) draw Fog of War's fogged squares:
  Simple, the flat grey (the default), or Clouds, one bank of cloud
  (`fog-clouds.svg`, drawn with the board textures) laid across the whole
  board at eight squares wide, each fogged square showing its own part of it
  from its column and row (`nth-child`, as above), so fogged neighbours join
  with no seam; softened and spilling two pixels over its edge, so the fog
  meets the squares in sight gently.

## Authentication

- `POST /api/register`, `POST /api/login`, `POST /api/logout`, `GET /api/me`.
  Register and login both go through `startSession`, which calls
  `req.session.regenerate` first (anti-fixation) and then stores `userId`.
- **REST protection:** `requireAuth` middleware. **Page protection:**
  `public/js/authGuard.js` calls `/api/me` on load and bounces to login on 401.
  That is a UX redirect, not a security boundary; every privileged action is
  enforced server-side.
- **Socket auth:** the same session middleware is attached to the Socket.IO
  engine (`io.engine.use`). The session is reloaded from SQLite at the socket
  handshake and before every incoming event; missing or expired sessions
  cannot act, and established sockets are disconnected on validation failure.
  These checks do not refresh or recreate a session. No separate token.
  Sockets also join a room per session ID: logout and session regeneration
  disconnect every tab using the old session before returning success, running
  the usual presence and game-disconnect cleanup. Separate logins on the same
  account remain connected.
- Cookie: `httpOnly`, `sameSite: lax`, `secure: "auto"` behind `trust proxy`
  (Caddy terminates TLS), 7 days. Sessions are rows in SQLite. In production
  it is named `__Host-sid` (`SESSION_COOKIE` in `src/config.js`): the browser
  then refuses any copy with a `Domain` attribute, so another `*.lorand77.dev`
  app cannot plant a session cookie for LorChess. The prefix requires
  `Secure`, so dev over plain HTTP keeps `connect.sid`, and production must be
  reached over HTTPS or no one can sign in.
- **Same-origin check** (`src/auth/sameOrigin.js`). Lax does not separate
  LorChess from other apps under `lorand77.dev` such as lorciv: `.dev` is a
  public suffix, so they are all one *site* and get the cookie. CORS does not
  cover what they could do with it: a WebSocket handshake, or a POST with no
  body (`/api/settings/reset`, `/api/friends/requests/:id/accept`), which
  needs no preflight. So the Socket.IO handshake (`allowRequest`) and every
  non-GET `/api` request are refused (403) when the `Origin` header names
  another host than `Host`. Requests without `Origin` pass: browsers send it
  on every WebSocket and non-GET fetch, so those are not from a page. Caddy
  forwards `Host` unchanged, which the check relies on.
- Usernames that differ only in case are one name: registration refuses the
  second, and a `COLLATE NOCASE` unique index backs that check where the
  database allows it (an old database with such pairs boots with a warning).
  Login matches the exact spelling.
- **Username policy** (`src/auth/usernamePolicy.js`): beyond 3–20 of
  `[A-Za-z0-9_]`, registration refuses names containing "lor" anywhere (the
  site's prefix; this knowingly costs Taylor and Lord), names that pass for
  staff or for a UI label (admin, mod, bot, guest, White…), and English slurs
  and profanity. Names are compared lowercased, without underscores, with
  digits read as letters and stretched letters squeezed; short words only
  count as a whole part of the name (split on `_` and camelCase), so classic
  and Essex pass. Runs of three or more digits are numbers, not letters
  (Ryan1995). Every refusal gets one generic message so the lists cannot be
  probed, and the lists never reach the browser. Existing accounts are not
  re-checked.
- **Deactivation** (`users.deactivated_at`, set by `npm run user:deactivate`):
  a flag, not a deletion, so game history keeps its names, the name stays
  taken, and reactivation restores everything. It is not `password_hash NULL`,
  which already means "the AI account". Login refuses it after the password
  check (so the message leaks nothing to someone without the password);
  `requireAuth` and the socket session check refuse it too, because a login
  racing the command can create a session after the command deleted them.
  The command runs in its own process and cannot reach live sockets, so the
  server sweeps them every `DEACTIVATION_SWEEP_MS`; the normal disconnect path
  then clears seeks and challenges and forfeits a live game after the grace.
  Leaderboard, friends lists and friend requests filter deactivated users in
  SQL; profiles use `getActiveUserById` and 404. `getUserById` itself is left
  unfiltered: `/api/me`, the lobby and achievements read it for the user
  themselves.
- **Deletion** (`npm run user:delete`, `src/db/deleteUser.js`) is built on
  deactivation. The `users` row cannot go, because PvP games, moves and the
  opponents' rating history point at it. So it stays, renamed `deleted-<id>`
  (a name registration can never produce), stripped of password, email, preferences
  and membership, and deactivated. Everything that is only the user's is
  deleted in one transaction, games against LorFish included; used promo codes
  keep `redeemed_by`, or they would become valid again. The old name is free
  to register again. The command refuses while a PvP game is live, shows
  counts, and wants the username typed back. It turns on `secure_delete` and
  checkpoints the WAL afterwards, so the content does not linger in the file.
- **Throttling** (`src/auth/throttle.js`): argon2 is expensive on purpose, so
  register and login are limited. Per client IP, failed logins (unknown users
  included) and registrations that reach the hash are counted over a sliding
  window and answered with 429 past the limit; successful logins and rejected
  registrations do not count. A global cap on argon2 calls in flight (one per
  vCPU) answers 503 instead of queueing, which holds even against many IPs.
  The client IP is `req.ip`, i.e. what Caddy put in `X-Forwarded-For`; that is
  only trustworthy because port 3000 is not reachable except through Caddy
  (in production the server listens on 127.0.0.1 only, `HOST` in `config.js`).
  State is in memory and a restart clears it. No per-account limit: it would
  let anyone lock a player out by typing their name. Passwords are 6–128
  characters (`src/auth/passwordPolicy.js`, for every place that sets one); a
  longer one fails login without being verified.
- **Email and the reset by email** (`src/account/`). An address is optional
  (sign-up, or the Email panel in Settings), used for nothing but resets, and
  counts only once confirmed: a link goes to it, and opening it sets
  `users.email`; until then a previous address keeps working. "Forgot your
  password?" asks for the username, never the address (people forget which
  one they used, and it can't be used to find out whether an address has an
  account), and always answers the same, whether the account exists, has an
  address or is over a limit. The email goes out after the answer, so its
  timing doesn't tell either. Asking changes nothing: the password changes
  only when the link is opened and a new one chosen, so asking for someone
  else's reset only sends them an email ("your password hasn't changed").
  Setting the new password ends every session of the account and closes its
  sockets (`endSessions`), as a reset is often for an account someone else
  got into.
  - *Links* carry a random 256-bit token; `email_tokens` keeps only its
    SHA-256, the kind, the address and the times. A link works once, a reset
    link 30 minutes and a confirmation 24 hours, and a newer one of its kind
    replaces it. A reset link also dies when the owner logs in with the
    password (they remembered it), when the address changes, or when the
    account is deactivated. The token goes after `#` in the link
    (`/account.html#reset=…`), so it never reaches a server or proxy log or
    another site as a Referer; the page posts it and clears it from the
    address bar.
  - *Limits* keep a flood of requests from turning into a flood of email or
    using up the service's free quota: per client IP (`MAIL_IP_MAX` in the
    auth window, in memory), per account (a reset email every 15 minutes, 3
    a day; 3 confirmations a day) and in all (`MAIL_DAILY_MAX` a day), the
    last two counted from `email_tokens`, whose rows stay two days for that.
  - *Sending* is an HTTP POST to Resend or Brevo with Node's `fetch`
    (`mailer.js`, `MAIL_PROVIDER`/`MAIL_API_KEY`): no SMTP client, no
    dependency, and a provider with the domain's DNS records delivers where
    a VPS's own mail would land in spam. Without a provider the pages hide
    the email field and say a reset by email isn't available; `npm run
    user:password` stays for those players. The tests send to an outbox
    (`setTransport`).
  - The lobby shows a player without an address a one-time notice linking to
    the Email panel (closing it is remembered by the browser). Deleting an
    account clears the address and its links.

## Security headers

`src/app.js` sends three headers on every Express response. The
Content-Security-Policy:

```
default-src 'self'; script-src 'self' 'wasm-unsafe-eval'; style-src 'self' 'unsafe-inline';
object-src 'none'; base-uri 'none'; form-action 'self'; frame-ancestors 'none'
```

- **Scripts only from our own files.** An XSS that gets markup into a page
  (a username, a chat line) still cannot run it: inline `<script>`, `on*=`
  handlers and `javascript:` URLs are all refused. So pages have none; the
  theme snippet that paints the cached colour scheme before the first frame
  is `public/js/themeBoot.js`, a blocking `<script src>` in `<head>`.
  `test/integration/static.headers.test.js` fails on any inline script, handler
  or `javascript:` URL in `public/*.html`.
- **`'wasm-unsafe-eval'`** lets Stockfish compile its WebAssembly. It allows
  nothing for JavaScript: no `eval`, no `new Function`. Workers and the
  `.wasm` fetch are same-origin, covered by `'self'`.
- **Inline styles are allowed.** Pages use `style="…"` attributes, and
  injected CSS cannot run code. Styles set from script (`el.style.x`) are not
  restricted by CSP either way.
- **`frame-ancestors 'none'`**: no site can load LorChess in a frame, so none
  can lay an invisible board over its own page and steal clicks.
- A route may set a stricter policy of its own: uploaded images are served
  with `default-src 'none'; sandbox`, and Express's built-in 404 has
  `default-src 'none'`. Responses from Socket.IO's own endpoint
  (`/socket.io/`) do not pass through Express and carry none; they are
  script and JSON, not pages.
- **`Cross-Origin-Opener-Policy: same-origin`.** A page on another origin
  that opens LorChess with `window.open` gets a dead handle back, so it can
  neither navigate the tab to a fake login page later (tabnabbing) nor probe
  it. Sibling subdomains count as other origins. LorChess opens no popups
  that need a handle; its new-tab links use `noopener`.
- **`Cross-Origin-Resource-Policy: same-origin`.** No other origin may embed
  a LorChess response as `<img>`, `<script>` and the like. lorciv is
  same-site, so such a load would carry the cookie: an `<img>` of an uploaded
  asset would tell it, by `onload` or `onerror`, whether the visitor is signed
  in, and the response bytes would land in its process. `same-origin`, not
  `same-site`, because the threat is a sibling. Nothing outside LorChess
  embeds its files.
- Both match what lorciv sends.
- **Checking a change:** a page that suddenly does nothing is the usual
  symptom; the browser console says `Refused to … Content Security Policy`.
  The browser tests (`test/browser/`) fail on any such message.

HSTS is set in Caddy, not here (`Strict-Transport-Security: max-age=31536000`,
no `includeSubDomains`, no `preload`; see `setup.md`), only to match lorciv.
It adds no protection: `.dev` is on the browsers' HSTS preload list as a whole
TLD, so they already refuse plain HTTP to every `*.lorand77.dev` host before a
request is made.

## Health check

`GET /health` (`src/health.js`) is for the external uptime check (see
"monitoring" in `setup.md`). pm2 already restarts a crashed process; this
catches what pm2 cannot see: the box or Caddy down, the event loop stuck, the
database unreadable, the disk filling up. It reads a row from `users`, so the
query reaches the database file, and fails when less than 10 % of the disk
holding the database is free.

- **The answer says nothing:** 200 `{ ok: true }` or 503 `{ ok: false }`. The
  URL is public, so why it failed goes to the log (`health.failed`).
- **Mounted ahead of the session and the request log** in `src/app.js`: a
  check every few minutes needs neither a session lookup nor a log line. The
  security headers still apply.

## Terms and privacy

`public/terms.html` and `public/privacy.html` are plain static pages without
`shell.js` or `authGuard.js`, because people must be able to read them before
they have an account; `test/integration/static.legal.test.js` keeps them public.
They are linked from the login card ("By registering you agree to …") and from
the bottom of the nav rail. Acceptance is implied by registering and is not
recorded. A checkbox plus a `terms_version` column would be the next step, if
the terms ever need to be enforced against someone.

The privacy policy states facts that the code and operations decide. If one of
these changes, update the page and its date in the same commit:
chat is swept after `CHAT_RETENTION_DAYS` (30); sessions last 7 days
(`src/auth/session.js`); IPs live in the throttle's memory for
`AUTH_WINDOW_MS` (15 min) and are written only on the `auth.*` log lines;
what the logs hold and their 14-day lifetime (see Logging); Caddy keeps no
access log; uploaded images and colours are served only to their owner;
nothing is visible when signed out; there is no analytics; backups go to
Backblaze B2 and are kept for at most 90 days (`scripts/backup.sh` deletes
them after 30).

## Logging

The server runs unattended, and by the time someone reports "my game vanished
last night" the process that knew why has moved on or restarted. The log is
the only record, so it is written for that reader: someone on the server with
`less` and `grep`, days later, reconstructing what happened.

- **One module, `src/log.js`, no dependency.** Server code logs through it and
  never calls `console.*` directly. Exempt: the CLI scripts in `src/db/`,
  `src/achievements/backfill.js` and `scripts/`, whose `console.log` is a
  tool talking to the person running it, and LorFish's opt-in debug output in
  `src/shared/lorfish.js`, which also runs in the browser.
- **Format: logfmt, one line per event, all to stdout.**
  ```
  2026-10-09T21:14:03.120Z INFO  game.over game=318 result=0-1 termination=resign
  2026-10-09T21:14:05.004Z ERROR socket.handler_failed user=7 name=bob event=move:make err="TypeError: Cannot read properties of undefined"
      at applyMove (src/game/socket.js:412:9)
  ```
  Time (UTC, ISO), level, event name, then `key=value` fields; values with
  spaces, quotes, `=` or anything outside printable ASCII are JSON-quoted, so
  no value can break the line or fake a field. An error is written as
  `name: message`, its stack frames on indented lines below. Every level goes to stdout so pm2's `lorchess-out.log` holds the whole
  story in order; `lorchess-error.log` then only gets what bypasses the logger
  (Node's own crash output, native-module warnings), so anything there is
  worth a look. The logger stamps the time itself; pm2's `--time` stays off.
- **Levels.** `error`: something failed and someone should look. `warn`:
  unexpected or slow, but served. `info`: a normal event worth a record.
  `debug`: detail for an investigation. `LOG_LEVEL` (`src/config.js`) defaults
  to `info`; an unknown value logs `log.bad_level` and uses `info`. The tests
  run `silent`, `TEST_LOG=1` makes them `debug`, and `captureLogs()` in
  `test/helpers/logs.js` lets a test assert that a line was written.
- **Event names are fixed, `area.event`** in snake_case, so a search for one
  finds all of it and this list is the full set. Fields are flat and
  lower-case; IDs are numbers (`game=318`, `user=12`).
- **Context is explicit.** `log.child(fields)` returns a logger that adds
  those fields to every line. Each `/api` request gets an 8-hex `req` id and
  `req.log` (with `req`, `user`, `name`); each socket gets `socket.log` (with
  `user`, `name`). Handlers log through those, so an error line and its
  request line share a `req`.

Events:

- **Process** (`src/server.js`): `process.start` (version, node, url, db
  path), `process.resumable` (games left by the previous run, reconnect
  window), `process.stop` (signal; on SIGTERM/SIGINT the process exits at
  once, which is safe because every move is already in SQLite and games
  resume on the next start), `process.crash` (`error`, on
  `uncaughtException`/`unhandledRejection`; the process then exits 1 and pm2
  restarts it).
- **HTTP:** `http.request` once per `/api` request when the response
  finishes: `method`, `route` (the matched pattern, e.g. `/api/games/:id`,
  never the query string), `status`, `ms`, and `user`/`name` when signed in.
  `error` for 5xx, `warn` at 1 s or slower, `info` otherwise. 4xx stays
  `info`: a signed-out page load gets a 401 from `/api/me` every time. Static
  files and `/health` are not logged. A request the client abandoned has `aborted=true`;
  one that never reached a route (unknown path, malformed JSON, a
  cross-origin 403) has `route=unmatched`. Routers are mounted through `api()` in `src/app.js` so
  the route survives an error leaving its router. `http.unhandled` (`error`)
  is an exception no handler caught, with its stack; the client gets a bare
  500 `{ error: "Server error." }`, never the stack.
- **Auth** (the only lines with `ip`): `auth.register`, `auth.login`,
  `auth.login_failed`, `auth.throttled` (`warn`, with
  `kind=login|register|reset|email`), `auth.reset_requested` (`outcome`:
  `sent`, `no_email`, `unknown`, `deactivated`, `account_cap` or `daily_cap`,
  with `user`/`name` when the account exists) and `auth.password_reset`
  (`user`, `name`, `ended`: the sessions logged out);
  without `ip`: `auth.busy` (`warn`, the argon2 cap), `auth.logout`, and
  `auth.register_error`, `auth.login_error`, `auth.logout_error` (`error`,
  an exception). `auth.login_failed` has `reason=wrong_password`,
  `unknown_user` or `deactivated`, and `user`/`name` from the account's own
  record when there is one: what was typed as the username is never logged,
  because people sometimes type their password there.
- **Email** (`src/account/`): `account.confirm_requested` (`outcome`: `sent`,
  `account_cap`, `daily_cap` or `failed`), `account.email_confirmed`
  (`user`), `account.email_removed`; `mail.sent` (`kind=confirm|reset`) and
  `mail.failed` (`error`: `kind`, and the service's HTTP `status`, or `err`
  when it couldn't be reached). Never the address, the message or the link.
- **Sockets:** `socket.connect`, `socket.disconnect` (`reason`), both with
  `user`/`name` from `socket.log`; `socket.handler_failed` (`error`, the
  per-event wrapper: `event`, `err`) and `socket.task_failed` (`error`,
  `safely`: `task`, `err`). No line per move or chat message.
- **Games** (PvP; games against LorFish are saved over HTTP and show as
  `http.request`): `game.start` (`game`, `white`/`white_name`,
  `black`/`black_name`, `tc`, `rated`, `variant`; a four-player game has
  `seats`, its four user ids in turn order, instead of white and black),
  `game.over` (`result`,
  `termination`), `game.setup_done` (a Hidden Armies game whose players
  have set up: `game` only, never the setups), `game.player_out` (a free-for-all player out while the
  game goes on: `game`, `color`, `how`), `game.rematch` (`game`, `new_game`),
  `game.play_again` (a team game played again by everyone at it: `from`, the
  old match or game as `match:<id>` or `game:<id>`, and `variant`),
  `again.timer_failed` (`error`: `err`),
  `game.restart_sweep` (`aborted` count), `game.corrupt_record` (`error`:
  `ply`, `move`, `fen`; a Bughouse board's adds `match` and `board`). A
  Bughouse match: `match.start` (`match`, `boards`, `team_a`/`team_b` as user
  ids, `tc`) and `match.over` (`match`, `result` as the team or `*`,
  `termination`, `board`). LorFish in its seats: `bot.failed` (`error`:
  `game`, `err`), `bot.bad_move` (`error`: `game`, `move`, `fen`) and
  `bot.worker_failed` (`error`: `err`).
- **Background and data:** `db.migrated` (`added=<table>.<column>` or
  `backfilled=<table>.<column>`), `db.case_duplicates` (`warn`, `names`),
  `chat.retention` (`removed`, `days`) and `chat.retention_failed` (`error`),
  `achievements.check_failed` (`error`: `check`, `game`, `user`),
  `achievements.seasonal_failed` (`error`: `game`, `user`),
  `achievements.game_failed` (`error`: the whole evaluation after a game),
  `achievements.visit_failed` (`error`: the time-based check on login or a
  profile visit), `lobby.broadcast_failed` (`error`).
- **Health** (`src/health.js`): `health.failed` (`error`), when `/health`
  answers 503: `reason=disk_low` with `free_pct` (under 10 % free where the
  database lives), or `reason=error` with `err`. The uptime check sees only
  the status; this line says why. A healthy `/health` writes nothing: it sits
  ahead of the session and the request log, so a check every few minutes
  neither fills the log nor touches the session store.

What is never logged, and where personal data may appear:

- **Users** appear as `user=<id> name=<username>`, always together: the name
  for reading, the id because a deleted account's name can be registered again.
- **IPs** appear only on the `auth.*` lines above, for dealing with password
  guessing and mass sign-ups. Never on requests, sockets or games.
- **Never:** passwords or hashes, session ids, cookies, request bodies, query
  strings, chat text, uploaded content, email addresses, emailed links. As a
  safety net the logger writes
  `[redacted]` for any field whose name has one of the words `password`,
  `hash`, `secret`, `token`, `session`, `sid`, `cookie`, `authorization` or `email`
  (`password_hash`, `sessionID`); the rule is not to pass them.
- **Lifetime:** pm2 writes the files and logrotate turns them over every
  night and keeps 89 old ones (`setup.md`), so a line lives at most 90 days. Logs are not in the backups:
  `scripts/backup.sh` copies only the database. `public/privacy.html` says
  all of this; change it with anything in this list.

## Database

`src/db/schema.sql` only ever `CREATE`s, which is idempotent. Adding a column to
a table that already exists needs `ALTER`, so those go through
`addColumnIfMissing` in `src/db/index.js`, which runs at every boot and brings
an older database up to date. A new column on an existing table therefore needs
a line there, or existing databases never get it.

Design notes:

- **PvP games survive restarts.** `games.current_fen`/`turn` and
  `clock_w_ms`/`clock_b_ms` are written on every move; `moves` holds the full
  record (`san`, `uci`, `fen_after`, server-measured `think_ms`, `premove`).
  Position from `moves`, clocks from the row: that is all a room needs.
  `clock_started` records that both players once took their seats, so a
  rebuilt room still knows that a player who never came cannot be forfeited.
- **A Bughouse match is two ordinary games.** Each board is a `games` row
  (variant `bughouse`, unrated, its own players, moves and clocks), so it
  shows in history and the win counts like any game; `games.match_id` and
  `games.board` tie it to a `matches` row, which holds what belongs to the
  match: its status, the winning team (`A`, `B` or `draw`), how it ended and on
  which board (`decided_on`). Finishing a match finishes both boards with the
  results that follow for their players, the other board's termination `"on
  the other board"` (`src/game/matches.js`). Both boards' moves are replayed in
  `moves.id` order, which only ever grows and is the order one server process
  recorded them in, so no sequence column is needed; a drop can only follow
  the capture on the other board that supplied it. Account deletion leaves the
  boards like any PvP game.
- **A four-player game is one `games` row and four seats.** The row is an
  ordinary PvP game (variant `fourplayer`, unrated) whose moves are in
  `moves`; `game_seats` holds who plays each colour and the time each has
  left, written on every move as `clock_w_ms`/`clock_b_ms` are for two
  players (`src/game/fourGames.js`). `white_id` and `black_id` are NULL, so
  nothing that reads White and Black mistakes two of the four for them.
  `games.turn` is the team to move, `w` for Red and Yellow and `b` for Blue
  and Green, which its CHECK allows and which matches the result (`1-0` for
  Red and Yellow); the colour to move is in `current_fen`. A seat points at
  its user like White and Black do, so account deletion (which keeps the
  emptied row) leaves the game as it leaves any PvP game. A free-for-all
  game (variant `fourplayer_ffa`) stores its placings as its result
  (`b,r=y,g`), each seat's `eliminated` (how its player went out, as it
  happens) and, at the end, its `points` and `place`; a player leaving is a
  `moves` row, the engine's event in `uci` (`resign:b`) with `by_user`
  NULL.
- **Removed variants leave their rows.** Hand and Brain for four players
  (variant `handbrain`) was taken out in December 2026. A database that
  had it keeps its `game_brains` table, which nothing reads any more, and
  its games, whose variant the catalogue no longer knows, so they read as
  standard chess (their moves were ordinary chess), listed under their
  Hands. Its badge, `handbrain_wins`, stays on any user who earned it but
  is no longer shown: the badge pages list only the catalogue's.
- **The AI side is a real user.** A reserved `LorFish` account
  (`config.AI_USERNAME`, `password_hash NULL` so it can never log in) owns the
  AI side of games, so foreign keys and queries stay uniform.
- **Chat is temporary.** Messages exist so two players can talk during a game
  and arrange a rematch afterwards. `src/db/retention.js` sweeps them
  `CHAT_RETENTION_DAYS` after the game ends (−1 keeps everything); only the
  per-user tally survives, for the "Chatty" achievement.
- **Stars are private bookmarks.** `game_stars` (user, game, `starred_at`)
  holds the games a user starred to find again: any game that is over, theirs
  or anyone's, since anyone may replay a finished game; one still being
  played can be starred once it ends (`POST /api/games/:id/star` answers 409
  until then), and a user holds at most `STAR_LIMIT` (500,
  `src/game/routes.js`). Only the user ever sees them: `starred` in
  `GET /api/games`, `/api/games/user/:id` and `/api/games/:id` is the
  viewer's own star, whoever's list or game it is, and
  `GET /api/games/starred` is the viewer's list. The star
  (`public/js/starButton.js`) is on both replay pages, on the game pages once
  the game is over (`GET /api/games/:id/star`, since a game rejoined or
  watched after it ended may be starred already), and in each finished row
  of your own Games tab, whose "Starred only" box swaps the list for the
  starred one; a game you didn't play shows there with its players and its
  result from no one's side. Stars never keep anything alive: chat is swept
  as usual. Account deletion removes the user's stars, and anyone's on their
  games against LorFish, which go; stars on the PvP games that stay are kept.
- **Puzzles can be re-imported.** `npm run puzzles:import -- --wipe` clears
  only puzzles nothing refers to; rows behind attempts, skips, daily picks or
  badges stay and are refreshed in place.
- **Only a solved daily extends the streak.** It once counted any finished
  attempt, so giving up without a move kept a streak going. Failing today's
  daily ends the streak at once: `/daily` reports 0 instead of a number that
  would be gone tomorrow. A solve however it was first made counts: viewing
  today's puzzle credits the streak if a solved attempt exists (idempotent per
  day). Retries never move the rating or the streak. Streaks built under the
  old rule were left as they were.
- **Streak freezes cover missed days, by themselves.** A day without the
  daily would break the streak; a freeze keeps it, adding nothing to the
  count (a paused day, so freezes can't buy "Daily Devotee" tiers). One per
  missed day, and only if there are enough for the whole gap: too few, and
  the streak breaks with the freezes kept. A failed daily is not covered: it
  ended the streak that day, and a freeze would make it a free retry. Each
  calendar month gives two for its own days (three for members), which don't
  carry over; every 7 days of streak earn one more, kept with no limit
  (`users.streak_freezes`); a missed day takes its month's first. There is no
  button and nothing from the client: whenever the server next looks at the
  streak (`settleFreezes`, from `currentStreak` and `bumpStreak`), it covers
  the days missed up to yesterday and moves `daily_last_date` to yesterday.
  `streak_freeze_days` records each frozen day and which kind it took, so a
  month's allowance is counted from it; `daily_streak_since` says where the
  current streak began, so `/daily` can list the days frozen in it. No
  credits: a currency would be a whole system for one use.
  Freezes reached streaks already broken when they came in, since a broken
  streak keeps its count until the next solve. A player who had solved again
  had restarted at 1, so `src/db/restoreStreaks.js` ran once to join those
  streaks back: only a gap within the last week, with no failed daily, that
  the month's freezes covered. It counts the old streak back through the
  dailies solved on their own day, which nothing else records.
- **A daily allows five tries** (`DAILY_TRIES`), to make solve-only fair. A
  wrong move answers `miss` with the tries left and reveals nothing, and the
  page takes the move back so the player goes on from there; the fifth fails
  the attempt. The server counts them in `puzzle_misses`, or a reload would
  hand out fresh ones, and moves the count to `puzzle_attempts.misses` when
  the attempt is recorded. Tries apply to the first attempt at any puzzle that
  has been a daily; rated puzzles and retries still end at the first wrong
  move, since a rated puzzle's rating is about getting it right first time.
  Giving up ends the attempt whatever is left, after a confirmation on the
  daily page.
- **Daily puzzles are unrated,** today's and any earlier day's: everyone gets
  the same board and the solution gets around. The first attempt is still
  recorded (`puzzle_attempts.rated = 0`, rating unchanged) so "done", the
  streak and the puzzle badges work; the K factor and the rating chart skip it.
  The rated stream never hands out a daily, and lets go of a held puzzle that
  has since been picked as one. "Ever a daily" rather than "today's" also
  keeps a daily finished just after midnight UTC unrated.
- **Hints are a member perk, one per puzzle.** `POST /api/puzzles/:id/hint`
  with the moves played so far and step 1 or 2: the server checks the moves
  are on the solution and shows the piece to move (its square), then where it
  goes, on the move the solver is on. One hint a puzzle, on one move; a
  one-move puzzle shows the piece only, since its square would be the whole
  answer. None on a daily puzzle (the shared challenge, which has its tries)
  or once a puzzle has its attempt. `puzzle_hints` remembers the hint, so a
  reload shows it again and costs nothing, and counts the day's allowance
  (`HINTS_PER_DAY`, 10 puzzles a UTC day, the second step free with the
  first), apart from the skips. A hinted solve earns half its rating gain
  after the piece, a quarter after the square (`HINT_GAIN`); a failure
  costs what any failure does, so a hint never makes failing cheaper. The
  step is copied to `puzzle_attempts.hints`, and a hinted solve counts for no
  puzzle badge: not "Puzzle Solver" (`attemptStats.unaided`), not
  "Sharpshooter" (it ends the run), and its rating doesn't reach a new
  "Puzzle Climber" tier on its own. Non-members see a locked "💡 Hint 💎"
  that links to the membership page.
- **Themes are a hint, shown before solving.** `publicView` carries a puzzle's
  Lichess themes and the page lists them under the task line; only the
  solution stays on the server until the attempt is over.
  The rated trainer updates its puzzle ID in the URL on Next and Skip, so a
  refresh returns to the displayed puzzle without turning it into an old retry.
- **The solution is stepped through by hand.** After giving up or asking for
  the solution, the page shows the puzzle's start and the player steps through
  the solution with buttons or ← → Home End, a move at a time. Each step names
  whose move it is and gives it in SAN. It once played itself out on a 600 ms
  timer; stepping by hand lets each move be studied.

## AI games: client-side Web Worker

LorFish's search is synchronous and blocks whatever thread runs it. It runs in
`public/js/engineWorker.js`, so the page never freezes. (The original UI hid
the freeze behind a `setTimeout` paint hack and a "scanner" sound; neither is
needed. The one place LorFish runs elsewhere is a Bughouse seat, which the
server plays: see "LorFish in Bughouse seats".) The worker `importScripts` the engines and their LorFishes,
receives `{ id, startFen, variant, moves, depth, temperature }` — the moves as
they are stored (`e2e4`, `N@e4`, `5,2>5,4`), read through `uci.js` — takes
the variant's engine from `createEngine` and **replays the moves** instead of
loading the current FEN, because `loadFen` and `reset` wipe `positionCounts`
and threefold repetition would be wrong. Infinite chess is searched by
`LorFishInfinite`, WWII Chess by `LorFish10`, everything else by
`LorFish`; the reply's squares are the engine's own (0–63, 0–99, or
`{ x, y }`). On the page, `useVariant` sets up a
variant's engine and board before any position loads, for AI and PvP games
alike: infinite chess swaps in its engine and the infinite board view, Rifle
Chess 10x10 its engine and a grid view ten squares across, every other
variant sets chess.js's rules.

The browser is authoritative for its own AI game. `public/js/gameStore.js`
mirrors it to the server (`POST /api/games`, `/:id/moves`, `/:id/end`,
`/:id/truncate` for undo) best-effort and in order, so history, stats and
achievements see it; nothing about play waits on the server. This is also why
AI games from a pasted FEN earn no game-feat achievements (see below); a
variant's own start is not a pasted FEN. Because
those routes take the client's word, they accept **active AI games only**: a
PvP record is written by the socket layer alone, and a finished game of either
kind is closed to them. The `termination` they store is an allowlist, since it
is shown in the game history. Starting another game abandons the one on the
board (`/:id/abandon`): a game nobody moved in is deleted, one with moves is
aborted, so nothing sits "in progress" for ever.
Once an AI game is created, the page replaces its URL with `?id=<gameId>` so
refresh resumes that board. New Game and Load FEN replace the bookmark too; a
late response for an earlier board cannot overwrite it.
The board, PGN and move source reset synchronously before persistence resolves.
Moves played while creation is pending queue against that game, and completion
only updates the bookmark; it never resets a board that has already advanced.
The AI level, the player's colour and the variant are fixed per game, and
chosen before it: the lobby's LorFish panel is a plain GET form to
`game.html?mode=ai&level=<key>&color=w|b&variant=<key>`. The game page only
shows them; New Game and Load FEN keep them, and changing one means going back
to the lobby.

**LorFish in the variants.** The catalogue's `bot` flag says which variants
LorFish plays (every one, now that infinite chess has its own); the lobby
offers only those, and `POST /api/games` refuses the rest. A variant starts from its own
position: standard chess from any position the player pastes, Chess960 from a
back rank the page draws for each game (`chess960.randomFen`) and the route
checks is one (`isStartFen`), every other variant from its catalogue start —
so Load FEN is off outside standard chess. A position with no move left is
scored by the rules engine's own `result()` (`LorFish.endScore`), not as mate
or stalemate, so an Atomic king blown up, Pawn Wars' last pawn taken and
Antichess's last piece lost all read as the wins they are. Pawn Wars has an
evaluation of its own (`evaluatePawnWars`): a pawn is material and a life, so
each counts for its value and its advance (a passed one most), and a side down
to its last one, two or three pawns is in growing danger; a promoted piece is
worth its usual value, and the search sees promoting the last pawn lose. With
no pieces on the board the search always takes the endgame depth bonus; even
so, Advanced answers the opening position in under two seconds, and LorFish
playing itself finishes games by capturing the last pawn rather than
shuffling to a draw. Antichess has one too (`evaluateAntichess`): every
piece still on the board, a queen no more than a pawn, counts against its
owner. Its capture search has no standing pat while a capture is on the board,
since that capture is compulsory: every one is searched, ten captures deep at
most, and only a quiet position is evaluated. Advanced's slowest Antichess
moves take about a second and a half; self-play games end with a side's last
piece gone or its moves run out. Atomic keeps the standard evaluation and
adds two things. A capture is ranked by its blast (`blastGain`: the piece
taken and every non-pawn beside it, either side's, less the capturer), so the
search tries the best blasts first. And a piece beside the side to move's own
king that the enemy can take is a bomb under that king (`blastThreats`): each
one costs 150, so a knight hitting f7 and d7 at once reads as the near-loss
it is, two plies sooner than the search alone would see it. Kings that touch
are exempt, as the rules make them. The capture search finds the other
side's blasts by itself. Advanced searches Atomic at the same depth as
standard chess and takes about as long. In Crazyhouse a piece in hand is
material like one on the board and still counts towards the game's phase, so
captured pieces never trigger the endgame depth bonus. King safety matters
most: each square beside a king that the enemy attacks is a way in
(`kingZoneDanger`), an empty one doubly since a piece can be dropped there,
and it counts for more the more the enemy holds in hand. With it, LorFish won
all six self-play games against itself without it. A position offers a
hundred-odd drops, so below the root a drop is searched only within two
squares of the enemy king or beside the dropper's own, every one when in
check (`searchableDrops`). The capture search generates captures alone
(`Chess.legalCaptures`), stops eight captures deep, and skips a bigger piece
taking a smaller one on a defended square, since there a captured piece only
changes hands and the recaptures never end. Advanced's median Crazyhouse move
is about 2 s (slowest 17 s). Each level beat the one below it in every
self-play game tried. King of the Hill adds a bonus for a king one, two or
three steps from the centre (`hillTerm`: 200, 75, 25), half of it with the
board full and all of it in an endgame. The search sees a king actually
arriving, as a win (`endScore`); the bonus gives it a reason to set out.
Against itself without it, over 24 games at depth 2: 80/30/10 scored 15,
twice that 18.5, three times 19, four times 17, and these values (two and a
half times) 17.5. Each level beat the one below in every game tried.
Three-check adds a bonus for the checks a side has given (`checksTerm`: 240
for one, 700 for two). Over 24 games at depth 2 against itself without it,
half that bonus scored 16, these values 19, half again more 13, twice 15.
And with two checks given, any check wins on the spot, quiet or not, so the
capture search, which otherwise looks only at captures, first tries every
move for one (15 of 24 against LorFish without that rule). Each level beat
the one below in every game tried. Horde plays on the ordinary evaluation,
with two changes: no lone-king mating drive (White has no king to drive with,
or to be driven), and a horde down to its last three pieces is in growing
danger (`hordeTerm`, Pawn Wars's 300/120/40 for one, two and three left), as
Black wins by taking the last. At depth 3 a self-play game runs about 0.7 s
a move. Racing Kings leaves out the king's piece-square table and the
lone-king drive, and adds a bonus for each rank a king has climbed
(`raceTerm`: 180, 390, 660, 1020, 1500 for ranks 3 to 7). At depth 2, against
itself with a third of these values, it lost 12 of 12 with no bonus and
scored 3.5 of 12 with half, 8 of 12 with twice, and 12.5 of 16 with three
and four times as much; against these values, two thirds of them scored 8.5
of 16 and half again more 25 of 48. Beginner beat
Novice 10/10, Casual Beginner 7/10, Intermediate Casual 6.5/10 and Advanced
Intermediate 5/6, at about 1.7 s a move. The levels'
ratings were measured against Stockfish in standard chess, which plays no
variant but Chess960 and wasn't measured there, so everywhere but standard
chess a level goes by its name alone ("Casual", not "Casual (~1000)":
`aiLevelLabel(key, variant)`). How a game ended is named by the engine
(`termination()`), for AI games and the server's PvP games alike.
The lobby's level picker starts at the level of the user's newest AI game,
found in the game list it already fetches for "Resume", so it needs no stored
preference and follows the user between devices. Missing or unknown values play
White at the default level. Until a new game has an id, its URL carries the
level and colour, so a refresh in that window sets up the same game again.
Worker requests use the game's captured level, which is also saved for
resume and strength-dependent achievements. The levels are an allowlist in
`src/shared/aiLevels.js`: the lobby's picker is built from it, and `POST /api/games`
resolves the client's key against it and stores the depth that level searches,
never a depth the client sent. Games from before levels stored only a depth;
the migration gives depth 2 and 4 their levels, and a request carrying a bare
depth (a page loaded before the change) is read the same way. Only
Intermediate and Advanced count for the beat-LorFish achievements: the weaker
two would make them free.
Load FEN validates a scratch board before changing the current game. Already
finished positions (mate, stalemate or a rule draw) are rejected in both the UI
and creation API, so they cannot leave an unplayable game marked active.

## Game review: Stockfish in the browser

LorFish plays, but it is far too weak (about 2000 at its strongest) to judge a game.
Review uses **Stockfish 19**, the "lite single-threaded" WebAssembly build
from the `stockfish` npm package (nmrugg/stockfish.js), vendored as two files
under `public/js/vendor/stockfish/` rather than added as a dependency. It runs
in the member's browser, so reviews cost the server nothing.

- **Why that build.** About 1.8 MB (1.2 MB gzipped) with its small NNUE net
  built into the `.wasm`. The full-net builds are ~100 MB. The multi-threaded
  builds need `SharedArrayBuffer`, which means COOP/COEP cross-origin isolation
  on the page; the single-threaded one needs neither.
- **Loaded on first use.** `gameReview.js` starts the worker when a review
  starts, not with the page, so replays that are only looked through download
  nothing. The browser caches it afterwards. Express already serves `.wasm` as
  `application/wasm`, which lets the browser compile it as it downloads.
- **Driven over UCI** by `gameReview.js`, one position at a time:
  `position startpos|fen <start> moves …` then `go movetime 300`; there is one
  setting, not a choice of depths. The start position plus the moves, never the
  current FEN, so Stockfish sees the repetition history. `UCI_Chess960` is
  always on because game records spell castling by the rook square (`e1h1`),
  standard games included; it is the mode in which Stockfish reads and writes
  that. Bound (`lowerbound`/`upperbound`) info lines are ignored: a search cut
  off by time often ends on one, and it is only provisional.
- **The page's own `Chess` replays alongside**: it knows whose turn it is,
  turns the engine's best move into SAN, and decides when the game is already
  over. Finished positions are scored without asking Stockfish: draws (rule
  draws included) score zero, checkmate a loss for the side to move. A missing
  evaluation is left ungraded, so missing data cannot disguise a stalemate
  blunder as a good move.
- **Verdicts follow Lichess.** A move is judged by the expected score it gives
  away (win% from centipawns, clamped at ±1000): 5, 10, 15 points make an
  inaccuracy, mistake, blunder. Forced mates are judged first, on their own:
  walking into one, or letting one's own slip, is a blunder unless the
  position was already lost (or still won) by 7 or 10 pawns, which makes it
  a mistake or an inaccuracy. Clamped, a mate would barely move the expected
  score from an already bad position. The centipawn loss is still shown. UCI mate
  scores are converted to LorFish's encoding (100000 minus plies) so one
  formatter serves both. A mate's search depth is dropped: Stockfish runs
  straight to depth 245 once it sees one.
- **The eval bar** beside the replay board shows White's expected score in
  the position on screen, on the same win% curve the verdicts use, so it
  moves as far as the winning chances do rather than with raw centipawns. A
  forced mate fills it. It is shown, empty, on every game that could be
  reviewed, so the board does not jump when a review lands. It sits right of
  the board with the number above it, and takes its 18 px out of the board's
  width instead of widening the page, so the replay still fits wherever the
  board alone did.
- **Membership is a UI gate only**, as before: the engine files are public
  static assets, so this is a "please don't", not a "cannot".
- The tests drive the real engine too: `stockfish-19-lite-single.js` also runs
  under Node, reading UCI on stdin, so `test/unit/gameReview.test.js` reviews
  short games against it in a child process.

Only Standard and Chess960 are reviewable (`reviewable` in `variants.js`);
Stockfish does not know the Atomic, Pawn Wars, Crazyhouse, Antichess, King of
the Hill, Three-check, Horde, Racing Kings, Shatranj, Rifle Chess, Chocolate
Chess, Rifle Chess 10x10 or infinite-chess rules.

## The result card

When a game ends, a card over the board says how it went, as chess.com's
does (`public/js/resultCard.js`, used by the game page and the four-player
page, which decide what it says). A headline from the viewer's side ("You
won!", "You lost", "Draw", "Your team won!", "You finished 2nd", or "White
won" for a spectator) and how it ended in words ("by checkmate", "on time",
`ResultCard.HOW`); each player with their rating before and after and the
change, in a rated game, or in free-for-all their place and points; the
badges earned in the game as they arrive (the same lists the toasts show);
and what next. Against LorFish: a new game with the same settings, the
review and the replay. Between two people: Rematch (the same offer as the
Rematch button, its answer shown on the card), a new game, which opens the
lobby set to the same variant and time control (`?variant=…&tc=…`), the
review and the replay. A team game: Play again, No thanks and a new game.
Watching: the replay. A win brings a short burst of confetti, unless the
viewer has asked for less motion. The card closes with its ×, and a "Show
result" chip under the board brings it back.

## Analysis board

`analysis.html` is a free board: either side moves, nothing is saved, and the
server is never asked about a move. The page's own `Chess` decides legality,
and Stockfish evaluates whatever position is on the board. The bar, the number
above it and the score formatting are the replay's.

- **Open to everyone**, unlike game review. It is the same engine, but a board
  you set up by hand is not a review of your games, and a free analysis board
  is what players expect from a chess site.
- **One line, not a tree.** Stepping back and playing a different move
  replaces the moves after it; playing the move that was already next keeps
  them. Variations would need a move tree and a way to show it, and nobody has
  asked for them yet.
- **The URL is the state**: `?fen=<start>&moves=e2e4,e7e5`, castling spelled
  by the rook square as in game records. A refresh or a shared link reopens the
  same board, and another page can link into it.
- **Live search** (`public/js/liveEval.js`) uses the review's engine settings
  and parsing but searches one position until it changes. UCI makes the change
  the tricky part: after `stop` the engine still sends the old search's last
  info lines and exactly one `bestmove`, and until that arrives every line
  belongs to the old position. So nothing is reported meanwhile, the next
  search waits for that `bestmove`, and positions asked for in between replace
  one another. Each search stops at depth 22 or after 15 s, so a page left open
  does not keep a core busy. Finished positions are scored without asking
  Stockfish, as in the review.
- Standard rules only. A Chess960 FEN loads; Atomic, Pawn Wars, Crazyhouse,
  Antichess, King of the Hill and Three-check positions would get
  standard-chess answers, and an infinite-chess
  position doesn't load at all, so there is no variant picker.
- **A Practice tab** (`#practice`, beside `#analysis`) is the same board with
  the engine off and the bar hidden: both sides are played by hand, the board
  turns to face the side to move, and Undo takes the last move back rather
  than stepping through the line. Each tab keeps its own game, so practising
  never disturbs an analysis. The URL stays the analysis board's; the practice
  moves are kept in `sessionStorage`, enough to survive a refresh.

## Real-time PvP

The server holds the authoritative state. `src/game/rooms.js` keeps one
in-memory room per live PvP game: the server-side `Chess`, both players, their
sockets, clocks and timers.

- **Finding a game.** Two paths, both purely in-memory because an offer means
  nothing once a socket closes. Quick-match (`matchmaking.js`) keeps FIFO
  queues per time control, rated flag and variant, so a bullet seeker is never
  handed a classical game. The live lobby (`lobby.js`) has open **seeks**
  anyone may take and **challenges** addressed to one user. Either path creates
  the `games` row and the room and emits `game:start`; clients navigate to
  `game.html?id=<gameId>`. Handicap positions arrive as a sparse map of changes
  to the standard setup, never a FEN; the server rebuilds the position. Any
  square but the kings' may change, and colour comes from the half it is in
  (ranks 1–4 White, 5–8 Black), so each side's pieces stand on its own half.
  **One game at a time:** a player in a live PvP game (`rooms.liveGameOf`, read
  from the database so a game awaiting resumption counts) may neither offer,
  accept nor quick-match, and the moment a match starts both players' other
  offers are withdrawn (`matchmaking.onMatchStarted`). Without that, a stale
  challenge accepted mid-game would drag its owner's page to the new game and
  forfeit the one they were playing. A **rematch** swaps the colours and keeps
  the terms: an odds game's handicap is mirrored (`handicap.mirror`) so the
  same player keeps giving the odds, while Chess960 draws a fresh position.
- **`move:make`** (`handleMove` in `socket.js`): confirm the sender is a
  player in an active room who has taken their seat (sent `game:join` at least
  once — judged per player, not per socket, so a move a reconnecting client
  buffered is still good, while a player who never joined has no seat and the
  clock would never start against them) →
  **turn enforcement** → **legality** against the
  server's own `findMove` (never trust the client; a Crazyhouse drop comes as
  `{ drop, to }` and goes through `findDrop`) → charge the mover's clock,
  and flag if it ran out → apply → persist move, position and clocks in one
  transaction → broadcast `move:made` to the room (mover included; everyone
  applies on confirmation), carrying the move as the server resolved it, with
  `drop` set and `from` null for a drop → `game:over`, or re-arm the flag timer for the
  other side. If the write fails, the room is rolled back to the position and
  clock it had and the mover's ack fails. Every socket handler, timer callback
  and the connection setup run under a try/catch for the same reason: Socket.IO has none of its own, and
  better-sqlite3 throws synchronously, so an unguarded error would take the
  process, and every live game, down with it.
- **Clocks and rating.** Clocks are server-side; clients render snapshots.
  On the game page they sit in the side panel, which stacks under the board
  on a narrow screen and would leave them below the fold, out of sight of
  the board. There the two rows move beside the board instead, the
  opponent's above it and yours below (`ui.js` `placeClocks`, which asks the
  layout whether it has stacked rather than repeat the breakpoints), and
  back when the window widens.
  A flag loses unless the other side could not have mated by any series of
  legal moves, even with the flagging side's help (FIDE 6.9 as Lichess reads
  it, `Chess.hasMatingMaterial`: a bare king never; a lone knight only if the
  opponent still has a rook, bishop, knight or pawn; bishops all on one colour
  only if the opponent has a knight, a pawn or a bishop on the other colour —
  a queen, or a rook against a bishop, can always take or interpose), in which
  case it is a draw.
- **Ratings.** Each rated variant has its own Elo rating, starting at 1200
  (`ratings.js`): a Chess960 game moves both players' Chess960 ratings and
  nothing else. A variant's games play differently enough that one number
  for all of them said little about any. Standard's rating is `users.rating`,
  so everything that shows "the" rating (the header, the lobby's player list,
  friends, the leaderboard's default view) shows Standard's; the others are
  rows in `user_ratings`. A seek, a challenge or a live game in the lobby
  shows the rating for its variant, a casual-only variant Standard's. The
  leaderboard ranks by any rated variant (`?variant=`, listing only players
  who have that rating), and the profile shows each rating played with its
  own chart. Elo is `elo.js`, K from `config.ELO_K`, the same for every
  rating and every game. Every update writes `rating_history` tagged with
  the variant, and a rating's count of rows there is how many rated games it
  has seen (the profile lists a variant's rating once it has one).
  Until then one rating took every rated variant. On the first boot with
  `rating_history.variant`, `src/db/splitRatings.js` rebuilt every rating by
  replaying the history in order, as if the variants had always been rated
  apart (production then had only test accounts, so a recomputed number
  surprised nobody). The old history and ratings were copied to
  `rating_history_mixed` and `users_rating_mixed` first, which nothing else
  reads. A row whose game went with a deleted account has no opponent or
  result left, so it kept its own change and counts as Standard. Elo came in
  June 2026 but `rating_history` only in September, and rated games in
  between moved the rating without a row; their effect is in a player's
  rating before their first row, so Standard starts from that rather than
  1200 (which variants they were nothing records). The first version of the
  rebuild started from 1200 and so dropped them; it ran on production, which
  the next boot rebuilt again from the kept copy and every game since. The
  `migrations` table records a one-off data migration once it has run, so
  it never runs twice.
- **Disconnects.** When a player's last socket drops, a forfeit timer starts
  (`config.DISCONNECT_GRACE_MS`, env `GRACE_MS`, default 45 s) and the opponent
  sees `opponent:disconnected`. Rejoining cancels it and `game:join` hands back
  the full state. Expiry forfeits (`termination = 'disconnect'`), or aborts if no
  move was ever played. Resigning before the first move is an abort as well,
  never a rated loss. The same timer is armed against both players the moment a
  match is created (a second `matchmaking.onMatchStarted` hook), so a game
  nobody turns up for aborts instead of sitting `active` — which, with one game
  at a time, would lock both players out. A player who never took their seat
  cannot lose one either, however many moves the other side made while waiting.
  For the same reason a record that will not replay is aborted
  (`termination = 'corrupt-record'`) rather than left blocking its players.
- **Restarts.** Nothing is thrown away at boot. A PvP game left `active` is
  rebuilt from the DB the moment a participant connects (`loadRoomFromDb`).
  A join checks the stored participants before rebuilding anything, so a
  rejected outsider cannot keep an unresumed game out of the restart sweep.
  A finished game never keeps a room: rejoining one (a reload on the result
  screen) answers with its final state and drops the rebuilt room at once,
  since nothing else ever drops a live room.
  `RESUME_WINDOW_MS` (default 10 min) after boot, a sweep aborts the games
  nobody came back for (`termination = 'server-restart'`). AI games keep no
  server state, so a restart never interrupted them.
- **Spectating.** `game.html?watch=<id>` joins a live game read-only via
  `game:watch`. Spectator chat reaches only other spectators; player chat
  reaches only the opponent. Besides landing in the chat log, an incoming
  message pops up bottom-right for 3 s (`public/js/chatToast.js`, one at a
  time, never for your own).

## The board talks to a "move source"

`public/js/ui.js` never calls LorFish or the socket directly. It talks to a
**move source** (`public/js/moveSource.js`) with one interface:
`{ kind, canHumanMoveNow(turn), submitMove(move), kickIfEngineTurn(), cancel() }`.
The AI source also reports a failed search through `env.onEngineError`; the
page shows the reason with a Retry that calls `kickIfEngineTurn()`.
Three implementations:

- `createAiMoveSource` — posts the position to the engine worker and applies
  the reply, no sooner than 1 s after the request: shallow levels answer in
  milliseconds, which reads as a glitch. A slower search is not delayed further.
  The page shows LorFish thinking until the move lands, and `cancel()` drops a
  held move along with the request.
- `createRemoteMoveSource` — emits `move:make`, applies `move:made` from the
  server. `canHumanMoveNow` also checks that it is your colour and no move is
  awaiting confirmation (the server enforces regardless). Socket listeners are
  registered once in `ui.js` and dispatched to the current source through
  `onServerMove`, so a reconnect that rebuilds the source never stacks
  duplicate handlers.
- `createSpectatorMoveSource` — applies server moves; the human can never move.

Every move that reaches the board — the engine's, the opponent's, the player's
own once confirmed — goes through the single `env.applyMove` path, so sounds,
captured pieces, PGN and premove consumption behave the same in every mode.
Undo is disabled in PvP. `game.html` picks the source from the URL:
`?watch=<id>` spectates, `?id=<id>` plays a PvP game, and no parameter starts
(or resumes) an AI game.

**Drawings on the board** (`public/js/boardArrows.js`) work like Lichess:
right-drag for an arrow, right-click for a circle, and Shift/Ctrl, Alt or both
for red, blue or yellow. They are on the game, replay and puzzle boards. They
are scratch notes that stay in the page: the server never sees them, so an
opponent cannot either. Every page re-renders its board with `innerHTML = ''`,
so the SVG overlay cannot just sit inside it. A `MutationObserver` re-appends
it after each render, and that is also where a change in piece placement is
noticed and the drawings are cleared. A left click on the board clears them
too. Shapes are stored as square numbers and placed by measuring the squares,
so flipping needs nothing extra. The only requirement on a host board is the
one `boardDrag.js` already has: `.square[data-sq]`.

**The board is a view.** `ui.js` never touches the board's DOM. It decides
what the board should show — pieces, last move, premove, selection, the king
in check, Antichess's capture ring, King of the Hill's centre, hint dots, the
move to animate — and what
a click, drag or right-click means, and hands the first to a board view's
`render(state)` while the view hands back the second. The view owns the DOM,
drag-and-drop, arrows and the move animation's playback; the grid's
animation is `public/js/boardAnimation.js` (`plan` from a move before it is
made, `play` after each redraw), which the replay page shares, so a step
forward there slides the piece or fires the shot as in the game. Today's view is
`public/js/gridBoardView.js`, the 8x8 grid; infinite chess has a second view
with the same interface, so clocks, chat, offers and move sources are
shared. The split was made with no visible change: the browser tests pass as
before, and a screenshot of a board in check with hints showing is
byte-for-byte the same either side of it.

Infinite chess's view is `public/js/infiniteBoardView.js`: a window of
squares onto the board with no edges, the same squares, colours and pieces as
the grid's, each `data-sq` an `"x,y"` key. It keeps a camera — the window's
lower-left square and its size (8 to 40 squares across) — framed on the pieces
at first, or on those around the bottom king when they are spread too wide;
dragging pans it a square at a time, the wheel and the − / + buttons zoom
about its middle, ⌖ frames the pieces again, and a move that lands off screen
brings the window to it. Pieces off screen are markers on the edge square
nearest them, pushed towards them, sharing a marker with a count when several
lie beyond one square; clicking one goes there. When a game says it is
infinite chess, `applyPvpState` swaps `ui.js`'s engine for `createEngine`'s
and the grid view for this one (`destroy()` takes the old one's handlers off
the board).

A press on a piece `ui.js` says may be picked up becomes a drag of that piece
once it moves; a press anywhere else becomes a pan; a press that doesn't move
is a click. Squares reach `ui.js` as `{ x, y }`. Its moves can't be listed, so
the hint dots are asked for lazily: the view calls `hints.get("x,y")` for each
square it draws, and `ui.js` answers with one `findMove` — so a slider's dots
run along its rays as far as the window goes. A pawn reaching its last rank
opens the usual promotion dialog. Premoves work as in every variant (see
"Premoves"), their hints asked of `reaches` square by square.

Four-player chess's view is `public/js/fourBoardView.js`, the 14x14 cross,
on the four-player game page (`four.html`). Its `data-sq` are the engine's square numbers (0–195),
so `boardDrag.js` and `boardArrows.js` work on it as on the grid; both now
measure a square rather than assume eight across. The 3x3 corners are empty
cells, not squares, so nothing lands or is drawn there. Instead of `flip`,
`render` takes `bottom`, the colour whose army sits at the bottom: each of
the four sees the board from their own side, as on chess.com, and the
coordinates along the cross's edges follow the turn (files along the bottom
for Red and Yellow, ranks for Blue and Green). `check` may be a set, since
one move can check both opponents. The pieces in four colours are the
ordinary white images under an SVG colour filter (`feColorMatrix`, white
times the colour; the black outline stays black), the filters put in the
page once by the view: no new artwork, and a user's own uploaded white
pieces are tinted the same way. The colours are close to chess.com's, exported as
`FourBoardView.COLOURS` for names and clocks. A free-for-all army that is
out takes a fifth filter, grey (`FourBoardView.DEAD`), given as `dead`, a set
of colours. Tested in Chromium on its own
page (`test/browser/fourBoard.test.cjs`), the tints by painting white and
black through each filter.

Elsewhere: the replay page uses the same view, read-only, without arrows
(they are drawn on numbered 8x8 squares); the lobby's live-game thumbnail
(`miniBoard.js`) draws an 8x8 window around the kings, or around White's when
they are too far apart; the game page exports ICN in place of PGN — tags, the
start position, then the moves in ICN's compact form, numbered — with
`[Variant "Classical"]`, infinitechess.org's name for these rules, so a game
pastes into their site as such. In the catalogue it is `infinite`: casual only,
no review, no handicap, its start the ICN Classical position (a test holds it
to the engine's), and `moveBadges: false` — the achievements that replay a
game's moves read an 8x8 board, so it earns only stats and its win badge.

## Trickiest parts

- **Blocking engine** → must run in a Web Worker; the old paint hacks existed only because it blocks.
- **One engine, three runtimes** via the UMD tail + serving `src/shared` at `/js`.
- **Authoritative validation + repetition state** — worker, server and the PvP client (on every `game:join`, from the `moves` in the state) rebuild positions by replaying moves, because `loadFen` resets `positionCounts` and a plain FEN cannot always say which rook a Chess960 castling right refers to.
- **Decoupling the opponent** from the board via the move source.
- **Surviving restarts** — position and clocks are persisted on every move, so a room can be rebuilt from the DB.
- **Trusting nothing from the socket** — legality, turn, time, time control, variant, handicap and the premove flag are all decided or re-checked server-side.

## Achievements

Chess.com-style badges. The catalogue (name, icon, tiers, description, hidden
flag) is `src/shared/achievements.js`, served at `/js/achievements.js` for the
page and `require`d by the server. Everything that decides whether something
was earned lives in `src/achievements/service.js`:

- **Game feats** replay a finished game's moves (en passant, smothered mate,
  comeback, mirror match, …) and run for each human participant. Pasted-FEN AI
  games earn nothing here; only the standard start or a server-built handicap
  counts, since the AI client is authoritative for its own game. The feats that
  read material on the board (comeback, fortress, queen sacrifice, full house,
  …; `MATERIAL_CHECKS` in the service) are not checked where the catalogue says
  `materialBadges: false`: Crazyhouse, where a captured piece is in the
  capturer's hand, not gone, and Antichess, where losing material is the aim.
  Infinite chess (`moveBadges: false`) is not replayed at all: its board is
  not 8x8. The feats that need only the record — beating LorFish at
  Intermediate or Advanced (`RECORD_CHECKS`) — run for every variant, from
  the result where nothing was replayed, so they count there too.
- **Stats** are aggregate queries (games, wins per time control and per
  variant, castles, puzzle streaks, rating, chat count, anniversary)
  re-evaluated after every game, puzzle, chat message, login and visit to the
  page. Every variant but Standard has a `<key>_wins` badge, and "Jack of All
  Trades" wants a win in each one; a win against LorFish counts as any win
  does, in whichever variant it was played. A variant's own start (its fixed
  one, or a Chess960 back rank) is trusted like the standard start, so game
  feats count in bot games there too.
- **Odds badges** ("Giving Odds", "Handicap Hustler") read the handicap's
  change map and count only pieces a side ends up short of. A handicap can add
  pieces anywhere in a side's half, so taking the queen off d1 and putting one
  on d3 has moved it, not given it up. Swapping a piece for a different one
  does not count either: that is a different kind of odds.
- Awarding is an upsert that only writes when the tier goes up, so every
  evaluation is idempotent; `npm run achievements:backfill` replays history.

Storage: `user_achievements` (one row per user per key, highest tier, the game
or puzzle that earned it) and `rating_history` (written with every Elo update,
for "rating before this game" and the rollercoaster badge, which looks at one
variant's rating at a time). "Rated Climber" counts the best of a player's
ratings. `moves.think_ms`
records server-measured think time on PvP moves.

Hooks: `concludeGame` (PvP, pushes `achievements:earned` to each player's
sockets), `POST /api/games/:id/end` (AI, returned in the reply), the puzzle
`finish` helper (returned in the reply), `chat:send`, login, and a visit to
anyone's Achievements tab (the viewed user's time-based badges are evaluated
too, so a public tab is never behind its owner's). The UI shows
unlock toasts (`public/js/achievementToast.js`) on the game, puzzle and lobby
pages; the profile's Achievements tab (`profile.html#achievements`) lists the
catalogue, and `?id=<id>` shows someone else's. There, a hidden achievement
they have earned shows as earned but not which: ❔, "Hidden achievement
(earned)", no game link. Its name is hidden too, since most say what it
takes ("Castle Mate", "Bongcloud"); the count shows how many they have
found. The catalogue itself (`src/shared/achievements.js`, served to pages)
still holds every name and description: this keeps the secret from a
glance, not from someone reading the source.

**Rarity, and the hard ones.** Each card says what share of players hold
it: a tiered one at the tier held (Bronze while locked), each tier's share in
its pip's tooltip, since a Gold is far rarer than a Bronze. The unlock toast
says it too ("Only 3% of players have this"). The players are the active
accounts that have finished a game, which is to say hold Games Played,
LorFish left out. Counting every account would sink every share under the
sign-ups who never played. A holder outside them (puzzles only) is not
counted either, so a share never passes 100%. `src/achievements/rarity.js`
counts: the whole table for the tab in two grouped queries, cached until the
next award or for ten minutes; one achievement's share for the toast fresh,
on the `(key, tier)` index, so that the backfill's thousands of awards never
recount the table. Only counts go out, never who holds what. "Hard" is a
judgement, not a measurement: the catalogue's `hard` (`true`, or the first
hard tier) marks them, and they are drawn in purple, with a tag, on the card
and the toast. Gold is taken by a maxed card and the flair worn. Measured
rarity was the alternative, but with a few dozen players one player is
several percent and the colours would come and go. A hidden achievement
not yet earned shows its share, which says how rare it is and not what it
takes, but no colour. On someone else's profile no hidden one shows either:
the shares of the ones they lack would tell which one they have.

**Flair.** A player may wear the icon of one achievement they have earned,
any tier, hidden ones too, after their name wherever players are listed:
the user bar, the profile, the leaderboard, friends, the game list, the
lobby, a game's labels and its chat, four-player seats. `users.flair` holds
the achievement's key, never the emoji: `PUT /api/achievements/flair` sets it
only if the achievement is earned (or clears it with `null`), and the icon
follows the catalogue. Pages are sent `{ icon, title }` beside each `member`
flag (`src/achievements/flair.js`: `flairOf` for one player, `flairMap` for a
list, one query), the title the achievement's name and what its tier took
(a hidden one's just "Hidden achievement", its icon alone on show), so they need
no catalogue; `flairBadge` in `authGuard.js` draws it after the
💎. It is chosen on your own Achievements tab ("Use as flair" on each earned
card, the one worn outlined). Achievements are never taken away, so a flair
never goes stale; deleting the account clears it. One emoji, not three:
next to a name, one reads; more would crowd every list.

**Seasonal challenges** are achievements (group `seasonal`) that can be
earned, and are shown, only while their season is on: the four seasons by
month (winter December to February, spring, summer, autumn; northern
hemisphere names) and events of a few days on top (Christmas 24–26
December, New Year 31 December – 2 January, Halloween 25–31 October, and
the week around a one-day occasion, so a player has a chance to be there:
Pi Day 11–17 March, April Fools' Day 29 March – 4 April, International
Chess Day 17–23 July), by UTC date
(`SEASONS` and `seasonWindow` in `achievements.js`). Two to four are on at
any time. Each has three amounts, its tiers, all to be reached within one
season: Bronze, Silver and Gold for doing more of it (5, 15 or 30 bullet
wins this summer; a win, three or five at Christmas). A tier reached is
kept, and a later season starts again from nothing and may reach a higher
one. (At first the tiers were the years it was earned in, one a season;
Gold then took three years, and a season had nothing more to go for once
Bronze was in.) `src/achievements/seasonal.js` judges each challenge after
every game (by the day it finished) and every puzzle, in one of two ways:
an amount over the season read off the games and puzzles (`AMOUNTS`: wins
in a row, games, bullet wins, days played, captures, puzzles solved), or a
feat in one game (`FEATS`: Ice twice in an Elemental win, three
promotions, a bare king mated, ...), where each game that does it is kept
in `season_hits`, keyed by the game and dated by its end, and the amount is
how many this season. So the backfill, evaluating old games again, counts
each once and in its own season; the award is stamped with the game's own
end. A game against LorFish from a pasted position earns only the ones its
result shows. The Achievements tab lists a
challenge only in season or once earned, with its season and end date; the
lobby's banner names the season, the events on, how many are still short
of Gold and the days to go. They can be worn as flair like any achievement.

## Premoves

One move may be queued while the opponent is on move (`premove` in ui.js).
Picking up a piece then shows every square it could reach on an empty board;
dropping or clicking one of them queues the move and tints both squares. The
premove is consumed in `applyMove` the moment a move makes it our turn: if it
is legal in the new position it is submitted through the normal move source
(so PvP still goes through the server's validation), otherwise it is dropped.
Promotion premoves always take a queen. Any click or a right-click cancels it.
Premoves use the same legal-move resolver as ordinary moves, including
king-to-rook castling gestures in standard chess and Chess960.

**Pre-drops** (Crazyhouse and Bughouse): a pocket piece picked up on the
opponent's move queues a drop, `{ drop, to }` in place of `{ from, to }`. Its
targets (`preDropTargets`) are every square that could be empty by our turn:
none holding one of our own pieces, which can't leave before then (a capture
only puts an enemy piece there), and for a pawn not the first or last rank.
When the turn comes it is played through `findDrop`, so a square filled in
the meantime drops it. The pocket piece is tinted like the square, and the
turn line names it (`P@e4`). In Bughouse a piece that arrives from the other
board meanwhile is in hand like any other, ready to be queued.

Premoves exist in every variant. Infinite Chess's targets can't be listed,
since a slider reaches as far as the board goes, so they are a test instead:
`InfiniteChess.reaches(from, to)`, whether the piece could go there on an
empty board, which the board view asks of each square it draws, as it asks
`findMove` for an ordinary move's hints. A test holds every legal move found
by brute force in played positions to it.

**Four-player premoves** (`fourGame.js`) work the same way on the cross
board. A piece picked up while anyone else is on move offers every square it
could reach on an empty board, which the engine works out, since the board's
cut corners and each seat's pawn direction are its business
(`FourPlayer.reachOf`; a test holds every legal move's square to it, from
every seat). The premove waits through the other three's turns, through
your partner's too, and is played when yours comes if it is legal then, as
a queen if it promotes, and dropped if not. It is flagged and believed on
the server as any premove is, measured from the move just before it. A
click, or a right-click, cancels it, as does a rejoin or the end of the
game.

A premoved move is flagged on its way to the server (`premove` in the socket
payload / AI move POST) and stored in `moves.premove`. PvP believes the flag
only when the server-measured think time is under `PREMOVE_MAX_MS`, so a
crafted payload can't claim a premove it had time to consider. The
"Clairvoyant" achievement reads it: win with every move after your first
premoved.
