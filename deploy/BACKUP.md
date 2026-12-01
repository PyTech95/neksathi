# Database backup (do this once on the server)

The database holds every customer, order, wallet and payment record. This sets up an automatic backup every night. It takes about 10 minutes.

All commands are run on the server as root (or with `sudo`).

## Step 1 — check that the backup tool is installed

```bash
mongodump --version
```

If it prints a version, go to step 2. If it says "command not found", install the MongoDB Database Tools:

```bash
sudo apt-get update && sudo apt-get install -y mongodb-database-tools
```

If that package is not found on your server, try `sudo apt-get install -y mongo-tools`, or download "MongoDB Database Tools" from mongodb.com.

## Step 2 — run it once by hand

```bash
bash /var/www/neksathi/deploy/backup-db.sh
```

You should see `Backup saved: /var/backups/neksathi/neksathi-....archive.gz`. Then open the admin panel, **System and tools → Health**: the "Database backup" line shows when the last backup ran.

## Step 3 — keep a copy away from this server (strongly advised)

A backup on the same disk does not help if the disk fails. Choose one:

- **Google Drive or any cloud storage, with rclone.** Install it (`sudo apt-get install -y rclone`), run `rclone config` once and create a remote, for example named `gdrive`. Then use `BACKUP_RCLONE_REMOTE=gdrive:neksathi-backups` in step 4.
- **Another server, with scp.** Set up key login to that server, then use `BACKUP_SCP_TARGET=user@other-server:/backups/neksathi` in step 4.

Until one of these is set, the Health page keeps a yellow warning: "kept on this server only".

## Step 4 — run it every night

```bash
sudo crontab -e
```

Add this one line at the end (it runs at 2:15 at night, server time):

```
15 2 * * * /bin/bash /var/www/neksathi/deploy/backup-db.sh >> /var/log/neksathi-backup.log 2>&1
```

With a copy to Google Drive it looks like this:

```
15 2 * * * BACKUP_RCLONE_REMOTE=gdrive:neksathi-backups /bin/bash /var/www/neksathi/deploy/backup-db.sh >> /var/log/neksathi-backup.log 2>&1
```

Backups older than 14 days are deleted by the script. To keep more, add `KEEP_DAYS=30` in front of the command.

## What the Health page tells you

| Line says | Meaning |
|---|---|
| Green: "Last backup 5 hours ago, and a copy is kept off the server" | All good. |
| Yellow: "kept on this server only" | Do step 3. |
| Yellow: "No automatic database backup is set up yet" | Do steps 1 to 4. |
| Red: "The last backup FAILED" or "The nightly backup has stopped" | Look at `/var/log/neksathi-backup.log` and fix it the same day. |

## Bringing a backup back (restore)

Do this only when the data is really lost or damaged. **Everything saved after the backup was made will be gone.**

```bash
systemctl stop neksathi-backend
mongorestore --uri="PASTE MONGO_URL FROM backend/.env" --gzip \
  --archive=/var/backups/neksathi/neksathi-YYYYMMDD-HHMMSS.archive.gz \
  --nsInclude="DB_NAME.*" --drop
systemctl start neksathi-backend
```

Replace `DB_NAME` with the value of `DB_NAME` in `backend/.env`.

### Check a backup without touching the live data

Once a month, restore the newest file into a separate test database and look at it. This proves the backups really work.

```bash
mongorestore --uri="PASTE MONGO_URL FROM backend/.env" --gzip \
  --archive=/var/backups/neksathi/neksathi-YYYYMMDD-HHMMSS.archive.gz \
  --nsFrom="DB_NAME.*" --nsTo="DB_NAME_check.*"
```

When you have looked, delete the test database `DB_NAME_check`.
