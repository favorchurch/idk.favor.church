import { fileURLToPath } from 'node:url';
import react from '@vitejs/plugin-react';
import { defineConfig } from 'vitest/config';

// The web client. Its API is same-origin (/v1, /auth), served by the one Vercel function (ADR 0019).
// In development the in-memory fake API in src/dev/ answers those routes inside the page; it is
// imported only behind `import.meta.env.DEV`, so a production build never contains it
// (scripts/check-bundle.mjs fails the build if it does).
export default defineConfig({
  plugins: [react()],
  resolve: {
    alias: { '@contract': fileURLToPath(new URL('../src/contract', import.meta.url)) },
  },
  server: { port: 5184, strictPort: true, fs: { allow: ['..'] } },
  preview: { port: 5184, strictPort: true },
  build: { sourcemap: false },
  test: {
    include: ['tests/**/*.test.ts', 'tests/**/*.test.tsx'],
    environment: 'jsdom',
    setupFiles: ['tests/setup.ts'],
    // Tests never reach a network: every request goes to the in-memory fake API.
  },
});
