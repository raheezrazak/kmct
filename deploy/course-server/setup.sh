#!/usr/bin/env bash
# First deploy (and safe re-run) of the tuition app on the shared course server.
# Follows the course deploy guide: no sudo, everything inside $HOME, 127.0.0.1:3100 only,
# systemd --user service, secrets only in ~/.config/tuition.env (chmod 600).
#
# Run on the server after cloning:
#   git clone https://github.com/raheezrazak/kmct.git ~/apps/tuition
#   bash ~/apps/tuition/deploy/course-server/setup.sh
set -euo pipefail
USER="${USER:-$(id -un)}"

APP=tuition
PORT=3100
APP_DIR="$HOME/apps/$APP"
DATA_DIR="$HOME/data/$APP"
ENV_FILE="$HOME/.config/$APP.env"
UNIT_DIR="$HOME/.config/systemd/user"

[ -f "$APP_DIR/server.js" ] || { echo "Expected the code in $APP_DIR — clone it there first."; exit 1; }
cd "$APP_DIR"

echo "==> Node $(node -v), npm $(npm -v)"

# Don't start if someone else's process already holds our port.
if ss -ltn | grep -q "127.0.0.1:$PORT " && ! systemctl --user is-active --quiet "$APP"; then
  echo "Port $PORT is already in use by another process. Stopping — check with: ss -ltnp"; exit 1
fi

echo "==> Folders"
mkdir -p "$DATA_DIR/backups" "$UNIT_DIR" "$HOME/.config"

echo "==> Settings file $ENV_FILE"
if [ ! -f "$ENV_FILE" ]; then
  SETUP_CODE="$(node -e "process.stdout.write(require('crypto').randomBytes(6).toString('hex'))")"
  umask 077
  cat > "$ENV_FILE" <<EOF
PORT=$PORT
HOST=127.0.0.1
NODE_ENV=production
DB_PATH=$DATA_DIR/$APP.db
TZ=Asia/Kolkata
# One-time code required on the first-run "create admin" page. Can be removed after the admin exists.
SETUP_CODE=$SETUP_CODE
EOF
  echo "    created"
else
  echo "    already exists — left unchanged"
fi
chmod 600 "$ENV_FILE"

echo "==> Installing dependencies"
if [ -f package-lock.json ]; then npm ci --omit=dev; else npm install --omit=dev; fi

echo "==> Service"
cp deploy/course-server/$APP.service "$UNIT_DIR/$APP.service"
systemctl --user daemon-reload
systemctl --user enable "$APP" >/dev/null 2>&1 || true
systemctl --user restart "$APP"

echo "==> Daily backup (cron, 21:03 UTC, keeps 14 days)"
CRON_LINE="3 21 * * * sqlite3 $DATA_DIR/$APP.db \".backup $DATA_DIR/backups/$APP-\$(date +\\%F).db\" && find $DATA_DIR/backups -name '*.db' -mtime +14 -delete"
if crontab -l 2>/dev/null | grep -qF "$DATA_DIR/backups/$APP-"; then
  echo "    already scheduled"
else
  (crontab -l 2>/dev/null; echo "$CRON_LINE") | crontab -
  echo "    added"
fi

echo "==> Checking"
sleep 2
systemctl --user status "$APP" --no-pager | head -5 || true
if curl -fsS -o /dev/null "http://127.0.0.1:$PORT/healthz"; then
  echo "    OK: app answers on 127.0.0.1:$PORT"
else
  echo "    App is not answering yet. Recent logs:"
  journalctl --user -u "$APP" -n 30 --no-pager || true
  exit 1
fi
if [ "$(loginctl show-user "$USER" -p Linger --value 2>/dev/null || echo unknown)" != "yes" ]; then
  echo "    NOTE: 'linger' is not enabled for $USER, so the app may stop when you log out."
  echo "          Ask the instructor to run: loginctl enable-linger $USER"
fi

echo
echo "Done. Open https://raheezrazak.dhilber.in and create the admin account."
if ! sqlite3 "$DATA_DIR/$APP.db" "SELECT 1 FROM users LIMIT 1;" 2>/dev/null | grep -q 1; then
  CODE="$(grep '^SETUP_CODE=' "$ENV_FILE" | cut -d= -f2 || true)"
  if [ -n "$CODE" ]; then echo "The setup page asks for this one-time setup code: $CODE"; fi
fi
