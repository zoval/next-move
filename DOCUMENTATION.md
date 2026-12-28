# Next Move: Technical Documentation & Multi-User Scaling Study Guide

> Comprehensive maintenance manual, architecture reference, and concurrency study guide for **Next Move**, updated through the final ship-readiness pass on `final_rev`.
>
> For enforceable rules that future changes and AI agents must follow, see [AGENTS.md](AGENTS.md). For visual tokens and fair-play design specs, see [DESIGN.md](DESIGN.md).

---

## Table of Contents

1. [Overview & Design Philosophy](#1-overview--design-philosophy)
2. [System Architecture & File Map](#2-system-architecture--file-map)
3. [End-to-End Request & Data Lifecycles](#3-end-to-end-request--data-lifecycles)
4. [Database Schema & Storage Internals](#4-database-schema--storage-internals)
5. [Core Domain Algorithms (Study Reference)](#5-core-domain-algorithms-study-reference)
6. [Concurrency & Multi-User Scaling Study Guide](#6-concurrency--multi-user-scaling-study-guide)
7. [Development, Testing & Maintenance Runbook](#7-development-testing--maintenance-runbook)
8. [Shipped Implementation Summary (Phase 1 + Phase 2)](#8-shipped-implementation-summary-phase-1--phase-2)
9. [Container Deployment, Backup & Refactor Summary](#9-container-deployment-backup--refactor-summary)
10. [Final Ship-Readiness Review: Engineering Discoveries & Work Conclusions](#10-final-ship-readiness-review-engineering-discoveries--work-conclusions)

---

## 1. Overview & Design Philosophy

**Next Move** is a full-stack post-game chess review application designed with a **Swiss Editorial Chess Poster** visual language (sage-celadon light theme, midnight-indigo dark theme, crisp 1px hairlines, `Newsreader` + `Plus Jakarta Sans` + `IBM Plex Mono` typography).

The project was initially built as a **single-user personal study tool**. Moving it to serve many concurrent users requires preserving its strongest architectural choice (**client-side Stockfish WASM evaluation**) while hardening persistence, tenancy, caching, error handling, and frontend cancellation.

### Strict Fair-Play Boundary

| Surface | Stockfish Allowed? | Rule |
|---|---|---|
| Games Archive (`/`) | No | Displays persisted game metadata and stored post-game accuracy only. |
| Manual Game Logger (`/log`) | **Never** | Must never import, instantiate, or run Stockfish; accepts moves first and persists only `status = 'completed'` games. |
| Chess.com Sync Modal | No | Fetches completed monthly archives only (`/pub/player/{username}/games/{YYYY}/{MM}`). |
| Post-Game Reviewer (`/games/:id`) | **Yes (post-game only)** | Runs Stockfish 17.1 lite WASM in a browser Web Worker exclusively on persisted completed games. |

---

## 2. System Architecture & File Map

### High-Level Architecture

```mermaid
flowchart TD
    Browser["Browser Client (React 19 + Vite 6)"]
    Worker["Web Worker (Stockfish 17.1 WASM, 7.28 MB)"]
    API["Express 4 API Server (Node.js v24)"]
    DB["SQLite DatabaseSync (WAL mode)"]
    FutureDB["Future: PostgreSQL + PgBouncer"]
    ChessCom["Chess.com Published-Data API"]

    Browser -->|"HTTP /api/games"| API
    Browser -->|"UCI messages (post-game only)"| Worker
    Browser -->|"GET /stockfish/*.wasm"| API
    API -->|"Sync queries (current)"| DB
    API -.->|"Async pooled queries (target)"| FutureDB
    API -->|"HTTPS GET monthly archive"| ChessCom
```

### Complete Source File Map

| Path | Lines | Responsibility |
|---|---|---|
| `package.json` | 15 | Root scripts (`dev`, `build`, `start`, `test`) using `concurrently`. |
| `AGENTS.md` | 126 | Enforced engineering, multi-user concurrency, UI contrast, and two-pass refactoring guardrails. |
| `DESIGN.md` | 73 | Fair-play boundary, 1:1 WCAG 2.2 AA palette tokens, typography, and keyboard spec. |
| `.agents/skills/ship-readiness-audit/SKILL.md` | 30 | Repeatable 5-step pre-ship audit skill (ignore symmetry, WCAG contrast, CSP/fair-play, two-pass comments, checkpoints). |
| `Dockerfile` / `docker-compose.yml` / `.dockerignore` / `.env.example` | 115 | Multi-stage `node:24.21.0-slim` hardened container, loopback Compose config, recursive ignores, and env template. |
| `shared/types.d.ts` | 85 | Single source of truth for shared client/server wire contracts (`AuthUser`, `GameRecord`, `MoveAnalysisRecord`, `PaginatedGamesResponse`, `SaveManualGameInput`, `SaveAnalysisInput`). |
| `client/index.html` | 32 | HTML shell with meta description, `/favicon.svg`, and CSP-safe non-blocking Google Fonts (`media="print"` + `<noscript>`). |
| `client/public/favicon.svg` | 13 | Minimal Swiss Editorial `NM` serif monogram icon (`#46497A` / `#EDF2EA`). |
| `client/public/stockfish/stockfish-17.1-lite-single-03e3232.js` | N/A | 20,672 B Stockfish WASM worker loader script. |
| `client/public/stockfish/stockfish-17.1-lite-single-03e3232.wasm` | N/A | 7,280,741 B (~7.28 MB) single-threaded Stockfish 17.1 lite WASM binary. |
| `client/vite.config.ts` | 15 | Vite 6 config on `:5173` proxying `/api` to `http://localhost:3001`. |
| `client/src/main.tsx` | 23 | React 19 root mount, ordered CSS module imports, and CSP-safe Google Fonts stylesheet activation. |
| `client/src/App.tsx` | 77 | Theme state (`localStorage`), skip-to-main link, `ErrorBoundary`, `BrowserRouter`, auth-gated routes, and semantic `<footer>`. |
| `client/src/types.ts` | 13 | Re-exports shared wire types from `shared/types.d.ts`. |
| `client/src/context/AuthContext.tsx` | 99 | Session bootstrap (`/api/auth/me`), `login`, `register`, `logout`, and mid-session `401` sign-out handler. |
| `client/src/components/ErrorBoundary.tsx` | 68 | Top-level React error boundary with accessible `role="alert"` recovery actions. |
| `client/src/components/Navbar.tsx` | 87 | Top navigation bar (`NM` monogram, `aria-current="page"` links, user label, sign-out, theme toggle). |
| `client/src/components/SyncChessComModal.tsx` | 240 | Accessible modal (`role="dialog"`, `Tab` focus trap, focus restore, open-transition reset) for Chess.com monthly sync. |
| `client/src/components/review/constants.ts` | 172 | Pure review helpers (`parseGameForReview`, `buildFullMoveRows`, `resolvePgnStartFen`, `getFenTurn`, `formatAccuracy`, `createEmptyClassificationCounts`, `isSafeHttpsUrl`). |
| `client/src/components/review/EvalBar.tsx` | 47 | Accessible `role="meter"` post-game evaluation bar. |
| `client/src/components/review/PlayerBar.tsx` | 38 | Player header with initials avatar, rating, and remaining clock readout. |
| `client/src/components/review/MovesListTab.tsx` | 187 | Scrollable scoresheet with `MoveCellButton`, classification markers, and dual `TimeBarRow` thinking bars. |
| `client/src/components/review/GameInfoTab.tsx` | 110 | Accuracy summary, classification breakdown table (`<caption>` + `scope="col"`), and safe Chess.com link. |
| `client/src/components/review/OpeningTab.tsx` | 46 | Detected ECO opening name, matched book sequence, and first out-of-book ply. |
| `client/src/components/review/ReviewDock.tsx` | 187 | Sticky playback transport bar, Stockfish `role="progressbar"` status, accuracy summary, and PGN copy/export actions. |
| `client/src/hooks/useContainerWidth.ts` | 29 | Callback-ref + `ResizeObserver` hook for responsive chessboard sizing. |
| `client/src/hooks/useGameAnalysis.ts` | 70 | Client-side Stockfish analysis runner with `AbortController` cancellation and persistence. |
| `client/src/hooks/useGamePlayback.ts` | 93 | Ply state, autoplay timer, and keyboard navigation (`ArrowLeft`/`ArrowRight`/`Home`/`End`/`Space`, guarded against form/tab focus). |
| `client/src/hooks/usePrefersReducedMotion.ts` | 24 | Subscribes to `prefers-reduced-motion: reduce` to disable JS chessboard piece animation (`animationDuration={0}`). |
| `client/src/lib/api.ts` | 193 | Typed `fetch` wrapper with `credentials: 'include'`, `AbortSignal`, `AbortError` rethrow, and `401` sign-out hook. |
| `client/src/lib/analyzer.ts` | 315 | `StockfishUciClient` Web Worker wrapper (`15s` init / `30s` ply timeouts, `failPending`, custom `[FEN]`) + `runPostGameAnalysis`. |
| `client/src/lib/classification.ts` | 118 | Lichess win-probability sigmoid, accuracy decay, 8-tier move classification, eval formatting. |
| `client/src/lib/openings.ts` | 95 | Longest-prefix SAN matcher over 53 ECO opening definitions. |
| `client/src/lib/pgnClockParser.ts` | 127 | Parses `[TimeControl]` and `[%clk ...]` annotations for per-ply remaining/spent clock times. |
| `client/src/pages/AuthPage.tsx` | 206 | Sign In / Create Account gate with WAI-ARIA `tablist`/`tabpanel` and zero Stockfish imports. |
| `client/src/pages/GamesPage.tsx` | 400 | Cursor-paginated archive table, debounced search, `aria-pressed` filters, inline 2-step delete confirmation, and Chess.com sync trigger. |
| `client/src/pages/LogGamePage.tsx` | 439 | Manual completed game logger (interactive board or PGN paste, saving lock, WAI-ARIA tabs); zero Stockfish imports. |
| `client/src/pages/GameReviewPage.tsx` | 432 | Post-game replay workspace, WAI-ARIA `tablist`/`tabpanel`, reduced-motion board, and Stockfish review dock. |
| `client/src/styles/tokens.css` | 88 | Light and dark WCAG 2.2 AA color tokens (`--border-control`, `--ink-on-danger`, `--cls-*`), typography, radii. |
| `client/src/styles/{base,archive,workspace,logger,auth,responsive}.css` | 1,621 | Ordered modular stylesheets (`base` 526, `archive` 246, `workspace` 597, `logger` 86, `auth` 73, `responsive` 93). |
| `server/src/index.ts` | 118 | Bootstraps `NextMoveDB`, configures `TRUST_PROXY`, HTTP timeouts (`65s`/`66s`/`30s`), hourly session purge, and graceful shutdown. |
| `server/src/app.ts` | 178 | Express 4 shell: security headers, CORS/CSRF, DB-backed `/api/health`, rate limiters, immutable static serving, unified JSON error handler. |
| `server/src/db.ts` | 515 | `NextMoveDB implements AppRepository` over `node:sqlite` (`WAL`, `busy_timeout=5000`, `withImmediateTransaction`, multi-tenant schema & migration). |
| `server/src/types.ts` | 106 | Re-exports `shared/types.d.ts` and defines `AuthRepository`, `GameRepository`, and `AppRepository`. |
| `server/src/validation.ts` | 509 | Strict boundary validation for auth, pagination cursors, manual PGNs (`MAX_PGN_BYTES`, `MAX_PLIES`), Chess.com sync, and analysis payloads. |
| `server/src/auth/password.ts` | 163 | Async `scrypt` (`N=16384, r=8, p=1`) behind shared FIFO semaphore, cost-cap verification, `timingSafeEqual`, and `dummyVerifyPassword`. |
| `server/src/auth/session.ts` | 77 | 256-bit `base64url` tokens, SHA-256 hashing, prototype-safe RFC 6265 cookie parser, and `HttpOnly; SameSite=Lax` serialization. |
| `server/src/middleware/http.ts` | 26 | Shared Express 4 `asyncHandler`, `noopMiddleware`, and `hasHttpStatusCode` guard. |
| `server/src/middleware/auth.ts` | 73 | `resolveSessionUser`, `requireAuth`, and `csrfOriginCheck` (`Origin` + `Sec-Fetch-Site: cross-site`). |
| `server/src/middleware/rateLimit.ts` | 70 | Bounded fixed-window in-memory IP rate limiter. |
| `server/src/middleware/security.ts` | 123 | `X-Request-Id` JSON logging, CSP (`script-src 'self' 'wasm-unsafe-eval'`), HSTS, and fail-closed CORS allowlist. |
| `server/src/routes/auth.ts` | 149 | `/api/auth/{me,register,login,logout}` with `issueUserSession` rotation. |
| `server/src/routes/games.ts` | 163 | Tenant-scoped `/api/games` CRUD, Chess.com sync, and analysis persistence routes. |
| `server/src/services/chessComService.ts` | 354 | Resilient Chess.com monthly proxy (LRU TTL + `404`-only negative cache, in-flight coalescing, FIFO semaphore, `10s` timeout, `5 MiB` cap). |
| `server/src/utils/semaphore.ts` | 51 | Shared bounded FIFO async semaphore (`createBoundedSemaphore`) used by `scrypt` and Chess.com proxy. |
| `server/src/app.test.ts` / `server/src/utils/semaphore.test.ts` | 2,438 | 59 server Vitest + Supertest tests (auth, tenancy, CSRF, pagination, validation, Chess.com proxy, migration, health failure, semaphore). |
| `client/src/**/*.test.ts` | 1,105 | 52 client Vitest tests (`analyzer` 13, `api` 17, `constants` 15, `classification` 4, `pgnClockParser` 3). |

---

## 3. End-to-End Request & Data Lifecycles

### 3.1 Manual Game Logging (`/log` -> `POST /api/games/manual`)

```mermaid
sequenceDiagram
    participant User
    participant LogPage as "LogGamePage (/log)"
    participant API as "Express (/api/games/manual)"
    participant DB as "SQLite (games)"

    User->>LogPage: Enter moves (board/PGN) + players + result
    LogPage->>LogPage: Validate PGN locally with chess.js (no Stockfish)
    LogPage->>API: POST /api/games/manual
    API->>API: Validate result, non-empty PGN, chess.loadPgn()
    API->>DB: INSERT INTO games (..., status='completed')
    DB-->>API: lastInsertRowid -> SELECT * FROM games
    API-->>LogPage: 201 { game }
    LogPage->>User: Navigate to /games/:id
```

### 3.2 Chess.com Monthly Sync (`SyncChessComModal` -> `POST /api/games/sync-chesscom`)

```mermaid
sequenceDiagram
    participant User
    participant Modal as "SyncChessComModal"
    participant API as "Express (/api/games/sync-chesscom)"
    participant ChessCom as "api.chess.com"
    participant DB as "SQLite (games)"

    User->>Modal: Submit username, year, month
    Modal->>API: POST /api/games/sync-chesscom
    API->>API: Validate username + year/month range
    API->>ChessCom: GET /pub/player/{user}/games/{YYYY}/{MM}
    ChessCom-->>API: JSON { games: [...] }
    API->>API: Filter standard chess + valid result + PGN
    API->>DB: BEGIN -> INSERT OR IGNORE (per game) -> COMMIT
    DB-->>API: { importedCount, skippedCount, importedGames }
    API-->>Modal: 200 SyncChessComResult
    Modal->>User: Refresh archive & display sync notice
```

### 3.3 Post-Game Stockfish WASM Review (`/games/:id`)

```mermaid
sequenceDiagram
    participant User
    participant Review as "GameReviewPage"
    participant Analyzer as "runPostGameAnalysis"
    participant Worker as "Stockfish WASM Worker"
    participant API as "Express (/api/games/:id/analysis)"
    participant DB as "SQLite (games + move_analyses)"

    User->>Review: Click "Game Review"
    Review->>Analyzer: Start analysis (depth=12, AbortSignal)
    Analyzer->>Worker: uci / setoption Threads=1, Hash=32 / isready
    Worker-->>Analyzer: readyok
    Analyzer->>Worker: position startpos -> go depth 12
    Worker-->>Analyzer: info score cp/mate ... bestmove ...
    loop For each ply (1..N)
        alt Checkmate or Draw
            Analyzer->>Analyzer: Assign exact mate/draw eval (skip engine)
        else Normal position
            Analyzer->>Worker: position startpos moves ... -> go depth 12
            Worker-->>Analyzer: info score ... bestmove ...
        end
        Analyzer->>Analyzer: classifyMove() & update progress callback
    end
    Analyzer->>Worker: terminate() (in finally)
    Analyzer-->>Review: { whiteAccuracy, blackAccuracy, moves }
    Review->>API: POST /api/games/:id/analysis
    API->>DB: BEGIN -> DELETE old -> INSERT moves -> UPDATE games -> COMMIT
    DB-->>API: Updated { game, analyses }
    API-->>Review: 200 { game, analyses }
    Review->>User: Render Eval Bar, markers & accuracy table
```

---

## 4. Database Schema & Storage Internals

### Entity-Relationship Diagram (Shipped Multi-Tenant Schema)

```mermaid
erDiagram
    users ||--o{ sessions : "owns (ON DELETE CASCADE)"
    users ||--o{ games : "owns (ON DELETE CASCADE)"
    games ||--o{ move_analyses : "has (ON DELETE CASCADE)"
    users {
        TEXT id PK "UUID"
        TEXT username "NOT NULL"
        TEXT username_lower UK "NOT NULL UNIQUE"
        TEXT password_hash "scrypt$N$r$p$salt$hash"
        TEXT created_at "DEFAULT datetime('now')"
    }
    sessions {
        TEXT token_hash PK "SHA-256 of 256-bit token"
        TEXT user_id FK "NOT NULL -> users.id"
        TEXT expires_at "ISO-8601 (toISOString)"
        TEXT created_at "DEFAULT datetime('now')"
    }
    games {
        INTEGER id PK "AUTOINCREMENT"
        TEXT user_id FK "NOT NULL -> users.id"
        TEXT source "CHECK ('chesscom', 'manual')"
        TEXT external_url "UNIQUE(user_id, external_url)"
        TEXT white_player "NOT NULL"
        TEXT black_player "NOT NULL"
        INTEGER white_rating "nullable"
        INTEGER black_rating "nullable"
        TEXT result "CHECK ('1-0', '0-1', '1/2-1/2')"
        TEXT time_control "nullable"
        TEXT time_class "nullable"
        TEXT played_at "ISO timestamp NOT NULL"
        TEXT pgn "Full PGN text NOT NULL"
        TEXT status "DEFAULT 'completed' CHECK (='completed')"
        REAL white_accuracy "nullable"
        REAL black_accuracy "nullable"
        TEXT analyzed_at "nullable"
        TEXT created_at "DEFAULT datetime('now')"
    }
    move_analyses {
        INTEGER id PK "AUTOINCREMENT"
        INTEGER game_id FK "NOT NULL -> games.id"
        INTEGER ply "NOT NULL (UNIQUE with game_id)"
        TEXT san "NOT NULL"
        TEXT uci "NOT NULL"
        TEXT side "CHECK ('w', 'b')"
        TEXT classification "8-value CHECK constraint"
        INTEGER eval_cp "nullable (White perspective)"
        INTEGER eval_mate "nullable (White perspective)"
        REAL win_prob_loss "NOT NULL"
        REAL accuracy "NOT NULL"
    }
```

### Active & Future Indexes

| Index | Status | Purpose |
|---|---|---|
| `idx_sessions_user_id ON sessions(user_id)` | Active | Fast session lookup/cascade cleanup per user. |
| `idx_sessions_expires_at ON sessions(expires_at)` | Active | Bounds hourly `DELETE FROM sessions WHERE expires_at <= ?` sweeps. |
| `idx_games_user_played_at_id ON games(user_id, played_at DESC, id DESC)` | Active | Covers tenant-scoped keyset pagination on `/api/games`. |
| `idx_games_user_source_played_at ON games(user_id, source, played_at DESC, id DESC)` | Active | Covers source-filtered archive views without extra sorting. |
| `UNIQUE(game_id, ply)` on `move_analyses` | Active | Enforces ply uniqueness and covers detail `ORDER BY ply ASC` (redundant `idx_move_analyses_game_id` dropped). |
| FTS5 / Postgres `pg_trgm` GIN on player names | Deferred (Phase 3) | Upgrade path if archive size outgrows escaped `LIKE '%search%'`. |

### Understanding SQLite Behavior Under Concurrency (Shipped Hardening Notes)

- **`PRAGMA foreign_keys = ON;` + `PRAGMA busy_timeout = 5000;` before `PRAGMA journal_mode = WAL;`**: Setting `busy_timeout = 5000` before switching into WAL ensures concurrent startup waits on locks rather than failing immediately with `SQLITE_BUSY`.
- **`PRAGMA synchronous = NORMAL;`**: Safe against application crashes in WAL mode while avoiding per-commit `fsync` stalls.
- **`BEGIN IMMEDIATE` via `NextMoveDB.withImmediateTransaction`**: Acquires the write lock upfront so two writers never deadlock on deferred read-to-write lock upgrades. Schema migrations toggle `PRAGMA foreign_keys = OFF` outside the transaction because SQLite ignores `foreign_keys` changes inside open transactions.
- **ISO-8601 Expiry Comparison**: `sessions.expires_at` stores JS `.toISOString()` (`T`/`Z`), so expiry queries bind `new Date().toISOString()` instead of SQLite `datetime('now')`.
- **Single-Node Boundary (`DatabaseSync`)**: Node.js runs `DatabaseSync` calls synchronously on the event loop; `AppRepository` keeps route code decoupled so horizontal scaling can swap to pooled PostgreSQL without route rewrites.

---

## 5. Core Domain Algorithms (Study Reference)

### 5.1 Stockfish UCI Protocol & Perspective Normalization (`client/src/lib/analyzer.ts`)

1. **Initialization**: Sends `uci`, `setoption name Threads value 1`, `setoption name Hash value 32`, and waits for `readyok`.
2. **Position Evaluation**: Sends `position startpos moves <uci...>` and `go depth 12`.
3. **Score Parsing & Perspective Sign Flip**:
   - UCI always reports `score cp` and `score mate` from the **side-to-move's** perspective.
   - `StockfishUciClient` normalizes every score to **White's perspective**:
     ```ts
     const sign = this.sideToMove === 'w' ? 1 : -1;
     // mateMatch -> Number(mateMatch[1]) * sign
     // cpMatch   -> Number(cpMatch[1]) * sign
     ```
   - `eval_cp` and `eval_mate` in SQLite are therefore always stored from **White's perspective** (`+` favors White, `-` favors Black).
4. **Custom Starting Positions**: Uses `resolvePgnStartFen(chess, verboseMoves)` (`client/src/components/review/constants.ts`) and sends `position fen ${startFen}` when non-standard so `[FEN]` / `[SetUp "1"]` and Black-first PGNs analyze and replay accurately.

### 5.2 Win Probability, Accuracy & Move Classification (`client/src/lib/classification.ts`)

1. **Lichess Win-Probability Sigmoid** (clamped to `[-10000, 10000]` cp):
   $$W(cp) = 50 + 50 \cdot \left(\frac{2}{1 + e^{-0.00368208 \cdot cp}} - 1\right)$$
   - `cp = 0` -> `50.0%`
   - `cp = +300` -> `~75.1%`
   - `cp = -300` -> `~24.9%`
2. **Mate-to-CP Mapping** (`evalToSideCp`): Mate for moving side -> `+10000`, mate against -> `-10000`, `mate === 0` -> `-10000`.
3. **Win-Probability Loss**: $\Delta W = \max(0, \text{round}((W_{\text{before}} - W_{\text{after}}) \cdot 100) / 100)$.
4. **Per-Move Accuracy Decay**:
   $$A(\Delta W) = \text{clamp}\left(103.1668 \cdot e^{-0.04354 \cdot \Delta W} - 3.1669,\ 0,\ 100\right)$$
   Player accuracy is the arithmetic mean of per-move accuracies for each side.
5. **8-Tier Classification Rules** (evaluated in order):

| Tier | Condition | Accuracy Floor |
|---|---|---|
| `book` | `isBookMove && winProbLoss <= 3.0` | `>= 95` |
| `great` | Engine best move AND `35 <= winBefore <= 72` AND `|beforeCp| >= 120` | `>= 98` |
| `best` | Engine best move OR `winProbLoss <= 0.5` | `>= 96` |
| `excellent` | `winProbLoss <= 2.0` | formula |
| `good` | `winProbLoss <= 5.0` | formula |
| `inaccuracy` | `winProbLoss <= 10.0` | formula |
| `mistake` | `winProbLoss <= 20.0` | formula |
| `blunder` | `winProbLoss > 20.0` | formula |

### 5.3 PGN Clock Parsing (`client/src/lib/pgnClockParser.ts`)

- Parses `[TimeControl]` (e.g., `"600"`, `"180+2"`). Daily formats containing `/` (`"1/86400"`) disable per-move clock diffs.
- Extracts all `[%clk H:MM:SS.d]` / `[%clk MM:SS]` tokens sequentially by ply index.
- Tracks `prevWhite` and `prevBlack` remaining seconds independently.
- Calculates move thinking time with increment added starting from move 2 (`ply >= 2`):
  `spent = max(0, round((prev + inc - remaining) * 10) / 10)`.

### 5.4 Opening Prefix Matcher (`client/src/lib/openings.ts`)

- Performs a linear scan over 53 hardcoded `OpeningEntry` records and keeps the match with the longest SAN move prefix (`bookPlies`).
- Time complexity is $O(M \cdot L)$ where $M=53$, $L \le 10$ (negligible; a larger ECO catalog of thousands of lines should switch to a trie or map lookup).

---

## 6. Concurrency & Multi-User Scaling Study Guide

### 6.1 How the Current Architecture Breaks Under Load

| Concurrent Users | Symptom | Exact Root Cause |
|---|---|---|
| **~2–5 users** | Users see, overwrite, or delete each other's games; Chess.com sync skips games another user already imported. | No auth, no `user_id`, global `external_url TEXT UNIQUE` (`db.ts:54`, `routes/games.ts:21-202`). |
| **~10–30 users** | Chess.com sync starts failing globally with HTTP 429 or hanging sockets. | Unthrottled `fetch()` with no timeout, no coalescing, no caching, no concurrency limit (`chessComService.ts:60`). |
| **~50–100 users** | High TTFB spikes and event-loop stalls across *all* routes (even `/api/health`). | Synchronous `DatabaseSync` queries + unbounded `SELECT *` shipping full PGNs + `LIKE '%...%'` full scans + synchronous `chess.loadPgn` up to 2 MB (`app.ts:12`, `db.ts:115`). |
| **~100–500 users** | Massive egress bandwidth spike on first load. | Uncached 7.28 MB `stockfish-17.1-lite-single-03e3232.wasm` served directly by Express without `immutable` headers or CDN (1,000 cold users = ~7.28 GB origin egress). |
| **Horizontal scale (2+ servers)** | Immediate corruption/isolation drift and `SQLITE_BUSY`. | Local disk SQLite cannot be shared across stateless containers; `busy_timeout` is unset (`0ms`). |

### 6.2 Current Pattern vs. Multi-User Production Pattern

#### A. Tenant-Scoped Schema & Deduplication
```sql
-- HISTORICAL (single global namespace, collided across users)
external_url TEXT UNIQUE

-- SHIPPED (isolated per user)
user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
UNIQUE (user_id, external_url)
```
Every query adds `AND user_id = ?`, returning `404` when a game does not belong to the authenticated caller.

#### B. Keyset Pagination Without `pgn` Blob in List Endpoint
```ts
// HISTORICAL (unbounded, shipped full PGN for every row)
SELECT * FROM games ${where} ORDER BY played_at DESC, id DESC

// SHIPPED (lightweight projection, composite index, cursor pagination)
SELECT id, source, external_url, white_player, black_player,
       white_rating, black_rating, result, time_control, time_class,
       played_at, status, white_accuracy, black_accuracy, analyzed_at
FROM games
WHERE user_id = $1
  AND ($2::timestamptz IS NULL OR (played_at, id) < ($2, $3))
ORDER BY played_at DESC, id DESC
LIMIT $4; -- server clamps 1 <= limit <= 100
```

#### C. Safe Transactional Write (`saveAnalysis`): Eliminating TOCTOU
```ts
// CURRENT (server/src/db.ts:226-267)
// 1. SELECT outside transaction -> race with DELETE!
// 2. Deferred BEGIN -> lock-upgrade deadlock under concurrent writers!
const existing = this.db.prepare('SELECT * FROM games WHERE id = ?').get(gameId);
this.db.exec('BEGIN');
// ... DELETE old moves, INSERT new moves, UPDATE games

// TARGET (SQLite single-node hardened)
this.db.exec('BEGIN IMMEDIATE');
try {
  const existing = this.db
    .prepare('SELECT id, status FROM games WHERE id = ? AND user_id = ?')
    .get(gameId, userId);
  if (!existing || existing.status !== 'completed') {
    this.db.exec('ROLLBACK');
    return null;
  }
  // Delete, insert validated unique plies, update game accuracy...
  this.db.exec('COMMIT');
} catch (err) {
  this.db.exec('ROLLBACK');
  throw err;
}
```

#### D. In-Flight Request Coalescing + Timeout for Chess.com Sync
```ts
const inFlight = new Map<string, Promise<InsertGameParams[]>>();

export function fetchChessComCoalesced(
  username: string,
  year: number,
  month: number
): Promise<InsertGameParams[]> {
  const key = `${username.trim().toLowerCase()}:${year}:${month}`;
  const existing = inFlight.get(key);
  if (existing) return existing;

  const task = fetchWithTimeoutAndCache(username, year, month)
    .finally(() => inFlight.delete(key));
  inFlight.set(key, task);
  return task;
}

// Inside fetch:
const response = await fetch(url, {
  signal: AbortSignal.timeout(10_000),
  headers: {
    'User-Agent': 'NextMoveApp/1.0 (post-game-chess-review)',
    Accept: 'application/json',
  },
});
```
*(In multi-instance deployments, back TTL caching, negative 404 caching, and rate limits with Redis.)*

#### E. Client Search `AbortController` & Safe Worker `init()`
```ts
// GamesPage.tsx: cancel superseded archive fetches
useEffect(() => {
  const controller = new AbortController();
  const timer = window.setTimeout(() => {
    void loadGames(controller.signal);
  }, 120);
  return () => {
    window.clearTimeout(timer);
    controller.abort();
  };
}, [loadGames]);

// analyzer.ts: reject init() as well as evaluatePosition() on error/terminate
private rejectPending(err: Error): void {
  if (this.readyReject) {
    const rej = this.readyReject;
    this.readyResolve = null;
    this.readyReject = null;
    rej(err);
  }
  if (this.currentReject) {
    const rej = this.currentReject;
    this.currentResolve = null;
    this.currentReject = null;
    rej(err);
  }
}
```

### 6.3 Phased Migration Roadmap

1. **Phase 1: Single-Node Hardening (Shipped)**
   - Fix Express error middleware, strict validation (including `playedAt`, finite numbers, duplicate `ply`, array caps), `@types/express` alignment, explicit CORS allowlist, security headers, and per-route JSON limits.
   - Harden SQLite (`busy_timeout = 5000`, `synchronous = NORMAL`, `BEGIN IMMEDIATE`, TOCTOU fix, `RETURNING *`).
   - Add pagination without `pgn` on `GET /api/games`.
   - Add `AbortSignal.timeout` + coalescing + rate limiting + TTL cache to `chessComService.ts`.
   - Fix `GameReviewPage` / `GamesPage` / `analyzer.ts` abort and worker rejection bugs, plus graceful shutdown and `import.meta.dirname`.
   - Cache `stockfish-*.wasm` with `immutable` headers.
2. **Phase 2: Multi-Tenancy & Auth (Shipped)**
   - Add `users` table and authentication (`HttpOnly`, `Secure` in prod, `SameSite=Lax` session cookies).
   - Add `user_id NOT NULL`, migrate `UNIQUE(user_id, external_url)`, scope all endpoints, add cross-user authorization tests.
3. **Phase 3: Horizontal Scale (Deferred Until Traffic Outgrows Single-Node SQLite)**
   - Swap `GameRepository` to PostgreSQL with one connection pool per process (`max`, `connectionTimeoutMillis`) and PgBouncer if autoscaling.
   - Move player search to `pg_trgm` GIN index.
   - Move rate limits, Chess.com cache, and negative 404 cache to Redis.
   - Offload Vite static bundle + 7.28 MB Stockfish WASM to a CDN with Brotli/Gzip compression.
   - Add OpenTelemetry/structured logging, p95 latency metrics, and error-rate alerts.

---

## 7. Development, Testing & Maintenance Runbook

### 7.1 Commands

```bash
# Install dependencies (run in root, client/, and server/ if clean clone)
npm install
npm --prefix client install
npm --prefix server install

# Development (API on :3001, Vite on :5173)
npm run dev

# Verification
npm test      # Use npm.cmd test on Windows if PowerShell blocks npm.ps1
npm run build # Builds client/dist and server/dist
```

### 7.2 Verified Baseline (Final Ship-Readiness Pass on `final_rev`)

- **Runtime**: Node.js `v24.21.0`.
- **Tests**: `111/111` passing (`client`: 52 tests in 5 files; `server`: 59 tests in 2 files).
- **Build**: Client Vite bundle `461.29 kB` (`142.06 kB` gzipped, 73 modules), CSS `26.42 kB` (`5.27 kB` gzipped); Server `tsc` clean under `@types/express@^4.17.21`.

### 7.3 Historical Audit Backlog (All 20 Items Resolved Through Phase 1-2 & Final Polish)

| Priority | Location | Issue |
|---|---|---|
| Critical | `server/src/app.ts:18`, `server/src/routes/games.ts:21-202`, `server/src/db.ts:54` | No auth/tenancy; global `external_url UNIQUE`. |
| Critical | `server/src/db.ts:43-45, 189, 242` | Sync `DatabaseSync`, missing `busy_timeout`/`synchronous=NORMAL`, deferred `BEGIN`. |
| Critical | `server/src/app.ts:8-34`, `server/src/routes/games.ts:81, 141-189`, `server/package.json:14,19` | No Express error handler, `Invalid Date` 500, unvalidated analysis fields, Express 4 vs `@types/express` 5 mismatch. |
| Critical | `server/src/db.ts:226-267` | TOCTOU race in `saveAnalysis` (existence check outside transaction). |
| Critical | `server/src/db.ts:94-121` | Unbounded `SELECT *` with `pgn` + leading-wildcard `LIKE '%...%'`. |
| Critical | `server/src/services/chessComService.ts:60`, `server/src/app.ts:12` | No fetch timeout/coalescing/cache/rate limit; 2 MB JSON limit enables sync `loadPgn` DoS. |
| Critical | `server/src/app.ts:11, 21-31` | Wildcard CORS, missing security headers, uncached 7.28 MB WASM. |
| Required | `server/src/index.ts:1-10`, `server/src/app.ts:14-16, 21` | No graceful shutdown/HTTP timeouts, static health check, fragile `process.cwd()` path. |
| Required | `client/src/pages/GamesPage.tsx:28-68` | Missing `AbortController` on search; single `deletingId` state. |
| Required | `client/src/lib/analyzer.ts:75-92, 121-129` | `init()` never rejects on worker error or terminate; no per-ply timeout. |
| Required | `client/src/pages/GameReviewPage.tsx:252-270`, `client/src/lib/api.ts:9-23` | `persistGameAnalysis` lacks `AbortSignal`. |
| Required | `client/src/lib/analyzer.ts:113`, `client/src/pages/GameReviewPage.tsx:114` | Hardcodes `startpos` / `new Chess().fen()`, breaking custom `[FEN]` PGNs. |
| Required | `server/src/db.ts:165-167, 199-214` | N+1 `SELECT` inside `insertGame` / `insertChessComGames` instead of `RETURNING *`. |
| Required | `client/src/pages/GamesPage.tsx:111-118` | Uncommitted dead button (`"Tap for random things"`). |
| Required | `client/src/pages/GameReviewPage.tsx` (985 L), `client/src/styles/global.css` (1,083 L) | Oversized files needing decomposition. |
| Required | `server/src/types.ts`, `client/src/types.ts` | Duplicated API contract types. |
| Optional | `client/package.json:16` | Unused `"stockfish"` npm dependency (static binary served from `public/stockfish/`). |
| Optional | `client/tsconfig.tsbuildinfo` | Build artifact tracked in git. |
| Optional | `client/src/pages/GameReviewPage.tsx:299-313, 379-391` | Unmemoized clock replay loop & `fullMoveRows` recalculation on every ply change. |
| Optional | `client/src/pages/GameReviewPage.tsx:764` | Validate `external_url` scheme (`https:`) before rendering `<a href>`. |

### 7.4 Pre-Launch Production Checklist

- [x] Auth, session cookies (`httpOnly`, `secure` in prod, `sameSite: 'lax'`), and `user_id` ownership verified by negative tests (`401`/`403`/`404`).
- [x] SQLite hardened (`busy_timeout = 5000`, `synchronous = NORMAL`, `BEGIN IMMEDIATE`, `RETURNING *`, `PRAGMA foreign_key_check` on migration); swap behind `GameRepository` to PostgreSQL + PgBouncer if horizontally scaling.
- [x] `GET /api/games` paginated (cap `<= 100`) and omits `pgn`; tenant-scoped composite indexes added (`idx_games_user_played_at_id`, `idx_games_user_source_played_at`).
- [x] Chess.com proxy has rate limiting, `AbortSignal.timeout`, concurrency cap (`2`, queue `20`), request coalescing, and LRU TTL cache (negative-caching `404` only).
- [x] Strict schema validation on all POST bodies + `scrypt` concurrency semaphore (`2`, queue `16`); global JSON error handler hides stack traces.
- [x] Explicit CORS origin allowlist, CSRF origin + `Sec-Fetch-Site` check, and security headers (CSP with `'wasm-unsafe-eval'`, `nosniff`, `DENY`, HSTS in prod, `Referrer-Policy`, `Cache-Control: no-store` on `/api`).
- [x] 7.28 MB Stockfish WASM served with `Cache-Control: public, max-age=31536000, immutable` (place behind CDN + Brotli/Gzip in high-traffic deploys).
- [x] Graceful `SIGINT`/`SIGTERM` shutdown (`closeIdleConnections()` + `db.close()`), hourly expired-session purge, and DB-backed `/api/health` readiness probe.
- [x] Test suite covers happy paths, error paths, constraint violations, IDOR isolation, CSRF, migration, health rejection, semaphore overflow, and client helpers (**111/111 tests passing**).
- [x] `*.tsbuildinfo` added to `.gitignore`, legacy `client/tsconfig.tsbuildinfo` untracked (`3a32f0c`), unused `"stockfish"` npm dependency removed from `client/package.json`, and `@types/express` aligned to `^4.17.21`.
- [x] WCAG 2.2 AA contrast (`>= 4.5:1` text, `>= 3.0:1` interactive borders), keyboard/focus-trap semantics, top-level `ErrorBoundary`, Swiss `NM` SVG favicon, and CSP-safe async font loading verified.
- [ ] Set `NODE_ENV=production`, `CORS_ORIGINS`, `TRUST_PROXY` (if behind a reverse proxy), and `HOST=0.0.0.0` (if containerized) in production deployment config, and pin `node:24.21.0-slim@sha256:<digest>` on a Docker host.

---

## 8. Shipped Implementation Summary (Phase 1 + Phase 2)

> Phases 1 and 2 shipped on hardened SQLite with zero new runtime npm dependencies, followed by the modular refactor, container setup (§9), and final ship-readiness pass (§10).

### Phase 1: Single-Node Hardening
- **Database (`server/src/db.ts`, `server/src/types.ts`)**: Async `GameRepository` abstraction, `busy_timeout = 5000` (before `WAL`), `synchronous = NORMAL`, `BEGIN IMMEDIATE`, TOCTOU check inside `saveAnalysis`, `INSERT ... RETURNING`, keyset pagination omitting `pgn`, `ESCAPE '\\'` `LIKE` escaping, `ping()`, idempotent `close()`.
- **Chess.com Proxy (`server/src/services/chessComService.ts`)**: LRU TTL + negative `404` cache, in-flight coalescing, FIFO outbound semaphore (`2`, max queue `20` → `503`), `AbortSignal.timeout(10_000)` → `504`, `5 MiB` body cap, strict JSON shape & `chess.com` `https:` allowlist, `2_000` game archive cap.
- **API & Security (`server/src/app.ts`, `server/src/index.ts`, `server/src/validation.ts`, `server/src/middleware/security.ts`, `server/src/middleware/rateLimit.ts`)**: Request ID + structured JSON logs, tightened CSP (`script-src 'self' 'wasm-unsafe-eval'`, `worker-src 'self'`, `form-action 'self'`), CORS allowlist (strips `*` and `'null'`), bounded IP rate limiters, per-route JSON limits (`4kb`/`64kb`/`256kb`), `Cache-Control: no-store` on `/api`, `immutable` caching on `/assets` and `/stockfish` (with `404` for missing files), global JSON error handler, default `127.0.0.1` bind, and graceful shutdown (`closeIdleConnections()`).
- **Frontend Concurrency & WASM (`client/src/lib/api.ts`, `client/src/lib/analyzer.ts`, `client/src/pages/GamesPage.tsx`, `client/src/pages/GameReviewPage.tsx`)**: `AbortSignal` propagation (with `AbortError` rethrow on `res.json()`), cursor pagination + `deletingIds: Set<number>`, fixed `loadingMore` abort reset, `failPending()` rejecting both `init()` and `evaluatePosition()` on error/`onmessageerror`/timeout/cancel, custom `[FEN]` replay, O(1) precomputed clocks, memoized `fullMoveRows`, `chess.com` URL guard, sanitized PGN export filename.

### Phase 2: Auth & Multi-Tenancy on Hardened SQLite
- **Auth Primitives (`server/src/auth/password.ts`, `server/src/auth/session.ts`)**: Async `node:crypto` `scrypt` (`N=16384, r=8, p=1`, bounded concurrency semaphore `2` + queue `16` → `503`), `timingSafeEqual`, cache-poison-safe dummy verify for unknown/`!disabled` users, 256-bit `base64url` session tokens stored only as SHA-256 hashes, `HttpOnly; SameSite=Lax; Path=/` (+ `Secure` in prod) cookie, prototype-pollution-safe cookie parser (50-pair cap, exact 43-char token regex).
- **Multi-Tenant Schema & Migration (`server/src/db.ts`)**: `users` + `sessions` tables, `games.user_id NOT NULL` FK, `UNIQUE(user_id, external_url)`, tenant-scoped composite indexes, automatic Phase 1 → Phase 2 table-rebuild migration with `PRAGMA foreign_key_check` verification, strict `user_id = ?` scoping on every query/mutation, `user_id`/`password_hash`/`username_lower` omitted from all API responses.
- **Auth API & CSRF (`server/src/middleware/auth.ts`, `server/src/routes/auth.ts`, `server/src/routes/games.ts`, `server/src/app.ts`)**: `GET /api/auth/me`, `POST /api/auth/register` (revokes prior cookie, `409` on duplicate), `POST /api/auth/login` (rotates cookie, uniform `401`), `POST /api/auth/logout` (deletes session & clears cookie), `requireAuth` on all `/api/games/*`, shared `buildAllowedOriginSet` for CORS + CSRF (`Origin` + `Sec-Fetch-Site: cross-site`), explicit `TRUST_PROXY` support, and hourly expired-session cleanup timer.
- **Frontend Auth & Hygiene (`client/src/context/AuthContext.tsx`, `client/src/pages/AuthPage.tsx`, `client/src/styles/auth.css`, `client/src/components/Navbar.tsx`, `client/src/components/SyncChessComModal.tsx`, `client/src/App.tsx`)**: Session gating, Swiss Editorial Sign In / Create Account card, mid-session `401` auto-sign-out (`setUnauthorizedHandler`), logout navigation reset to `/`, per-user `localStorage` scoping for Chess.com username (`autoComplete="off"`), mobile navbar wrapping at `<= 640px`, and removal of unused `stockfish` npm dependency from `client/package.json`.

### Verification Snapshot (Historical Post-Phase 2 -> Current Final Pass)
- Post-Phase 2 baseline: `92/92` tests (`client`: 37, `server`: 55; 58 Vite modules).
- Current final ship-readiness baseline: **111/111 tests passing** (`client`: 5 files / 52 tests; `server`: 2 files / 59 tests; 73 Vite modules, `461.29 kB` JS / `142.06 kB` gzipped, `26.42 kB` CSS / `5.27 kB` gzipped).
- Strict Fair-Play Boundary confirmed: `LogGamePage.tsx` and `AuthPage.tsx` have zero Stockfish/`analyzer`/`useGameAnalysis`/Worker imports.

---

## 9. Container Deployment, Backup & Refactor Summary

### 9.1 Updated File Map (Refactor & Packaging)

- **Shared API Contract**: `shared/types.d.ts` serves as the single source of truth for domain and API types imported by both `client/src/types.ts` and `server/src/types.ts`.
- **Decomposed `GameReviewPage`**: Extracted playback, engine review, and UI panels from `client/src/pages/GameReviewPage.tsx`:
  - Hooks: `client/src/hooks/useGamePlayback.ts`, `client/src/hooks/useGameAnalysis.ts`.
  - Components: `client/src/components/review/` (`EvalBar.tsx`, `PlayerBar.tsx`, `MovesListTab.tsx`, `GameInfoTab.tsx`, `OpeningTab.tsx`, `ReviewDock.tsx`, `constants.ts`, `constants.test.ts`).
- **Split CSS Modules**: Replaced the monolithic `client/src/styles/global.css` with focused stylesheets under `client/src/styles/`: `base.css`, `archive.css`, `workspace.css`, `logger.css`, and `responsive.css` (alongside `tokens.css` and `auth.css`).
- **Container & Config Files**: `.dockerignore` (recursive `**/` excludes for secrets, DBs, logs, keys, build caches), `Dockerfile` (multi-stage `node:24.21.0-slim`, non-root `USER node`, `/data` only owned by `node`, `--ignore-scripts` on prod deps, native Node `HEALTHCHECK` with `4s` timeout against `/api/health`, exec-form `CMD` for `SIGTERM` graceful shutdown), `docker-compose.yml` (`127.0.0.1` loopback port bind via `BIND_ADDRESS`, `read_only: true`, hardened `/tmp` `tmpfs`, `cap_drop: [ALL]`, `no-new-privileges:true`, `init: true`, memory/PID/log limits, `stop_grace_period: 15s`, persistent `nextmove_data:/data` volume), and `.env.example` (`NODE_ENV`, `BIND_ADDRESS`, `HOST`, `PORT`, `NEXTMOVE_DB_PATH`, `CORS_ORIGINS`, `TRUST_PROXY`).

### 9.2 Docker Build & Compose Operations

Copy `.env.example` to `.env`, set production values (`CORS_ORIGINS`, `TRUST_PROXY`), and manage the single-node deployment with Compose:

```bash
# Build image and start in background (container listens on 3001 internally; host maps ${BIND_ADDRESS:-127.0.0.1}:${PORT:-3001}:3001)
docker compose up -d --build

# Follow structured JSON server logs
docker compose logs -f

# Stop and remove container (named volume nextmove_data is preserved)
docker compose down
```

### 9.3 Reverse Proxy Requirements

Place Next Move behind a TLS-terminating reverse proxy (e.g., Caddy, Nginx, or Cloudflare):

- **TLS termination**: Required in production so `Secure` session cookies and `Strict-Transport-Security` headers operate correctly.
- **Compression**: Enable **Brotli/Gzip** compression for static assets, especially the ~`7.28 MB` `stockfish-17.1-lite-single-03e3232.wasm` binary (served by Express with `Cache-Control: public, max-age=31536000, immutable`).
- **Environment config**: Keep `BIND_ADDRESS=127.0.0.1` (the default in `docker-compose.yml` and `.env.example`) when behind a same-host reverse proxy so plain HTTP is not exposed on `0.0.0.0`. Set `CORS_ORIGINS` to your exact HTTPS origin(s) (no `*` or `null`) and set `TRUST_PROXY=1` (or your proxy's IP/CIDR) so rate limiters read the real client IP.

### 9.4 Online SQLite Backup (`VACUUM INTO`)

Because the container root filesystem is mounted `read_only: true`, stage online backups inside the writable `/data` volume (same filesystem, avoids filling `/tmp` tmpfs), copy off-host, and remove the staging file. Plan for temporary disk usage of roughly **2x the database size** in `/data` while `VACUUM INTO` runs:

```bash
set -euo pipefail
umask 077

# Ensure the staging snapshot is removed even if backup or copy fails
trap 'docker compose exec -T next-move rm -f /data/nextmove-backup.db' EXIT

# Remove any prior staging copy first (VACUUM INTO fails if target exists)
docker compose exec -T next-move rm -f /data/nextmove-backup.db

# Create a consistent online snapshot without stopping the API server
docker compose exec -T next-move node -e "const { DatabaseSync } = require('node:sqlite'); const db = new DatabaseSync('/data/nextmove.db'); try { db.exec('PRAGMA busy_timeout = 5000;'); db.exec(\"VACUUM INTO '/data/nextmove-backup.db'\"); } finally { db.close(); }"

# Copy the snapshot off-host
docker compose cp next-move:/data/nextmove-backup.db ./nextmove-backup.db
```

Verify copied backups periodically with `PRAGMA integrity_check;` and store them off-host with appropriate encryption/access controls.

### 9.5 Rollback Procedure

1. **Stop the current container**: Run `docker compose down` (preserves the `nextmove_data` volume).
2. **Restore database (only if a schema change occurred)**: Copy the verified backup snapshot back into `/data/nextmove.db` inside `<project>_nextmove_data` (remove any stale `nextmove.db-wal` and `nextmove.db-shm` files first so an old WAL is not replayed over the restored database), ensuring `node:node` ownership:
   ```bash
   docker run --rm -v <project>_nextmove_data:/data -v "$PWD":/backup --entrypoint sh --user root next-move -c "rm -f /data/nextmove.db-wal /data/nextmove.db-shm && cp /backup/nextmove-backup.db /data/nextmove.db && chown node:node /data/nextmove.db"
   ```
   *(Replace `<project>` with your Compose project name from `docker volume ls` and `next-move` with your built image name if tagged differently.)*
3. **Redeploy previous version**: Check out the prior git commit or pinned image tag and run `docker compose up -d --build` (or `docker compose up -d` for a prebuilt image).
4. **Verify health**: Confirm `GET /api/health` returns HTTP `200` with `{ "status": "ok", "app": "Next Move", "db": "ok" }`.

---

## 10. Final Ship-Readiness Review: Engineering Discoveries & Work Conclusions

The final pre-ship review on `final_rev` combined UI/accessibility auditing (`antislop` Mode 1 `DURING`), two-pass refactoring (`code-simplification` followed by strictly comments-only `antislop-code`), dependency/ignore hygiene, and `/learn` guardrail persistence.

### 10.1 Critical Bug Fixed: `SyncChessComModal` Error-Wiping Effect Race
- **Discovery**: `client/src/components/SyncChessComModal.tsx` previously placed `[open, loading, onClose]` in the same `useEffect` that ran `setError(null)` and `inputRef.current?.focus()`. Whenever `syncChessComGames` threw an error, the `finally` block flipped `loading` from `true` back to `false`, re-running the effect and immediately clearing the API error banner before the user could read it.
- **Resolution**: Isolated open-transition reset (`wasOpenRef` gating `false -> true` only) from the `keydown` listener, added a `Tab` / `Shift+Tab` focus trap inside `.modal-card`, and restored focus to the opener button on close.

### 10.2 WCAG 2.2 AA Contrast & Token Dual-Source Lock
- **Discovery**: Despite inline comments claiming WCAG AA compliance, luminance math proved that 6 light-mode `--cls-*` tokens (`2.95:1` to `4.42:1`), dark `.btn-danger:hover` (`#ffffff` on `#fca5a5` = `1.90:1`), and `--border-hairline` on interactive inputs/buttons (`1.64:1` light / `1.65:1` dark, failing WCAG 1.4.11 `3:1`) violated contrast standards, while hex values had drifted between `client/src/styles/tokens.css` and `DESIGN.md`.
- **Resolution**: Split passive layout hairlines (`--border-hairline`) from interactive control borders (`--border-control`: `#565a87` light `>=3.92:1`, `#7d83b2` dark `>=3.59:1`), darkened light `--ink-muted` and `--cls-*` tokens to `>=4.55:1` across all 5 light surfaces, added `--ink-on-danger` (`7.32:1` light / `9.19:1` dark), restored `2px` `:focus-visible` outlines on inputs, enforced `>=44px` touch targets at `<=980px`, and locked `DESIGN.md` 1:1 with `tokens.css`.

### 10.3 CSP-Safe Non-Blocking Fonts & Visual Asset Hygiene
- **Discovery**: `client/index.html` had a render-blocking Google Fonts `<link rel="stylesheet">` in `<head>` and no favicon (`404 /favicon.ico`). Using an inline `onload="this.media='all'"` handler would fail under production CSP (`script-src 'self' 'wasm-unsafe-eval'`).
- **Resolution**: Added a sharp Swiss Editorial `NM` serif monogram `client/public/favicon.svg`, loaded Google Fonts with `media="print"` + `<noscript>` fallback in `client/index.html`, and promoted `link.media = 'all'` in `client/src/main.tsx` (100% CSP-compliant).

### 10.4 UI Resilience, Accessibility Semantics & Destructive-Action Safety
- Added top-level `client/src/components/ErrorBoundary.tsx`, skip-to-main link (`#main-content`), semantic `<footer>`, `<h1>` hierarchy across every route/state, route-aware `document.title`, and `aria-current="page"` on primary nav links.
- Replaced single-click unconfirmed row deletion in `GamesPage.tsx` with an inline 2-step `Delete -> Confirm / Cancel` flow (`Escape` cancels, `aria-busy` during request), added `aria-pressed` on filter buttons, and added `<caption className="sr-only">` + `<th scope="col">` to data tables.
- Completed WAI-ARIA `tablist`/`tabpanel` + arrow-key navigation across `AuthPage`, `LogGamePage`, and `GameReviewPage` (guarding `useGamePlayback` against hijacking tab focus), added `usePrefersReducedMotion` (`animationDuration={0}` on `Chessboard`), added `role="progressbar"` on Stockfish analysis progress, locked `/log` inputs during `saving`, and extracted all 20 static `style={{...}}` objects into CSS classes.

### 10.5 Express 4 Type Alignment, Dependency Audit & Two-Pass Refactoring
- **Type Alignment & Audit**: Downgraded `@types/express` in `server/package.json` from `^5.0.0` to `^4.17.21` to match runtime `express@^4.21.2`. `npm.cmd audit` verified **0 production vulnerabilities** (`--omit=dev`); `3` dev-only advisories in `vitest` / `@vitest/mocker` / `tinypool` require a breaking major bump (`vitest@5.1.2`) and are explicitly tracked for an isolated dependency PR.
- **Pass 1 (`code-simplification`)**: Extracted shared `server/src/utils/semaphore.ts` (+3 unit tests) and `server/src/middleware/http.ts` (`asyncHandler`, `noopMiddleware`, `hasHttpStatusCode`), deduplicated `NextMoveDB.withImmediateTransaction` and `buildGamesTableDdl`, unified validation helpers, wired `SaveManualGameInput`/`SaveAnalysisInput` into `client/src/lib/api.ts`, extracted `MoveCellButton`/`TimeBarRow`/`formatAccuracy`/`getFenTurn`/`resolvePgnStartFen`/`cloneChessFromPgn`, removed zero-caller `AuthContext.refreshUser`, `useGamePlayback.setIsPlaying`, and redundant server aliases, and added `/api/health` rejection + `constants.ts` unit tests (`111/111` total).
- **Pass 2 (`antislop-code`, comments-only)**: Trimmed 28 comment violations (removing `>=3`-line signature-echo JSDocs and workflow narration) and added 24 concise 1-2 line 'why' notes on critical concurrency, security, and protocol invariants without touching executable code.
- **Reusable Guardrails (`/learn`)**: Updated `AGENTS.md` (pruned stale pre-Phase-1 references and added §4.1 within the `24,000`-byte cap), created `.agents/skills/ship-readiness-audit/SKILL.md`, fixed `.gitignore` / `.dockerignore` symmetry (`SESSION_CONTEXT.md`, `.env.*`, `.agents`), and established rolling `SESSION_CONTEXT.md` checkpoints after every work slice.
