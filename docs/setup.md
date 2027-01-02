# Setup

Installing everything once: a dev machine, then the production server.
Everything done again and again (deploying, updates, users, backups, restore)
is in `operations.md`.

# DEV environment

LorChess is developed in an Ubuntu VM. How that is set up (Node, npm, Socket, VS
Code, Git, Claude Code) is in [lorvm](https://github.com/lorand77/lorvm).

npm only installs versions that are at least 7 days old; never work around it:
[packages.md](https://github.com/lorand77/lorvm/blob/main/docs/packages.md).

## run the app
```
npm ci
npm rebuild better-sqlite3 argon2 --foreground-scripts --ignore-scripts=false   # after every npm ci
npm test
npm start
```

then open http://localhost:3000

GitHub runs the tests too, after every push (`.github/workflows/test.yml`): a green
tick or a red cross beside the commit, the details under the repo's Actions tab.

--------------------------------------------------------

# PROD environment - ubuntu server

LorChess shares its server with LorCiv, LorConquest, LorSpeed and LorCraft. What
they share comes first and is in
[lorgames-server](https://github.com/lorand77/lorgames-server): its
[setup.md](https://github.com/lorand77/lorgames-server/blob/main/docs/setup.md)
has the machine, swap, Node, pm2, Caddy, the user `lorchess`, the nightly job and
log rotation. Here is what LorChess itself needs (step 7 there).

`sudo` commands run as `ubuntu`; everything else as `lorchess` (no sudo), after
`sudo -u lorchess -i`.

## project code
```
sudo -u lorchess -i
git clone https://github.com/lorand77/lorchess.git
```

## configure environment

```
cd ~/lorchess

# generate a fresh secret:
node -e "console.log(require('crypto').randomBytes(32).toString('hex'))"

cat > .env <<EOF
SESSION_SECRET=<generated hex>
NODE_ENV=production
EOF

chmod 600 .env
```

- `SESSION_SECRET` — without it a public dev default is used. One per
  environment, never committed; changing it logs everyone out.
- `NODE_ENV=production` — the session cookie then only works over HTTPS, so
  the site must be reached through Caddy, not port 3000.

Everything else has a default; see `src/config.js`. Email for password
resets (`MAIL_PROVIDER`, `MAIL_API_KEY`, `MAIL_FROM`, `APP_URL`) is optional
and set up later: "email" in `operations.md`.

## run the app (pm2)

To try it by hand: `npm ci --omit=dev && npm start`. To keep it running, use pm2:
```
cd ~/lorchess
npm ci --omit=dev
# node directly, not `npm start`: npm would stay in memory beside the game.
# The same command as "start" in package.json: when that changes, `pm2 delete` it,
# start it again with the new command, then `pm2 save`.
pm2 start node --name lorchess -- --env-file-if-exists=.env src/server.js
```

Then `pm2 save` and `pm2 startup`, so that it comes back after a reboot:
[step 7](https://github.com/lorand77/lorgames-server/blob/main/docs/setup.md#7-each-game).
The everyday pm2 commands are in `operations.md`.

## log rotation

Logs are kept for 90 days, as the privacy page promises: change both together. The
number is in `server/logrotate.conf` of lorgames-server. Don't install pm2-logrotate.

## https with custom domain (Caddy)

The site `lorchess.lorand77.dev` is in `server/Caddyfile` of lorgames-server. Its
HSTS line is for this host only: no `includeSubDomains`, no `preload`.

In production the app listens on 127.0.0.1 only. Port 3000 must stay closed to the
world: the app trusts what Caddy tells it about who is asking.

## monitoring (Better Stack)

- Better Stack monitor on `https://lorchess.lorand77.dev/health`, every 3 min.
- Better Stack heartbeat, daily, 2 h grace, pinged by the nightly backup; keep its
  URL out of the repo.

What `/health` checks, and what an alert means, is in `operations.md`.

## backups to B2

The bucket is `lorchess-backups`. Setting up rclone and the nightly cron line:
[step 8](https://github.com/lorand77/lorgames-server/blob/main/docs/setup.md#8-the-nightly-backups).
`scripts/backup.sh` keeps 7 days in `~/backups/` and 30 in B2; it needs `sqlite3`.
