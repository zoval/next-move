import { useState } from 'react';
import { Link, useLocation, useNavigate } from 'react-router-dom';
import { useAuth } from '../context/AuthContext';

interface NavbarProps {
  theme: 'light' | 'dark';
  onToggleTheme: () => void;
}

export function Navbar({ theme, onToggleTheme }: NavbarProps) {
  const { pathname } = useLocation();
  const navigate = useNavigate();
  const { user, logout } = useAuth();
  const [loggingOut, setLoggingOut] = useState(false);

  const isGames = pathname === '/' || pathname.startsWith('/games/');
  const isLog = pathname === '/log';

  const handleLogout = async () => {
    setLoggingOut(true);
    try {
      await logout();
    } catch {
      // AuthContext clears local user state in finally even if server logout fails.
    } finally {
      setLoggingOut(false);
      navigate('/', { replace: true });
    }
  };

  return (
    <header className="navbar">
      <div className="navbar-inner">
        <Link to="/" className="brand-link" aria-label="Next Move Home">
          <span className="brand-monogram" aria-hidden="true">
            NM
          </span>
          <span className="brand-name">Next Move</span>
        </Link>

        {user && (
          <nav className="nav-links" aria-label="Primary navigation">
            <Link
              to="/"
              className={`nav-link${isGames ? ' active' : ''}`}
              aria-current={isGames ? 'page' : undefined}
            >
              Games
            </Link>
            <Link
              to="/log"
              className={`nav-link${isLog ? ' active' : ''}`}
              aria-current={isLog ? 'page' : undefined}
            >
              Log Game
            </Link>
          </nav>
        )}

        <div className="nav-actions">
          {user && (
            <>
              <span className="nav-user font-mono">{user.username}</span>
              <button
                type="button"
                className="theme-toggle"
                onClick={handleLogout}
                disabled={loggingOut}
              >
                Sign Out
              </button>
            </>
          )}
          <button
            type="button"
            className="theme-toggle"
            onClick={onToggleTheme}
            aria-label={`Switch to ${theme === 'light' ? 'dark' : 'light'} mode`}
            aria-pressed={theme === 'dark'}
          >
            {theme === 'light' ? 'Light' : 'Dark'}
          </button>
        </div>
      </div>
    </header>
  );
}
