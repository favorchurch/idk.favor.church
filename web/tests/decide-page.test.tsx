// The owner's decide page: decided elsewhere, nothing to publish, and the note's limit. Synthetic data only.
import { act } from 'react';
import { describe, expect, it } from 'vitest';
import { setFetch } from '../src/api/http';
import { EscalationPage, YoursPage } from '../src/pages/Stewardship';
import { getState, loadEscalations, update } from '../src/store/store';
import { bootAs, render, settle, until, useFake } from './helpers';

const json = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json' } });

async function openOne() {
  await bootAs('owner');
  await loadEscalations();
  const open = getState().escalations.find((e) => e.status === 'open');
  if (!open) throw new Error('no open escalation');
  return open;
}

describe('deciding something another owner already decided', () => {
  it('says so, instead of "idk that page"', async () => {
    const open = await openOne();
    const { el, unmount } = await render(<EscalationPage id={open.id} />);
    await settle(6);
    // Decided by another owner while this form was open.
    const got = useFake('owner', 0.02);
    setFetch(async (input, init) => {
      if (/\/decide$/.test(input)) return json({ error: 'already_decided' }, 409);
      if (/\/v1\/knowledge\/escalations$/.test(input)) return json({ escalations: [], people: [] });
      return got.fake.fetch(input, init);
    });
    const keep = [...el.querySelectorAll<HTMLInputElement>('input[name="choice"]')][1]!;
    await act(async () => keep.click());
    await act(async () => el.querySelector('form')?.requestSubmit());
    await until(() => (el.textContent ?? '').includes('Someone already decided this'));
    expect(el.textContent).not.toMatch(/idk that page/);
    await unmount();
  });
});

describe('a proposal with nothing to publish', () => {
  it('offers only keeping the current version, and bounds the note', async () => {
    const open = await openOne();
    const { el, unmount } = await render(<EscalationPage id={open.id} />);
    await settle(6);
    await act(async () => update((s) => ({ ...s, escalations: s.escalations.map((e) => (e.id === open.id ? { ...e, proposal: null } : e)) })));
    await settle(2);
    const [publish, keep] = [...el.querySelectorAll<HTMLInputElement>('input[name="choice"]')];
    expect(publish?.disabled).toBe(true);
    expect(keep?.checked).toBe(true);
    expect(el.querySelector<HTMLInputElement>('#d-note')?.maxLength).toBe(1000);
    await unmount();
  });
});

describe('your writing', () => {
  it('is read again each time the page opens', async () => {
    const { fake } = await bootAs('owner');
    let reads = 0;
    setFetch(async (input, init) => {
      if (/\/v1\/me\/knowledge/.test(input)) reads += 1;
      return fake.fetch(input, init);
    });
    const { unmount } = await render(<YoursPage />);
    await settle(6);
    expect(reads).toBe(1);
    await unmount();
  });
});
