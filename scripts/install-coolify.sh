#!/usr/bin/env bash
# Coolify Install Script for Job Hooker VPS
# Run as root or with sudo on fresh Ubuntu 22.04/24.04

set -euo pipefail

COOLIFY_VERSION="${COOLIFY_VERSION:-latest}"  # or pin: v4.0.0-beta.387
DOMAIN="${COOLIFY_DOMAIN:-coolify.yourdomain.com}"  # CHANGE THIS
EMAIL="${COOLIFY_EMAIL:-admin@yourdomain.com}"      # CHANGE THIS

echo "=== Coolify Install for Job Hooker ==="
echo "Domain: $DOMAIN"
echo "Email:  $EMAIL"
echo ""

# 1. System prep
apt-get update && apt-get install -y \
    curl wget git gnupg2 software-properties-common \
    ufw fail2ban htop ncdu jq

# 2. Docker (if not installed)
if ! command -v docker &>/dev/null; then
    echo "Installing Docker..."
    curl -fsSL https://get.docker.com | sh
    usermod -aG docker $SUDO_USER
fi

# Docker Compose v2 (plugin)
if ! docker compose version &>/dev/null; then
    echo "Installing Docker Compose plugin..."
    mkdir -p /usr/local/lib/docker/cli-plugins
    curl -SL https://github.com/docker/compose/releases/download/v2.27.0/docker-compose-linux-x86_64 \
        -o /usr/local/lib/docker/cli-plugins/docker-compose
    chmod +x /usr/local/lib/docker/cli-plugins/docker-compose
fi

# 3. Firewall - restrict to Cloudflare + SSH
ufw default deny incoming
ufw default allow outgoing
ufw allow 22/tcp comment 'SSH'

# Allow Cloudflare IPs for HTTP/HTTPS (Coolify will manage certs)
for ip in $(curl -s https://www.cloudflare.com/ips-v4); do
    ufw allow from "$ip" to any port 80 comment "Cloudflare HTTP"
    ufw allow from "$ip" to any port 443 comment "Cloudflare HTTPS"
done
for ip in $(curl -s https://www.cloudflare.com/ips-v6); do
    ufw allow from "$ip" to any port 80 comment "Cloudflare HTTP"
    ufw allow from "$ip" to any port 443 comment "Cloudflare HTTPS"
done

ufw --force enable

# 4. Swap (2GB if RAM < 4GB)
RAM_GB=$(free -g | awk '/^Mem:/{print $2}')
if [ "$RAM_GB" -lt 4 ]; then
    echo "Adding 2GB swap..."
    fallocate -l 2G /swapfile
    chmod 600 /swapfile
    mkswap /swapfile
    swapon /swapfile
    echo '/swapfile none swap sw 0 0' >> /etc/fstab
fi

# 5. Install Coolify
echo "Installing Coolify..."
curl -fsSL https://cdn.coollabs.io/coolify/install.sh | bash -s -- --version "$COOLIFY_VERSION"

# 6. Wait for Coolify to be ready
echo "Waiting for Coolify API..."
for i in {1..30}; do
    if curl -sf http://localhost:8000/api/v1/health >/dev/null 2>&1; then
        echo "Coolify is up!"
        break
    fi
    sleep 2
done

# 7. Post-install: generate API token for CI/CD
echo ""
echo "=== Coolify Install Complete ==="
echo "Dashboard: https://$DOMAIN"
echo ""
echo "Next steps:"
echo "1. Open https://$DOMAIN in browser"
echo "2. Complete setup wizard (admin user, domain, email)"
echo "3. Settings → Configuration → Advanced → Enable API Access"
echo "4. Settings → API Tokens → New Token → enable Deploy permission"
echo "5. Applications → job-hooker → Configuration → Webhooks → Copy Deploy Webhook"
echo "6. Add tokens to GitHub Actions secrets:"
echo "   COOLIFY_API_TOKEN, COOLIFY_WEBHOOK, COOLIFY_PREVIEW_WEBHOOK, COOLIFY_URL"
echo ""
echo "For Job Hooker deployment:"
echo "  - Create new 'Docker Compose' application in Coolify"
echo "  - Point to your repo (main branch)"
echo "  - Set build pack: Docker Compose"
echo "  - Environment vars: POSTGRES_PASSWORD, CURL_IMPERSONATE_DIR, etc."
echo "  - Enable 'Preview Deployments' for PRs"