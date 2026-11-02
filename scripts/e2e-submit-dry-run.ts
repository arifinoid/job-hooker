/**
 * One-off end-to-end dry run against a live greenhouse posting (JH-086).
 *
 * Fills the real form, takes the review screenshot, and never clicks submit.
 * Run it inside the Playwright image, where Chromium can start:
 *
 *   docker compose run --rm --no-deps -v "$PWD:/app" api \
 *     bun run scripts/e2e-submit-dry-run.ts <jobId>
 */
import { connectDb, ensureDefaultUser } from "@jh/db";
import { submitApplication } from "@jh/apply";

const jobId = process.argv[2];
if (!jobId) {
  console.error("Usage: bun run scripts/e2e-submit-dry-run.ts <jobId>");
  process.exit(1);
}

const sql = await connectDb();
try {
  const userId = await ensureDefaultUser(sql);
  const result = await submitApplication(sql, {
    userId,
    jobId,
    confirm: false,
    dryRun: true,
    outputDir: "./var/artifacts",
  });

  console.log(
    JSON.stringify(
      {
        status: result.status,
        formUrl: result.formUrl,
        submitted: result.submitted,
        filled: result.filled,
        uploaded: result.uploaded,
        requiredMissing: result.requiredMissing,
        blockers: result.blockers,
        reason: result.reason,
        screenshot: result.applicationId
          ? "./var/artifacts/autofill/" + result.applicationId + ".png"
          : null,
      },
      null,
      2,
    ),
  );
} finally {
  await sql.end({ timeout: 5 });
}
