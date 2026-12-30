# Operations

Everything done again and again once the app is installed (installing is in
`setup.md`). On the server, `sudo` commands run as `ubuntu`; everything else as
`lorchess`, after `sudo -u lorchess -i`, in `~/lorchess`.

## deploying new code
```
git pull
npm ci --omit=dev
pm2 restart lorchess
```

Never `npm install` or `npm audit fix` on the server: change dependencies in
dev, commit the lockfile, deploy. If ignore-scripts is ever set here, add the
`npm rebuild ...` line from "run the app" in `setup.md` before restarting.

## pm2
```
pm2 list                        # see all running processes and their status
pm2 logs lorchess               # tail live logs
pm2 logs lorchess --lines 100   # show last 100 lines
pm2 restart lorchess            # restart the app (e.g. after deploying new code)
pm2 stop lorchess               # stop without removing from pm2's list
pm2 delete lorchess             # remove from pm2 entirely
pm2 monit                       # live dashboard: CPU, memory, logs
ls -lh ~/.pm2/logs/             # live and rotated log files with their sizes
```

## updating

### Node and socket (dev)
```
sudo apt update && sudo apt install --only-upgrade nodejs
npm install -g @socketsecurity/cli   # if it fails replacing itself: command npm install -g ...

# check
npm ci    # look for "Socket npm found no new risks"
npm rebuild better-sqlite3 argon2 --foreground-scripts --ignore-scripts=false
npm test
```

### npm packages (dev)

Check for vulnerabilities, fix them, then have Socket scan the whole tree:
```
npm audit                        # plain npm: the advisories in the current lockfile
npm audit fix                    # plain npm; only versions older than 7 days (min-release-age)
rm -rf node_modules && npm ci    # full Socket scan, expect "Socket npm found no risks"
npm rebuild better-sqlite3 argon2 --foreground-scripts --ignore-scripts=false
npm test
```

The full scan stops ("exiting due to risks") on any known vulnerability, not
only malware, so run it after `npm audit` is clean. Then commit
`package-lock.json` and deploy.

### Node (prod)

Node, npm and pm2 are shared by all five games on the server, but each game's
user has its own pm2 daemon, which keeps the old Node until `pm2 update`. As
`ubuntu`:
```
sudo apt update && sudo apt install --only-upgrade nodejs

for u in lorchess lorciv lorconquest lorspeed lorcraft; do sudo -u $u -i pm2 update; done
```
Then the check under "pm2 (prod)".

### pm2 (prod)

As `ubuntu`, for all five games. The daemons keep the old pm2 until
`pm2 update`, which takes each game down for a few seconds:
```
npm ls -g pm2; npm view pm2 version    # installed, newest

sudo npm install -g pm2@latest --ignore-scripts
for u in lorchess lorciv lorconquest lorspeed lorcraft; do sudo -u $u -i pm2 update; done

# check: every game and its pm2-logrotate "online"
for u in lorchess lorciv lorconquest lorspeed lorcraft; do echo "== $u"; sudo -u $u -i pm2 list | grep -E "$u|logrotate"; done
```

No `pm2 save` needed: `pm2 update` saves the list itself. npm only takes
versions at least 7 days old here ("install node+npm" in `setup.md`).

### pm2-logrotate (prod)

Each user has their own copy, in `~/.pm2/modules/`. `pm2 install` updates it
and keeps its settings; the games keep running. As `ubuntu`:
```
for u in lorchess lorciv lorconquest lorspeed lorcraft; do sudo rm -rf /tmp/pm2-logrotate; sudo -u $u -i env npm_config_ignore_scripts=true pm2 install pm2-logrotate; done; sudo rm -rf /tmp/pm2-logrotate
```

The `rm` matters: pm2 first copies the old module to `/tmp/pm2-logrotate` and
leaves it there, so without it every user after the first fails with `EACCES`.
Then the check under "pm2 (prod)".

## users

All safe while the app runs.

### changing a password

A player with a confirmed email resets it themselves ("Forgot your password?"
on the sign-in page; see "email" below). For anyone else:
```
npm run user:password -- <username>
echo "<new password>" | npm run user:password -- <username>   # non-interactive
```

Existing sessions stay logged in; to kick them out, restart with a new `SESSION_SECRET`.
(A reset by email logs out every session of that account by itself.)

### deactivating
```
npm run user:deactivate -- <username>
npm run user:reactivate -- <username>
```

### deleting

No undo. First make sure the request comes from the account's owner: from
the account's confirmed email if it has one (it is in `users.email`), or
else ask them to prove it from inside the account, e.g. by setting their
board colours to a value you name.
```
npm run user:delete -- <username>
```

Refuses during a live game: deactivate first, delete after the forfeit.

## email

Confirmation and password-reset emails go through an email service's HTTP
API (`src/account/mailer.js`): Resend (free: 100 a day) or Brevo (free: 300
a day). Without one, the pages say a reset by email isn't available and
players ask you instead (see "changing a password").

Setting it up, once:
1. Make an account with the service and add the domain `lorand77.dev`.
2. Add the DNS records it gives you (SPF, DKIM, and a DMARC record if it asks)
   where the domain's DNS is managed, and wait until the service shows the
   domain verified. Without them the emails land in spam or are refused.
3. Make an API key that can only send email.
4. Add to `~/lorchess/.env`, then `pm2 restart lorchess`:
   ```
   MAIL_PROVIDER=resend            # or brevo
   MAIL_API_KEY=<the key>
   MAIL_FROM=LorChess <no-reply@lorand77.dev>
   APP_URL=https://<the site's address>
   ```
   `APP_URL` is where the links in the emails point; it must be the public
   HTTPS address.
5. Try it: add your own email under Customize, open the link, then use
   "Forgot your password?" on the sign-in page.

At most `MAIL_DAILY_MAX` emails go out a day (default 90, under Resend's free
100); past it, requests are answered as usual but nothing is sent. A failed
send logs `mail.failed` with the service's HTTP status (401: the key; 403 or
422: usually the domain isn't verified or `MAIL_FROM` isn't on it).

## backups

The cron job runs `scripts/backup.sh` daily at 03:00 (see "backups to B2" in
`setup.md`); its output is in `~/backups/backup.log`.

Backup by hand:
```
scripts/backup.sh               # same as the nightly job: ~/backups/ and B2
sqlite3 data/lorchess.sqlite "VACUUM INTO '$HOME/backups/lorchess-backup-$(date +%F).sqlite'"   # local copy only
```

### restore
```
rclone copy b2:lorchess-backups/lorchess-backup-DATE.sqlite ~/backups/   # only if it isn't in ~/backups
pm2 stop lorchess
cp ~/backups/lorchess-backup-DATE.sqlite data/lorchess.sqlite
rm -f data/lorchess.sqlite-wal data/lorchess.sqlite-shm
pm2 start lorchess
```

If the whole instance is gone: build a new one from the PROD half of
`setup.md`, then restore as above.

## monitoring

`/health` answers 200 when the app is up, the database reads and >10 % of the
disk is free; otherwise 503, with the reason in `pm2 logs` (`health.failed`).

- Better Stack monitor alert: the app, Caddy or the box is down, or `/health`
  failed; start with `pm2 list` and `pm2 logs lorchess`.
- Heartbeat alert: the nightly backup failed or did not run; see
  `~/backups/backup.log`.
