import {createRoot} from 'react-dom/client';
import App from './App.tsx';
import './index.css';
import { installAuthFetch } from './lib/authSession';
import { applyThemePreference, readThemePreference } from './lib/theme';

applyThemePreference(readThemePreference());
installAuthFetch();

createRoot(document.getElementById('root')!).render(<App />);
