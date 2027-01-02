# LorChess: Operations

What is done again and again on the server. Installing is in [setup.md](setup.md).
What all five games share (Node, pm2, Ubuntu, reboots, logs, alerts) is in
[lorgames-server, operations.md](https://github.com/lorand77/lorgames-server/blob/main/docs/operations.md).

Everything runs as `lorchess`, after `sudo -u lorchess -i`, in `~/lorchess`, unless
it says `ubuntu`.

## Deploying

As `ubuntu` ([what it does](https://github.com/lorand77/lorgames-server/blob/main/docs/operations.md#deploying-the-games)):
```
cd ~/lorgames-server && git pull && bash deploy-games.sh lorchess
```

By hand, as `lorchess`:
```
cd ~/lorchess && git pull && npm ci --omit=dev && pm2 restart lorchess
```

## Accounts

All safe while the app runs.

### Changing a password

A player with a confirmed email resets it themselves ("Forgot your password?"
on the sign-in page; see "Email" below). For anyone else:
```
npm run user:password -- <username>
echo "<new password>" | npm run user:password -- <username>   # non-interactive
```

Existing sessions stay logged in; to kick them out, restart with a new `SESSION_SECRET`.
(A reset by email logs out every session of that account by itself.)

### Deactivating
```
npm run user:deactivate -- <username>
npm run user:reactivate -- <username>
```

### Deleting

No undo. First make sure the request comes from the account's owner: from
the account's confirmed email if it has one (it is in `users.email`), or
else ask them to prove it from inside the account, e.g. by setting their
board colours to a value you name.
```
npm run user:delete -- <username>
```

Refuses during a live game: deactivate first, delete after the forfeit.

### Membership codes

Each code works once.
```
npm run promo:new                 # makes 10 and prints them
npm run promo:new -- --count 3    # makes 3
npm run promo:new -- --list       # every code, and who used it
```

## Email

Confirmation and password-reset emails go through an email service's HTTP
API (`src/account/mailer.js`): Resend (free: 100 a day) or Brevo (free: 300
a day). Without one, the pages say a reset by email isn't available and
players ask you instead (see "Changing a password").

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
   APP_URL=https://lorchess.lorand77.dev      # where the links in the emails point
   ```
5. Try it: add your own email under Customize, open the link, then use
   "Forgot your password?" on the sign-in page.

At most `MAIL_DAILY_MAX` emails go out a day (default 90, under Resend's free
100); past it, requests are answered as usual but nothing is sent. A failed
send logs `mail.failed` with the service's HTTP status (401: the key; 403 or
422: usually the domain isn't verified or `MAIL_FROM` isn't on it).

## Backups

Every night `scripts/backup.sh` copies the database to `~/backups/` (kept 7 days)
and to the B2 bucket `lorchess-backups` (30 days). By hand, any time:
```
scripts/backup.sh               # the same as the nightly job
sqlite3 data/lorchess.sqlite "VACUUM INTO '$HOME/backups/lorchess-backup-$(date +%F).sqlite'"   # local copy only
```

### Restoring
```
rclone copy b2:lorchess-backups/lorchess-backup-DATE.sqlite ~/backups/   # only if it isn't in ~/backups
pm2 stop lorchess
mkdir -p data               # a new server doesn't have it yet
cp ~/backups/lorchess-backup-DATE.sqlite data/lorchess.sqlite
rm -f data/lorchess.sqlite-wal data/lorchess.sqlite-shm
pm2 start lorchess
```

## Monitoring

`/health` answers 200 when the app is up, the database reads and >10 % of the
disk is free; otherwise 503, with the reason in the log (`health.failed`).

- The monitor's alert: the app, Caddy or the machine is down, or `/health` failed.
  Start with `pm2 list` and `pm2 logs lorchess --lines 100`.
- The heartbeat's alert: the nightly backup failed or didn't run. See
  `~/backups/backup.log`.
