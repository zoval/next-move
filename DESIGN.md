# Next Move — Design System & Fair-Play Specification

## Design Read
Personal post-game chess study web app for a solo player, in a **Swiss Editorial Chess Poster** visual language, dial `ENERGY 1 / RHYTHM 2 / MOTION 1`.

## Strict Fair-Play Boundary
- Chess.com sync uses `https://api.chess.com/pub/player/{username}/games/{YYYY}/{MM}` (finished games only).
- Manual Game Logger (`/log`) never imports, initializes, or executes Stockfish.
- Post-Game Reviewer (`/games/:id`) runs Stockfish WASM exclusively on games persisted with `status = 'completed'`.
- Post-game eval bar reflects stored per-ply evaluations of completed games only (never live hints during move entry).

## Palette Tokens

### Light Mode (Default — Sage-Celadon & Slate-Indigo)
- `--bg-canvas`: `#CBD5C5`
- `--bg-surface`: `#D6DFD1`
- `--bg-elevated`: `#DFE7DA`
- `--ink-primary`: `#2B2E52` (high-contrast deep indigo for WCAG AA body text)
- `--ink-accent`: `#46497A` (editorial headings, primary CTA, active underlines, `NM` logo)
- `--ink-muted`: `#4E5270`
- `--border-hairline`: `rgba(70, 73, 122, 0.35)`
- `--border-strong`: `#46497A`
- `--board-light`: `#E1E8DC`
- `--board-dark`: `#5B5F8F`
- `--eval-white`: `#E1E8DC`
- `--eval-black`: `#46497A`

### Dark Mode (Midnight Indigo & Sage-Celadon)
- `--bg-canvas`: `#171926`
- `--bg-surface`: `#1E2133`
- `--bg-elevated`: `#262A40`
- `--ink-primary`: `#E3E9DF`
- `--ink-accent`: `#CBD5C5`
- `--ink-muted`: `#A3A8CE`
- `--border-hairline`: `rgba(126, 131, 178, 0.32)`
- `--border-strong`: `#CBD5C5`
- `--board-light`: `#B7C4B0`
- `--board-dark`: `#3B3F6B`
- `--eval-white`: `#CBD5C5`
- `--eval-black`: `#3B3F6B`

## Typography
- Display / Headings / `NM` Monogram: `Newsreader`, Georgia, serif
- UI / Labels: `Plus Jakarta Sans`, system-ui, sans-serif
- Notation / Clocks / Accuracy / Dates: `IBM Plex Mono`, monospace (`font-variant-numeric: tabular-nums`)

## Structural Rules
- Sharp `0px`–`2px` border radius, crisp 1px Swiss-grid hairlines, zero drop shadows, zero decorative glows or pulsing dots.
- Minimum 44px touch target on interactive mobile controls.
- Full keyboard accessibility (`Tab`, `Enter`/`Space`, `Escape`, `ArrowLeft`/`ArrowRight`, `Space` for auto-play).
