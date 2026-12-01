import { createRoot } from 'react-dom/client';
import { App } from './partner/App';
import './partner/ui.css';

const container = document.getElementById('hej-settings-root');
if (!container) {
  throw new Error('Hejhome settings root is missing.');
}
createRoot(container).render(<App />);
