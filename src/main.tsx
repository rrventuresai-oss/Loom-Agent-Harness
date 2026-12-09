import {createRoot} from 'react-dom/client';
import App from './App.tsx';
import {MarketingApp} from './marketing/MarketingApp.tsx';
import './index.css';

// Public marketing pages live at /, /terms and /privacy; the product app is at /app
// (and any other path, e.g. OAuth callbacks).
const path = window.location.pathname.replace(/\/+$/, '') || '/';
const isMarketing = path === '/' || path === '/terms' || path === '/privacy';

createRoot(document.getElementById('root')!).render(isMarketing ? <MarketingApp path={path} /> : <App />);
