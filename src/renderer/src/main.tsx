import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import { App } from './App';
import './theme/global.css';
import './theme/mobile.css';
import './theme/celestial.css';
import './theme/growth.css';
import './theme/sunflower.css';
import './theme/carnation.css';

createRoot(document.getElementById('root')!).render(
  <StrictMode>
    <App />
  </StrictMode>,
);
