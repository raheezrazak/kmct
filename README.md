# Tuition Manager

A simple, mobile-friendly app for a tuition centre that does two things well:

1. **Fees.** Monthly dues are created automatically. Collecting a fee takes a few taps, and every payment gets a **PDF receipt**.
2. **Attendance.** Mark a whole class in seconds: everyone starts as Present, and you tap the absentees.

It's built with Node.js, Express and SQLite. There's no build step and no separate database server, and it runs comfortably on the smallest VPS.

---

## Features

**Dashboard**
- Collected today and this month, how much of this month's fees are paid, and the total outstanding.
- A 6-month collection chart and a breakdown by payment mode.
- Class-wise collection (8A–10D), the top pending students with one-tap **Collect**, today's attendance per class, and recent receipts.

**Fees**
- One fixed monthly fee per class (default ₹2,500). Changes take effect from a month you choose, and paid months never change.
- Optional **custom fee** per student, for discounts or scholarships.
- Dues are billed from the month you choose for each student. You can enter a **previous pending amount** when adding students who already owe fees.
- **Collect fee** button on every screen: search the student, the amount is pre-filled, pick Cash, UPI, Card, Bank transfer or Cheque, and collect.
- Partial payments are allowed. A payment always clears the oldest month first.
- **Pay in advance** for up to 6 future months.
- Sequential receipt numbers (`RCPT-2026-00001`), with **PDF download** and a **Share** button that opens the phone's share sheet (WhatsApp and so on).
- **Void** a receipt with a reason. It stays on record, watermarked VOID.
- **Waive** a month fully or partly, with a reason.

**Students**
- Profile with pending amount, a month-by-month fee ledger, all receipts (PDF), attendance %, and the last 30 days.
- Call the parent, or send a **WhatsApp fee reminder**.
- Status: active, left or completed.
- **Year-end promotion** moves everyone up one class (8A → 9A → 10A → completed) in one step.

**Attendance**
- Daily, per class: Present, Absent, Late or Excused. You can go back to any past day.
- Monthly report per class, with students below 75% highlighted.

**Reports (CSV export)**
- Collections by date range, mode and class.
- Pending dues, with WhatsApp reminder links.
- Attendance grid for the month.

**Users**
- **Admin** has full access.
- **Teacher** can only mark attendance and view attendance reports. Teachers can't see fees.

---

## Requirements

- **Node.js 22.13 or newer.** The app uses Node's built-in SQLite module (`node:sqlite`), so there is nothing to compile.
- Ubuntu 22.04 or 24.04 (any Linux works).

Dependencies are only `express` and `pdf-lib`.

## Run locally

```bash
npm install
npm start
# open http://localhost:3000. The first visit asks you to create the admin account.
```

The database is created at `data/tuition.db`. It comes with classes 8A–8D, 9A–9D and 10A–10D, each at ₹2,500 a month. Change fees and the centre details in **Settings**.

## Deploy on the shared course server

Everything is in `CLAUDE.md` → **Deployment**. In short, run this from your own computer:

```bash
ssh -o StrictHostKeyChecking=accept-new raheezrazak@187.127.162.81 "git clone https://github.com/raheezrazak/kmct.git ~/apps/tuition && bash ~/apps/tuition/deploy/course-server/setup.sh"
```

It runs on 127.0.0.1:3100 as a `systemctl --user` service, with no sudo. The address is https://raheezrazak.dhilber.in.

## Deploy on your own Ubuntu VPS

1. Point a domain, e.g. `tuition.yourdomain.com`, to the server's IP with an A record.
2. On the server:

```bash
git clone https://github.com/raheezrazak/kmct.git ~/tuition
cd ~/tuition
bash deploy/install.sh tuition.yourdomain.com
```

The script:
- installs Node 22, nginx and sqlite3;
- starts the app with **PM2** and enables it on boot;
- adds the nginx reverse proxy and a free **Let's Encrypt** HTTPS certificate;
- sets up a **nightly backup** at 02:15 into `backups/`, keeping 30 days.

3. Open `https://tuition.yourdomain.com` and create the admin account.

### Manual steps (if you prefer)

```bash
npm install --omit=dev
npm install -g pm2
pm2 start deploy/ecosystem.config.js && pm2 save && pm2 startup
sudo cp deploy/nginx.conf /etc/nginx/sites-available/tuition   # edit server_name first
sudo ln -s /etc/nginx/sites-available/tuition /etc/nginx/sites-enabled/
sudo nginx -t && sudo systemctl reload nginx
sudo certbot --nginx -d tuition.yourdomain.com
```

The app listens on `127.0.0.1:3000` only. nginx is the only thing exposed to the internet. Also enable the firewall with `sudo ufw allow OpenSSH && sudo ufw allow 'Nginx Full' && sudo ufw enable`.

### Updating

```bash
cd ~/tuition && git pull && npm install --omit=dev && pm2 restart tuition
```

### Configuration (environment variables)

| Variable  | Default            | Meaning                                    |
|-----------|--------------------|--------------------------------------------|
| `PORT`    | `3000`             | Port to listen on                          |
| `HOST`    | `127.0.0.1`        | Address to bind                            |
| `DB_PATH` | `data/tuition.db`  | SQLite database file                       |
| `TZ`      | `Asia/Kolkata`     | Timezone for "today" and monthly billing   |

Set these in `deploy/ecosystem.config.js`.

## Backups and recovery

- **Automatic:** `scripts/backup.sh` runs nightly from cron. It makes a safe online copy with `sqlite3 .backup` and gzips it.
- **On demand:** Settings → Backup → **Download backup**.
- **Restore:** `pm2 stop tuition`, then `gunzip -c backups/tuition-XXXX.db.gz > data/tuition.db`, then `pm2 start tuition`.
- Also copy the backups off the server now and then, for example to your laptop or Google Drive.

**Forgot the admin password?**
```bash
npm run reset-password -- admin NewPassword123
```

## How fees work

- Each active student gets one **due** per month, from their "bill from" month up to the current month. The app checks this hourly, so a new month is billed automatically.
- **Pending** is the unpaid balance for months up to and including the current month.
- A payment is split across the oldest unpaid months first. The receipt lists exactly which months it covered.
- Voiding a receipt puts its months back to pending.
- When you change a class fee "from" a month, only months with no payment and no waiver are updated.
- Students who leave stop being billed. Their earlier dues stay visible until paid or waived.

## Project layout

```
server.js               app entry
src/db.js               SQLite schema and helpers
src/fees.js             dues, payments, receipt numbers, voids, waivers
src/receipt.js          PDF receipt (A5)
src/auth.js             password hashing (scrypt), sessions, CSRF
src/views.js            HTML templating (auto-escaped), layout, chart
src/routes/*.js         dashboard, students, payments, attendance, reports, settings
public/                 CSS, JS, icons, PWA manifest
scripts/                backup.sh, reset-password.js
deploy/                 install.sh, nginx.conf, ecosystem.config.js (PM2)
```

## Security notes

- Passwords are hashed with scrypt. Sessions use HttpOnly, SameSite cookies, marked Secure over HTTPS.
- Every form is protected against CSRF. Login is rate-limited. Pages send strict security headers (CSP, no framing).
- All output is HTML-escaped. CSV exports guard against spreadsheet formula injection.

## Install on a phone

Open the site in Chrome (Android) or Safari (iPhone) and choose **Add to Home screen**. It then opens like an app.
