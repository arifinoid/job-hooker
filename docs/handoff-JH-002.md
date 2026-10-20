## Task: Fix real typecheck for backend

**Goal**: Ensure `bun run typecheck` runs real TypeScript checks and fails on errors.
**Role Tujuan**: backend-dev

**Input Files**:
- `package.json` – root script definition.
- `tsconfig.base.json` – workspace aliases.
- `apps/api/package.json` – API dependencies.
- `apps/worker/package.json` – Worker dependencies.
- `bun.lock` – lockfile.

**Acceptance Criteria** (Given/When/Then):
- Given current script uses `tsc -b --dry` which always succeeds,
- When we replace it with `tsc --noEmit -p tsconfig.json`,
- Then `bun run typecheck` runs real checks and exits non‑zero on type errors.
- Given missing workspace aliases for `@jh/*`,
- When we add them to `tsconfig.base.json` and declare the corresponding dependencies in each package,
- Then all imports resolve and `bun run typecheck` passes.
- Given CI runs the same command,
- When CI is executed, it reports real typecheck results.

**Dependencies**:
- None (all code present).

**Output Expected**:
- File changes committed to a branch `feat/JH-002-typecheck-fix`.
- PR opened targeting `main` with title `Fix typecheck script and workspace aliases (JH-002)`.
- CI passes with real typecheck.
