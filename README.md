<img src="public/assets/logo.svg" alt="LorChess logo" width="96">

# LorChess

A chess web app: play **LorFish**, the built-in engine, or other people in real
time.

**Play:** https://lorchess.lorand77.dev

![LorChess home page: play options, players online and the daily puzzle](screenshot.png)

## Features

- Real-time games against people, with clocks kept on the server and Elo ratings
- Games against LorFish, which runs in your browser
- More than 20 variants, from Chess960 and Atomic to Fog of War, Duck Chess and
  Infinite Chess ([all the rules](https://lorchess.lorand77.dev/rules.html))
- Games for four: Bughouse and Four-Player Chess, with LorFish in any empty seat
- Puzzles, game replays, spectating and in-game chat
- Friends, achievements and a leaderboard

## Stack

Node.js 24, Express 5, Socket.IO and SQLite (better-sqlite3) on the server;
vanilla JavaScript in the browser, with no framework and no build step. Browser
and server load the same chess rules (`src/shared/`), so the server checks every
move.

## Run it locally

```sh
npm ci
# only if npm's install scripts are off: the compiled parts of these two packages
npm rebuild better-sqlite3 argon2 --foreground-scripts --ignore-scripts=false
npm run dev    # http://localhost:3000
npm test
```

## Docs

- [docs/design.md](docs/design.md): architecture and the reasons behind it
- [docs/setup.md](docs/setup.md): installing and running, dev and production
- [docs/operations.md](docs/operations.md): deploying, updates, users, backups and restore
- [docs/licenses.md](docs/licenses.md): third-party licenses
- [docs/CLAUDE.md](docs/CLAUDE.md): conventions for working in the repo

## License

MIT, see [LICENSE](LICENSE). The vendored Stockfish engine, the
`better-sqlite3-session-store` dependency and the chess piece images are under
other licenses: see [docs/licenses.md](docs/licenses.md).
