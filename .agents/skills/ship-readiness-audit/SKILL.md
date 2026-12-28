---
name: ship-readiness-audit
description: >-
  Runs Next Move's pre-ship quality, WCAG 2.2 AA contrast, CSP, doc-drift,
  two-pass comment hygiene, and SESSION_CONTEXT.md checkpoint audit. Use before
  declaring UI, refactor, or release work complete.
---

# Next Move Ship-Readiness Audit

Run these five checks in order before declaring any UI, refactor, or release task complete.

## Steps

1. **Git & Ignore Symmetry Check**:
   - Run `git status --short --ignored` and confirm `SESSION_CONTEXT.md`, `.env.*`, `*.db*`, `*.sqlite*`, `*.tsbuildinfo`, and `dist/` are excluded in both `.gitignore` and `.dockerignore` (and `.agents` is excluded in `.dockerignore`).
2. **WCAG 2.2 AA Token & Dual-Source Check**:
   - Confirm every color token in `client/src/styles/tokens.css` matches `DESIGN.md` 1:1.
   - Run a luminance ratio check confirming `>= 4.5:1` for all text and `--cls-*` tokens and `>= 3.0:1` for `--border-control` across `--bg-canvas`, `--bg-surface`, `--bg-elevated`, `--bg-row-hover`, and `--bg-row-active` in both light and dark modes, plus `>= 4.5:1` for `--ink-on-accent` / `--ink-on-danger`.
3. **Fair-Play & CSP Boundary Check**:
   - Confirm `client/src/pages/LogGamePage.tsx` and `client/src/pages/AuthPage.tsx` contain zero references to `stockfish`, `analyzer`, `useGameAnalysis`, or `Worker`.
   - Confirm `client/index.html` contains zero inline `<script>` tags or `on*=` attributes blocked by CSP `script-src 'self' 'wasm-unsafe-eval'`.
4. **Two-Pass Code & Comment Gate**:
   - Pass 1 (`code-simplification`): complete behavior-preserving structural edits, then verify with `npm.cmd test` and `npm.cmd run build`.
   - Pass 2 (`antislop-code`): perform a comments-only pass with zero executable code edits; confirm no comment exceeds 2 lines, no signature echoes or workflow narration remain, and zero em-dashes (`\u2014`) exist in UI, comments, or docs.
5. **Doc Sync, Rule Budget & Rolling Checkpoint**:
   - Confirm `AGENTS.md` stays well below its `24,000`-byte per-file rule cap.
   - Sync `DOCUMENTATION.md` file maps, schemas, and baselines if code changed, and update `SESSION_CONTEXT.md` with the latest verified test/build results.
