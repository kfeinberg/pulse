import { createRoot } from 'react-dom/client';
import { App } from './App';
import { PrivacyPolicy } from './PrivacyPolicy';
import { AiMonitor } from './AiMonitor';

const path = window.location.pathname.replace(/\/$/, '');
const Root = path === '/privacy' ? PrivacyPolicy : path === '/admin/ai-monitor' ? AiMonitor : App;

createRoot(document.getElementById('root')!).render(<Root />);
