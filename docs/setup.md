# Setup

Installing everything once: a dev machine, then the production server.
Everything done again and again (deploying, updates, users, backups, restore)
is in `operations.md`.

# DEV environment

## general setup
- laptop/desktop
- OS (Windows)
- browser (Brave)
- VSC
- git
- WSL2
- Docker

## setup project
- folder with code in the OS
- open folder with VSC ("VSC project")
- Ctrl-Sh-P add dev container... (ubuntu)
- create git repo + publish to github

## install node+npm
```
curl -fsSL https://deb.nodesource.com/setup_24.x | sudo -E bash -
sudo apt-get install -y nodejs

npm config set ignore-scripts true
npm config set save-exact true
npm config set min-release-age=7

npm config set prefix ~/.npm-global
echo 'export PATH=~/.npm-global/bin:$PATH' >> ~/.bashrc
# close terminal and open a new terminal

npm install -g @socketsecurity/cli
```

Socket checks packages for malware before npm installs them. Only the commands
that bring packages in go through it; everything else is plain npm, because
Socket's npm breaks `npm audit` (always "found 0 vulnerabilities"),
`npm audit fix` (fixes nothing), `npm rebuild` (runs no scripts) and `npm test`
(`ERR_ACCESS_DENIED`). Add to `~/.bashrc`, then open a new terminal:
```bash
# Socket scans packages when npm brings new versions into the tree; everything
# else is plain npm, because Socket's npm breaks audit, rebuild and scripts.
npm() {
  case "$1" in
    install|i|in|ins|add|update|up|upgrade|ci|clean-install|ic) socket npm "$@" ;;
    *) command npm "$@" ;;
  esac
}
alias npx="socket npx"
```

- Don't use `socket wrapper on`: it aliases all of `npm` to `socket npm`, and
  an alias beats the function. `type npm` must say "npm is a function".
- `command npm ...` skips Socket for one command; `\npm` does not (it only
  skips aliases).
- A package that really needs its install script:
  `npm install PACKAGE_NAME --ignore-scripts=false`.

## install claude code
```
curl -fsSL https://claude.ai/install.sh | bash
```

or install the VSC extension

## run the app
```
npm ci
npm rebuild better-sqlite3 argon2 --foreground-scripts --ignore-scripts=false   # after every npm ci
npm start
```

then open http://localhost:3000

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
