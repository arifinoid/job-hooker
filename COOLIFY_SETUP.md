# Coolify Setup for Job Hooker

## Quick Start (on your VPS)

```bash
# 1. Clone repo
git clone https://github.com/arifinoid/job-hooker.git
cd job-hooker

# 2. Edit domain/email in script
nano scripts/install-coolify.sh
# Change COOLIFY_DOMAIN and COOLIFY_EMAIL

# 3. Run as root
sudo bash scripts/install-coolify.sh
```

## What the Script Does

1. **System prep** - Docker, Docker Compose v2, firewall (Cloudflare-only HTTP/HTTPS)
2. **Swap** - Adds 2GB swap if RAM < 4GB
3. **Installs Coolify** - Latest stable via official installer
4. **Health check** - Waits for API to be ready
5. **Outputs next steps** - Dashboard URL, API token generation

## After Install

1. Open `https://coolify.yourdomain.com` (your domain)
2. Complete setup wizard → admin user, domain, email
3. **Settings → Configuration → Advanced → Enable API Access**
4. **Settings → API Tokens → New Token** → enable "Deploy" permission → copy token
5. **Applications → job-hooker → Configuration → Webhooks → Copy "Deploy Webhook (auth required)"**
6. Add to GitHub repo secrets (Settings → Secrets → Actions):

| Secret | Value |
|--------|-------|
| `COOLIFY_API_TOKEN` | From step 4 |
| `COOLIFY_WEBHOOK` | From step 5 (Deploy Webhook) |
| `COOLIFY_PREVIEW_WEBHOOK` | Same or separate preview webhook |
| `COOLIFY_URL` | `https://coolify.yourdomain.com` |
| `REGISTRY_URL` | Your Docker registry (ghcr.io, docker.io, etc.) |
| `REGISTRY_USERNAME` | Registry username |
| `REGISTRY_PASSWORD` | Registry password/token |

## Deploy Job Hooker in Coolify

1. **Applications → New → Docker Compose**
2. **Repository** → `https://github.com/arifinoid/job-hooker`
3. **Branch** → `main` (or `feat/web-ui` for preview)
4. **Build Pack** → `Docker Compose`
5. **Compose File** → `docker-compose.yml`
6. **Environment Variables**:
   ```
   POSTGRES_PASSWORD=your_secure_password
   CURL_IMPERSONATE_DIR=/opt/curl-impersonate/bin
   GREENHOUSE_TOKENS=figma,stripe
   ASHBY_ORGS=ramp
   LEVER_SLUGS=outreach,matchgroup
   SMARTRECRUITERS_IDS=BoschGroup
   BAYT_COUNTRIES=uae
   LLM_PROVIDER=openrouter
   LLM_API_KEY=your_key
   OLLAMA_HOST=http://ollama:11434
   ```
7. **Ports** → auto-detected from compose (5173, 3000, 8080, 5433, 6379)
8. **Health Checks** → already in compose
9. **Enable** → "Preview Deployments" for PRs

## GitHub Actions Auto-Deploy

Already configured in `.github/workflows/coolify-deploy.yml`:

| Trigger | Action |
|---------|--------|
| Push to `main` / `feat/*` | Build images → push to registry → trigger Coolify deploy via webhook |
| Pull Request | Build images → push with PR tag → trigger Coolify preview deploy |

## Coolify Dashboard Tips

- **Applications → job-hooker → Logs** - real-time build/deploy logs
- **Applications → job-hooker → Metrics** - CPU, RAM, disk, network
- **Applications → job-hooker → Backups** - schedule DB backups (daily)
- **Applications → job-hooker → Environment** - edit vars without rebuild
- **Servers → your-vps → SSH Keys** - add GitHub Actions key for registry push

## Troubleshooting

| Issue | Fix |
|-------|-----|
| Build fails on curl-impersonate | Ensure `docker/assets/curl-impersonate-v0.6.1-x86_64-linux-gnu.tar.gz` exists |
| Playwright/Chromium crashes | Increase VPS RAM or add swap (script handles <4GB) |
| Certificates not issuing | Check Cloudflare DNS proxy (orange cloud) + Coolify domain config |
| Preview deployments not working | Enable "Preview Deployments" in Coolify app settings |
| Webhook 404 / curl malformed | Verify `COOLIFY_WEBHOOK` secret is set correctly in GitHub |
| Registry push denied | Check `REGISTRY_URL`, `REGISTRY_USERNAME`, `REGISTRY_PASSWORD` secrets |