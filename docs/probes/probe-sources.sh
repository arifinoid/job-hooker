#!/usr/bin/env bash
# Probe reproduksi: verifikasi mana sumber lowongan yang hidup dari workstation ini.
# Hasil dipakai di docs/00-brainstorm.md §6.
#
# Jalankan: bash docs/probes/probe-sources.sh
#
# Butuh: curl. Untuk sumber Cloudflare butuh curl-impersonate:
#   nix build --no-link --print-out-paths nixpkgs#curl-impersonate
# lalu set IMPERSONATE_BIN ke direktori bin-nya.
set -uo pipefail

IMP="${IMPERSONATE_BIN:-$(nix build --no-link --print-out-paths 'nixpkgs#curl-impersonate' 2>/dev/null)/bin}"
CURL_PLAIN="curl -sS -m 20 -A Mozilla/5.0"
# chrome124: fingerprint modern. chrome116 dan versi lama DIBLOKIR Cloudflare (lihat §6.2).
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

echo "=== Tier 1: ATS board APIs (tanpa anti-bot) ==="
probe "greenhouse/figma"    "https://boards-api.greenhouse.io/v1/boards/figma/jobs?content=true"
probe "ashby/ramp"          "https://api.ashbyhq.com/posting-api/job-board/ramp"
probe "lever/outreach"      "https://api.lever.co/v0/postings/outreach?mode=json"
probe "smartrecruiters/Bosch" "https://api.smartrecruiters.com/v1/companies/BoschGroup/postings"

echo
echo "=== Tier 1: aggregator publik & RSS ==="
probe "remotive"  "https://remotive.com/api/remote-jobs?limit=5"
probe "remoteok"  "https://remoteok.com/api"
probe "arbeitnow" "https://www.arbeitnow.com/api/job-board-api"
probe "himalayas" "https://himalayas.app/jobs/api?limit=5"
probe "jobicy"    "https://jobicy.com/api/v2/remote-jobs?count=5"
probe "hn-whoishiring" "https://hn.algolia.com/api/v1/search_by_date?query=%22Ask%20HN%3A%20Who%20is%20hiring%22&tags=story&hitsPerPage=1"

echo
echo "=== Tier 2: butuh TLS impersonation (Cloudflare) ==="
probe "bayt (plain curl -> expect FAIL)" "https://www.bayt.com/en/uae/jobs/?text=software+engineer"
probe "bayt (chrome124 -> expect OK)"    "https://www.bayt.com/en/uae/jobs/?text=software+engineer" "$CURL_IMP"
probe "indeed (chrome124)"               "https://www.indeed.com/jobs?q=software+engineer" "$CURL_IMP"
probe "naukrigulf (chrome124, JS shell)" "https://www.naukrigulf.com/jobs-in-uae" "$CURL_IMP"
probe "linkedin guest (plain)"           "https://www.linkedin.com/jobs-guest/jobs/api/seeMoreJobPostings/search?keywords=software%20engineer&start=0"

echo
echo "=== Tier 3: butuh key / proxy berbayar ==="
probe "adzuna (needs key)" "https://api.adzuna.com/v1/api/jobs/gb/search/1?results_per_page=2"
probe "glassdoor (chrome124)" "https://www.glassdoor.com/Job/software-engineer-jobs-SRCH_KO0,17.htm" "$CURL_IMP"

echo
echo "TLS fingerprint check (bayt) — bukti §6.2:"
for f in curl_chrome116 curl_chrome119 curl_chrome124 curl_ff117; do
  [ -x "$IMP/$f" ] || continue
  code=$("$IMP/$f" -s -o /dev/null -w '%{http_code}' -m 20 "https://www.bayt.com/en/uae/jobs/" 2>/dev/null)
  note "  $f" "HTTP ${code:-000}"
done

echo
echo "TOTAL: $pass ok, $fail gagal"
