# AGENTS.md: Next Move Engineering Rules & Multi-User Guardrails

> Encodes the lessons learned from the multi-user concurrency review (`795579d`) and the final ship-readiness audit (`final_rev`). Every future task, PR, and agent session MUST follow these rules before merging changes.

---

## 1. Project Identity & Non-Negotiable Invariants

- **Application**: **Next Move**, a multi-user post-game chess logger, Chess.com archive importer, and client-side Stockfish WASM reviewer.
- **Stack**:
  - **Client** (`client/`): React 19, Vite 6, TypeScript (strict), React Router 7, `chess.js`, `react-chessboard`, self-hosted Stockfish 17.1 WASM Web Worker.
  - **Server** (`server/`): Express 4 (`^4.21.2`) with aligned `@types/express` (`^4.17.21`), TypeScript (`NodeNext`), Node.js `v24` native `node:sqlite` (`DatabaseSync`), `chess.js`, `cors`.
  - **Root** (`package.json`): `concurrently` dev runner coordinating `client` and `server`.
- **Strict Fair-Play Boundary** (see [DESIGN.md](DESIGN.md)):
  - Manual Game Logger (`/log`) and auth gate (`/`) **MUST NEVER** import, initialize, reference, or execute Stockfish.
  - Post-Game Reviewer (`/games/:id`) **MUST** run Stockfish WASM exclusively on persisted games with `status = 'completed'`.
  - Chess.com sync **MUST** fetch finished monthly archive endpoints only (`https://api.chess.com/pub/player/{username}/games/{YYYY}/{MM}`).
  - Evaluation bars reflect stored post-game evaluations only, never live hints during move entry.
- **Design System Contract**:
  - Follow [DESIGN.md](DESIGN.md) tokens (`client/src/styles/tokens.css`), sharp `0px` to `2px` border radii, 1px passive hairlines, `>=3:1` `--border-control` on interactive controls, zero drop shadows/glows, minimum 44px touch targets at `<=980px`, and full keyboard navigation (`Tab`, `Shift+Tab`, `Enter`/`Space`, `Escape`, `ArrowLeft`/`ArrowRight`, `Home`/`End`, `Space` for auto-play).

---

## 2. Workspace Commands & Environment Notes

- **Install / Test / Build / Dev**:
  - `npm test`: runs Vitest in `client/` and `server/`.
  - `npm run build`: runs `tsc -b && vite build` in `client/` and `tsc` in `server/`.
  - `npm run dev`: starts Express API (`:3001`) and Vite dev server (`:5173`, proxying `/api`).
  - `npm start`: runs compiled `server/dist/index.js`.
- **Windows PowerShell Note**: When PowerShell execution policy blocks `npm.ps1`, invoke `npm.cmd` (e.g., `npm.cmd test`, `npm.cmd run build`) and chain commands with `;` rather than `&&`.
- **Checkout & Git Hygiene**:
  - Before running tests or reviews, confirm `git status --short` and `git rev-parse HEAD`. Never report results from a dirty working tree without calling out uncommitted edits.
  - **Never commit build or runtime artifacts**: `dist/`, `node_modules/`, `server/data/`, `*.db`, `*.db-wal`, `*.db-shm`, `*.sqlite*`, `*.tsbuildinfo`, `.env`, `.env.*` (except `.env.example`), `SESSION_CONTEXT.md`.
  - Keep `.gitignore` and `.dockerignore` symmetric for local-only notes (`SESSION_CONTEXT.md`), secrets (`.env.*`), and agent runbooks (`.agents` in `.dockerignore`).

---

## 3. Concurrency & Multi-User Engineering Rules

