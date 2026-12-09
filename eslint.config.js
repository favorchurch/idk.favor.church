import js from '@eslint/js';
import tseslint from 'typescript-eslint';

export default tseslint.config(
  // prototype/ is the idk design prototype: its own package, checked by its own `pnpm run build`.
  { ignores: ['dist/', 'node_modules/', 'coverage/', 'graft/', 'prototype/'] },
  js.configs.recommended,
  ...tseslint.configs.strict,
  {
    files: ['scripts/**/*.mjs'],
    languageOptions: {
      globals: { console: 'readonly', process: 'readonly', URL: 'readonly' },
    },
  },
);
