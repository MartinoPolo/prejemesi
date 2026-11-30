# Agent API

The versioned JSON API at `/api/v1`, with the [MCP server](#mcp) built from it and the [CLI](#cli) on top of it, lets a user's own agent act as that user. The complete, current reference is the public OpenAPI 3.1 document at `GET /api/v1/openapi.json`, generated from the operation registry and agent policies (`src/lib/server/agent_access/`); it lists every agent operation with its input schema, scope and confirmation rule.

## Authentication

Send a personal access token as `Authorization: Bearer pjs_…`. Cookies never authenticate the API. The [MCP server](#mcp) also accepts the access tokens of [connected apps](#connected-apps-oauth); `/api/v1` does not.

- The account owner creates, rolls and revokes tokens in Settings. The value is shown once; only its SHA-256 hash is stored.
- Expiry: 30, 90, 365 (default), 1825 or 3650 days. No token is non-expiring.
- Rolling issues a new value for the same token (name, scopes, wishlist restriction and fast-forward kept). The old value fails at once with `AGENT_TOKEN_INVALID`. The new expiry is chosen like at creation; it defaults to the token's current lifetime counted from the roll. Revoked tokens cannot be rolled.
- Deleting the account deletes its tokens. Demo sessions cannot create tokens or call the API.

## Scopes and rights

| Scope | Allows |
| --- | --- |
| `read` | Reads; always granted |
| `gifts:write` | Gift, category, priority-level and wishlist-detail changes, imports and undo |
| `reservations:write` | Reserving, cancelling own reservations and marking them purchased, where the user may |
| `managers:invite` | Inviting správci |
| `reservations:identities` | Reserver names in reads; anonymous gifters' emails are never returned |

Every call acts with the user's current role: losing a role takes effect on the next call. A token may be limited to chosen wishlists. Recipients' reads never contain reservation or like data.

## Endpoints

- `GET /api/v1/me` returns the token user and the token (name, prefix, scopes, wishlist restriction, expiry, fast-forward).
- `GET /api/v1/wishlists` returns the wishlists the token reaches, with the user's role, the wishlist kind and its occasion. Wishlist inputs that take `kind` (`createWishlist`, `updateWishlist`, `saveWishlistSettings` details) also take `occasion`: it decides the kind (`permanent` is the permanent kind, every other occasion the occasion kind), a contradicting `kind` answers 400 `WISHLIST_OCCASION_KIND_MISMATCH`, and `kind` alone keeps a fitting occasion (`other` when a permanent wishlist becomes an occasion one).
- `POST /api/v1/operations/{operationName}` runs an agent read; the JSON body is the operation input and the answer is `{ "result": … }`. Change operations answer 409 `AGENT_MUTATION_REQUIRES_PROPOSAL`, because changes are submitted as proposals the user reviews.
- `POST /api/v1/proposals` submits changes as a proposal and answers 201 `{ "proposal": … }`; `GET /api/v1/proposals/{proposalId}` reads one with its current status; `POST /api/v1/proposals/{proposalId}/apply` applies a waiting one under the fast-forward rule.
- `POST /api/v1/images` stores an image from a URL for a gift and answers 201 `{ "image": … }` with its `reference`.
- `GET /api/v1/openapi.json` returns the reference document without authentication.

## Change proposals

The body is `{ "wishlistShortId" | "wishlistId", "operations": [{ "operation", "input" }] }`, where each row is a change operation with the input `POST /operations/{operation}` would take. Rows are numbered `r1`, `r2`, … in order.

- Every row is authorized with the token, must change the named wishlist (400 `AGENT_PROPOSAL_WISHLIST_MISMATCH` with `rowId`) and is dry-run in order, so later rows see earlier ones. Rows cannot refer to ids an earlier row creates; preview results carry placeholder ids.
- A row is `ready`, `rejected` (with the core's `error`), `needsConfirmation` (gift deletions, reservations, manager invitations, copying that removes sources) or, once a gift it depends on changes, `conflict`. Its conflict baseline is the gifts it names plus the existing gifts its dry run changed, as they were at submission; ordering is ignored and a gift that is gone conflicts.
- The submitter reviews the proposal at `reviewUrl` (`/w/<shortId>/changes/<id>`) until `expiresAt`, accepts, rejects or edits each change and applies the accepted ones in one transaction; rejected changes are discarded and a proposal applies once. Nobody else can see it, and the submitter only while they can read the wishlist (404 otherwise). A revoked token's pending proposals stay applicable. Expired and discarded proposals stay readable for a grace period, applied ones while undo is possible.
- With fast-forward, a proposal whose rows are all `ready` applies at once (status `applied`). One row that needs confirmation or was rejected, or a failed apply, makes the whole proposal wait for review and `fastForwardHold` says why (`needsConfirmation`, `rejected`, `conflict` or `failed`), which the user also sees in the app. The apply endpoint retries that for the fast-forward token that submitted the proposal while every row is still `ready`; any other call answers 409 `AGENT_PROPOSAL_REVIEW_REQUIRED` with `reviewUrl`, so no token skips a review.
- Wishlist creation (`createWishlist`, `createWishlistFromImport`) needs an unrestricted fast-forward token and a proposal naming no wishlist, which applies at once or is discarded; otherwise 400 `AGENT_WISHLIST_CREATION_REQUIRES_FAST_FORWARD`.
- Undo, from the review page, reverts the whole applied batch. A reorder is undone by restoring the previous order. Undo refuses with 409 `AGENT_PROPOSAL_UNDO_UNSUPPORTED` when the batch changed categories, priority levels or wishlist details, cancelled or marked a reservation purchased, created a wishlist, or sent an invitation that was since accepted; a gift changed since apply, or an order changed since a reorder, blocks it too.
- An optional `Idempotency-Key` header (1–255 printable ASCII characters, kept per token for a limited time) makes retries safe: the same key and body replay the stored 201 with `Idempotent-Replayed: true`; the same key with another body answers 422 `AGENT_IDEMPOTENCY_KEY_REUSED`, and 409 `AGENT_IDEMPOTENCY_IN_PROGRESS` while the first request runs. Failures free the key.

## Gift images

Agents set gift images by URL in two steps; gifts never keep an external URL. A gift has an ordered gallery of at most 8 images, the first being its cover; reads return it as `images` beside the cover's `imageUrl` and `imageMeta`. Image URLs, storage keys or raw `images` in an input, and an image reference on an operation that takes none, answer 400 `AGENT_IMAGE_INPUT_UNSUPPORTED`.

- `POST /api/v1/images` with `{ "wishlistShortId" | "wishlistId", "url" }` needs `gifts:write` and a wishlist the user manages and the token reaches. The server downloads the image and stores a copy, answering `reference`, the copy's `url`, `contentType`, `byteLength`, `width`, `height` and `expiresAt`. It takes the optional `Idempotency-Key` header; a replay returns the same reference without downloading again.
- The URL and every redirect (a capped number) must be HTTPS on the default port to a public host name; IP addresses and local names are refused. The image must be JPEG, PNG, WebP or GIF, its bytes must match the declared type, and it must fit the gift image size cap with positive dimensions within a maximum side and pixel count. A storage failure answers 503 `AGENT_IMAGE_STORAGE_UNAVAILABLE`.
- A `createGift` or `updateGift` row sets `"imageReference": "<reference>"` as the cover, keeping the other images; the cover gets the stored copy with automatic framing unless the row gives `imageMeta`.
- `"imageReferences": [{ "imageReference": "<reference>", "imageMeta"?: {…} }, …]` sets the whole gallery (1–8 entries, the first the cover), replacing every image; each entry is framed automatically unless it gives `imageMeta`. It cannot be combined with `imageReference` or a top-level `imageMeta` (400 `AGENT_IMAGE_REFERENCES_INVALID`).
- A reference is valid only for its user and wishlist, attaches to one gift once (also within one gallery), and must be attached by an applied change before `expiresAt`; it is checked at submission and again at apply. Undo restores the previous gallery when no uploaded image was released; an uploaded image the change replaced or dropped was deleted, so the gift then keeps the new gallery.
- `imageMeta` frames the image as the gift editor does: `fitMode` is `contain-padded` (Fit, whole image letterboxed), `cover-crop` (Fill, centered crop) or legacy `auto`; `bgColor` fills the letterbox with a `"#rrggbb"` hex (the editor offers `"#ffffff"` and `"#000000"`), or `null` for the default transparent mat. Manual framing is `cover-crop` with `targets.square` (4:3 card) and `targets.thumb` (1:1 list and reservation thumbnail), each `{ cropRect, focal, zoom }` for that frame's aspect; a window may extend past the image, and the gap shows `bgColor`. `scripts/frame_gift_image.ts` computes them from the image size and the product's bounding box. An `updateGift` row may send `imageMeta` alone to reframe the current cover.
- Unattached images are deleted after expiry. Wishlist covers and import drafts take no image references.

## MCP

`POST /mcp` is a remote MCP server (Streamable HTTP, stateless, JSON responses) with the same scopes, limits and errors as the API. It lives outside `/api/` so the edge request challenge there cannot block MCP clients. Clients that support MCP authorization, such as the Claude and ChatGPT connectors, only need the URL `https://prejemesi.cz/mcp` and sign in as a [connected app](#connected-apps-oauth). Others send a personal access token; connect Claude Code with:

```bash
claude mcp add --transport http prejemesi https://prejemesi.cz/mcp --header "Authorization: Bearer pjs_…"
```

- Tools are built from the OpenAPI document, so they share its names, summaries and input schemas: one tool per endpoint (`me`, `listWishlists`, `submitChangeProposal`, `getChangeProposal`, `applyChangeProposal`, `uploadImage`) and per agent operation. Path parameters become arguments and the `Idempotency-Key` header becomes `idempotencyKey`. `tools/list` shows a token only the tools its scopes allow, and a connected app every tool.
- A read tool returns the operation's `{ "result": … }`. A change tool submits a one-row proposal for the wishlist it changes and returns `{ "proposal": … }` with the absolute review link, or applies at once under a token's fast-forward; batches and idempotent retries go through `submitChangeProposal`.
- An API failure in a tool comes back as a tool result with `isError` and the API error body, except that a connected app missing a scope gets the step-up answer below. Authentication failures answer the HTTP status with a JSON-RPC error carrying it in `data`; 401 adds `WWW-Authenticate: Bearer resource_metadata="…/.well-known/oauth-protected-resource/mcp", scope="read offline_access"` (with `error="invalid_token"` when a token was sent).

### Connected apps (OAuth)

prejemesi.cz is the OAuth 2.1 authorization server for its own MCP resource (BetterAuth OAuth provider with its MCP and CIMD plugins).

- Discovery: protected-resource metadata at `/.well-known/oauth-protected-resource/mcp` (resource `…/mcp`, `scopes_supported: ["read"]`) points to the issuer `…/api/auth`, whose metadata is at `/.well-known/oauth-authorization-server/api/auth`.
- Clients identify with a Client ID Metadata Document URL (fetched only from public HTTPS hosts, never following redirects) or register dynamically at `/api/auth/oauth2/register`; dynamically registered web clients need HTTPS redirect URIs. Authorization needs PKCE (`S256`) and `resource=…/mcp`.
- The consent page shows the app, whether its domain is verified, where it returns, and the requested scopes, all pre-ticked except that `read` is always on, plus an optional wishlist restriction. The user may grant fewer scopes; an app's rights are the token's scopes within that grant, enforced exactly like a token with the same scopes and restriction. Apps never fast-forward. Sign-in and consent open in the account’s language, or the visitor’s last chosen language when signed out.
- Access tokens are JWTs valid for 10 minutes; `offline_access` adds a refresh token valid for a year. Disconnecting in Settings, or deleting the account, stops the app at once: its unexpired access tokens fail the next call and its refresh tokens are revoked. Demo sessions cannot connect apps.
- A tool beyond the app's scopes answers HTTP 403 with `WWW-Authenticate: Bearer error="insufficient_scope", scope="<current scopes> <needed scope> offline_access"`; authorizing again with that scope asks the user to consent to it.

## In-app AI assistant

The chat panel is one more client of the same operations, acting as the signed-in user with every scope except `reservations:identities` (its reads go to the model provider) and limited to the chat's wishlist. Its proposals record the `chatbot` channel and the name `AI asistent`.

- Turns stream as server-sent events from `POST /chat/<sessionId>/turns` with `{ "kind": "message", "text" }` or `{ "kind": "retry" }` after a failed answer; the panel's remote functions are in `src/lib/modules/chat/chat.remote.ts`. Like `/mcp`, the route lives outside `/api/`.
- Tool reporting: a `tool` event (`{ id?, name, query }`) starts a tool line and a `toolResult` event (`{ id, status: "ok" | "error", error: { code, message } | null, durationMs, summary }`) ends it; a tool without `id` reports no outcome, and the client skips event types it does not know. `summary` holds facts only (characters read and truncation, search result count, proposal made or applied), never tool output. Provider web tools and runner web tools are stored as `webTool` content blocks that never reach a model, so `getChatSession` messages carry the same per-tool records in `tools` (types in `src/lib/modules/chat/types.ts`). For `CHAT_RUNNER_EMAILS` users only, records and outcomes add `debug: { input, result }` (raw input, result cut to `DEBUG_RESULT_MAX_LENGTH`), shown as plain text when Pokročilé → Ladění is on.
- The model sees the agent tools of its grant, minus those that reach other wishlists, submit or apply proposals, or undo. All changes of one model response form one proposal (in chat runner turns, each change tool call forms its own); a proposal applies at once under the chat's fast-forward (off for each new chat), or when it only reorders gifts. Deletions, reservations and invitations still wait for their own confirmation. A failed tool returns the UI's localized message for the model to relay.
- With the secret `BROWSER_RENDERING_API_TOKEN` set, the model also gets `browse_page`, which opens a public http(s) page in Cloudflare Browser Run and returns its rendered markdown, cut at a length cap, for pages web fetch cannot read. It never forms a proposal. A rate-limited request waits Cloudflare's `Retry-After` (capped) and retries once when a page load still fits the request timeout; a spent daily browser time fails at once as `BROWSER_DAILY_LIMIT_REACHED`. Bounds are in `src/lib/server/chat/browse_page.ts`.
- The API chat opens a page (`browse_page`, and web fetch through its `url_sources`) or downloads an image (`uploadImage`) only at an address from a source the model cannot write: the user's messages, web search and fetch results including the addresses in a fetched page's text, and pages `browse_page` opened. Gift data is model-writable and persists, so other tool results never count, which keeps a prompt injection from sending wishlist data out through these tools in a composed URL. To open a gift's stored link, the user pastes it or the assistant finds the page by search. Chat runner turns are not restricted.
- Configuration: `CHAT_ALLOWED_EMAILS` (comma-separated family allowlist; `CHAT_RUNNER_EMAILS` users get the chat too, everyone else gets no entry point), `CHAT_DISABLED=true` (kill switch), `CHAT_PROVIDER` (`anthropic` or `fake`), `CHAT_MODEL` (default `claude-sonnet-5-5`) and the secret `ANTHROPIC_API_KEY`. Development without a key runs the scripted fake assistant.
- Chat runner: turns of `CHAT_RUNNER_EMAILS` users become `chat_runner_job` rows instead of provider calls, and the turn stream relays the job's events in bounded windows, each ending with a `continue` event that points the client at `GET /chat/<sessionId>/turns/<jobId>?cursor=n`. A browser leaving only ends the relay: the job runs on, `getChatSession` names its rejoin URL as `activeTurnUrl`, and only the `stopChatTurn` command or the job's limits end it. The panel names each runner turn with a `turnId` (a UUID, which becomes the job id) in the turn request and in `stopChatTurn`, so a Stop that reaches the server first still stops the turn: its request then answers 409. `pnpm chat:runner` (README "AI asistent přes Claude Code") asks `POST /chat-runner/claim` with `CHAT_RUNNER_SECRET`, which makes one claim attempt and answers the job or 204 at once; an idle runner asks again every 10 s. It gets a per-job token, and `reportsToolOutcomes: true` once the app accepts tool ids and `toolResult` events (with the web tool's `name` and `query`) in reports, for `POST /chat-runner/jobs/<jobId>/events` (`{ sequence, events, status? }`, numbered from 1 per job so a retry of an applied report changes nothing; the answer `{ "cancelled": true }` stops it) and `POST /chat-runner/jobs/<jobId>/mcp`, an MCP server offering the chat's tools where each change call forms its own proposal. All `/chat-runner/` routes answer 404 while no secret is set.
- Limits live in `src/lib/server/chat/limits.ts`: per-user and global daily message caps that reset at midnight Prague time, model calls per turn, output tokens, a turn timeout, and 30-day chat retention from the last turn. The caps and the kill switch stop new turns only; history stays readable and proposals already made still apply.

## CLI

The `prejemesi` npm package (`packages/cli`, `npx prejemesi …`) is a thin client of this API with JSON output; its commands are in [its README](../packages/cli/README.md). `login` reads the token from a hidden prompt or standard input, checks it with `GET /me` and stores it in the user's config directory; the CLI never prints it. Gift commands submit one proposal each and print its absolute `reviewLink`.

The owner publishes it from `packages/cli` after bumping its version: `pnpm --filter prejemesi publish` builds it on `prepack`.

## Errors

Every failure answers `{ "error": { "code": "…", "message": "…", …details } }`.

| Status | Codes |
| --- | --- |
| 400 | `AGENT_REQUEST_INVALID`, `INVALID_OPERATION_INPUT`, `AGENT_BATCH_TOO_LARGE` (with `maxItems`), `AGENT_PROPOSAL_INVALID`, `AGENT_PROPOSAL_NOT_A_CHANGE`, `AGENT_PROPOSAL_WISHLIST_MISMATCH`, `AGENT_WISHLIST_CREATION_REQUIRES_FAST_FORWARD`, `AGENT_IDEMPOTENCY_KEY_INVALID` (with `maxLength`), `AGENT_IMAGE_INPUT_UNSUPPORTED`, `AGENT_IMAGE_REQUEST_INVALID`, `AGENT_IMAGE_URL_INVALID`, `AGENT_IMAGE_HOST_BLOCKED`, `AGENT_IMAGE_REFERENCE_INVALID` (unknown, another user's or wishlist's, or repeated in one proposal) |
| 401 | `AGENT_TOKEN_INVALID`, `AGENT_TOKEN_EXPIRED`, `AGENT_TOKEN_REVOKED` |
| 403 | `AGENT_SCOPE_MISSING`, `AGENT_WISHLIST_NOT_ALLOWED` (a wishlist outside the token's restriction), `AGENT_DEMO_NOT_ALLOWED` |
| 404 | `AGENT_OPERATION_NOT_FOUND` (unknown and human-only operations alike), `WISHLIST_NOT_FOUND`, `GIFT_NOT_FOUND`, `RESERVATION_NOT_FOUND`, `GIFT_REVISION_NOT_FOUND` (also when on a wishlist outside the token's restriction), `AGENT_PROPOSAL_NOT_FOUND` (also for other users' proposals) |
| 409 | `AGENT_MUTATION_REQUIRES_PROPOSAL`, `AGENT_AUTHORIZATION_OUTDATED`, `AGENT_IDEMPOTENCY_IN_PROGRESS`, `AGENT_IMAGE_REFERENCE_USED`, `AGENT_PROPOSAL_REVIEW_REQUIRED` (with `reviewUrl`), `AGENT_PROPOSAL_NOT_PENDING` (with `status`) |
| 410 | `AGENT_IMAGE_REFERENCE_EXPIRED` |
| 413 | `AGENT_REQUEST_TOO_LARGE` (with `maxBytes`) |
| 415 | `AGENT_UNSUPPORTED_MEDIA_TYPE`: bodies must be `application/json` |
| 422 | `AGENT_IDEMPOTENCY_KEY_REUSED`, `AGENT_IMAGE_TOO_LARGE` (with `maxBytes`), `AGENT_IMAGE_UNSUPPORTED_TYPE`, `AGENT_IMAGE_SIGNATURE_MISMATCH`, `AGENT_IMAGE_DIMENSIONS_INVALID`, `AGENT_IMAGE_DAMAGED` |
| 429 | `AGENT_RATE_LIMITED`, with a `Retry-After` header and `retryAfterSeconds`; `AGENT_DAILY_CHANGE_BUDGET_EXCEEDED`, also with `budgetRows` and `windowSeconds`; `AGENT_DAILY_IMAGE_BUDGET_EXCEEDED`, also with `budgetImages` and `windowSeconds` |
| 502 | `AGENT_IMAGE_FETCH_FAILED`: the image host failed, timed out, answered an error or redirected too often |
| 503 | `AGENT_RATE_LIMIT_UNAVAILABLE`, `AGENT_IMAGE_STORAGE_UNAVAILABLE` |
| 5xx | `AGENT_INTERNAL_ERROR`, without internals |

A client error without a specific code answers a generic one such as `NOT_FOUND` or `CONFLICT`, with its message.

## Limits

All limits live in `src/lib/server/agent_access/limits.ts`; the OpenAPI document states their current values.

- Requests per token are counted by the `AGENT_API_RATE_LIMIT` Workers rate-limit binding, whose `wrangler.jsonc` configuration a unit test keeps equal to the constants. Without the binding, production fails closed with 503; the Vite dev server allows requests.
- A batch is capped at the operation core's own step limit; request bodies have a size cap.
- The daily change budget bounds the proposal rows one user submits over a trailing window across all tokens, counting every row whatever its outcome.
- The daily image budget bounds the images one user stores by URL over a trailing window across all tokens, attached or not. Each download hop has a timeout.