### 3.1 Multi-Tenancy, Authentication & Authorization
1. **No shared global namespace**: Every table holding user-owned data MUST have a `user_id NOT NULL` foreign key.
2. **Tenant-scoped uniqueness**: Never put a global `UNIQUE` constraint on external identifiers users can share (e.g., `external_url` on Chess.com games two users both played). Use `UNIQUE(user_id, external_url)`.
3. **Scope every query and mutation**: Every `SELECT`, `INSERT`, `UPDATE`, and `DELETE` MUST include ownership filtering (`WHERE id = ? AND user_id = ?`). Never expose sequential integer IDs without ownership checks (IDOR prevention, OWASP A01:2025).
4. **Authenticate every private route**: Protect `/api/games/*` behind verified session/token middleware (`requireAuth`). Do not rely on client-side checks.

### 3.2 Database & Event-Loop Hygiene
1. **Never stall the Node event loop**: `node:sqlite`'s `DatabaseSync` executes synchronously on the single main thread. Keep queries bounded, fast, and indexed; do not run unbounded `SELECT *` or heavy multi-row sync loops on hot multi-user paths.
2. **Required SQLite PRAGMAs** (in strict order):
   - `PRAGMA foreign_keys = ON;`
   - `PRAGMA busy_timeout = 5000;` (MUST run before `journal_mode = WAL` so mode switches wait on locks instead of throwing immediate `SQLITE_BUSY`)
   - `PRAGMA journal_mode = WAL;`
   - `PRAGMA synchronous = NORMAL;` (reduces per-commit fsync latency safely in WAL mode)
3. **Use `BEGIN IMMEDIATE` for write transactions**: Use `NextMoveDB.withImmediateTransaction` (`BEGIN IMMEDIATE`) to avoid deferred read-to-write lock-upgrade deadlocks. Keep `PRAGMA foreign_keys = OFF` outside transactions during schema migrations.
4. **ISO-8601 session expiry comparison**: `sessions.expires_at` stores JS `.toISOString()` (`YYYY-MM-DDTHH:mm:ss.sssZ`). Always compare against `new Date().toISOString()`, never SQLite `datetime('now')` (space vs `'T'` breaks lexicographic expiry).
5. **Eliminate TOCTOU races**: Existence, ownership, and status checks (such as `existing.status !== 'completed'` in `saveAnalysis`) MUST run inside the write transaction, never before `BEGIN IMMEDIATE`.
6. **Avoid N+1 follow-up queries**: Use `INSERT ... RETURNING` instead of issuing a second `SELECT` per inserted row.
7. **Repository abstraction for horizontal scaling**: Keep persistence behind the async `AppRepository` interface (`server/src/types.ts`) so migrating from single-node SQLite to PostgreSQL requires no route rewrites.

### 3.3 Pagination & Query Projections
1. **Paginate every list endpoint**: Enforce cursor/keyset pagination keyed on `(played_at, id)` with a strict server-side cap (`limit <= 100`).
2. **Exclude large blobs from list responses**: Omit `pgn` (3-10 KB+ per game) from `GET /api/games`. Fetch full `pgn` only on `GET /api/games/:id`.
3. **Match indexes to query shapes**: Maintain composite indexes covering filter + sort order: `(user_id, played_at DESC, id DESC)` and `(user_id, source, played_at DESC, id DESC)`.
4. **No leading-wildcard scans at scale**: `LIKE '%term%'` (escaped with `ESCAPE '\'`) works for modest personal archives; upgrade to SQLite FTS5 or PostgreSQL `pg_trgm` GIN indexes if dataset size demands it.

### 3.4 External API Proxy & Abuse Protection
1. **Always bound outbound `fetch()` calls**: Pass `signal: AbortSignal.timeout(10_000)` (or stricter) and enforce a maximum response byte size (`5 MiB`) so hung or oversized upstream responses cannot tie up sockets or RAM.
2. **Protect shared-IP upstream APIs (Chess.com)**:
   - Enforce per-user/IP **rate limiting** on `/api/games/sync-chesscom` and write routes.
   - Use the shared **bounded FIFO semaphore** (`server/src/utils/semaphore.ts`) for outbound Chess.com calls and `scrypt` derivations so bursts fail fast with `503` rather than flooding upstream or starving libuv.
   - Implement **in-flight request coalescing** (`Map<cacheKey, Promise<T>>`) before acquiring semaphore slots so simultaneous requests for the same `(username, year, month)` share one upstream call.
   - Use a **bounded LRU TTL cache**: briefly negative-cache `404` responses; **never** cache `429` or `5xx` errors.
