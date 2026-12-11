import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import './styles/tokens.css';
import './styles/base.css';
import './styles/app.css';
import './styles/article.css';
import './styles/knowledge.css';
import './styles/runtime.css';

async function start() {
  // Development only: an in-memory stand-in for the /v1 API, faithful to the contract, so the
  // client can be run with no service. `import.meta.env.DEV` is false in a production build, so
  // this branch and the module it loads are removed from it (scripts/check-bundle.mjs checks).
  if (import.meta.env.DEV && import.meta.env.VITE_IDK_API !== 'real') {
    const { installFakeApi } = await import('./dev/install');
    installFakeApi();
  }
  // The app is imported after the fake is in place, so its first request already goes to it.
  const { App } = await import('./app/App');
  createRoot(document.getElementById('root')!).render(
    <StrictMode>
      <App />
    </StrictMode>,
  );
}

void start();
