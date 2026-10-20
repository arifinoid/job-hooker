# Feature JH-030 – Smoke test browser

Create a script `scripts/smoke-test-browser.sh` that runs a minimal Playwright test against the local web UI. Compare loading times between Playwright and Puppeteer, output CSV `smoke-report.csv`. Add CI step in `.github/workflows/ci.yml` to run this script.
