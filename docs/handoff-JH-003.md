## Task: Implement BullMQ queue helper and API enqueue

**Goal**: Add queue helper, make POST /api/ingest and /api/tailor enqueue jobs when QUEUE_ENABLED=1, fallback sync otherwise.
**Role Tujuan**: backend-dev

**Input Files**:
- `apps/worker/src/index.ts`
- `apps/api/src/routes/ingest.ts`
- `apps/api/src/routes/tailor.ts`
- `.env.example`

**Acceptance Criteria** (Given/When/Then):
- Given QUEUE_ENABLED=1 and Redis running,
- When POST /api/ingest is called,
- Then response includes jobId and worker processes the job.
- Given QUEUE_ENABLED=0 or Redis down,
- When POST /api/ingest is called,
- Then request processes synchronously and returns success.
- Given repeatable healthcheck cron defined,
- When workers start, healthcheck job runs every 15 minutes.
- Given graceful shutdown signal,
- Then worker and queue close cleanly.

**Dependencies**: JH-002 must be completed (typecheck fix) before implementation.

**Output Expected**:
- New files `apps/worker/src/queues.ts` and updates to route handlers.
- Updated `.env.example` with QUEUE_ENABLED, INGEST_CRON, HEALTHCHECK_CRON.
- Branch `feat/JH-003-queue` with commits.
- PR opened targeting `main` titled `Add BullMQ queue helper and enqueue (JH-003)`.
- CI passes typecheck and tests.
