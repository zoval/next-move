import { Link, useLocation } from 'react-router-dom';

interface NavbarProps {
  theme: 'light' | 'dark';
  onToggleTheme: () => void;
}

export function Navbar({ theme, onToggleTheme }: NavbarProps) {
  const { pathname } = useLocation();
  const isGames = pathname === '/' || pathname.startsWith('/games/');
  const isLog = pathname === '/log';

  return (
    <header className="navbar">
      <div className="navbar-inner">
        <Link to="/" className="brand-link" aria-label="Next Move Home">
          <span className="brand-monogram" aria-hidden="true">
            NM
          </span>
          <span className="brand-name">Next Move</span>
        </Link>

        <nav className="nav-links" aria-label="Primary navigation">
          <Link to="/" className={`nav-link${isGames ? ' active' : ''}`}>
            Games
          </Link>
          <Link to="/log" className={`nav-link${isLog ? ' active' : ''}`}>
            Log Game
          </Link>
        </nav>

        <div className="nav-actions">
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
