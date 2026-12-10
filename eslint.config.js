import js from '@eslint/js';
import tseslint from 'typescript-eslint';

export default tseslint.config(
  // prototype/ is the idk design prototype: its own package, checked by its own `pnpm run build`.
  // web/ is the idk web client: its own package, checked by its own `pnpm run check`.
  // .claude/ holds vendored agent tooling (the Impeccable design skill), kept byte-identical to upstream.
  { ignores: ['dist/', 'node_modules/', 'coverage/', 'graft/', 'prototype/', 'web/', '.claude/'] },
  js.configs.recommended,
  ...tseslint.configs.strict,
  {
    files: ['scripts/**/*.mjs'],
    languageOptions: {
      globals: { console: 'readonly', process: 'readonly', URL: 'readonly' },
    },
  },
);
