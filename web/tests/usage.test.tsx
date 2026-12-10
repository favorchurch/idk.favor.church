import { describe, expect, it } from 'vitest';
import { formatUsageReset, OutOfUsage, UsageMeter } from '../src/components/Usage';
import { render } from './helpers';

describe('usage presentation', () => {
  it('formats local whole and half hours without a space before AM or PM', () => {
    expect(formatUsageReset(new Date(2026, 11, 24, 8, 0).toISOString())).toBe('Thu 8AM');
    expect(formatUsageReset(new Date(2026, 11, 24, 19, 30).toISOString())).toBe('Thu 7:30PM');
  });

  it('shows a bounded percentage, progress and the requested explanation', async () => {
    const reset = new Date(2026, 11, 24, 8).toISOString();
    const { el, unmount } = await render(<UsageMeter percent={110} resetsAt={reset} />);
    expect(el.textContent).toContain('100% used');
    expect(el.textContent).toContain('Resets Thu 8AM');
    expect(el.querySelector('progress')?.value).toBe(100);
    expect(el.querySelector('summary')?.getAttribute('aria-label')).toBe('About our usage');
    expect(el.querySelector('.usage-tip__own--near')?.textContent).toBe('Have your own ChatGPT or Claude? You can use your own AI anytime.');
    unmount();
  });

  it('keeps the own-AI line plain until the shared AI is nearly used', async () => {
    const reset = new Date(2026, 11, 24, 8).toISOString();
    const { el, unmount } = await render(<UsageMeter percent={42} resetsAt={reset} />);
    expect(el.textContent).toContain('42% used');
    expect(el.querySelector('.usage-tip__own--near')).toBeNull();
    expect(el.querySelector('.usage-tip__own')?.textContent).toContain('use your own AI anytime');
    unmount();
  });

  it('does not pretend an unknown reading is zero', async () => {
    const { el, unmount } = await render(<UsageMeter percent={NaN} resetsAt="invalid" />);
    expect(el.textContent).toBe('');
    unmount();
  });

  it.each(['provider', 'paused'] as const)('does not promise a reset when the reason is %s', async (reason) => {
    const { el, unmount } = await render(<OutOfUsage reason={reason} resetsAt={new Date().toISOString()} action={<button>Use your own AI</button>} />);
    expect(el.textContent).not.toMatch(/resets/i);
    expect(el.textContent).toContain(reason === 'provider' ? 'our shared AI is out of credit right now.' : 'our shared AI is paused while we check something.');
    await unmount();
  });

  it('shows the live reset and the supplied own-AI action', async () => {
    const reset = new Date(2026, 11, 24, 8).toISOString();
    const { el, unmount } = await render(<OutOfUsage reason="budget" resetsAt={reset} action={<button>Use your own AI</button>} />);
    expect(el.textContent).toContain("we've used this month's shared AI.");
    expect(el.textContent).toContain('It resets Thu 8AM. Until then, you can keep going with your own ChatGPT or Claude.');
    expect(el.querySelector('button')?.textContent).toBe('Use your own AI');
    unmount();
  });
});
