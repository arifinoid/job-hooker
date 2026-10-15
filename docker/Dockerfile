# Base image with Playwright + Chromium + system deps (solves Chromium blocker §9-1)
FROM mcr.microsoft.com/playwright:v1.48-jammy

# Install curl-impersonate (for Tier-2 sources: Bayt, Indeed)
# Download and verify at build time (fail fast if missing)
ARG CURL_IMPERSONATE_VERSION=0.8.1
RUN set -eux; \
    ARCH="$(dpkg --print-architecture)"; \
    if [ "$ARCH" = "amd64" ]; then CURL_ARCH="linux_amd64"; \
    elif [ "$ARCH" = "arm64" ]; then CURL_ARCH="linux_arm64"; \
    else echo "Unsupported arch: $ARCH"; exit 1; fi; \
    curl -fsSL "https://github.com/lwthiker/curl-impersonate/releases/download/v${CURL_IMPERSONATE_VERSION}/curl-impersonate-${CURL_IMPERSONATE_VERSION}-${CURL_ARCH}.tar.gz" \
    -o /tmp/curl-impersonate.tar.gz; \
    mkdir -p /opt/curl-impersonate/bin; \
    tar -xzf /tmp/curl-impersonate.tar.gz -C /opt/curl-impersonate/bin; \
    # Verify all required profiles exist
    for p in chrome119 chrome120 chrome123 chrome124 ff117 safari17_0; do \
        test -x "/opt/curl-impersonate/bin/curl_${p}" || (echo "Missing profile: $p"; exit 1); \
    done; \
    rm /tmp/curl-impersonate.tar.gz

ENV CURL_IMPERSONATE_DIR=/opt/curl-impersonate/bin

# Install Bun
RUN curl -fsSL https://bun.sh/install | bash
ENV PATH="/root/.bun/bin:${PATH}"

WORKDIR /app

# Copy package files first for better layer caching
COPY package.json bun.lock ./
COPY packages/*/package.json ./packages/
COPY apps/*/package.json ./apps/

# Install dependencies (frozen lockfile for reproducibility)
RUN bun install --frozen-lockfile

# Copy source code
COPY . .

# Run migrations at container start (not build time - needs DB)
# The actual start command will be in docker-compose.yml

# Default command (overridden in docker-compose)
CMD ["bun", "run", "apps/cli/src/index.ts"]