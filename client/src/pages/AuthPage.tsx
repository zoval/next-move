import { useEffect, useRef, useState, type FormEvent, type KeyboardEvent } from 'react';
import { useAuth } from '../context/AuthContext';

type AuthMode = 'login' | 'register';

const USERNAME_PATTERN = /^[A-Za-z0-9_-]+$/;
const AUTH_MODES: AuthMode[] = ['login', 'register'];

export function AuthPage() {
  const { login, register } = useAuth();
  const [mode, setMode] = useState<AuthMode>('login');
  const [username, setUsername] = useState('');
  const [password, setPassword] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [submitting, setSubmitting] = useState(false);

  const tabRefs = useRef<Record<AuthMode, HTMLButtonElement | null>>({
    login: null,
    register: null,
  });

  useEffect(() => {
    document.title =
      mode === 'login' ? 'Sign In | Next Move' : 'Create Account | Next Move';
  }, [mode]);

  const switchMode = (nextMode: AuthMode) => {
    setMode(nextMode);
    setError(null);
  };

  const handleTabKeyDown = (event: KeyboardEvent<HTMLButtonElement>) => {
    const idx = AUTH_MODES.indexOf(mode);
    let nextIdx = idx;
    if (event.key === 'ArrowRight' || event.key === 'ArrowLeft') {
      event.preventDefault();
      nextIdx = (idx + 1) % AUTH_MODES.length;
    } else if (event.key === 'Home') {
      event.preventDefault();
      nextIdx = 0;
    } else if (event.key === 'End') {
      event.preventDefault();
      nextIdx = AUTH_MODES.length - 1;
    } else {
      return;
    }
    const nextMode = AUTH_MODES[nextIdx];
    switchMode(nextMode);
    tabRefs.current[nextMode]?.focus();
  };

  const validate = (trimmedUsername: string, rawPassword: string): string | null => {
    if (trimmedUsername.length < 3 || trimmedUsername.length > 32) {
      return 'Username must be between 3 and 32 characters.';
    }
    if (!USERNAME_PATTERN.test(trimmedUsername)) {
      return 'Username may only contain letters, numbers, underscores, and hyphens.';
    }
    if (rawPassword.length < 8 || rawPassword.length > 128) {
      return 'Password must be between 8 and 128 characters.';
    }
    return null;
  };

  const handleSubmit = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    const trimmedUsername = username.trim();
    const validationError = validate(trimmedUsername, password);
    if (validationError) {
      setError(validationError);
      return;
    }

    setError(null);
    setSubmitting(true);
    try {
      if (mode === 'login') {
        await login(trimmedUsername, password);
      } else {
        await register(trimmedUsername, password);
      }
    } catch (err: unknown) {
      setError(err instanceof Error ? err.message : 'Authentication failed.');
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <main id="main-content" className="auth-shell" tabIndex={-1}>
      <section className="auth-card" aria-labelledby="auth-heading">
        <header className="auth-header">
          <h1 id="auth-heading" className="auth-title">
            NEXT MOVE
          </h1>
          <p className="auth-subtitle">Post-game chess archive &amp; Stockfish review.</p>
        </header>

        <div className="mode-switch" role="tablist" aria-label="Authentication mode">
          <button
            ref={(el) => {
              tabRefs.current.login = el;
            }}
            type="button"
            role="tab"
            id="auth-tab-login"
            aria-selected={mode === 'login'}
            aria-controls="auth-form-panel"
            tabIndex={mode === 'login' ? 0 : -1}
            className={`mode-switch-btn${mode === 'login' ? ' active' : ''}`}
            onClick={() => switchMode('login')}
            onKeyDown={handleTabKeyDown}
            disabled={submitting}
          >
            Sign In
          </button>
          <button
            ref={(el) => {
              tabRefs.current.register = el;
            }}
            type="button"
            role="tab"
            id="auth-tab-register"
            aria-selected={mode === 'register'}
            aria-controls="auth-form-panel"
            tabIndex={mode === 'register' ? 0 : -1}
            className={`mode-switch-btn${mode === 'register' ? ' active' : ''}`}
            onClick={() => switchMode('register')}
            onKeyDown={handleTabKeyDown}
            disabled={submitting}
          >
            Create Account
          </button>
        </div>

        <form
          id="auth-form-panel"
          role="tabpanel"
          aria-labelledby={mode === 'login' ? 'auth-tab-login' : 'auth-tab-register'}
          className="form-grid"
          onSubmit={handleSubmit}
          noValidate
        >
          {error && (
            <div className="banner-error" role="alert">
              {error}
            </div>
          )}

          <div className="form-field">
            <label htmlFor="auth-username">Username</label>
            <input
              id="auth-username"
              name="username"
              type="text"
              className="input-field"
              autoComplete="username"
              minLength={3}
              maxLength={32}
              pattern="[A-Za-z0-9_-]+"
              required
              disabled={submitting}
              value={username}
              onChange={(e) => setUsername(e.target.value)}
              aria-describedby="auth-username-hint"
            />
            <span id="auth-username-hint" className="auth-hint">
              3 to 32 characters: letters, numbers, underscores, or hyphens.
            </span>
          </div>

          <div className="form-field">
            <label htmlFor="auth-password">Password</label>
            <input
              id="auth-password"
              name="password"
              type="password"
              className="input-field"
              autoComplete={mode === 'login' ? 'current-password' : 'new-password'}
              minLength={8}
              maxLength={128}
              required
              disabled={submitting}
              value={password}
              onChange={(e) => setPassword(e.target.value)}
              aria-describedby="auth-password-hint"
            />
            <span id="auth-password-hint" className="auth-hint">
              8 to 128 characters.
            </span>
          </div>

          <button type="submit" className="btn btn-primary btn-full" disabled={submitting}>
            {submitting
              ? mode === 'login'
                ? 'Signing In...'
                : 'Creating Account...'
              : mode === 'login'
                ? 'Sign In'
                : 'Create Account'}
          </button>
        </form>
      </section>
    </main>
  );
}
