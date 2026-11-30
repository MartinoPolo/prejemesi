# Project Instructions

- App is in production (prejemesi.cz) with real user data. Preserve data integrity: avoid destructive schema operations, and migrate existing rows rather than dropping or recreating tables. Code may still be freely refactored, but breaking schema/API changes need a migration plan.
- Run every implementation request, including inline bug reports and quick fixes, through `/mpx-execute` (inline mode when there is no Issue) in a separate worktree based on `origin/dev`. Create it with `orca worktree create --repo path:<repo-root> --name <task> --base-branch origin/dev` when the `orca` CLI is available, otherwise `git worktree add`. Auto-merge to `dev` is allowed.
- Before implementation, read `.mpx/CONTEXT.md` and all of `.mpx/DECISIONS.md`, including its design sections for styling/UI work.
- Keep decisions as confirmed `YYYY-MM-DD: sentence` bullets, categorized and date-sorted within each category; replace superseded rules, inline rationale only when useful, and record rejected alternatives only when explicitly rejected by the user.
- Always fix unrelated errors you encounter (merge artifacts, stale imports, broken references, prior bugs) — they accumulate if ignored. Commit fixes separately from main work. If a fix fails after two attempts, revert and continue with the main task. Always notify user — both for fixes made and problems left unresolved.
- Prefer targeted shell reads: `rg -l`, path-scoped `rg`, `git diff --stat`, and `git diff -- <files>`. Inspect a full log only when the tail does not identify the failure.
- Use sub-agents for broad or third-party exploration when explicitly requested or already required by these instructions. Ask them for concise findings and file paths, not full command output.

## Stack

- SvelteKit + Vite
- TypeScript (strict)
- Tailwind CSS
- Drizzle ORM (PostgreSQL, strict mode)
- Vitest + Playwright

## Nested Corner Geometry

