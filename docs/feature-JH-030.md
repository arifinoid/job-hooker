# JH-030 – Smoke test browser automation

## Goal
Verify browser automation stack (Playwright or Puppeteer) works in both dev host and Docker environment before autofill work.

## Steps
1. Ensure Chromium/Playwright browsers installed.
2. Write smoke test script `scripts/smoke-test.ts` launching a simple page, filling an input, taking screenshot.
3. Add npm script `smoke` to run the test.
4. Run locally: `bun run smoke` → passes.
5. Add CI job in `.github/workflows/ci.yml` executing the smoke test in Docker image `mcr.microsoft.com/playwright`.
6. Record result in PR.

## Acceptance
- Smoke test passes locally and in CI Docker.
- Decision on which browser stack to use documented in `docs/04-roadmap.md`.
