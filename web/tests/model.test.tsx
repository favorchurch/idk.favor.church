// The operator's model page, against a stand-in for the service's four model routes. The stand-in
// holds the key it is sent and never returns it, as the service does; what these tests prove is
// what the page does with a key (sends it once, empties the field, never draws it back) and what
// it offers in each state.
import { act } from 'react';
import { afterEach, describe, expect, it } from 'vitest';
import { setFetch } from '../src/api/http';
import type { ModelSettings } from '../src/api/types';
import { ModelPage } from '../src/pages/Model';
import { getState, update } from '../src/store/store';
import { render, settle } from './helpers';

const KEY = `sk-synthetic-${crypto.randomUUID()}`;

interface Sent { method: string; path: string; body: unknown }

/** How the usage routes answer: read 'fail' answers 503; save is the status a PUT answers with. */
interface UsageAnswers { read?: 'ok' | 'fail'; save?: number; settingsFailures?: number; hold?: { on: boolean; letGo?: () => void } }
const USAGE_SETTINGS = { limitUsd: 300, resetDay: 5, resetHour: 9, resetMinute: 30 };

function service(initial: Partial<ModelSettings> = {}, usage: UsageAnswers = {}) {
  let state: ModelSettings = {
    credential: { set: false, setAt: null, setBy: null }, adminCredential: { set: false, setAt: null, setBy: null }, providerExhausted: false, live: false, stopped: null, available: true,
    budget: { limitUsd: 120, spentUsd: 12.5, resetsOn: '2026-12-23' }, model: 'claude-sonnet-5-5', effort: 'medium', ...initial,
  };
  const sent: Sent[] = [];
  let stored: string | null = null;
  setFetch((input, init) => {
    const body = typeof init?.body === 'string' ? (JSON.parse(init.body) as unknown) : undefined;
    const method = (init?.method ?? 'GET').toUpperCase();
    sent.push({ method, path: input, body });
    const answer = (status: number, value: unknown) =>
      Promise.resolve(new Response(JSON.stringify(value), { status, headers: { 'content-type': 'application/json' } }));
    if (input === '/v1/admin/model') {
      if ((usage.settingsFailures ?? 0) > 0) { usage.settingsFailures = (usage.settingsFailures ?? 0) - 1; return answer(503, { error: 'unavailable' }); }
      return answer(200, state);
    }
    if (input === '/v1/admin/model/credential' && method === 'PUT') {
      stored = (body as { apiKey: string }).apiKey;
      state = { ...state, credential: { set: true, setAt: '2026-12-10T08:00:00.000Z', setBy: 'person:synthetic-oli' } };
      return answer(200, state);
    }
    if (input === '/v1/admin/model/credential' && method === 'DELETE') {
      stored = null;
      state = { ...state, live: false, credential: { set: false, setAt: null, setBy: null } };
      return answer(200, state);
    }
    if (input === '/v1/admin/model/admin-credential' && method === 'PUT') {
      state = { ...state, adminCredential: { set: true, setAt: '2026-12-10T08:00:00.000Z', setBy: 'person:synthetic-oli' } };
      return answer(200, state);
    }
    if (input === '/v1/admin/model/admin-credential' && method === 'DELETE') {
      state = { ...state, adminCredential: { set: false, setAt: null, setBy: null } };
      return answer(200, state);
    }
    if (input === '/v1/admin/model/provider-exhaustion' && method === 'DELETE') {
      state = { ...state, providerExhausted: false };
      return answer(200, state);
    }
    if (input === '/v1/admin/model/live') {
      const on = (body as { on: boolean }).on;
      if (on && !state.available) return answer(409, { error: 'live_not_available' });
      if (on && stored === null) return answer(409, { error: 'key_not_set' });
      state = { ...state, live: on, stopped: null };
      return answer(200, state);
    }
    if (input === '/v1/admin/model/usage' && method === 'GET') {
      if (usage.read !== 'ok') return answer(503, { error: 'unavailable' });
      const hold = usage.hold;
      if (hold?.on) {
        // Held until the test lets it go, then answers with an old reading.
        return new Promise<Response>((resolve) => {
          hold.letGo = () => resolve(new Response(JSON.stringify({ source: 'ledger', spentUsd: 999, limitUsd: 300, failed: false, percent: 3, resetsAt: null, updatedAt: null, settings: USAGE_SETTINGS }), { status: 200, headers: { 'content-type': 'application/json' } }));
        });
      }
      return answer(200, { source: 'ledger', spentUsd: 10, limitUsd: 300, failed: false, percent: 3, resetsAt: '2027-01-05T09:30:00.000Z', updatedAt: null, settings: USAGE_SETTINGS });
    }
    if (input === '/v1/admin/model/usage' && method === 'PUT') {
      const status = usage.save ?? 200;
      if (status !== 200) return answer(status, { error: 'invalid_request', detail: ['The reset day must be between 1 and 28.'] });
      return answer(200, { source: 'ledger', spentUsd: 10, limitUsd: 300, failed: false, percent: 3, resetsAt: null, updatedAt: null, settings: body });
    }
    return answer(404, { error: 'not_found' });
  });
  return { sent };
}

