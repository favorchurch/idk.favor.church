// A link to the address already shown replaces it, so back still leaves in one press.
import { describe, expect, it } from 'vitest';
import { navigate } from '../src/app/router';

describe('navigating to the address already shown', () => {
  it('adds no entry to the history', () => {
    navigate('/knowledge/explore');
    const length = history.length;
    navigate('/knowledge/explore');
    expect(history.length).toBe(length);
    expect(location.pathname).toBe('/knowledge/explore');
  });

  it('still adds one for a new address', () => {
    navigate('/knowledge/index');
    const length = history.length;
    navigate('/knowledge/record');
    expect(history.length).toBe(length + 1);
  });
});
