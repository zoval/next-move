# AGENTS.md — Next Move Engineering Rules & Multi-User Guardrails

> Encodes the lessons learned from the multi-user concurrency and quality review of commit `795579dcaac8ea9f41607198eb303c1c98b29f27`. Every future task, PR, and agent session MUST follow these rules before merging changes.

---

## 1. Project Identity & Non-Negotiable Invariants

- **Application**: **Next Move** — post-game chess logger, Chess.com archive importer, and client-side Stockfish WASM reviewer.
- **Stack**:
  - **Client** (`client/`): React 19, Vite 6, TypeScript (strict), React Router 7, `chess.js`, `react-chessboard`, self-hosted Stockfish 17.1 WASM Web Worker.
  - **Server** (`server/`): Express 4 (`^4.21.2`), TypeScript (`NodeNext`), Node.js `v24` native `node:sqlite` (`DatabaseSync`), `chess.js`, `cors`.
  - **Root** (`package.json`): `concurrently` dev runner coordinating `client` and `server`.
- **Strict Fair-Play Boundary** (see [DESIGN.md](DESIGN.md)):
  - Manual Game Logger (`/log`) **MUST NEVER** import, initialize, reference, or execute Stockfish.
  - Post-Game Reviewer (`/games/:id`) **MUST** run Stockfish WASM exclusively on persisted games with `status = 'completed'`.
  - Chess.com sync **MUST** fetch finished monthly archive endpoints only (`https://api.chess.com/pub/player/{username}/games/{YYYY}/{MM}`).
  - Evaluation bars reflect stored post-game evaluations only — never live hints during move entry.
- **Design System Contract**:
  - Follow [DESIGN.md](DESIGN.md) tokens (`client/src/styles/tokens.css`), sharp `0px`–`2px` border radii, 1px hairlines, zero drop shadows/glows, minimum 44px mobile touch targets, and full keyboard navigation (`Tab`, `Enter`/`Space`, `Escape`, `ArrowLeft`/`ArrowRight`, `Home`/`End`, `Space` for auto-play).

---

## 2. Workspace Commands & Environment Notes

- **Install / Test / Build / Dev**:
  - `npm test` — runs Vitest in `client/` and `server/`.
  - `npm run build` — runs `tsc -b && vite build` in `client/` and `tsc` in `server/`.
  - `npm run dev` — starts Express API (`:3001`) and Vite dev server (`:5173`, proxying `/api`).
  - `npm start` — runs compiled `server/dist/index.js`.
- **Windows PowerShell Note**: When PowerShell execution policy blocks `npm.ps1`, invoke `npm.cmd` (e.g., `npm.cmd test`, `npm.cmd run build`).
- **Checkout & Git Hygiene**:
  - Before running tests or reviews, confirm `git status --short` and `git rev-parse HEAD`. Never report results from a dirty working tree without calling out uncommitted edits.
  - **Never commit build or runtime artifacts**: `dist/`, `node_modules/`, `server/data/`, `*.db`, `*.db-wal`, `*.db-shm`, `*.tsbuildinfo`, `.env`.
  - Keep `client/tsconfig.tsbuildinfo` ignored (remove from git tracking when cleaning up build hygiene).

---

## 3. Concurrency & Multi-User Engineering Rules

### 3.1 Multi-Tenancy, Authentication & Authorization
1. **No shared global namespace**: Every table holding user-owned data MUST have a `user_id NOT NULL` foreign key.
2. **Tenant-scoped uniqueness**: Never put a global `UNIQUE` constraint on external identifiers users can share (e.g., `external_url` on Chess.com games two users both played). Use `UNIQUE(user_id, external_url)`.
3. **Scope every query and mutation**: Every `SELECT`, `INSERT`, `UPDATE`, and `DELETE` MUST include ownership filtering (`WHERE id = ? AND user_id = ?`). Never expose sequential integer IDs without ownership checks (IDOR prevention, OWASP A01:2025).
4. **Authenticate every private route**: Protect `/api/games/*` behind verified session/token middleware before multi-user rollout. Do not rely on client-side checks.

### 3.2 Database & Event-Loop Hygiene
1. **Never stall the Node event loop**: `node:sqlite`'s `DatabaseSync` executes synchronously on the single main thread. Keep queries bounded, fast, and indexed; do not run unbounded `SELECT *` or heavy multi-row sync loops on hot multi-user paths.
2. **Required SQLite PRAGMAs** (while SQLite is in use for single-node/dev):
   - `PRAGMA foreign_keys = ON;`
   - `PRAGMA journal_mode = WAL;`
   - `PRAGMA busy_timeout = 5000;` (default `0ms` causes immediate `SQLITE_BUSY` under concurrent access)
   - `PRAGMA synchronous = NORMAL;` (reduces per-commit fsync latency safely in WAL mode)
