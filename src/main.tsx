import {createRoot} from 'react-dom/client';
import App from './App.tsx';
import './index.css';

// Ignore third-party browser extension injections (e.g., MetaMask inpage.js) in iframe previews
const isExtensionError = (source?: string, stack?: string, message?: string) => {
  const combined = `${source ?? ''} ${stack ?? ''} ${message ?? ''}`;
  return (
    combined.includes('chrome-extension://') ||
    combined.includes('moz-extension://') ||
    combined.includes('Failed to connect to MetaMask')
  );
};

window.addEventListener(
  'unhandledrejection',
  (event) => {
    const reason = event.reason as { message?: string; stack?: string } | undefined;
    if (isExtensionError(undefined, reason?.stack, reason?.message ?? String(event.reason ?? ''))) {
      event.preventDefault();
      event.stopImmediatePropagation();
    }
  },
  true
);

window.addEventListener(
  'error',
  (event) => {
    const err = event.error as { stack?: string; message?: string } | undefined;
    if (isExtensionError(event.filename, err?.stack, event.message ?? err?.message)) {
      event.preventDefault();
      event.stopImmediatePropagation();
    }
  },
  true
);

createRoot(document.getElementById('root')!).render(<App />);

