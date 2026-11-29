# Tuition Manager — notes for Claude

Node.js + Express 5 app for a tuition centre: monthly fees with PDF receipts, and daily attendance.
SQLite via Node's built-in `node:sqlite` (needs Node >= 22.13). Dependencies: `express`, `pdf-lib` only.
Entry file: `server.js`. See README.md for features and the code layout.

## Deployment

The app runs on the shared course server. Follow these rules exactly — about 15 students share this server.

| | |
|---|---|
| Server | 187.127.162.81 (Ubuntu 26.04) |
| SSH | `ssh raheezrazak@187.127.162.81` (key login from the student's computer) |
| App name | `tuition` |
| Port | 3100 (127.0.0.1 only) |
| Web address | https://raheezrazak.dhilber.in |
| Code | `~/apps/tuition/` (git clone of https://github.com/raheezrazak/kmct, public) |
| Database | `~/data/tuition/tuition.db` |
| Backups | `~/data/tuition/backups/` (cron 21:03 UTC daily, keeps 14 days) |
| Settings | `~/.config/tuition.env` (chmod 600; holds PORT, HOST, NODE_ENV, DB_PATH, TZ, SETUP_CODE) |
| Service | `~/.config/systemd/user/tuition.service` (copy of `deploy/course-server/tuition.service`) |

Other ports of this student: 3101 is reserved for `quickbill`, 3102 is `driverbooking`. Don't use them.

### Rules

1. No `sudo`, `apt` or `npm install -g`. If something needs root, stop and tell the student to ask the instructor.
2. Stay inside `/home/raheezrazak`. Never read, change, stop or kill anything you didn't create.
3. Listen on 127.0.0.1 only, on a port in 3100–3199 — including test runs.
4. Don't touch the web server, firewall or DNS (owned by the instructor).
5. Secrets only in `~/.config/tuition.env` (chmod 600) — never in git or this file.
6. Keep the app running with `systemctl --user`, not pm2, nohup, screen or `&`.

Commands are run from the student's computer as `ssh raheezrazak@187.127.162.81 "<command>"` (non-interactive).
Files are created on the student's computer and copied with `scp`.

### First deploy

```
ssh -o StrictHostKeyChecking=accept-new raheezrazak@187.127.162.81 "git clone https://github.com/raheezrazak/kmct.git ~/apps/tuition && bash ~/apps/tuition/deploy/course-server/setup.sh"
```

`deploy/course-server/setup.sh` creates the folders and env file, installs dependencies, installs and starts the
user service, adds the backup cron line and checks `http://127.0.0.1:3100/healthz`. It is safe to re-run.

### Updating

```
ssh raheezrazak@187.127.162.81 "cd ~/apps/tuition && git pull && npm install --omit=dev && systemctl --user restart tuition"
```

(There is no `package-lock.json` yet; once one is committed, use `npm ci --omit=dev`.) No build step.

### Checks

- `systemctl --user status tuition --no-pager` → `active (running)`
- `curl -s http://127.0.0.1:3100/healthz` → `{"ok":true}`
- Logs: `journalctl --user -u tuition -n 50 --no-pager`
- 502 at the web address: the app isn't running or isn't on 127.0.0.1:3100 — check status and logs.

The `deploy/install.sh`, `nginx.conf` and `ecosystem.config.js` (PM2) files are for a private VPS only —
never use them on the course server.