3. **Use `BEGIN IMMEDIATE` for write transactions**: Avoid deferred `BEGIN` (used in `server/src/db.ts`), which risks lock-upgrade deadlocks when two writers read then attempt to write.
4. **Eliminate TOCTOU races**: Existence, ownership, and status checks (like `existing.status !== 'completed'` in `saveAnalysis`) MUST run *inside* the write transaction, never before `BEGIN`. Guard concurrent re-analyses with an optimistic lock/version column or explicit replacement semantics.
5. **Avoid N+1 follow-up queries**: Use `INSERT ... RETURNING *` instead of issuing a second `SELECT` per inserted row inside `insertGame` or `insertChessComGames`.
6. **Repository abstraction for horizontal scaling**: Local file SQLite cannot be shared across stateless app instances. Keep persistence behind an async `GameRepository` interface so moving to PostgreSQL (single per-process pool, explicit `max` and `connectionTimeoutMillis`, PgBouncer for autoscaling) requires no route rewrites.

### 3.3 Pagination & Query Projections
1. **Paginate every list endpoint**: Never ship unbounded queries (`SELECT * FROM games ...`). Enforce cursor/keyset pagination keyed on `(played_at, id)` with a strict server-side cap (`limit <= 100`).
2. **Exclude large blobs from list responses**: Omit `pgn` (3–10 KB+ per game) from `GET /api/games`. Fetch full `pgn` only on `GET /api/games/:id`.
3. **Match indexes to query shapes**: Add composite indexes covering filter + sort order (equality columns first, then range/sort), e.g. `(user_id, played_at DESC, id DESC)`.
4. **No leading-wildcard scans at scale**: `LIKE '%term%'` forces full table scans on every keystroke. Replace with SQLite FTS5 or PostgreSQL `pg_trgm` GIN indexes before large datasets.

### 3.4 External API Proxy & Abuse Protection
1. **Always bound outbound `fetch()` calls**: Pass `signal: AbortSignal.timeout(10_000)` (or stricter) and enforce a maximum response byte size so hung or oversized upstream responses cannot tie up sockets or RAM.
2. **Protect shared-IP upstream APIs (Chess.com)**:
   - Add per-user/IP **rate limiting** on `/api/games/sync-chesscom` and write routes.
   - Use an **outbound concurrency semaphore** so bursts do not flood Chess.com from one server IP and trigger global `429` bans.
   - Implement **in-flight request coalescing** (`Map<cacheKey, Promise<T>>`) so simultaneous requests for the same `(username, year, month)` share one upstream call.
   - Use a **bounded TTL cache** (LRU in single-node or Redis multi-node). Cache `404` responses briefly (negative caching); **never** cache `429` or `5xx` errors.
3. **Bound request bodies & synchronous CPU parsing**:
   - Do not use a blanket `express.json({ limit: '2mb' })` across all routes. Set tight per-route body limits (e.g., `64kb` for manual game creation, `256kb` for analysis persistence).
   - Cap PGN byte length and maximum ply count *before* invoking `chess.loadPgn(...)` to prevent synchronous event-loop DoS.

### 3.5 Security, Validation, Error Handling & Runtime Lifecycle
1. **CORS & Security Headers**:
   - Never deploy wildcard `app.use(cors())` in production — configure an explicit origin allowlist.
   - Set security headers (`X-Content-Type-Options: nosniff`, `X-Frame-Options: DENY`, `Referrer-Policy: strict-origin-when-cross-origin`, `Content-Security-Policy`, and `Strict-Transport-Security` over HTTPS).
2. **Global JSON Error Middleware**:
   - Always register an Express `(err, req, res, next)` error handler that returns generic JSON (`{ error: 'Internal server error' }`) in production — never HTML stack traces (OWASP A10:2025).
   - Express 4 does **not** automatically catch rejected promises in `async` route handlers. Wrap async routes or upgrade cleanly to Express 5.
3. **Strict Boundary Validation** (prefer a schema validator such as `zod`):
   - Validate **every** field, not just a subset: check `Number.isFinite()` (remember `typeof NaN === 'number'`), min/max ranges, string max lengths (`whitePlayer`, `blackPlayer`, `timeControl`), valid ISO dates (never let `new Date(badInput).toISOString()` throw an unhandled `RangeError`), valid `eval_cp`/`eval_mate`/`win_prob_loss`/`accuracy`, duplicate `ply` values, and array length upper bounds.
   - Validate external URLs rendered into `<a href>` (allowlist `https:` scheme only).
4. **Dependency & Type Alignment**:
   - Keep `@types/*` major versions aligned with runtime packages (currently `server/package.json` pairs `express: ^4.21.2` with `@types/express: ^5.0.0`, which hides Express 4 async-error behavior).
   - Upgrade one dependency per change, review changelogs and lockfile diffs, and avoid bulk bumps.
