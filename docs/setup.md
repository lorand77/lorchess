# LorChess: Setup

Installing LorChess, on a development machine and on the server. What is done
again and again on the server (deploying, accounts, backups, alerts) is in
[operations.md](operations.md).

# Development

LorChess is developed in an Ubuntu VM. How that is set up (Node, npm, Socket, VS
Code, Git) is in [lorvm](https://github.com/lorand77/lorvm), and so is the rule for
packages, nothing younger than 7 days:
[packages.md](https://github.com/lorand77/lorvm/blob/main/docs/packages.md).

## Run the app

```
npm ci
npm rebuild better-sqlite3 argon2 --foreground-scripts --ignore-scripts=false   # after every npm ci
npm test
npm run dev        # http://localhost:3000, restarts on changes
```

- "Could not locate the bindings file": the rebuild was skipped or ran through
  Socket. Run that line again.
- The database, `data/lorchess.sqlite`, is made on the first start, without
  puzzles. `npm run puzzles:import` fetches them from Lichess: about 300 MB, kept in
  `data/` for the next time.
- Settings are environment variables, all in `src/config.js`; a file `.env` in the
  project folder is read if there is one.
- GitHub runs the tests too, after every push: see the repo's Actions tab.

# Production

First comes what all five games share, in
[lorgames-server, setup.md](https://github.com/lorand77/lorgames-server/blob/main/docs/setup.md).
This is its step 7 for LorChess. Everything runs as `lorchess`, after
`sudo -u lorchess -i`.

## The code

```
git clone https://github.com/lorand77/lorchess.git
cd ~/lorchess
npm ci --omit=dev
```

## Configure

```
# generate a fresh secret:
node -e "console.log(require('crypto').randomBytes(32).toString('hex'))"

cat > .env <<EOF
SESSION_SECRET=<generated hex>
NODE_ENV=production
EOF
chmod 600 .env
```

- `SESSION_SECRET`: without it a public development default is used. Never commit
  it; changing it logs everyone out.
- `NODE_ENV=production`: the app listens on 127.0.0.1 only, and the session cookie
  works only over HTTPS, so through Caddy and not on port 3000.
- Email for password resets is optional: [operations.md](operations.md#email).

Everything else has a default in `src/config.js`.

## Start it

```
# The same command as "start" in package.json, without npm, which would stay in memory.
# When that one changes: pm2 delete lorchess, this line, pm2 save.
pm2 start node --name lorchess -- --env-file-if-exists=.env src/server.js
```

Only without a restored backup, which has them already: `npm run puzzles:import`
fetches the puzzles. Afterwards `rm data/lichess_db_puzzle.csv.zst` (about 300 MB).

Then `pm2 save`, `pm2 startup` and the nightly backup, as in lorgames-server, steps 7
and 8.

## Logs

Logs are kept for 90 days, as the privacy page promises. The number is in
`server/logrotate.conf` of lorgames-server: change both together.
