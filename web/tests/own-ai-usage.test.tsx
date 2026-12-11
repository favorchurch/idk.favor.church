import { act } from 'react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { OwnAIButton } from '../src/components/OwnAI';
import { setFetch } from '../src/api/http';
import { update } from '../src/store/store';
import { render, settle } from './helpers';

afterEach(() => update((state) => ({ ...state, capabilities: [] })));

describe('own AI by capability', () => {
  it('copies only the question for ask without requesting templates', async () => {
    update((state) => ({ ...state, capabilities: ['ask'] }));
    const fetcher = vi.fn(() => Promise.reject(new Error('unexpected request')));
    setFetch(fetcher);
    const writeText = vi.fn().mockResolvedValue(undefined);
    Object.defineProperty(navigator, 'clipboard', { configurable: true, value: { writeText } });
    const { el, unmount } = await render(<OwnAIButton question="How does this work?" />);
    await act(async () => el.querySelector('button')!.click());
    expect(el.querySelector('textarea')?.value).toBe('How does this work?');
    const copy = [...el.querySelectorAll('button')].find((button) => button.textContent === 'copy prompt')!;
    await act(async () => copy.click());
    expect(writeText).toHaveBeenCalledWith('How does this work?');
    expect(fetcher).not.toHaveBeenCalled();
    await unmount();
  });

  it('keeps the request-authorized template flow', async () => {
    update((state) => ({ ...state, capabilities: ['ask', 'request'] }));
    const fetcher = vi.fn(async () => new Response(JSON.stringify({ prompt: 'Synthetic authorized template', version: '1', notice: 'Synthetic' }), { status: 200, headers: { 'content-type': 'application/json' } }));
    setFetch(fetcher);
    const { el, unmount } = await render(<OwnAIButton question="My question" />);
    await act(async () => el.querySelector('button')!.click());
    await settle();
    expect(fetcher).toHaveBeenCalledWith('/v1/own-agent', expect.anything());
    expect(el.textContent).toContain('Synthetic authorized template');
    expect(el.querySelector('textarea')).toBeNull();
    await unmount();
  });
});