5. **Process Lifecycle & Portability**:
   - Handle `SIGINT` and `SIGTERM` gracefully: stop accepting new connections (`server.close()`), drain in-flight requests, and call `db.close()`.
   - Configure explicit HTTP server timeouts (`keepAliveTimeout`, `headersTimeout`, `requestTimeout`).
   - Add request IDs and structured JSON logging (never log secrets, tokens, or raw PII).
   - `/api/health` (or `/api/ready`) MUST verify real DB liveness (e.g., `SELECT 1`), not just return a static `{ status: 'ok' }`.
   - Resolve filesystem paths from `import.meta.dirname` / `fileURLToPath(import.meta.url)` — **never** `process.cwd()` relative paths like `path.resolve(process.cwd(), '..', 'client', 'dist')`.

### 3.6 Frontend Concurrency & Client-Side Stockfish WASM Rules
1. **Preserve client-side engine execution**: Running Stockfish WASM inside the browser Web Worker (`client/src/lib/analyzer.ts`) keeps server CPU at `0` per analyzing user. **Do not** move engine searches onto the API server without explicit job-queue architecture.
2. **Cache & offload heavy static assets**: `client/public/stockfish/stockfish-17.1-lite-single-03e3232.wasm` is ~7.28 MB. Serve hashed assets and `.wasm` files with `Cache-Control: public, max-age=31536000, immutable`, enable compression (gzip/brotli), and place behind a CDN in multi-user deployments.
3. **Cancel stale network requests**: Every `fetch()` in effects or async handlers (archive search, game detail load, analysis save) MUST forward an `AbortSignal` to prevent slow older responses from overwriting newer UI state and prevent writes/state updates after unmount.
4. **Track per-item mutation state**: Use `Set<number>` (e.g., `deletingIds`), not a single `deletingId: number | null`, so concurrent user actions on multiple rows stay accurate.
5. **Bulletproof Web Worker lifecycle**:
   - Check `typeof Worker !== 'undefined'` before spawning.
   - Reject **both** `init()` and `evaluatePosition()` pending promises on `worker.onerror` and `terminate()` — never leave an unrejectable hanging promise.
   - Enforce a per-ply search timeout so a stalled worker fails cleanly.
   - Always terminate workers in `finally` blocks and on route unmount.
6. **Respect custom starting positions**: Do not hardcode `position startpos` or `new Chess().fen()` when loading PGNs that contain `[FEN "..."]` / `[SetUp "1"]` headers.

---

## 4. Architecture & Code Health Rules

- **File size inspection threshold (~1,000 lines)**: Decompose files approaching or exceeding 1,000 lines *before* adding new features. Current candidates:
  - `client/src/pages/GameReviewPage.tsx` (985 lines) — split into `useGamePlayback`, `useGameAnalysis`, `EvalBar`, `PlayerBar`, `MovesListTab`, `GameInfoTab`, `OpeningTab`, `ReviewDock`.
  - `client/src/styles/global.css` (1,083 lines) — split by layout/page/component modules.
- **Single source of truth for API types**: Do not duplicate contracts separately in `server/src/types.ts` and `client/src/types.ts`; share via a workspace package or generated schema types.
- **Avoid unnecessary re-computation**: Precompute derived per-ply structures (e.g., remaining clocks per ply) inside `useMemo` rather than looping on every `currentPly` tick. Use route-level `React.lazy()` code splitting when adding heavy routes.
- **Dead code & dependency hygiene**:
  - Do not leave inert controls (e.g., placeholder buttons with no handlers) or unused dependencies (`client/package.json` lists `"stockfish": "^17.1.0"` with zero imports while serving static files from `client/public/stockfish/`).
  - Always flag orphaned code explicitly and confirm before deleting ambiguous items.

---

## 5. Testing & Pre-PR Verification Gates

1. **Test every contract & failure path**, not just the happy path:
   - API endpoints: `GET /api/games` (filters, pagination, empty, no `pgn` in list), `GET /api/games/:id` (400/404), `POST /api/games/manual` (invalid PGN, invalid `playedAt`, `NaN` rating, oversized body, empty moves), `POST /api/games/sync-chesscom` (mocked 200/404/429/500/timeout + deduplication + request coalescing), `POST /api/games/:id/analysis` (duplicate ply, `NaN`, missing fields, non-existent game, concurrent delete/write race), `DELETE /api/games/:id` (cascade delete of `move_analyses`).
   - Client logic: `analyzer.ts` (init error, cancel during init, cancel during eval, custom FEN), `openings.ts`, `api.ts` (abort signal & error body parsing).
   - Security/tenant tests (once auth exists): cross-user read, overwrite, delete must all fail with `403`/`404`.
2. **Verify mutation sensitivity**: When adding a guard or validation branch, mentally (or temporarily) invert one condition and confirm a test fails. A mutation that stays green indicates a missing test case.
3. **Mandatory Review Checks**:
   - Follow the Five-Axis Review (Correctness, Readability & Simplicity, Architecture, Security, Performance).
   - Tag findings with severity: **Critical**, *(no prefix / Required)*, **Optional / Consider**, **Nit**, **FYI**.
   - Run `npm test` (or `npm.cmd test`) and `npm run build` (or `npm.cmd run build`) and record exact results in the PR description.
