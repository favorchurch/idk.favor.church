import { describe, expect, it } from 'vitest';
import { act } from 'react';
import { formatUsageReset, OutOfUsage, UsageMeter } from '../src/components/Usage';
import { render } from './helpers';

/** A reset two days from now at the given local time, and the weekday it reads as. */
const soon = (h: number, m = 0) => {
  const d = new Date(); d.setDate(d.getDate() + 2); d.setHours(h, m, 0, 0);
  return { iso: d.toISOString(), day: new Intl.DateTimeFormat('en-US', { weekday: 'short' }).format(d) };
};

describe('usage presentation', () => {
  it('formats local whole and half hours without a space before AM or PM', () => {
    const now = new Date(2026, 11, 22, 12).getTime();
    expect(formatUsageReset(new Date(2026, 11, 24, 8, 0).toISOString(), now)).toBe('Thu 8AM');
    expect(formatUsageReset(new Date(2026, 11, 24, 19, 30).toISOString(), now)).toBe('Thu 7:30PM');
  });

  it('names the date of a reset more than six days off, so a monthly reset does not read as this week', () => {
    const now = new Date(2026, 11, 22, 12).getTime();
    expect(formatUsageReset(new Date(2027, 0, 23, 8, 0).toISOString(), now)).toBe('Jan 23 8AM');
    expect(formatUsageReset(new Date(2026, 11, 28, 8, 0).toISOString(), now)).toBe('Mon 8AM');
  });

  it('leaves Escape to the field that has focus, and closes the tip when focus is in it', async () => {
    const { el, unmount } = await render(<><input aria-label="composer" /><UsageMeter percent={10} resetsAt={soon(8).iso} /></>);
    const tip = el.querySelector('details')!;
    const field = el.querySelector('input')!;
    tip.open = true;
    field.focus();
    await act(async () => { field.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true })); });
    expect(document.activeElement).toBe(field);
    const summary = tip.querySelector('summary')!;
    summary.focus();
    await act(async () => { summary.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true })); });
    expect(tip.open).toBe(false);
    expect(document.activeElement).toBe(summary);
    await unmount();
  });

  it('shows a bounded percentage, progress and the requested explanation', async () => {
    const reset = soon(8);
    const { el, unmount } = await render(<UsageMeter percent={110} resetsAt={reset.iso} />);
    expect(el.textContent).toContain('100% used');
    expect(el.textContent).toContain(`Resets ${reset.day} 8AM`);
    expect(el.querySelector('progress')?.value).toBe(100);
    expect(el.querySelector('summary')?.getAttribute('aria-label')).toBe('About our usage');
    expect(el.querySelector('.usage-tip__own--near')?.textContent).toBe('Have your own ChatGPT or Claude? You can use your own AI anytime.');
    unmount();
  });

  it('keeps the own-AI line plain until the shared AI is nearly used', async () => {
    const { el, unmount } = await render(<UsageMeter percent={42} resetsAt={soon(8).iso} />);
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
    const reset = soon(8);
    const { el, unmount } = await render(<OutOfUsage reason="budget" resetsAt={reset.iso} action={<button>Use your own AI</button>} />);
    expect(el.textContent).toContain("we've used this month's shared AI.");
    expect(el.textContent).toContain(`It resets ${reset.day} 8AM. Until then, you can keep going with your own ChatGPT or Claude.`);
    expect(el.querySelector('button')?.textContent).toBe('Use your own AI');
    unmount();
  });
});