3. **Bound request bodies & synchronous CPU parsing**:
   - Set tight per-route `express.json` body limits (`4kb` for auth/sync, `64kb` for manual games, `256kb` for analysis persistence).
   - Cap PGN byte length (`MAX_PGN_BYTES = 65_536`) and ply count (`MAX_PLIES = 600`) before invoking `chess.loadPgn(...)`.

### 3.5 Security, Validation, Error Handling & Runtime Lifecycle
1. **CORS & Security Headers**:
   - Never deploy wildcard `app.use(cors())` or `'null'` origins in production; configure explicit `CORS_ORIGINS`.
   - Set `X-Content-Type-Options: nosniff`, `X-Frame-Options: DENY`, `Referrer-Policy: strict-origin-when-cross-origin`, `Content-Security-Policy` (`script-src 'self' 'wasm-unsafe-eval'`), and `Strict-Transport-Security` in production.
2. **Global JSON Error Middleware**:
   - Always route errors through Express `(err, req, res, next)` returning structured JSON, never HTML stack traces (OWASP A10:2025).
   - Express 4 does **not** catch rejected promises in `async` route handlers; wrap every `async` handler in `asyncHandler` (`server/src/middleware/http.ts`).
3. **Strict Boundary Validation**:
   - Validate every field with `Number.isFinite()` / `Number.isInteger()`, min/max bounds, string max lengths, valid ISO dates, duplicate `ply` checks, and `https:` `chess.com` host allowlisting for rendered `<a href>` links.
4. **Dependency & Type Alignment**:
   - Keep `@types/*` major versions aligned with runtime packages (`express: ^4.21.2` with `@types/express: ^4.17.21`).
   - Upgrade one dependency per change, review changelogs and lockfile diffs, and avoid bulk bumps.
5. **Process Lifecycle & Portability**:
   - Handle `SIGINT` and `SIGTERM` gracefully: stop accepting new connections (`server.close()`), close idle keep-alive sockets (`server.closeIdleConnections?.()`), drain in-flight requests, and call `db.close()`.
   - Configure explicit HTTP timeouts (`keepAliveTimeout: 65_000`, `headersTimeout: 66_000`, `requestTimeout: 30_000`).
   - Emit request IDs and structured JSON logs without query strings, secrets, tokens, or raw PII.
   - `/api/health` MUST verify live DB connectivity via `db.ping()` (`SELECT 1`).
   - Resolve filesystem paths from `import.meta.dirname`, never `process.cwd()` relative paths.

### 3.6 Frontend Concurrency & Client-Side Stockfish WASM Rules
1. **Preserve client-side engine execution**: Running Stockfish WASM inside the browser Web Worker (`client/src/lib/analyzer.ts`) keeps server CPU at `0` per analyzing user.
2. **Cache & isolate heavy static assets**: Serve `/assets` and `/stockfish` (`7.28 MB` `.wasm`) with `Cache-Control: public, max-age=31536000, immutable` and return `404` on missing paths before SPA `index.html` fallback.
3. **Cancel stale network requests**: Forward `AbortSignal` to every `fetch()`, rethrow `AbortError` in `res.json().catch()`, and abort fetches on effect cleanup.
4. **Track per-item mutation state**: Use `Set<number>` (e.g., `deletingIds`), never a single scalar ID.
5. **Bulletproof Web Worker lifecycle**:
   - Check `typeof Worker !== 'undefined'` before spawning.
   - Reject both `init()` and `evaluatePosition()` promises on `worker.onerror`, timeouts (`15s` / `30s`), and `terminate()` via `failPending()`.
   - Always terminate workers in `finally` blocks and on route unmount or `gameId` change.
