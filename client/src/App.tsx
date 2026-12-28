import { useEffect, useState } from 'react';
import { BrowserRouter, Navigate, Route, Routes } from 'react-router-dom';
import './styles/auth.css';
import { AuthProvider, useAuth } from './context/AuthContext';
import { ErrorBoundary } from './components/ErrorBoundary';
import { Navbar } from './components/Navbar';
import { AuthPage } from './pages/AuthPage';
import { GamesPage } from './pages/GamesPage';
import { LogGamePage } from './pages/LogGamePage';
import { GameReviewPage } from './pages/GameReviewPage';

function AppRoutes() {
  const { user, loading } = useAuth();

  if (loading) {
    return (
      <main id="main-content" className="page-shell" tabIndex={-1}>
        <div className="state-panel" role="status">
          <h1>Checking session...</h1>
          <p>Verifying your workspace access.</p>
        </div>
      </main>
    );
  }

  if (!user) {
    return (
      <Routes>
        <Route path="*" element={<AuthPage />} />
      </Routes>
    );
  }

  return (
    <Routes>
      <Route path="/" element={<GamesPage />} />
      <Route path="/log" element={<LogGamePage />} />
      <Route path="/games/:id" element={<GameReviewPage />} />
      <Route path="*" element={<Navigate to="/" replace />} />
    </Routes>
  );
}

export function App() {
  const [theme, setTheme] = useState<'light' | 'dark'>(() => {
    const saved = localStorage.getItem('nextmove_theme');
    return saved === 'dark' ? 'dark' : 'light';
  });

  useEffect(() => {
    document.documentElement.setAttribute('data-theme', theme);
    localStorage.setItem('nextmove_theme', theme);
  }, [theme]);

  return (
    <AuthProvider>
      <BrowserRouter>
        <a href="#main-content" className="skip-link">
          Skip to main content
        </a>
        <Navbar
          theme={theme}
          onToggleTheme={() => setTheme((prev) => (prev === 'light' ? 'dark' : 'light'))}
        />
        <ErrorBoundary>
          <AppRoutes />
        </ErrorBoundary>
        <footer className="site-footer">
          <div className="site-footer-inner">
            <span>Next Move</span>
            <span>Post-Game Chess Archive &amp; Stockfish WASM Study Workspace</span>
          </div>
        </footer>
      </BrowserRouter>
    </AuthProvider>
  );
}
