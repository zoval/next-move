import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import './styles/tokens.css';
import './styles/base.css';
import './styles/archive.css';
import './styles/workspace.css';
import './styles/logger.css';
import './styles/responsive.css';
import { App } from './App';

// Promote the print-media font stylesheet in JS because CSP script-src 'self' blocks inline onload.
const googleFontsLink = document.getElementById(
  'nextmove-google-fonts'
) as HTMLLinkElement | null;
if (googleFontsLink && googleFontsLink.media !== 'all') {
  googleFontsLink.media = 'all';
}

createRoot(document.getElementById('root')!).render(
  <StrictMode>
    <App />
  </StrictMode>
);
