import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import { App } from './App';
// Huruf Inter ikut dibundel, jadi tetap tampil tanpa internet.
import '@fontsource-variable/inter';
import './styles.css';

createRoot(document.getElementById('root')!).render(
  <StrictMode>
    <App />
  </StrictMode>,
);