6. **Respect custom starting positions**: Use `resolvePgnStartFen` and `position fen ${startFen}` for `[FEN]` / `[SetUp "1"]` and Black-first PGNs.

---

## 4. Architecture & Code Health Rules

- **File size inspection threshold (~1,000 lines)**: Decompose files approaching 1,000 lines before adding features. Keep `GameReviewPage.tsx` modular (`client/src/hooks/*`, `client/src/components/review/*`) and CSS split across `client/src/styles/{tokens,base,archive,workspace,logger,responsive,auth}.css`.
- **Single source of truth for API types**: Share wire contracts via `shared/types.d.ts`, re-exported by `server/src/types.ts` and `client/src/types.ts`.
- **Avoid unnecessary re-computation**: Precompute derived per-ply structures (`whiteClockAtPly`, `blackClockAtPly`) inside `useMemo`.
- **Dead code & dependency hygiene**: Never leave inert controls or unused dependencies; confirm before deleting ambiguous orphaned exports.

### 4.1 UI Contrast, CSP, Modal Effects & Two-Pass Refactoring
- **Token Dual-Source & WCAG 2.2 AA Lock**: `client/src/styles/tokens.css` and `DESIGN.md` MUST stay 1:1 synchronized. Verify every text/semantic pairing (`>= 4.5:1`) and interactive control border (`--border-control`, `>= 3.0:1`) mathematically across all 5 light and 5 dark surfaces; reserve `--border-hairline` for passive layout dividers.
- **CSP-Safe HTML**: Production CSP enforces `script-src 'self' 'wasm-unsafe-eval'`. Never add inline `<script>` blocks or inline HTML event handlers (`onload`, `onclick`) in `client/index.html`; promote async stylesheets from `client/src/main.tsx`.
- **Modal & Form Effect Isolation**: Never place `loading` or unstable inline parent callbacks in a `useEffect` that clears `error` or resets focus; trigger open-reset logic strictly on `open` transitions (`false -> true`) so `finally { setLoading(false) }` never wipes API error banners.
- **Two-Pass Refactoring (`code-simplification` -> `antislop-code`)**: Run behavior-preserving executable simplifications first and verify with `npm.cmd test` + `npm.cmd run build`; run comment hygiene as a separate comments-only pass (`1-2` line 'why' constraint notes, zero signature echoes or workflow narration, zero em-dashes).
- **Rolling Handoff Checkpoints**: Update `SESSION_CONTEXT.md` after every completed work slice and keep `.gitignore` + `.dockerignore` symmetric whenever adding local-only or root files.

---

## 5. Testing & Pre-PR Verification Gates

1. **Test every contract & failure path**:
   - Server API (`server/src/app.test.ts`, `server/src/utils/semaphore.test.ts`): auth flows, tenant isolation (`401`/`403`/`404`), pagination, validation boundaries, Chess.com proxy (`200`/`404`/`429`/`500`/timeout/coalescing/dedup), analysis transactions, `/api/health` failure, and semaphore queue/overflow.
   - Client (`client/src/**/*.test.ts`): `analyzer.ts` (init/eval errors, timeouts, abort, custom FEN), `api.ts` (abort signal, `401` handler), `classification.ts`, `pgnClockParser.ts`, and `components/review/constants.ts`.
2. **Verify mutation sensitivity**: Invert a new guard mentally or temporarily and confirm a test fails.
3. **Mandatory Review Checks**:
   - Follow the Five-Axis Review (Correctness, Readability & Simplicity, Architecture, Security, Performance) with severity tags (**Critical**, *Required*, **Optional / Consider**, **Nit**, **FYI**).
   - Run `.agents/skills/ship-readiness-audit/SKILL.md` checks plus `npm.cmd test` and `npm.cmd run build`, recording exact results before delivery.
