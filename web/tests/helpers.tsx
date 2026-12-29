// Test helpers: a fresh fake API in front of the client, and a way to render the real app into
// jsdom. Nothing here reaches a network.
import { act, type ReactNode } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { setFetch } from '../src/api/http';
import { createFakeApi, type FakeApi, type FakeOptions } from '../src/dev/fake-api';
import { boot } from '../src/store/boot';

(globalThis as Record<string, unknown>).IS_REACT_ACT_ENVIRONMENT = true;

export interface Call {
  method: string;
  path: string;
  body: unknown;
}

/** A fake API, signed in as `as` (or signed out for null), with every request recorded. */
export function useFake(as: string | null = 'staff', pace = 0.02, more: Pick<FakeOptions, 'basecamp' | 'askWithoutBasecamp'> = {}): { fake: FakeApi; calls: Call[] } {
  const fake = createFakeApi({ as, pace, ...more });
  const calls: Call[] = [];
  setFetch(async (input, init) => {
    const body = typeof init?.body === 'string' ? JSON.parse(init.body) : init?.body;
    calls.push({ method: (init?.method ?? 'GET').toUpperCase(), path: input, body });
    return fake.fetch(input, init);
  });
  return { fake, calls };
}

export async function bootAs(as: string | null = 'staff', pace = 0.02) {
  const got = useFake(as, pace);
  await boot();
  return got;
}

export async function until(test: () => boolean, ms = 4000) {
  const start = Date.now();
  while (!test()) {
    if (Date.now() - start > ms) throw new Error('Timed out waiting for a condition.');
    await new Promise((r) => setTimeout(r, 5));
  }
}

export async function render(node: ReactNode): Promise<{ root: Root; el: HTMLElement; unmount: () => Promise<void> }> {
  const el = document.createElement('div');
  document.body.append(el);
  const root = createRoot(el);
  await act(async () => root.render(node));
  return {
    root,
    el,
    unmount: async () => {
      await act(async () => root.unmount());
      el.remove();
    },
  };
}

/** Lets React and the fake settle: a few macrotasks inside act. */
export async function settle(times = 5) {
  for (let i = 0; i < times; i++) await act(async () => new Promise((r) => setTimeout(r, 10)));
}