const asOperator = (operate: boolean) =>
  update((s) => ({ ...s, phase: 'ready', capabilities: operate ? ['ask', 'operate'] : ['ask'] }));

async function type(el: HTMLElement, input: HTMLInputElement, value: string) {
  await act(async () => {
    const set = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')?.set;
    set?.call(input, value);
    input.dispatchEvent(new Event('input', { bubbles: true }));
  });
  void el;
}

const click = async (button: Element | null | undefined) => {
  if (!button) throw new Error('no such button');
  await act(async () => (button as HTMLElement).click());
};
const buttonNamed = (el: HTMLElement, name: RegExp) => [...el.querySelectorAll('button')].find((b) => name.test(b.textContent));

afterEach(() => update((s) => ({ ...s, capabilities: [] })));

describe('the model page', () => {
  it('sends the separate admin key once and clears the password field', async () => {
    const { sent } = service();
    asOperator(true);
    const { el, unmount } = await render(<ModelPage />);
    await settle();
    const adminLabel = [...el.querySelectorAll('label')].find((label) => label.textContent === 'Anthropic Admin API key')!;
    const admin = el.querySelector<HTMLInputElement>(`input[id="${adminLabel.htmlFor}"]`)!;
    const key = 'sk-ant-admin-synthetic-token';
    await type(el, admin, key);
    await click(buttonNamed(el, /^save admin key$/));
    await settle();
    expect(admin.value).toBe('');
    expect(sent.find((entry) => entry.path.endsWith('/admin-credential'))?.body).toEqual({ apiKey: key });
    expect(el.textContent).not.toContain(key);
    await unmount();
  });
  it('reads usage again as soon as the admin key is saved or cleared', async () => {
    const { sent } = service({}, { read: 'ok' });
    asOperator(true);
    const { el, unmount } = await render(<ModelPage />);
    await settle();
    const reads = () => sent.filter((entry) => entry.method === 'GET' && entry.path === '/v1/admin/model/usage').length;
    const first = reads();
    const adminLabel = [...el.querySelectorAll('label')].find((label) => label.textContent === 'Anthropic Admin API key')!;
    const admin = el.querySelector<HTMLInputElement>(`input[id="${adminLabel.htmlFor}"]`)!;
    await type(el, admin, 'sk-ant-admin-synthetic-token');
    await click(buttonNamed(el, /^save admin key$/));
    await settle();
    expect(reads()).toBe(first + 1);
    await click(buttonNamed(el, /^clear admin key$/));
    await settle();
    expect(reads()).toBe(first + 2);
    await unmount();
  });
  it('is the page of an address that does not exist for anyone without operate, and asks nothing', async () => {
    const { sent } = service();
    asOperator(false);
    const { el, unmount } = await render(<ModelPage />);
    await settle(4);
    expect(el.textContent).toContain('idk that page');
    expect(sent).toEqual([]);
    expect(el.querySelector('input')).toBeNull();
    await unmount();
  });

  it('sends the key once, empties the field at once, and never draws it back', async () => {
    const { sent } = service();
    asOperator(true);
    const { el, unmount } = await render(<ModelPage />);
    await settle(4);
    const field = el.querySelector<HTMLInputElement>('input[type="password"]');
    expect(field?.type).toBe('password');
    expect(field?.name).toBe(''); // the browser must never include this field in a native form submission
    expect(field?.getAttribute('autocomplete')).toBe('off');
    if (!field) throw new Error('no key field');
    expect(el.textContent).toContain('No key is saved yet.');

    await type(el, field, KEY);
    expect(field.value).toBe(KEY);
    await click(buttonNamed(el, /save the key/));
    await settle(4);

    expect(sent.filter((s) => s.method === 'PUT')).toEqual([{ method: 'PUT', path: '/v1/admin/model/credential', body: { apiKey: KEY } }]);
    expect(field.value).toBe('');
    expect(el.textContent).toContain('A key is saved. Set Dec 10 by another operator.');
    // Nowhere in the page, its attributes or the address, in whole or in part.
    expect(el.innerHTML).not.toContain(KEY);
    expect(el.innerHTML).not.toContain(KEY.slice(0, 14));
    expect(location.href).not.toContain('sk-');
    expect(JSON.stringify(getState())).not.toContain(KEY);
    await unmount();
  });

  it('empties the field and says so when what was typed cannot be a key, and sends nothing', async () => {
    const { sent } = service();
    asOperator(true);
    const { el, unmount } = await render(<ModelPage />);
    await settle(4);
    const field = el.querySelector<HTMLInputElement>('input[type="password"]');
    if (!field) throw new Error('no key field');
    await type(el, field, 'not a key');
    await click(buttonNamed(el, /save the key/));
    await settle(3);
    expect(field.value).toBe('');
    expect(el.textContent).toContain('That does not look like an API key.');
    expect(sent.filter((s) => s.method !== 'GET')).toEqual([]);
    await unmount();
  });

  it('keeps live answers off until there is a key, then asks before turning them on, and off is one press', async () => {
    const { sent } = service();
    asOperator(true);
    const { el, unmount } = await render(<ModelPage />);
    await settle(4);
    const toggle = () => el.querySelector<HTMLButtonElement>('[role="switch"]');
    expect(toggle()?.disabled).toBe(true);
    expect(toggle()?.getAttribute('aria-checked')).toBe('false');
    expect(el.textContent).toContain('Save a key to be able to turn this on.');

    const field = el.querySelector<HTMLInputElement>('input[type="password"]');
    if (!field) throw new Error('no key field');
    await type(el, field, KEY);
    await click(buttonNamed(el, /save the key/));
    await settle(4);
    expect(toggle()?.disabled).toBe(false);

    await click(toggle());
    await settle(2);
    expect(el.querySelector('dialog')?.textContent).toContain('each answer is paid for from the monthly budget');
    expect(sent.filter((s) => s.path.endsWith('/live'))).toEqual([]);
    await click(buttonNamed(el, /turn them on/));
    await settle(4);
    expect(toggle()?.getAttribute('aria-checked')).toBe('true');
    expect(el.textContent).toContain('On');
    expect(el.textContent).toContain('US$12.50 of US$120 used or reserved this month. It starts again on Dec 23.');

    await click(toggle());
    await settle(4);
    expect(toggle()?.getAttribute('aria-checked')).toBe('false');
    expect(sent.filter((s) => s.path.endsWith('/live')).map((s) => s.body)).toEqual([{ on: true }, { on: false }]);
    await unmount();
  });

  it('clearing the key asks first, then turns live answers off with it', async () => {
    service({ credential: { set: true, setAt: '2026-12-01T00:00:00.000Z', setBy: 'person:synthetic-oli' }, live: true });
    asOperator(true);
    const { el, unmount } = await render(<ModelPage />);
    await settle(4);
    expect(el.querySelector('[role="switch"]')?.getAttribute('aria-checked')).toBe('true');
    await click(buttonNamed(el, /clear the key/));
    await settle(2);
    expect(el.querySelector('dialog')?.textContent).toContain('goes back to answering with the mock');
    await click(buttonNamed(el, /^clear it$/));
    await settle(4);
    expect(el.textContent).toContain('No key is saved yet.');
    expect(el.querySelector('[role="switch"]')?.getAttribute('aria-checked')).toBe('false');
    await unmount();
  });

  it('offers to try again when the settings did not load, and shows them once they do', async () => {
    service({}, { settingsFailures: 1 });
    asOperator(true);
    const { el, unmount } = await render(<ModelPage />);
    await settle();
    expect(el.querySelector('[role="alert"]')?.textContent).toContain('could not load the model settings');
    await click(buttonNamed(el, /^try again$/));
    await settle();
    expect(el.querySelector('[role="alert"]')).toBeNull();
    expect(buttonNamed(el, /^save admin key$/)).toBeDefined();
    await unmount();
  });

  it('keeps focus at the result when the button pressed goes away', async () => {
    service({ providerExhausted: true });
    asOperator(true);
    const { el, unmount } = await render(<ModelPage />);
    await settle();
    const clear = buttonNamed(el, /^clear billing stop$/) as HTMLButtonElement | undefined;
    if (!clear) throw new Error('no billing stop button');
    clear.focus();
    await click(clear);
    await settle();
    expect(buttonNamed(el, /^clear billing stop$/)).toBeUndefined();
    expect(document.activeElement?.getAttribute('role')).toBe('status');
    expect(document.activeElement?.textContent).toContain('billing stop is cleared');
    await unmount();
  });

  it('says plainly when the deployment is mock-only, and when idk has stopped itself', async () => {
    service({ available: false, credential: { set: true, setAt: '2026-12-01T00:00:00.000Z', setBy: 'person:synthetic-oli' } });
    asOperator(true);
    const mock = await render(<ModelPage />);
    await settle(4);
    expect(mock.el.textContent).toContain('This deployment is set to answer with the mock');
    expect(mock.el.querySelector<HTMLButtonElement>('[role="switch"]')?.disabled).toBe(true);
    await mock.unmount();

    service({ stopped: { reason: 'a model call could not be settled in the spend ledger', since: '2026-12-09T00:00:00.000Z' }, credential: { set: true, setAt: '2026-12-01T00:00:00.000Z', setBy: 'person:synthetic-oli' } });
    const stopped = await render(<ModelPage />);
    await settle(4);
    expect(stopped.el.textContent).toContain('Stopped');
    expect(stopped.el.textContent).toContain('idk stopped itself and answers nobody');
    expect(stopped.el.querySelector<HTMLButtonElement>('[role="switch"]')?.disabled).toBe(false);
    await stopped.unmount();
  });
});

