# Testing

## Local test environments

Before database-backed verification, check `docker info`. If Docker Desktop is installed but not running, agents may start it (`docker desktop start`, or PowerShell `Start-Process` using its resolved installed path) without asking. Bound startup/readiness checks to five minutes. Once Docker is ready and shared verification resources are available, run `pnpm.cmd run db:start` and confirm Compose reports `db` healthy; verify the app's local database connection before testing. Recover startup failures rather than stopping at connection refused. Never reset volumes, restart another run's database, or change production configuration; leave shared Docker/database services running.

`pnpm run test` runs all client, server, and Storybook Vitest project groups serially because concurrent projects race on shared SvelteKit generated state. Tests within each project remain parallel.

To run only the server project, use `pnpm exec vitest run --project server`.

For browser verification without automatic failure screenshots, set `VITEST_SCREENSHOT_FAILURES=false`. This opt-out is applied inside both browser project configurations; a top-level CLI flag alone may be overridden by their project settings. Run browser projects serially in the same checkout to avoid races in generated SvelteKit state. Wishlist E2E attachment helpers accept `E2E_SCREENSHOT_ATTACHMENTS=false` for numeric-only verification; behavioral assertions still run.

`pnpm run test:e2e` and `pnpm run test:release` ([test tiers](#test-tiers)) start their own localhost-only development server with a non-production signing secret. R2 variables are intentionally absent, so uploads use the local in-memory fallback. They use `PLAYWRIGHT_BASE_URL=http://localhost:8300` by default. Every automation server uses that exact port with Vite strict-port mode, preventing a test from attaching to a different process.

When the default port is occupied, choose an explicit free origin rather than reusing that server:

```bash
PLAYWRIGHT_BASE_URL=http://localhost:8301 pnpm run test:e2e
```

## Test tiers

Playwright specs belong to exactly one tier; both share `tests/e2e/fixtures/` and the `setup` warmup project.

- **CI tier** (`tests/e2e`, `pnpm test:e2e`, CI in the full suite: every production deploy and manual `full-checks.yml` runs): critical flows — auth, wishlist/gift create-edit-delete, reservations including anonymous, recipient surprise protection and other privacy/permission rules, sharing, agent access/OAuth security, data-integrity failure paths — plus regression tests for real bugs whose failure would break those.
- **Release tier** (`tests/release`, `pnpm test:release`, CI in the full suite beside the CI tier, gating the production deploy): interaction, keyboard, scrolling, layout, motion and visual-geometry behavior, and secondary flows. Specs needing mobile or touch create their own contexts.
- **Interaction suite** (`tests/release/interaction/`): driven by the capability inventory `tests/release/interaction/inventory.ts`. Each surface declares only the interactions it really supports; never test an interaction a surface does not offer. The riskiest surface gets the full matrix, other surfaces pairwise sampling. Test titles carry one category tag (`@gesture`, `@keyboard`, `@scroll`, `@layout`, `@motion`) and one surface tag (e.g. `@gift-card`, `@carousel`). Touch goes through real CDP input (`support/touch.ts`, which documents where emulation differs from phones), every case ends with `expectPageSettled` (`support/settled.ts`), a spec that needs its own account creates it once per run through `oncePerRun` (`support/run-fixture.ts`) because Playwright restarts a worker after any failure, and `describeSurfaceCases` (`support/cases.ts`) fails collection when the inventory and a spec's implementations drift apart. A known product bug names the one assertion it breaks: affected cases skip only that assertion, and a dedicated `[known bug: …]` case expects exactly that assertion to fail, turning red on any other failure and once the bug is fixed.

Every new Playwright test picks its tier by these criteria and derives expectations from requirements. Show it can fail once: temporarily break the behavior, see it red, revert. A test that cannot fail is not added.

Implementers run `pnpm test:e2e:changed` (new and edited specs of both tiers) plus `pnpm test:release --grep @<surface>` for each touched surface. The full release tier runs at release time; the `/release-check` project skill reports and fixes its failures.

## Parallel work and browser ownership

Default to **one browser-heavy workflow at a time on this machine**, coordinated by the agents; there is no automatic queue. If occupied, continue independent work and recheck the owner's completion and resource availability every five minutes, for at most 30 minutes before reporting the blocker. Do not infer ownership from a port alone or kill another run's processes. Reads and independent Node-only tests can continue in parallel. Vite/Vitest port and worker settings apply to one process, not all active checkouts.

- Different ports do not isolate data. Checkouts share the `prejemesi` Compose database/volume by default, and some tests mutate seeded rows. Do not reseed, migrate, or interact with shared test data during verification. Concurrent app runs require separately prepared databases, not just fresh browser contexts.
- To prepare one for a worktree's dev server, create it in the Compose Postgres (`docker compose -p prejemesi exec db createdb -U root <name>`; the `db` service, user and password are in `compose.yaml`), point `DATABASE_URL` (`.env` or the shell) at it for `pnpm db:migrate` and `pnpm db:seed` (in a fresh worktree run `pnpm paraglide:compile` and `pnpm exec svelte-kit sync` first, or the seed fails with `Cannot find package '$lib'`), and start Vite with `CLOUDFLARE_HYPERDRIVE_LOCAL_CONNECTION_STRING_HYPERDRIVE=postgres://…/<name>`: in dev the app reads through the Hyperdrive emulation's `localConnectionString` in `wrangler.jsonc` and ignores `DATABASE_URL`, so without it the server silently uses the shared `local` database. Confirm by signing in and finding the new session row in that database; drop it afterwards. Database-backed Vitest projects use `DATABASE_URL`, so point it at a migrated database.
- Do not run builds, code generation, or another Vite/Vitest process against the same checkout's `.svelte-kit` and generated files while verification is using them. Stop the owned server first.
- For deliberately concurrent runs in separate checkouts, assign distinct app ports and `VITEST_CLIENT_PORT` / `VITEST_STORYBOOK_PORT` values; the same variables move a single browser Vitest run off a busy default port. The existing strict-port settings reject collisions; retain Playwright's `reuseExistingServer: false` default. External-server mode requires manually confirming that the exact origin serves the intended checkout and local database.
- Raw Playwright launches own separate processes/profiles; contexts isolate cookies/storage, not backend data. Localhost cookies are not port-isolated within a shared context. Never share an MCP/CDP-controlled page or personal browser profile; close only browsers this run launched.
- Screenshots require an explicit origin and get unique filenames, even with `--name`. Confirm the server's checkout yourself; there is no identity endpoint or automatic server discovery:

    ```bash
    MSYS_NO_PATHCONV=1 node scripts/shot.mjs /my-lists --base http://localhost:8300 --user martin
    ```

Keep reports checkout-local and runs in that checkout sequential. After cancellation, confirm the owned browser/server has stopped before starting the next workflow; never kill all Chrome or Node processes. These are operating rules, not enforced isolation. Port changes alone cannot provide safe shared-database concurrency or prevent laptop overload.

The setup project allows extra navigation time for cold Vite compilation without relaxing the warmed application's navigation limits. Interaction tests must await actual readiness: opening autofocus before moving keyboard focus, and accordion height animations before filling or scrolling clipped descendants. Visibility alone does not establish either condition; use focus assertions and animation completion rather than fixed sleeps. Web fonts can still be loading after hydration or after a test first renders text, so await `document.fonts.ready` before taking geometry baselines.

Touch `@gesture` cases (holds, drifts, swipes in `tests/release/interaction/`) run on wall-clock timers against the app's recognizer thresholds, with only the slack named in each spec. Under heavy CPU load from parallel Vite, Vitest, Playwright or performance runs, the harness overshoots those thresholds: a short hold opens the actions or starts a drag, and a swipe leaves a fling that swallows the settled check's tap. Run them on an otherwise idle machine before treating a failure as real; if they pass there and in CI, the failure was load, so never widen thresholds or press-phase timeouts to absorb it.

Never point either command at production.

The agent API's `AGENT_API_RATE_LIMIT` Workers binding fails closed with HTTP 503 in production builds but is skipped in the Vite dev server, so e2e can call `/api/v1`; `pnpm preview` uses local Wrangler, which simulates the binding from `wrangler.jsonc`.

## Rendered geometry assertions

Use `tests/helpers/pixel-assertions.mjs` with the current runner's `expect` for rendered pixel sizes, positions, alignment, and containment. Its near/minimum/maximum helpers allow 0.5 CSS pixels by default. Preserve polling and animation readiness; tolerance is not a substitute for either. Keep design-token strings, counts, dimensionless ratios, and pure calculations exact or under their own meaningful precision. Explicit tolerance overrides require a requirement-specific reason.

For gift-card image seams, geometry assertions do not detect native-pixel paint gaps. Against an already-running Storybook in the intended checkout (`pnpm.cmd exec storybook dev -p 6017 --ci`), run:

```bash
node scripts/verify-gift-card-image-seam.mjs --base http://127.0.0.1:6017
```

Add `--output <directory>` to save screenshots. Optional `--baseline` deliberately restores the old layout and is expected to fail. Do not start or stop a parent- or user-owned Storybook process for this check.

For gift image corner checks, use the Grid and List stories under `Blocks/Wishlist/WishlistGiftDisplay`. They render the production collection with photos, transparent/Fit images, placeholders, state overlays, and category/priority badges. Compare desktop/mobile in light/dark themes; rectangular crop geometry alone does not prove that rounded corners clip correctly.