For an equal inset inside a bordered rounded parent, use `inner radius = max(0, parent outer radius - border thickness - padding)` so the curves remain parallel; this is the W3C padding/content-edge derivation and is equivalent to Cloud Four’s `outerRadius - gap = innerRadius` rule ([W3C CSS Backgrounds §4.2](https://www.w3.org/TR/css-backgrounds-3/#corner-shaping), [Paul Hebert, Cloud Four](https://cloudfour.com/thinks/the-math-behind-nesting-rounded-corners/)). For unequal horizontal and vertical insets, calculate the two radii independently instead of forcing one radius. Treat shadow clearance separately from the geometric inset because a shadow does not change the element’s box. Keep the actionable hit target distinct from the visible nested surface so accessible target size does not distort the corner geometry.

## Cloned OSS Repositories

When debugging or analyzing issues related to third-party libraries, delegate exploration to a sub-agent pointing at the cloned source in `C:\_MP_github_cloned\` **Available**: svelte (+sveltekit), bits-ui, shadcn-svelte, storybook, fallow, lucide, tailwindcss

## Testing

- When writing tests, always derive expected behavior from requirements (GitHub issue descriptions and comments, `DECISIONS.md`, `CONTEXT.md`, or other docs) — never adapt tests to match the implementation. If a test reveals a bug, report it to the user or fix it immediately.
- Playwright specs belong to one of two tiers: lean CI (`tests/e2e`) or release (`tests/release`, including the interaction suite and its capability inventory). Choose the tier, tags and local runs per [docs/TESTING.md#test-tiers](docs/TESTING.md#test-tiers).

## Visual / Browser Testing

- Chrome DevTools MCP and Playwright MCP are unreliable in this project (they routinely fail to connect — the plugin pins a `chrome-devtools-mcp` version blocked by the global npm `before` time-pin, and Playwright MCP isn't registered here). Do NOT burn time trying to (re)connect them.
- **Default to raw Playwright** via the project's own installed `playwright` dependency — it has no MCP layer, so it works in every session:
    - Quick screenshot / crawl / click: `node scripts/shot.mjs <route> --base <origin> [--user martin|jana|petr|eva|tomas] [--mobile] [--dark] [--full] [--wait <sel>]`. Prints the PNG path; Read it back to view. Run from **PowerShell** (Git Bash mangles leading-slash args; from Bash prefix `MSYS_NO_PATHCONV=1`).
    - Repeatable verification: a `@playwright/test` spec in the right tier (`tests/e2e` or `tests/release`), reusing `tests/e2e/fixtures/{auth,wishlist}-helpers.ts`.
- Run focused local Playwright specs for affected browser behavior; pull-request CI runs no Playwright, and the full E2E suite runs only at the production deploy. Visible changes still require visual acceptance. Coordinate parallel sessions using `docs/TESTING.md#parallel-work-and-browser-ownership`.
- Prereqs: dev server (`pnpm run dev`) + seeded DB (`pnpm db:seed`). Authed routes are under the `(app)` group: `/my-lists`, `/followed`, `/moderated`, `/settings`, `/w/<id>`.
- Prefer explicit `waitForSelector` over `waitUntil: 'networkidle'` (networkidle hangs on SSE/long-poll surfaces).

## Commands

- On Windows, use `pnpm.cmd` for package commands. Corepack's pnpm store lives outside the workspace, so package commands may need sandbox escalation.
- `pnpm run dev` -- dev server
- `pnpm run check` -- typecheck
- `pnpm run check:all` -- full check suite (format + lint + typecheck + stylelint + fallow + migration safety + vykání)
- `pnpm run check:vykani` -- fails if Czech copy slips into tykání (informal address); see `scripts/check_vykani.mjs`
- `pnpm run test` -- all client, server, and Storybook unit tests
- `pnpm exec vitest run --project server` -- server unit tests only
- `pnpm run test:e2e` -- CI-tier E2E tests
- `pnpm run test:release` -- release-tier E2E tests (CI runs both tiers only in the full suite at production deploys)
- `pnpm run db:seed` -- populate DB with test data (idempotent, safe to re-run)
- `pnpm loadtest --profile smoke|sustained-10|burst-100|contention` -- load tests (fixtures: `pnpm loadtest:setup` / `pnpm loadtest:cleanup`; runbook: `docs/LOAD_TESTING.md`)

## Deployment

- Production deploys are automatic once green: the `dev` → `production` PR must pass the lean `checks / required` gate; the push to `production` runs the full suite (both Playwright tiers) for the exact SHA, applies pending migrations, requires EXACT, then runs `wrangler deploy`, with no manual approval. Schema changes follow expand → migrate → deploy → contract, enforced by `pnpm check:migrations`. Runbook: `docs/DEPLOYMENT.md`.
- Every `dev` push auto-deploys to https://staging.prejemesi.cz (production snapshot, migrations auto-applied, no email). Runbook: `docs/STAGING.md`.
- Record any manual release step or later contract step your change needs in `RELEASE_NEXT.md`; `/deploy-to-production` works through it.

## Git Workflow

- Branch model: feature PRs → `dev` (default branch); releases via PR `dev` → `production` (merge auto-deploys). `master` was deleted — do not recreate. `production` enforces the `checks` gate for admins too, and a red full suite blocks the deploy.
- For verified branch-delete-only pushes, use `git push --no-verify origin --delete ...` unless the user explicitly wants hooks run.

## Database

- Drizzle with `strict: true` -- always enabled to prevent data loss on renames.
- Use file-based migrations (`pnpm db:migrate` locally). The production deploy job applies pending migrations (`db:migrate:prod -- --yes`) and requires EXACT before deploying; DRIFT blocks migration and deployment. `pnpm db:verify:prod` remains a manual diagnostic. `drizzle-kit push` is never used in production.
- Schema in `src/lib/server/db/schema.ts`
- Seed script: `src/lib/server/db/seed.ts` — run `pnpm db:seed` to populate test data.

### Test Accounts (shared sign-in value: `SEED_PASSWORD` in seed_credentials.ts)

Two most-used personas below (recipient + gifter). For the full roster (jana/eva/tomas), fixture layout, and which UI states each exercises, read `src/lib/server/db/seed.ts` — seed IDs are prefixed `seed-`.

| Email          | Name         | Role                                                    |
| -------------- | ------------ | ------------------------------------------------------- |
| martin@test.cz | Martin Novák | Primary recipient — owns self-lists + for-someone lists |
| petr@test.cz   | Petr Svoboda | Active gifter — many reservations                       |