describe('the usage settings', () => {
  it('offers no form, so nothing made up can be saved, until the service has said what they are', async () => {
    const { sent } = service({ adminCredential: { set: true, setAt: null, setBy: null } }, { read: 'fail' });
    asOperator(true);
    const { el, unmount } = await render(<ModelPage />);
    await settle();
    expect(buttonNamed(el, /save usage settings/)).toBeUndefined();
    expect(el.textContent).toContain('can be changed once idk has read them');
    expect(sent.filter((entry) => entry.method === 'PUT' && entry.path.endsWith('/usage'))).toEqual([]);
    await unmount();
  });

  it('shows the settings the service has, and says why a save was refused', async () => {
    const { sent } = service({ adminCredential: { set: true, setAt: null, setBy: null } }, { read: 'ok', save: 400 });
    asOperator(true);
    const { el, unmount } = await render(<ModelPage />);
    await settle();
    const limit = [...el.querySelectorAll('label')].find((l) => /Monthly organisation limit/.test(l.textContent ?? ''))?.querySelector('input');
    expect(limit?.value).toBe('300');
    await click(buttonNamed(el, /save usage settings/));
    await settle();
    expect(sent.find((entry) => entry.method === 'PUT' && entry.path.endsWith('/usage'))?.body).toEqual(USAGE_SETTINGS);
    expect(el.querySelector('[role="alert"]')?.textContent).toBe('The reset day must be between 1 and 28.');
    expect(el.textContent).not.toContain('Usage is not available right now');
    await unmount();
  });

  it('keeps an emptied limit empty, and will not save it', async () => {
    const { sent } = service({ adminCredential: { set: true, setAt: null, setBy: null } }, { read: 'ok' });
    asOperator(true);
    const { el, unmount } = await render(<ModelPage />);
    await settle();
    const limit = [...el.querySelectorAll('label')].find((l) => /Monthly organisation limit/.test(l.textContent ?? ''))?.querySelector('input');
    if (!limit) throw new Error('no limit field');
    await type(el, limit, '');
    expect(limit.value).toBe('');
    const save = buttonNamed(el, /save usage settings/) as HTMLButtonElement | undefined;
    expect(save?.disabled).toBe(true);
    expect(sent.filter((entry) => entry.method === 'PUT' && entry.path.endsWith('/usage'))).toEqual([]);
    await unmount();
  });

  it('does not let a reading that started before a save overwrite what the save returned', async () => {
    const hold: { on: boolean; letGo?: () => void } = { on: false };
    service({ adminCredential: { set: true, setAt: null, setBy: null } }, { read: 'ok', hold });
    asOperator(true);
    const { el, unmount } = await render(<ModelPage />);
    await settle();
    hold.on = true;
    await click(buttonNamed(el, /^refresh usage$/));
    hold.on = false;
    await click(buttonNamed(el, /save usage settings/));
    await settle();
    expect(el.textContent).toContain('US$10 of');
    await act(async () => hold.letGo?.());
    await settle();
    expect(el.textContent).toContain('US$10 of');
    expect(el.textContent).not.toContain('US$999');
    await unmount();
  });

  it('keeps a limit typed while a reading was on its way', async () => {
    const hold: { on: boolean; letGo?: () => void } = { on: false };
    service({ adminCredential: { set: true, setAt: null, setBy: null } }, { read: 'ok', hold });
    asOperator(true);
    const { el, unmount } = await render(<ModelPage />);
    await settle();
    hold.on = true;
    await click(buttonNamed(el, /^refresh usage$/));
    const limit = [...el.querySelectorAll('label')].find((l) => /Monthly organisation limit/.test(l.textContent ?? ''))?.querySelector('input');
    if (!limit) throw new Error('no limit field');
    await type(el, limit, '450');
    await act(async () => hold.letGo?.());
    await settle();
    expect(limit.value).toBe('450');
    await unmount();
  });
});
