#!/usr/bin/env bash
# One-time server setup for Ubuntu 22.04 / 24.04.
# Usage (as a sudo-capable user, from inside the cloned repo):
#   bash deploy/install.sh tuition.example.com
set -euo pipefail
DOMAIN="${1:-}"
APP_DIR="$(cd "$(dirname "$0")/.." && pwd)"

echo "==> Installing Node.js 22, nginx, sqlite3"
if ! command -v node >/dev/null || [ "$(node -p 'process.versions.node.split(".")[0]')" -lt 22 ]; then
  curl -fsSL https://deb.nodesource.com/setup_22.x | sudo -E bash -
  sudo apt-get install -y nodejs
fi
sudo apt-get install -y nginx sqlite3

echo "==> Installing app dependencies"
cd "$APP_DIR"
npm ci --omit=dev 2>/dev/null || npm install --omit=dev
mkdir -p data backups

echo "==> Starting with PM2"
sudo npm install -g pm2
pm2 start deploy/ecosystem.config.js
pm2 save
sudo env PATH="$PATH" pm2 startup systemd -u "$USER" --hp "$HOME" | tail -1 | bash || true

echo "==> Nightly backup at 02:15"
chmod +x scripts/backup.sh
( crontab -l 2>/dev/null | grep -v 'scripts/backup.sh'; echo "15 2 * * * $APP_DIR/scripts/backup.sh >> $APP_DIR/backups/backup.log 2>&1" ) | crontab -

if [ -n "$DOMAIN" ]; then
  echo "==> nginx for $DOMAIN"
  sed "s/tuition.example.com/$DOMAIN/" deploy/nginx.conf | sudo tee /etc/nginx/sites-available/tuition >/dev/null
  sudo ln -sf /etc/nginx/sites-available/tuition /etc/nginx/sites-enabled/tuition
  sudo nginx -t && sudo systemctl reload nginx
  echo "==> HTTPS certificate"
  sudo apt-get install -y certbot python3-certbot-nginx
  sudo certbot --nginx -d "$DOMAIN" --redirect --agree-tos --register-unsafely-without-email || \
    echo "certbot failed — check that $DOMAIN points to this server, then run: sudo certbot --nginx -d $DOMAIN"
fi

echo
echo "Done. Open https://${DOMAIN:-<your-server-ip>} and create the admin account."
