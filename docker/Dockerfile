# Base image with Playwright + Chromium + system deps (solves Chromium blocker §9-1)
FROM mcr.microsoft.com/playwright:v1.64.1-jammy

# Install curl-impersonate (for Tier-2 sources: Bayt, Indeed)
# Copy pre-downloaded asset to avoid GitHub release download issues in build
COPY docker/assets/curl-impersonate-v0.6.1-x86_64-linux-gnu.tar.gz /tmp/curl-impersonate.tar.gz
RUN set -eux; \
    mkdir -p /opt/curl-impersonate/bin; \
    tar -xzf /tmp/curl-impersonate.tar.gz -C /opt/curl-impersonate/bin; \
    # Verify required profiles exist (v0.6.1 has chrome116, ff117, safari15_5)
    for p in chrome116 ff117 safari15_5; do \
        test -x "/opt/curl-impersonate/bin/curl_${p}" || (echo "Missing profile: $p"; exit 1); \
    done; \
    rm /tmp/curl-impersonate.tar.gz

# Install Bun (need unzip first)
RUN apt-get update && apt-get install -y unzip && rm -rf /var/lib/apt/lists/*
RUN curl -fsSL https://bun.sh/install | bash
ENV PATH="/root/.bun/bin:${PATH}"

WORKDIR /app

# Copy package files first for better layer caching.
# Keep the workspace directory structure intact so Bun can link local packages.
COPY package.json bun.lock ./
COPY packages/apply/package.json ./packages/apply/
COPY packages/autofill/package.json ./packages/autofill/
COPY packages/browser/package.json ./packages/browser/
COPY packages/connectors/package.json ./packages/connectors/
COPY packages/core/package.json ./packages/core/
COPY packages/cv/package.json ./packages/cv/
COPY packages/db/package.json ./packages/db/
COPY packages/fetcher/package.json ./packages/fetcher/
COPY packages/llm/package.json ./packages/llm/
COPY packages/matching/package.json ./packages/matching/
COPY packages/monitoring/package.json ./packages/monitoring/
COPY packages/pii/package.json ./packages/pii/
COPY packages/pipeline/package.json ./packages/pipeline/
COPY packages/queue/package.json ./packages/queue/
COPY packages/renderer/package.json ./packages/renderer/
COPY packages/tailor/package.json ./packages/tailor/
COPY packages/tracking/package.json ./packages/tracking/
COPY apps/api/package.json ./apps/api/
COPY apps/cli/package.json ./apps/cli/
COPY apps/web/package.json ./apps/web/
COPY apps/worker/package.json ./apps/worker/

# The Playwright image already ships Chromium; never download a second copy.
# PLAYWRIGHT_BROWSERS_PATH is already set to /ms-playwright by the base image.
ENV PLAYWRIGHT_SKIP_BROWSER_DOWNLOAD=1

# Install dependencies (frozen lockfile for reproducibility)
RUN bun install --frozen-lockfile

# Copy source code
COPY . .

# Run migrations at container start (not build time - needs DB)
# The actual start command will be in docker-compose.yml

# Default command (overridden in docker-compose)
CMD ["bun", "run", "apps/cli/src/index.ts"]