import { createRoot } from 'react-dom/client';
import { App } from './App.tsx';
import { loadUiFont } from './lib/fonts.ts';
import { startSync } from './state/app.ts';
import './styles/tokens.css';
import './styles/base.css';
import './styles/ui.css';
import './styles/home.css';
import './styles/editor.css';
import './styles/timeline.css';
import './styles/color.css';
import './styles/titles.css';
import './features/features.css';
import './features/setup/setup.css';
import './features/audio/audio.css';

loadUiFont();
startSync();
createRoot(document.getElementById('root')!).render(<App />);
