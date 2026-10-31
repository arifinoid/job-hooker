# Production image for a single VPS — no Chromium.
#
# docker/Dockerfile (the local one) is based on the Playwright image so
# autofill and Chromium PDF rendering work. That base is ~2 GB and keeps a
# browser resident, which a 2 GB VPS cannot afford. This image is the same app
# on plain Debian:
#
#   - PDF rendering falls back to pdf-lib automatically (renderer-pdf.ts);
#   - autofill /apply/prepare reports "unavailable" instead of launching a
#     browser, so the user opens the form by hand;
#   - curl-impersonate stays, because the Tier-2 connectors (Bayt, Indeed)
#     need it and it is a small native binary.
#
# IMPORTANT: the bundled curl-impersonate is x86_64. On an ARM host (e.g. the
# Oracle free ARM tier) Bayt/Indeed will fail; use an x86_64 VPS.
FROM oven/bun:1.4.2

# curl-impersonate v0.6.1 (chrome116, ff117, safari15_5) from the repo asset.
COPY docker/assets/curl-impersonate-v0.6.1-x86_64-linux-gnu.tar.gz /tmp/curl-impersonate.tar.gz
RUN set -eux; \
    apt-get update; \
    apt-get install -y --no-install-recommends ca-certificates; \
    rm -rf /var/lib/apt/lists/*; \
    mkdir -p /opt/curl-impersonate/bin; \
    tar -xzf /tmp/curl-impersonate.tar.gz -C /opt/curl-impersonate/bin; \
    for p in chrome116 ff117 safari15_5; do \
      test -x "/opt/curl-impersonate/bin/curl_${p}" || (echo "Missing profile: ${p}"; exit 1); \
    done; \
    rm /tmp/curl-impersonate.tar.gz

WORKDIR /app

# Manifests first, so a source edit does not re-run the install.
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

# This image has no browser on purpose; never download one at install time.
ENV PLAYWRIGHT_SKIP_BROWSER_DOWNLOAD=1
RUN bun install --frozen-lockfile

COPY . .

ENV NODE_ENV=production
ENV CURL_IMPERSONATE_DIR=/opt/curl-impersonate/bin
ENV PORT=3000
EXPOSE 3000

CMD ["bun", "run", "apps/api/src/index.ts"]
