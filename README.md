# Přejeme si

**Přejeme si** is a shareable wishlist web app. Users create gift lists for themselves or someone else and share a link with friends and family. Visitors reserve gifts to avoid duplicate purchases; ordinary recipients are protected from reservation spoilers, with explicit exceptions documented in [the decisions](.mpx/DECISIONS.md#roles-privacy--trust).

## How It Works

- **Create a wishlist** for an occasion (Christmas, birthday, name day, wedding, baby, graduation, other) or as a permanent list, then add gifts (name, link, price, image, priority, quantity), pick a color, and arrange them in your preferred order. Add gifts one at a time, **batch-add** multiple rows at once, or use the **import wizard** (CSV upload, paste cells, or a Google Sheets link) for a 3-step Source → Review → Confirm flow. Each gift can carry up to 10 links (**multi-link**); the first is treated as the primary.
- **Share a link.** Anyone with the link can view and reserve gifts – no account required to reserve (anonymous visitors just provide a display name). Logged-in visitors auto-follow the list.
- **Reserve & like.** Visitors reserve gifts (with quantity support) to prevent duplicate buying, and "like" gifts to signal interest – if a liked gift gets reserved by someone else, the liker is notified.
- **Stay surprised.** Ordinary recipients receive no reservation data. After sharing they can still edit presentation fields and append descriptions; names and deletion lock after initial grace. Reserved gifts cannot be deleted even during grace, an explicitly accepted narrow inference exception.
- **Delegate.** Linked recipients and **správci** (managers) can invite other správci. Explicit recipient self-promotion reveals state/counts with disclosure, but never gifter identities.
- **Bring your own agent.** Add `https://prejemesi.cz/mcp` as a connector in Claude or ChatGPT and approve it on the consent page, or give any agent a personal access token from Settings for the [JSON API, the remote MCP server](docs/API.md) or the [`npx prejemesi` CLI](packages/cli/README.md). You review proposed changes before they apply unless the token has fast-forward, and disconnect apps or revoke tokens in Settings.

### Roles

| Role | Can do | Reservation visibility |
| --- | --- | --- |
| **Linked recipient** | Manage their list, gifts, appearance, sharing, archive and správci | None by default; state/counts only after disclosed self-promotion |
| **Správce / manager** | Full management, reserve gifts, release guest reservations | State and gifter identities |
| **Visitor** | View, reserve/unreserve own gifts and like via shared link | State and own controls, not others' identities |

### Key Concepts

- **Lifecycle:** Draft → Active (shared) → Archived (read-only). Archiving is manual.
- **Navigation:** _Přehled_ (`/home`) is the signed-in home; _Moje seznamy_, _Spravované_, and _Sledované_ remain the section pages.
- **Appearance:** curated user and wishlist palettes, wishlist themes (backdrop, motifs and style tokens) with an optional curated library image or custom background photo, independent image-frame fill, and per-user light/dark/system mode.
- **Notifications:** critical email via Resend; routine in-app activity, including one rolling 24-hour new-gift digest per notified user across followed lists.
- **Languages:** Czech (primary) + English, via URL-based i18n.

> Domain language and the done and planned features live in [`.mpx/CONTEXT.md`](.mpx/CONTEXT.md). Settled architectural and product decisions, including constraints, live in [`.mpx/DECISIONS.md`](.mpx/DECISIONS.md).

## Stack

| Layer         | Technology                                                     |
| ------------- | -------------------------------------------------------------- |
| Framework     | SvelteKit 2 + Svelte 5 (runes)                                 |
| Build         | Vite 7                                                         |
| Language      | TypeScript (strict mode)                                       |
| Client–server | SvelteKit remote functions (query/form/command)                |
| Styling       | Tailwind CSS 4 + tailwind-variants                             |
| UI Components | shadcn-svelte / bits-ui (base → derived → blocks)              |
| Theme         | mode-watcher (light / dark / system)                           |
| Database      | PostgreSQL + Drizzle ORM (strict mode)                         |
| Auth          | BetterAuth (email/password, Google)                            |
| Validation    | Valibot                                                        |
| i18n          | Paraglide JS (cs primary, en secondary)                        |
| Storage       | Cloudflare R2 (presigned direct uploads; local proxy fallback) |
| Email         | Resend                                                         |
| Testing       | Vitest + Playwright + Testing Library                          |
| Linting       | OxLint + ESLint + Stylelint                                    |
| Dead code     | Fallow (regression-gated)                                      |
| Component dev | Storybook 10                                                   |
| Deployment    | Cloudflare Workers + Neon Postgres (Hyperdrive)                |

## Getting Started

```sh
# 1. Install dependencies
pnpm install

# 2. Copy environment variables
cp .env.example .env
# Edit .env with your DATABASE_URL and AUTH_SECRET (openssl rand -base64 32).
# Turnstile uses Cloudflare test keys automatically during local development.

# 3. Start PostgreSQL (requires Docker)
pnpm run db:start

# 4. Apply local database migrations
pnpm run db:migrate

# 5. Seed test data (idempotent – safe to re-run)
pnpm run db:seed

# 6. Start dev server
pnpm run dev
```

### Test Accounts

Seeded accounts share the password defined by `SEED_PASSWORD` in `src/lib/server/db/seed_credentials.ts` (currently `"password123"`). Set `DEV_AUTO_LOGIN_EMAIL="martin@test.cz"` in `.env` to skip the login form in development; signing out pauses auto-login until the next sign-in.

| Email          | Name           | Role                                                |
| -------------- | -------------- | --------------------------------------------------- |
| martin@test.cz | Martin Novák   | Primary owner – 4 wishlists (active/draft/archived) |
| jana@test.cz   | Jana Dvořáková | Owner + moderator on Martin's lists                 |
| petr@test.cz   | Petr Svoboda   | Active gifter – many reservations                   |
| eva@test.cz    | Eva Králová    | Casual visitor – mostly likes                       |
| tomas@test.cz  | Tomáš Černý    | Mostly inactive – 1 archived + 1 active list        |

## Scripts

### Development

| Script               | Description                                                   |
| -------------------- | ------------------------------------------------------------- |
| `pnpm run dev`       | Ensure local prerequisites, then run Vite (prefers port 8300) |
| `pnpm run build`     | Production build                                              |
| `pnpm run preview`   | Preview the Cloudflare Worker on port 4173                    |
| `pnpm run storybook` | Start Storybook on port 6006                                  |

Vite uses ordinary port auto-increment when 8300 or an explicit `--port` is occupied. Ports 8300–8304 are the conventional parallel interactive pool; arbitrary higher ports also work for email/password auth. Parallel app instances share database/data unless separately configured.

### Code Quality

| Script | Description |
| --- | --- |
| `pnpm run check` | Typecheck (paraglide compile + svelte-check) |
| `pnpm run check:all` | Full suite: format + oxlint + stylelint + fallow + vykání + svelte-check + eslint |
| `pnpm run check:vykani` | Fails if Czech copy slips into tykání (informal address) |
| `pnpm run lint` | OxLint |
| `pnpm run lint:eslint` | ESLint (type-aware; local content cache, CI lints uncached) |
| `pnpm run lint:css` | Stylelint for CSS and Svelte |
| `pnpm run format` | Format with Prettier (content cache) |
| `pnpm run fallow:audit` | Fallow dead-code / boundary audit (JSON) |

### Testing

Install Playwright's bundled Chromium before running Vitest browser tests or Playwright E2E tests:

```sh
pnpm exec playwright install chromium
```

On Windows, use `pnpm.cmd` instead of `pnpm`.

| Script                      | Description                                                  |
| --------------------------- | ------------------------------------------------------------ |
| `pnpm run test`             | Unit tests with Vitest                                       |
| `pnpm run test:scripts`     | Node tests for project scripts                               |
| `pnpm run test:e2e`         | CI-tier Playwright E2E suite (gates production deploys)      |
| `pnpm run test:release`     | Release-tier Playwright suite (required on `production` PRs) |
| `pnpm run test:e2e:changed` | E2E tests of both tiers changed or affected relative to dev  |

### Database

| Script                 | Description                                                |
| ---------------------- | ---------------------------------------------------------- |
| `pnpm run db:start`    | Ensure PostgreSQL is running and ready                     |
| `pnpm run db:push`     | Disposable local schema experiments only; never production |
| `pnpm run db:generate` | Generate migration files                                   |
| `pnpm run db:migrate`  | Run migrations                                             |
| `pnpm run db:seed`     | Prepare seed images, then populate the database            |
| `pnpm seed:images`     | Repair the local seed image cache without database access  |
| `pnpm run db:studio`   | Open Drizzle Studio                                        |

### Deployment & Codegen

| Script                                | Description                                         |
| ------------------------------------- | --------------------------------------------------- |
| `pnpm run cf:types`                   | Generate Cloudflare Workers types                   |
| `pnpm run auth:schema`                | Regenerate BetterAuth DB schema                     |
| `pnpm run build:storybook`            | Build static Storybook                              |
| `pnpm run generate:theme-backgrounds` | Generate the curated background library (see below) |

The background library is generated offline with Gemini image generation: `GEMINI_API_KEY=... pnpm run generate:theme-backgrounds [--theme <id>] [--model <id>] [--force]` writes a light and a dark WebP file per image (`src/lib/assets/wishlist-backgrounds/<id>-<light|dark>-<width>.webp`, bundled by Vite under content-hashed immutable URLs) and rewrites `src/lib/theme/wishlist_background_library.json`, which records the widths of both modes; review and commit both. The key must be paid tier because the free tier has no image quota. Runs resume by skipping existing files; a missing mode is generated as an edit of the other one, so a pair keeps one composition. Prompts for both modes live in `scripts/theme_background_prompts.mjs`. To use any other image tool, `pnpm run generate:theme-backgrounds --prompts` prints, per image and mode, a prompt from scratch and one that edits the other mode; save each result (16:9, as large as the tool exports) as `<id>-<light|dark>.png`, `.jpg` or `.webp` in one folder and import them with `pnpm run generate:theme-backgrounds --from <folder>`, adding `--force` to replace files already in the library. The app requires a light and a dark file for every image, so the run fails while any image lacks one. Every image is written at the `OUTPUT_WIDTHS` in `scripts/generate_theme_backgrounds.mjs`, capped at the source width and never upscaled, so the widest file is the source at full resolution and the manifest lists the widths actually written. Source images stay outside the repository.

Application platform bindings use scoped imports from `@cloudflare/workers-types` in `src/app.d.ts`. Keep Wrangler's generated `worker-configuration.d.ts` out of the application TypeScript globals: its worker-entry import pulls compiled build output into typechecking.

## Environment Variables

Copy `.env.example` to `.env` and configure:

| Variable | Required | Description |
| --- | --- | --- |
| `DATABASE_URL` | Yes | PostgreSQL connection string |
| `AUTH_SECRET` | Yes | 32-byte base64 secret (`openssl rand -base64 32`) |
| `ORIGIN` | No | Fixed production/background URL; local request-backed auth and notification links use their validated localhost origin |
| `PLAYWRIGHT_BASE_URL` | No | Exact loopback HTTP origin with explicit port for E2E (default `http://localhost:8300`) |
| `VITEST_CLIENT_PORT`, `VITEST_STORYBOOK_PORT` | No | Distinct strict browser API ports (defaults 8310 and 8311) |
| `GOOGLE_CLIENT_ID` | No | Google OAuth client ID |
| `GOOGLE_CLIENT_SECRET` | No | Google OAuth client secret |
| `PUBLIC_TURNSTILE_SITE_KEY` | Prod | Public Cloudflare Turnstile widget site key |
| `TURNSTILE_SECRET_KEY` | Prod | Private Cloudflare Turnstile Siteverify secret |
| `PUBLIC_SENTRY_DSN` | Prod | Public Sentry DSN for browser and Worker error reporting |
| `SENTRY_ORG`, `SENTRY_PROJECT` | CI | Sentry source-map destination (`martin-poloch` / `prejemesi`) |
| `SENTRY_AUTH_TOKEN` | CI | Private build-only token used for source-map uploads; never expose it at runtime |
| `PUBLIC_R2_URL` | No | Public R2 bucket URL (client-visible) – serves images + `/cdn-cgi/image/` variants; in-memory fallback if unset |
| `R2_ACCOUNT_ID`, `R2_BUCKET_NAME`, `R2_ACCESS_KEY_ID`, `R2_SECRET_ACCESS_KEY` | No | Presigned direct-to-R2 uploads (#107); same-origin proxy fallback if unset |

Google OAuth is enabled automatically when both `GOOGLE_CLIENT_ID` and `GOOGLE_CLIENT_SECRET` are set. Registration, password sign-in, password-reset, and anonymous reservation requests are protected by Cloudflare Turnstile. Local development uses Cloudflare's published test keys when the two Turnstile variables are blank. With `TURNSTILE_SECRET_KEY` set, authentication fails closed; without it (as on staging) the auth captcha is not registered. Anonymous reservation rejects invalid/replayed or configured-but-missing tokens, but allows and logs unverified requests when configuration or Siteverify is unavailable; see [production operations](docs/PRODUCTION_OPERATIONS.md#turnstile).

Production errors are reported to Sentry without user identity, cookies, headers, query strings, HTTP bodies, database values, or stack-frame variables. Session Replay samples 10% of sessions and all sessions containing captured errors while masking all text and inputs and blocking media and network bodies. Replays stop and are discarded on authentication, token-bearing, and query-string URLs. Production source maps are uploaded only when the deployment workflow explicitly enables uploads and all three build-only Sentry settings are available.

## AI asistent přes Claude Code

For the users listed in `CHAT_RUNNER_EMAILS`, the in-app AI assistant is answered by Claude Code on the owner's computer instead of a model provider. The app queues each turn, and the chat runner claims it, runs `claude -p` with only the app's MCP tools and web search, and streams the answer back.

```sh
# .env.chat-runner (git-ignored): the same value as the app's CHAT_RUNNER_SECRET
CHAT_RUNNER_SECRET="..."
# Optional: CHAT_RUNNER_URL (default https://prejemesi.cz), CLAUDE_BIN (default claude)

pnpm chat:runner
```

- One runner answers one app. For staging, keep its URL and the staging Worker's secret in a second git-ignored file and run `node --env-file=.env.chat-runner.staging scripts/chat_runner.mjs`. For the local dev server, set `CHAT_RUNNER_SECRET` and `CHAT_RUNNER_EMAILS` in `.env` and point `CHAT_RUNNER_URL` at the dev server's origin.
- `claude` must be installed and logged in. Its subscription pays for the turns. On Windows the runner starts only an executable: if `claude` resolves to an npm `.cmd` shim, set `CLAUDE_BIN` to the path of `claude.exe`.
- Turns of listed users fail with "not running" while the runner is stopped. Other users keep the provider assistant.
- A report lost to a network failure, a timeout or a server error is retried until the app takes it, never twice; when the app stays unreachable for as long as it waits for a silent runner, the runner stops the turn.
- A reload or a closed tab does not stop a runner turn: the assistant panel shows it again once reopened. Only **Zastavit** or the turn's time limits end it.
- The runner asks the app for a job every 10 s, so it keeps the Neon database awake while it runs. Stop it with Ctrl+C when it is not needed.
- The sliders button in the assistant header opens **Pokročilé**: the model (Opus, Sonnet or Haiku) and the reasoning effort (`claude --effort`, medium by default) for the next turns. The runner removes `CLAUDE_CODE_EFFORT_LEVEL` from Claude Code's environment, because it would override that choice.

## Project Structure

```
src/
  app.css                    # Tailwind entry + canonical design tokens
  hooks.server.ts            # i18n middleware + BetterAuth session injection
  lib/
    components/
      base/                  # managed primitives; only narrowly approved patches
      derived/               # reusable wrappers combining base components
      blocks/                # feature-level composed UI (WishlistCard, GiftDetailModal, …)
    modules/                 # domain modules – each owns types, remote fns, context, public API
      wishlists/  gifts/  reservations/  likes/  moderators/
      sharing/    themes/ notifications/  uploads/  settings/  errors/
      import/                # import wizard – CSV/Google Sheets → draft grid → gifts
    reactivity/              # reactive primitives (StateRaw, Derived, Persisted)
    server/
      auth.ts                # BetterAuth server config
      db/
        schema.ts            # Drizzle schema (auth, wishlist, gift, moderator, follower, notification)
                             #   gift.image_meta – fit mode + focal-point crop (one crop for all surfaces)
                             #   gift.links – jsonb array of up to 10 URLs; links[0] is primary (replaces url)
                             #   wishlist.image_key + image_slots – single upload + per-slot crop JSON
                             #     (replaced banner_image_key / thumbnail_image_key)
                             #   wishlist.theme_id + style_tokens + background – theme, style overrides, backdrop
                             #   user.app_background_theme – default | golden-hour | twilight
        seed.ts              # Idempotent test-data seeder
  routes/
    (auth)/                  # login, register, reset-password (split-screen layout)
    (app)/                   # my-lists, moderated, followed, settings, w/[id] (app shell)
                             #   w/[id]/settings – owner-only wishlist appearance (image, theme, per-slot crop)
    +page.svelte             # Landing page
messages/                    # Translation files (cs.json, en.json)
tests/e2e/                   # Playwright CI tier (docs/TESTING.md#test-tiers)
tests/release/               # Playwright release tier
```

Each domain module exposes a small public API via `index.ts`. Client–server communication uses SvelteKit **remote functions** (`*.remote.ts`) by default – `query` for reads, `form` for progressive-enhancement mutations, `command` for JS-only actions – wrapped in guarded helpers that enforce auth. The deliberate `/home` exception uses a `+page.server.ts` load for its latency-sensitive authenticated overview: it awaits parent layout authentication and invokes a server-only database service directly, avoiding an intra-server remote request. General REST-style `+server.ts` routes are not used; the purpose-specific route exceptions are the BetterAuth catch-all with its `/.well-known/` discovery forwarder, the upload proxy, and the token-authenticated agent API under `/api/v1` with its MCP endpoint `/mcp` ([docs/API.md](docs/API.md)).

## Code Conventions

- **Indentation:** tabs (4-width) · **Quotes:** single · **Semicolons:** required · **Line width:** 100 · **Line endings:** LF
- **Variables:** `snake_case` or `PascalCase` (no camelCase) · **Types:** `PascalCase` · **Constants:** `UPPER_CASE`
- **Svelte:** Svelte 5 runes only (`$state`, `$derived`, `$props`); contexts use the `createContext` API
- **Components:** new derived/block components use `tailwind-variants` in separate `*-variants.ts` files

## Deployment

Built with `@sveltejs/adapter-cloudflare` for **Cloudflare Workers**, backed by **Neon Postgres** (via Hyperdrive), **R2** for image storage, and **Resend** for email – all on free tiers. Configuration is in `wrangler.jsonc`; add Cloudflare bindings (KV, D1, R2) in `src/app.d.ts` under `App.Platform`.

`.github/workflows/ci.yml` runs the lean gate `checks.yml` (static checks and Node unit tests) on pull requests; `.github/workflows/deploy.yml` runs the full suite `full-checks.yml` (every Vitest project with coverage and both Playwright tiers) for each production deployment. The CI budget is described in `docs/DEPLOYMENT.md#ci-budget`. `.github/workflows/backup.yml` backs up the production database and images nightly; setup and restore are in `docs/BACKUPS.md`.
