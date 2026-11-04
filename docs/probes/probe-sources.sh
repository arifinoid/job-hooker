#!/usr/bin/env bash
# Reproducible probe: verify which job sources are alive from this workstation.
# Results are used in docs/00-brainstorm.md §6.
#
# Run: bash docs/probes/probe-sources.sh
#
# Requires: curl. Cloudflare-protected sources need curl-impersonate:
#   nix build --no-link --print-out-paths nixpkgs#curl-impersonate
# then set IMPERSONATE_BIN to its bin directory.
set -uo pipefail

IMP="${IMPERSONATE_BIN:-$(nix build --no-link --print-out-paths 'nixpkgs#curl-impersonate' 2>/dev/null)/bin}"
CURL_PLAIN="curl -sS -m 20 -A Mozilla/5.0"
# chrome124: modern fingerprint. chrome116 and older versions are BLOCKED by Cloudflare (see §6.2).
CURL_IMP="$IMP/curl_chrome124"

pass=0; fail=0; note() { printf '%-44s %s\n' "$1" "$2"; }

probe() { # name url [curl-cmd]
  local name="$1" url="$2" cmd="${3:-$CURL_PLAIN}"
  local out; out=$($cmd -o /tmp/probe.$$ -w '%{http_code} %{size_download}' "$url" 2>/dev/null) || true
  local code="${out%% *}" size="${out##* }"
  if [ "$code" = "200" ] && [ "${size:-0}" -gt 200 ]; then
    pass=$((pass+1)); note "$name" "OK    HTTP $code  ${size}B"
  else
    fail=$((fail+1)); note "$name" "FAIL  HTTP ${code:-000}"
  fi
  rm -f /tmp/probe.$$
}

echo "=== Tier 1: ATS board APIs (no anti-bot) ==="
probe "greenhouse/figma"    "https://boards-api.greenhouse.io/v1/boards/figma/jobs?content=true"
probe "ashby/ramp"          "https://api.ashbyhq.com/posting-api/job-board/ramp"
probe "lever/outreach"      "https://api.lever.co/v0/postings/outreach?mode=json"
probe "smartrecruiters/Bosch" "https://api.smartrecruiters.com/v1/companies/BoschGroup/postings"

echo
echo "=== Tier 1: public aggregators & RSS ==="
probe "remotive"  "https://remotive.com/api/remote-jobs?limit=5"
probe "remoteok"  "https://remoteok.com/api"
probe "arbeitnow" "https://www.arbeitnow.com/api/job-board-api"
probe "himalayas" "https://himalayas.app/jobs/api?limit=5"
probe "jobicy"    "https://jobicy.com/api/v2/remote-jobs?count=5"
probe "hn-whoishiring" "https://hn.algolia.com/api/v1/search_by_date?query=%22Ask%20HN%3A%20Who%20is%20hiring%22&tags=story&hitsPerPage=1"

echo
echo "=== Tier 1: JobStreet (SEEK JSON API, plain HTTP) ==="
# The HTML pages are Cloudflare-gated, but the search API behind them is not.
probe "jobstreet id (api, plain)" "https://id.jobstreet.com/api/jobsearch/v5/search?siteKey=ID-Main&sourcesystem=houston&keywords=software%20engineer&page=1&pageSize=5"
probe "jobstreet my (api, plain)" "https://my.jobstreet.com/api/jobsearch/v5/search?siteKey=MY-Main&sourcesystem=houston&keywords=engineer&page=1&pageSize=5"
probe "jobstreet sg (api, plain)" "https://sg.jobstreet.com/api/jobsearch/v5/search?siteKey=SG-Main&sourcesystem=houston&keywords=engineer&page=1&pageSize=5"
probe "jobstreet ph (api, plain)" "https://ph.jobstreet.com/api/jobsearch/v5/search?siteKey=PH-Main&sourcesystem=houston&keywords=engineer&page=1&pageSize=5"

echo
echo "=== Tier 1: jobs.ch (JSON-LD ItemList in the listing HTML, plain HTTP) ==="
# robots.txt disallows /api/, so the listing page is the supported route.
probe "jobs.ch listing (plain)" "https://www.jobs.ch/en/vacancies/?term=software%20engineer"
jobs_ch_ld=$(curl -sS -m 20 -A Mozilla/5.0 "https://www.jobs.ch/en/vacancies/?term=engineer" | grep -c 'application/ld+json' || true)
note "jobs.ch JSON-LD blocks" "found ${jobs_ch_ld:-0}"

echo
echo "=== Tier 2: requires TLS impersonation (Cloudflare) ==="
probe "bayt (plain curl -> expect FAIL)" "https://www.bayt.com/en/uae/jobs/?text=software+engineer"
probe "bayt (chrome124 -> expect OK)"    "https://www.bayt.com/en/uae/jobs/?text=software+engineer" "$CURL_IMP"
probe "indeed (chrome124)"               "https://www.indeed.com/jobs?q=software+engineer" "$CURL_IMP"
probe "naukrigulf (chrome124, JS shell)" "https://www.naukrigulf.com/jobs-in-uae" "$CURL_IMP"
# expatriates.com: Cloudflare challenge on plain HTTP; the listing only carries
# JSON-LD JobPosting entries with name+url, so the connector was parked (JH-091).
probe "expatriates (plain -> expect FAIL)" "https://www.expatriates.com/classifieds/dubai/jobs/"
probe "expatriates (chrome124 -> expect OK)" "https://www.expatriates.com/classifieds/dubai/jobs/" "$CURL_IMP"
probe "linkedin guest (plain)"           "https://www.linkedin.com/jobs-guest/jobs/api/seeMoreJobPostings/search?keywords=software%20engineer&start=0"

echo
echo "=== Tier 3: requires a key / paid proxy ==="
probe "adzuna (needs key)" "https://api.adzuna.com/v1/api/jobs/gb/search/1?results_per_page=2"
probe "glassdoor (chrome124)" "https://www.glassdoor.com/Job/software-engineer-jobs-SRCH_KO0,17.htm" "$CURL_IMP"
# jobscout24.ch: Azure Front Door WAF answers 403 to every TLS fingerprint we
# can produce, so it is not a connector candidate (JH-092).
probe "jobscout24 (chrome124 -> expect FAIL)" "https://www.jobscout24.ch/en/jobs/?term=engineer" "$CURL_IMP"

echo
echo "TLS fingerprint check (bayt) — evidence for §6.2:"
for f in curl_chrome116 curl_chrome119 curl_chrome124 curl_ff117; do
  [ -x "$IMP/$f" ] || continue
  code=$("$IMP/$f" -s -o /dev/null -w '%{http_code}' -m 20 "https://www.bayt.com/en/uae/jobs/" 2>/dev/null)
  note "  $f" "HTTP ${code:-000}"
done

echo
echo "TOTAL: $pass ok, $fail failed"
