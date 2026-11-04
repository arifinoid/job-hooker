-- 0015_smartrecruiters_urls.sql — job_source URLs that point at the API.
--
-- The connector preferred `ref` from the list payload, which is the API resource
-- (api.smartrecruiters.com/v1/companies/<company>/postings/<id>), not a page a
-- person can open. Those rows open as JSON: the Apply button has nothing to show
-- and the autofill refuses the host. The connector builds the public URL now
-- (jobs.smartrecruiters.com/<company>/<id>); this rewrites the rows that were
-- fetched before the fix.
--
-- Idempotent: after the first run no row matches the pattern anymore.

UPDATE job_source
SET url = regexp_replace(
  url,
  '^https://api\.smartrecruiters\.com/v1/companies/([^/]+)/postings/([^/?#]+)$',
  'https://jobs.smartrecruiters.com/\1/\2'
)
WHERE source = 'smartrecruiters'
  AND url ~ '^https://api\.smartrecruiters\.com/v1/companies/[^/]+/postings/[^/?#]+$';
