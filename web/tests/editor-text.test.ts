// The editor's text, turned back into blocks the service takes.
import { describe, expect, it } from 'vitest';
import { fromText } from '../src/services/content';

describe('a heading in the editor', () => {
  it('is one line: what is typed under it is the next block', () => {
    expect(fromText('## Where to park\nUse the synthetic north lot.')).toEqual([
      { t: 'h2', text: 'Where to park' },
      { t: 'p', text: 'Use the synthetic north lot.' },
    ]);
    expect(fromText('### Before you start\n- Bring a synthetic lanyard\n- Sign in')).toEqual([
      { t: 'h3', text: 'Before you start' },
      { t: 'ul', items: ['Bring a synthetic lanyard', 'Sign in'] },
    ]);
  });

  it('is unchanged on its own', () => {
    expect(fromText('## Where to park\n\nUse the lot.')).toEqual([{ t: 'h2', text: 'Where to park' }, { t: 'p', text: 'Use the lot.' }]);
  });
});
