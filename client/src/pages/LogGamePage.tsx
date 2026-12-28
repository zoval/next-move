import { useEffect, useMemo, useRef, useState, type KeyboardEvent } from 'react';
import { useNavigate } from 'react-router-dom';
import { Chess } from 'chess.js';
import { Chessboard } from 'react-chessboard';
import { useContainerWidth } from '../hooks/useContainerWidth';
import { usePrefersReducedMotion } from '../hooks/usePrefersReducedMotion';
import { saveManualGame } from '../lib/api';
import type { GameResult } from '../types';

type EntryMode = 'board' | 'pgn';

const ENTRY_MODES: EntryMode[] = ['board', 'pgn'];
const BOARD_LIGHT_SQUARE_STYLE = { backgroundColor: 'var(--board-light)' };
const BOARD_DARK_SQUARE_STYLE = { backgroundColor: 'var(--board-dark)' };

function cloneChessFromPgn(pgn: string): Chess {
  const clone = new Chess();
  if (pgn) clone.loadPgn(pgn);
  return clone;
}

// Manual Game Logger (/log): Stockfish must never be imported or instantiated on this route.
export function LogGamePage() {
  const navigate = useNavigate();
  const reducedMotion = usePrefersReducedMotion();
  const { ref: boardFrameRef, width: boardWidth } = useContainerWidth(480);
  const [entryMode, setEntryMode] = useState<EntryMode>('board');
  const [game, setGame] = useState<Chess>(() => new Chess());
  const [pgnText, setPgnText] = useState('');
  const [orientation, setOrientation] = useState<'white' | 'black'>('white');

  const [whitePlayer, setWhitePlayer] = useState('');
  const [blackPlayer, setBlackPlayer] = useState('');
  const [whiteRating, setWhiteRating] = useState('');
  const [blackRating, setBlackRating] = useState('');
  const [result, setResult] = useState<GameResult>('1-0');
  const [timeControl, setTimeControl] = useState('');
  const [playedAt, setPlayedAt] = useState(() => new Date().toISOString().slice(0, 10));

  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const tabRefs = useRef<Record<EntryMode, HTMLButtonElement | null>>({
    board: null,
    pgn: null,
  });

  useEffect(() => {
    document.title = 'Log Completed Game | Next Move';
  }, []);

  const history = game.history();

  const moveRows = useMemo(() => {
    const rows: { num: number; white: string; black?: string }[] = [];
    for (let i = 0; i < history.length; i += 2) {
      rows.push({
        num: Math.floor(i / 2) + 1,
        white: history[i],
        black: history[i + 1],
      });
    }
    return rows;
  }, [history]);

  const handleModeKeyDown = (event: KeyboardEvent<HTMLButtonElement>) => {
    const idx = ENTRY_MODES.indexOf(entryMode);
    let nextIdx = idx;
    if (event.key === 'ArrowRight' || event.key === 'ArrowLeft') {
      event.preventDefault();
      nextIdx = (idx + 1) % ENTRY_MODES.length;
    } else if (event.key === 'Home') {
      event.preventDefault();
      nextIdx = 0;
    } else if (event.key === 'End') {
      event.preventDefault();
      nextIdx = ENTRY_MODES.length - 1;
    } else {
      return;
    }
    const nextMode = ENTRY_MODES[nextIdx];
    setEntryMode(nextMode);
    tabRefs.current[nextMode]?.focus();
  };

  const onPieceDrop = (sourceSquare: string, targetSquare: string): boolean => {
    if (entryMode !== 'board' || saving) return false;
    const clone = cloneChessFromPgn(game.pgn());

    try {
      const moved = clone.move({
        from: sourceSquare,
        to: targetSquare,
        promotion: 'q',
      });
      if (!moved) return false;
      setGame(clone);
      setPgnText(clone.pgn());
      setError(null);
      return true;
    } catch {
      return false;
    }
  };

  const handleUndo = () => {
    const clone = cloneChessFromPgn(game.pgn());
    clone.undo();
    setGame(clone);
    setPgnText(clone.pgn());
  };

  const handleReset = () => {
    setGame(new Chess());
    setPgnText('');
    setError(null);
  };

  const handleLoadPgnPreview = (value: string) => {
    setPgnText(value);
    if (!value.trim()) {
      setGame(new Chess());
      return;
    }
    const parsed = new Chess();
    try {
      parsed.loadPgn(value);
      setGame(parsed);
      setError(null);

      const headers = parsed.header();
      if (headers.White && !whitePlayer) setWhitePlayer(headers.White);
      if (headers.Black && !blackPlayer) setBlackPlayer(headers.Black);
      if (
        headers.Result === '1-0' ||
        headers.Result === '0-1' ||
        headers.Result === '1/2-1/2'
      ) {
        setResult(headers.Result);
      }
      if (headers.TimeControl && !timeControl) setTimeControl(headers.TimeControl);
    } catch {
      // Keep raw PGN text so the user can finish typing or pasting.
    }
  };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);

    const finalPgn = (entryMode === 'pgn' ? pgnText : game.pgn()).trim();
    if (!finalPgn) {
      setError('Record at least one move on the board or paste a valid PGN before saving.');
      return;
    }

    const validator = new Chess();
    try {
      validator.loadPgn(finalPgn);
    } catch {
      setError('The PGN notation is invalid. Please check the moves and try again.');
      return;
    }

    if (validator.history().length === 0) {
      setError('A completed game needs at least one legal move.');
      return;
    }

    setSaving(true);
    try {
      const saved = await saveManualGame({
        whitePlayer: whitePlayer.trim() || 'White',
        blackPlayer: blackPlayer.trim() || 'Black',
        whiteRating: whiteRating ? Number(whiteRating) : null,
        blackRating: blackRating ? Number(blackRating) : null,
        result,
        timeControl: timeControl.trim() || null,
        playedAt,
        pgn: finalPgn,
      });
      navigate(`/games/${saved.id}`);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to save manual game.');
    } finally {
      setSaving(false);
    }
  };

  return (
    <main id="main-content" className="workspace-grid" tabIndex={-1}>
      <section className="board-column" aria-label="Interactive move logging board">
        <div className="board-stage">
          <div className="board-frame" ref={boardFrameRef}>
            <Chessboard
              id="manual-log-board"
              boardWidth={Math.max(220, boardWidth - 2)}
              position={game.fen()}
              boardOrientation={orientation}
              onPieceDrop={onPieceDrop}
              arePiecesDraggable={entryMode === 'board' && !saving}
              customLightSquareStyle={BOARD_LIGHT_SQUARE_STYLE}
              customDarkSquareStyle={BOARD_DARK_SQUARE_STYLE}
              animationDuration={reducedMotion ? 0 : 140}
            />
          </div>

          <div className="board-controls-row">
            <button
              type="button"
              className="btn btn-subtle btn-sm"
              onClick={handleUndo}
              disabled={saving || history.length === 0 || entryMode !== 'board'}
            >
              Undo Move
            </button>
            <button
              type="button"
              className="btn btn-subtle btn-sm"
              onClick={() =>
                setOrientation((prev) => (prev === 'white' ? 'black' : 'white'))
              }
              disabled={saving}
            >
              Flip Board
            </button>
            <button
              type="button"
              className="btn btn-subtle btn-sm"
              onClick={handleReset}
              disabled={saving || (history.length === 0 && !pgnText)}
            >
              Reset
            </button>
          </div>
        </div>
      </section>

      <section className="panel-column log-panel" aria-label="Manual game details">
        <div className="log-header">
          <h1>Log Completed Game</h1>
          <p>
            Record moves from an over-the-board or finished match. Stockfish review unlocks
            only after you save the completed game.
          </p>
        </div>

        <div className="mode-switch" role="tablist" aria-label="Move entry method">
          <button
            ref={(el) => {
              tabRefs.current.board = el;
            }}
            type="button"
            role="tab"
            id="log-tab-board"
            aria-selected={entryMode === 'board'}
            aria-controls="log-entry-panel"
            tabIndex={entryMode === 'board' ? 0 : -1}
            className={`mode-switch-btn${entryMode === 'board' ? ' active' : ''}`}
            onClick={() => setEntryMode('board')}
            onKeyDown={handleModeKeyDown}
            disabled={saving}
          >
            Interactive Board
          </button>
          <button
            ref={(el) => {
              tabRefs.current.pgn = el;
            }}
            type="button"
            role="tab"
            id="log-tab-pgn"
            aria-selected={entryMode === 'pgn'}
            aria-controls="log-entry-panel"
            tabIndex={entryMode === 'pgn' ? 0 : -1}
            className={`mode-switch-btn${entryMode === 'pgn' ? ' active' : ''}`}
            onClick={() => setEntryMode('pgn')}
            onKeyDown={handleModeKeyDown}
            disabled={saving}
          >
            Paste PGN
          </button>
        </div>

        {error && (
          <div className="banner-error" role="alert">
            {error}
          </div>
        )}

        <div
          id="log-entry-panel"
          role="tabpanel"
          aria-labelledby={entryMode === 'board' ? 'log-tab-board' : 'log-tab-pgn'}
        >
          {entryMode === 'pgn' ? (
            <div className="form-field">
              <label htmlFor="pgn-textarea">PGN Moves</label>
              <textarea
                id="pgn-textarea"
                className="textarea-field"
                placeholder="1. e4 e5 2. Nf3 Nc6 3. Bb5 a6 ..."
                value={pgnText}
                onChange={(e) => handleLoadPgnPreview(e.target.value)}
                disabled={saving}
              />
            </div>
          ) : (
            <div className="form-field">
              <span id="recorded-moves-label" className="field-label">
                Recorded Moves ({history.length} plies)
              </span>
              <div
                className="mini-scoresheet"
                role="region"
                aria-labelledby="recorded-moves-label"
                aria-live="polite"
              >
                {moveRows.length === 0 ? (
                  <span className="scoresheet-empty">
                    Drag pieces on the board to record moves.
                  </span>
                ) : (
                  moveRows.map((row) => (
                    <span key={row.num} className="scoresheet-move">
                      <strong className="scoresheet-num">{row.num}.</strong>{' '}
                      {row.white} {row.black ?? ''}
                    </span>
                  ))
                )}
              </div>
            </div>
          )}
        </div>

        <form className="form-grid" onSubmit={handleSubmit}>
          <div className="form-row-2">
            <div className="form-field">
              <label htmlFor="white-player">White Player</label>
              <input
                id="white-player"
                type="text"
                className="input-field"
                placeholder="White player name"
                value={whitePlayer}
                onChange={(e) => setWhitePlayer(e.target.value)}
                disabled={saving}
              />
            </div>
            <div className="form-field">
              <label htmlFor="white-rating">White Rating (Optional)</label>
              <input
                id="white-rating"
                type="number"
                className="input-field"
                placeholder="e.g. 1400"
                value={whiteRating}
                onChange={(e) => setWhiteRating(e.target.value)}
                disabled={saving}
              />
            </div>
          </div>

          <div className="form-row-2">
            <div className="form-field">
              <label htmlFor="black-player">Black Player</label>
              <input
                id="black-player"
                type="text"
                className="input-field"
                placeholder="Black player name"
                value={blackPlayer}
                onChange={(e) => setBlackPlayer(e.target.value)}
                disabled={saving}
              />
            </div>
            <div className="form-field">
              <label htmlFor="black-rating">Black Rating (Optional)</label>
              <input
                id="black-rating"
                type="number"
                className="input-field"
                placeholder="e.g. 1420"
                value={blackRating}
                onChange={(e) => setBlackRating(e.target.value)}
                disabled={saving}
              />
            </div>
          </div>

          <div className="form-row-2">
            <div className="form-field">
              <label htmlFor="game-result">Completed Result</label>
              <select
                id="game-result"
                className="select-field"
                value={result}
                onChange={(e) => setResult(e.target.value as GameResult)}
                disabled={saving}
              >
                <option value="1-0">1-0 (White won)</option>
                <option value="0-1">0-1 (Black won)</option>
                <option value="1/2-1/2">1/2-1/2 (Draw)</option>
              </select>
            </div>
            <div className="form-field">
              <label htmlFor="game-date">Date Played</label>
              <input
                id="game-date"
                type="date"
                className="input-field"
                value={playedAt}
                onChange={(e) => setPlayedAt(e.target.value)}
                disabled={saving}
              />
            </div>
          </div>

          <div className="form-field">
            <label htmlFor="time-control">Time Control (Optional)</label>
            <input
              id="time-control"
              type="text"
              className="input-field"
              placeholder="e.g. 600 or 180+2"
              value={timeControl}
              onChange={(e) => setTimeControl(e.target.value)}
              disabled={saving}
            />
          </div>

          <button type="submit" className="btn btn-primary btn-full" disabled={saving}>
            {saving ? 'Saving Completed Game...' : 'Save Completed Game'}
          </button>
        </form>
      </section>
    </main>
  );
}
