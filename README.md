<img src="public/assets/logo.svg" alt="LorChess logo" width="96">

# LorChess

A chess web app: play **LorFish**, the built-in engine, or other people in real
time.

**Live:** https://lorchess.lorand77.dev

![LorChess home page: play options, players online and the daily puzzle](screenshot.png)

## Features

- Real-time games against other players, with clocks kept on the server and
  Elo ratings
- Games against LorFish, which runs in the browser in a Web Worker
- Variants: standard chess, Chess960, Atomic, Pawn Wars, Crazyhouse, Antichess,
  King of the Hill, Three-check, Horde (36 pawns against an army),
  Racing Kings (the first king to the eighth rank wins), Gambling Madness
  (a wheel spins for the piece type to move each turn), Hand and Brain Duel
  (each names the piece the other must move), Fog of War (you see
  only what your pieces reach), Shadow Chess (a moved piece leaves a square no one may land
  on for a while), Capture the Flag (the king is a flag that never moves;
  take it to win), Hidden Armies (set up in secret, play against blank
  tokens), Hidden Fortress (buy your army, hide your flag and two mines), Duck Chess (a duck both sides move, blocking everything),
  Chocolate Chess (once moved, a piece left standing too long melts)
  and Infinite Chess (a board with no edges), and
  games for four with LorFish in any empty seat, playing on the server:
  Bughouse (two boards, two teams) and Four-Player Chess on chess.com's rules,
  as Teams or Free-for-All (everyone for themselves, for points)
- Puzzles, achievements, friends, a leaderboard, spectating, in-game chat,
  game replays, and stars to find games again

## Stack

Node.js 24, Express 5, Socket.IO and SQLite (better-sqlite3) on the server;
vanilla JavaScript in the browser, with no framework and no build step. The
browser, the engine's Web Worker and the server all load the same chess rules
file (`src/shared/`), so the server checks moves with the rules the client
plays by.

## Getting started

```sh
npm install
npm run dev    # http://localhost:3000
npm test
```

Native modules need a rebuild after `npm install`; see `docs/setup.md`.

## Docs

- [docs/design.md](docs/design.md): architecture and the reasons behind it
- [docs/setup.md](docs/setup.md): installing and running, dev and production
- [docs/operations.md](docs/operations.md): deploying, updates, users, backups and restore
- [docs/CLAUDE.md](docs/CLAUDE.md): conventions for working in the repo
- [docs/licenses.md](docs/licenses.md): third-party licenses

## License

MIT, see [LICENSE](LICENSE). The vendored Stockfish engine, the
`better-sqlite3-session-store` dependency and the chess piece images are under
other licenses: see [docs/licenses.md](docs/licenses.md).
