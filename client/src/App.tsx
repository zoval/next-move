import { useEffect, useState } from 'react';
import { BrowserRouter, Navigate, Route, Routes } from 'react-router-dom';
import './styles/auth.css';
import { AuthProvider, useAuth } from './context/AuthContext';
import { Navbar } from './components/Navbar';
import { AuthPage } from './pages/AuthPage';
import { GamesPage } from './pages/GamesPage';
import { LogGamePage } from './pages/LogGamePage';
import { GameReviewPage } from './pages/GameReviewPage';

function AppRoutes() {
  const { user, loading } = useAuth();

  if (loading) {
    return (
      <main className="page-shell">
        <div className="state-panel" role="status">
          <h2>Checking session...</h2>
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
        <Navbar
          theme={theme}
          onToggleTheme={() => setTheme((prev) => (prev === 'light' ? 'dark' : 'light'))}
        />
        <AppRoutes />
      </BrowserRouter>
    </AuthProvider>
  );
}
