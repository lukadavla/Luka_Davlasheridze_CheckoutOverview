import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import '@fontsource-variable/dm-sans';
import '@fontsource/instrument-serif/latin-400-italic.css';
import './styles.css';
import App from './App.js';

createRoot(document.getElementById('root')!).render(<StrictMode><App /></StrictMode>);
