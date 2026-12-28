import { useEffect, useRef, useState } from 'react';
import { useAuth } from '../context/AuthContext';
import { syncChessComGames } from '../lib/api';
import type { SyncChessComResult } from '../types';

interface SyncChessComModalProps {
  open: boolean;
  onClose: () => void;
  onSynced: (result: SyncChessComResult) => void;
}

const MONTHS = [
  'January',
  'February',
  'March',
  'April',
  'May',
  'June',
  'July',
  'August',
  'September',
  'October',
  'November',
  'December',
];

const FOCUSABLE_SELECTOR =
  'a[href], button:not(:disabled), input:not(:disabled), select:not(:disabled), textarea:not(:disabled), [tabindex]:not([tabindex="-1"])';

export function SyncChessComModal({
  open,
  onClose,
  onSynced,
}: SyncChessComModalProps) {
  const { user } = useAuth();
  const storageKey = user ? `nextmove_chesscom_user:${user.id}` : 'nextmove_chesscom_user';
  const now = new Date();
  const [username, setUsername] = useState(
    () => localStorage.getItem(storageKey) ?? ''
  );
  const [year, setYear] = useState(now.getFullYear());
  const [month, setMonth] = useState(now.getMonth() + 1);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const inputRef = useRef<HTMLInputElement | null>(null);
  const dialogRef = useRef<HTMLDivElement | null>(null);
  const wasOpenRef = useRef(false);
  const previousFocusRef = useRef<HTMLElement | null>(null);
  const onCloseRef = useRef(onClose);
  onCloseRef.current = onClose;

  useEffect(() => {
    setUsername(localStorage.getItem(storageKey) ?? '');
  }, [storageKey]);

  // Reset error and focus strictly on closed->open transitions so loading=false never clears errors.
  useEffect(() => {
    if (open && !wasOpenRef.current) {
      previousFocusRef.current =
        document.activeElement instanceof HTMLElement ? document.activeElement : null;
      setError(null);
      inputRef.current?.focus();
    } else if (!open && wasOpenRef.current) {
      previousFocusRef.current?.focus();
      previousFocusRef.current = null;
    }
    wasOpenRef.current = open;
  }, [open]);

  useEffect(() => {
    if (!open) return;

    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape' && !loading) {
        e.preventDefault();
        onCloseRef.current();
        return;
      }

      if (e.key === 'Tab' && dialogRef.current) {
        const focusables = Array.from(
          dialogRef.current.querySelectorAll<HTMLElement>(FOCUSABLE_SELECTOR)
        );
        if (focusables.length === 0) return;

        const first = focusables[0];
        const last = focusables[focusables.length - 1];
        const active = document.activeElement;

        if (e.shiftKey && (active === first || !dialogRef.current.contains(active))) {
          e.preventDefault();
          last.focus();
        } else if (!e.shiftKey && (active === last || !dialogRef.current.contains(active))) {
          e.preventDefault();
          first.focus();
        }
      }
    };

    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [open, loading]);

  if (!open) return null;

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    const trimmed = username.trim();
    if (!trimmed) {
      setError('Enter your Chess.com username to sync finished games.');
      return;
    }

    setLoading(true);
    setError(null);
    try {
      localStorage.setItem(storageKey, trimmed);
      const result = await syncChessComGames({ username: trimmed, year, month });
      onSynced(result);
      onClose();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to sync games from Chess.com.');
    } finally {
      setLoading(false);
    }
  };

  const years = Array.from({ length: 8 }, (_, idx) => now.getFullYear() - idx);

  return (
    <div
      className="modal-backdrop"
      role="presentation"
      onClick={(e) => {
        if (e.target === e.currentTarget && !loading) onClose();
      }}
    >
      <div
        ref={dialogRef}
        className="modal-card"
        role="dialog"
        aria-modal="true"
        aria-labelledby="sync-modal-title"
      >
        <div className="modal-header">
          <h2 id="sync-modal-title">Sync Chess.com Games</h2>
          <button
            type="button"
            className="btn btn-subtle btn-sm"
            onClick={onClose}
            disabled={loading}
            aria-label="Close sync dialog"
          >
            Close
          </button>
        </div>

        {error && (
          <div className="banner-error" role="alert">
            {error}
          </div>
        )}

        <form className="form-grid" onSubmit={handleSubmit}>
          <div className="form-field">
            <label htmlFor="chesscom-username">Chess.com Username</label>
            <input
              ref={inputRef}
              id="chesscom-username"
              type="text"
              className="input-field"
              value={username}
              onChange={(e) => setUsername(e.target.value)}
              placeholder="your_username"
              autoComplete="off"
              disabled={loading}
              required
            />
          </div>

          <div className="form-row-2">
            <div className="form-field">
              <label htmlFor="chesscom-month">Month</label>
              <select
                id="chesscom-month"
                className="select-field"
                value={month}
                onChange={(e) => setMonth(Number(e.target.value))}
                disabled={loading}
              >
                {MONTHS.map((label, idx) => (
                  <option key={label} value={idx + 1}>
                    {label}
                  </option>
                ))}
              </select>
            </div>

            <div className="form-field">
              <label htmlFor="chesscom-year">Year</label>
              <select
                id="chesscom-year"
                className="select-field"
                value={year}
                onChange={(e) => setYear(Number(e.target.value))}
                disabled={loading}
              >
                {years.map((y) => (
                  <option key={y} value={y}>
                    {y}
                  </option>
                ))}
              </select>
            </div>
          </div>

          <p className="modal-note">
            Fetches completed games only from Chess.com Published-Data API. Duplicate games are
            skipped automatically.
          </p>

          <div className="modal-footer">
            <button
              type="button"
              className="btn btn-subtle"
              onClick={onClose}
              disabled={loading}
            >
              Cancel
            </button>
            <button type="submit" className="btn btn-primary" disabled={loading}>
              {loading ? 'Syncing...' : 'Sync Finished Games'}
            </button>
          </div>
        </form>
      </div>
    </div>
  );
}
