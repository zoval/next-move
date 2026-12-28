# Next Move: Design System & Fair-Play Specification

## Design Read
Multi-user post-game chess archive and Stockfish WASM study workspace for chess players, in a **Swiss Editorial Chess Poster** visual language, dial `ENERGY 1 / RHYTHM 2 / MOTION 1`.

## Strict Fair-Play Boundary
- Chess.com sync uses `https://api.chess.com/pub/player/{username}/games/{YYYY}/{MM}` (finished games only).
- Manual Game Logger (`/log`) and authentication gate (`/`) never import, initialize, or execute Stockfish.
- Post-Game Reviewer (`/games/:id`) runs Stockfish WASM exclusively on games persisted with `status = 'completed'`.
- Post-game eval bar reflects stored per-ply evaluations of completed games only (never live hints during move entry).

## Palette Tokens (1:1 with `client/src/styles/tokens.css`)

### Light Mode (Default: Sage-Celadon & Slate-Indigo)
- `--bg-canvas`: `#cbd5c5`
- `--bg-surface`: `#d6dfd1`
- `--bg-elevated`: `#dfe7da`
- `--bg-row-hover`: `#d8e1d3`
- `--bg-row-active`: `#c0ccb9`
- `--ink-primary`: `#272a4d` (high-contrast deep indigo for WCAG AA body text)
- `--ink-accent`: `#46497a` (editorial headings, primary CTA, active underlines, `NM` monogram)
- `--ink-accent-hover`: `#353864`
- `--ink-on-accent`: `#edf2ea`
- `--ink-on-danger`: `#edf2ea` (`7.32:1` on `--cls-blunder`)
- `--ink-muted`: `#434766`
- `--border-hairline`: `rgba(70, 73, 122, 0.34)` (passive layout and table dividers only)
- `--border-control`: `#565a87` (`>=3.92:1` WCAG 1.4.11 interactive control boundaries)
- `--border-strong`: `#46497a`
- `--board-light`: `#e1e8dc`
- `--board-dark`: `#5b5f8f`
- `--board-highlight`: `rgba(70, 73, 122, 0.28)`
- `--eval-white`: `#e1e8dc`
- `--eval-black`: `#46497a`
- `--eval-text-on-white`: `#272a4d`
- `--eval-text-on-black`: `#edf2ea`
- `--cls-book`: `#574133`
- `--cls-great`: `#183ea8`
- `--cls-best`: `#115e2d`
- `--cls-excellent`: `#0b5c56`
- `--cls-good`: `#32500e`
- `--cls-inaccuracy`: `#784705`
- `--cls-mistake`: `#963108`
- `--cls-blunder`: `#991b1b`

### Dark Mode (Midnight Indigo & Sage-Celadon)
- `--bg-canvas`: `#171926`
- `--bg-surface`: `#1e2133`
- `--bg-elevated`: `#262a40`
- `--bg-row-hover`: `#22253a`
- `--bg-row-active`: `#2b2f49`
- `--ink-primary`: `#e4eae0`
- `--ink-accent`: `#cbd5c5`
- `--ink-accent-hover`: `#dde5d8`
- `--ink-on-accent`: `#171926`
- `--ink-on-danger`: `#171926` (`9.19:1` on `--cls-blunder`)
- `--ink-muted`: `#a1a6cc`
- `--border-hairline`: `rgba(126, 131, 178, 0.34)` (passive layout and table dividers only)
- `--border-control`: `#7d83b2` (`>=3.59:1` WCAG 1.4.11 interactive control boundaries)
- `--border-strong`: `#cbd5c5`
- `--board-light`: `#b7c4b0`
- `--board-dark`: `#3b3f6b`
- `--board-highlight`: `rgba(203, 213, 197, 0.32)`
- `--eval-white`: `#cbd5c5`
- `--eval-black`: `#3b3f6b`
- `--eval-text-on-white`: `#171926`
- `--eval-text-on-black`: `#e4eae0`
- `--cls-book`: `#d4b89c`
- `--cls-great`: `#7dd3fc`
- `--cls-best`: `#6ee7b7`
- `--cls-excellent`: `#5eead4`
- `--cls-good`: `#bef264`
- `--cls-inaccuracy`: `#fcd34d`
- `--cls-mistake`: `#fdba74`
- `--cls-blunder`: `#fca5a5`

## Typography
- Display / Headings / `NM` Monogram: `Newsreader`, Georgia, serif
- UI / Labels: `Plus Jakarta Sans`, system-ui, sans-serif
- Notation / Clocks / Accuracy / Dates: `IBM Plex Mono`, monospace (`font-variant-numeric: tabular-nums`)

## Structural Rules
- Sharp `0px` to `2px` border radius, crisp 1px Swiss-grid hairlines for passive dividers, `>=3:1` `--border-control` for interactive controls, zero drop shadows, zero decorative glows or pulsing dots.
- Minimum 44px touch target on interactive controls across touch widths (`<=980px`).
- Full keyboard accessibility (`Tab`, `Shift+Tab`, `Enter`/`Space`, `Escape`, `ArrowLeft`/`ArrowRight`, `Home`/`End`, `Space` for auto-play).
