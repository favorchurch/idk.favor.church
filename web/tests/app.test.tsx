// The real app, rendered into jsdom against the fake API.
import { act } from 'react';
import { describe, expect, it } from 'vitest';
import { App } from '../src/app/App';
import { setFetch } from '../src/api/http';
import { navigate } from '../src/app/router';
import { setSearching } from '../src/store/layout';
import { actions, getState, update } from '../src/store/store';
import { render, settle, until, useFake } from './helpers';

async function open(path: string, as: string | null = 'staff', pace = 0.02, more: Parameters<typeof useFake>[2] = {}) {
  const got = useFake(as, pace, more);
  // A fresh page: nothing is drawn until the service says who this is.
  update((s) => ({ ...s, phase: 'booting' }));
  await act(async () => navigate(path));
  const view = await render(<App />);
  await until(() => getState().phase !== 'booting');
  await settle(8);
  return { ...got, ...view };
}

const visibleText = (el: HTMLElement) => el.textContent ?? '';
const labels = (el: HTMLElement) => [...el.querySelectorAll('[aria-label]')].map((x) => x.getAttribute('aria-label')).join(' ');

describe('signed out', () => {
  it('shows the sign-in page and nothing else: no title, no name, no count', async () => {
    const { el, unmount, calls } = await open('/basecamp-101', null);
    const text = visibleText(el);
    expect(text).toContain('idk who you are yet.');
    expect(text).not.toMatch(/Basecamp 101|Thank-you email|Sam Sample|Awaiting Reply|starred|explore/i);
    // No count of anything. (B3's name is the only digit on the page.)
    expect(text.replace(/B3/g, '')).not.toMatch(/\d/);
    // Only the question "who is this" was asked. Nothing else was fetched.
    expect(calls.map((c) => c.path)).toEqual(['/v1/me']);
    expect(el.querySelector('nav[aria-label="idk"]')).toBeNull();
    // The tab names the sign-in page, not the article that was asked for.
    expect(document.title).toBe('sign in · idk.favor.church');
    await unmount();
  });

  it('says why a sign-in did not finish, once, and takes the reason out of the address (#119)', async () => {
    const { el, unmount } = await open('/?signin=expired', null);
    expect(el.querySelector('.signin__problem')?.textContent).toContain('took longer than idk waits');
    expect(location.search).toBe('');
    await unmount();
    const again = await open('/?signin=anything-else', null);
    expect(again.el.querySelector('.signin__problem')).toBeNull();
    await again.unmount();
  });

  it('says when sign-out needs a retry and signs out after deletion succeeds', async () => {
    const { el, unmount, fake } = await open('/knowledge');
    let refuse = true;
    setFetch((input, init) => {
      if (input === '/auth/sign-out' && refuse) {
        return Promise.resolve(new Response(JSON.stringify({ error: 'unavailable' }), { status: 503 }));
      }
      return fake.fetch(input, init);
    });
    async function signOutFromMenu() {
      await act(async () => el.querySelector<HTMLButtonElement>('button.me')?.click());
      const menu = el.querySelector('[role="menu"][aria-label="Your account"]');
      const signOut = Array.from(menu?.querySelectorAll('button') ?? []).find((button) => button.textContent?.includes('Sign out'));
      expect(signOut).toBeDefined();
      await act(async () => signOut?.click());
    }
    await signOutFromMenu();
    expect(getState().phase).toBe('ready');
    expect(el.querySelector('.side__foot [role="alert"]')?.textContent).toContain('Couldn’t sign out.');
    refuse = false;
    await signOutFromMenu();
    expect(getState().phase).toBe('signed-out');
    await unmount();
  });

  it('offers a retry from the no-access screen if sign-out fails', async () => {
    const { fake } = useFake('staff');
    let refuse = true;
    setFetch((input, init) => {
      if (input === '/v1/me') return Promise.resolve(new Response(JSON.stringify({ error: 'no_access' }), { status: 403 }));
      if (input === '/auth/sign-out' && refuse) return Promise.resolve(new Response(null, { status: 503 }));
      return fake.fetch(input, init);
    });
    update((s) => ({ ...s, phase: 'booting' }));
    const { el, unmount } = await render(<App />);
    await until(() => getState().phase === 'no-access');
    await settle();
    const signOut = Array.from(el.querySelectorAll('button')).find((button) => button.textContent?.trim() === 'sign out');
    expect(signOut).toBeDefined();
    await act(async () => signOut?.click());
    expect(el.querySelector('[role="alert"]')?.textContent).toContain('Couldn’t sign out. Try again.');
    expect(getState().phase).toBe('no-access');

    refuse = false;
    await act(async () => signOut?.click());
    expect(getState().phase).toBe('signed-out');
    await unmount();
  });

  it('drops everything it held when the session ends mid-visit', async () => {
    const { el, unmount, fake } = await open('/knowledge');
    expect(visibleText(el)).toContain('starred');
    fake.signOut();
    // The next request answers 401, and the page forgets the person.
    const { actions } = await import('../src/store/store');
    await act(async () => actions.toggleStar('staff', 'basecamp-101'));
    await settle(6);
    expect(getState().phase).toBe('signed-out');
    expect(Object.keys(getState().articles)).toHaveLength(0);
    expect(getState().conversations).toHaveLength(0);
    expect(visibleText(el)).toContain('idk who you are yet.');
    expect(visibleText(el)).not.toMatch(/Basecamp 101|starred|Sam Sample/);
    await unmount();
  });
});

describe('an article', () => {
  it('B3 wrote carries the AI line, in the frame, before the reading starts', async () => {
    const { el, unmount } = await open('/basecamp-101');
    const line = el.querySelector('.ainote');
    expect(line?.textContent).toContain('is AI, so this article can be wrong.');
    // It sits in the header, not inside the article's own blocks.
    expect(line?.closest('.art__head')).not.toBeNull();
    expect(line?.closest('.reading')).toBeNull();
    await unmount();
  });

  it('written and published by a person does not', async () => {
    const { el, unmount } = await open('/connect-basecamp');
    expect(el.querySelector('h1')?.textContent).toMatch(/Basecamp/);
    expect(el.querySelector('.ainote')).toBeNull();
    await unmount();
  });

  it('the viewer may not read answers exactly like one that does not exist', async () => {
    const restricted = await open('/connect-basecamp', 'member');
    const restrictedText = visibleText(restricted.el);
    await restricted.unmount();
    const missing = await open('/no-such-article', 'member');
    expect(restrictedText).toContain('idk that page');
    expect(visibleText(missing.el)).toBe(restrictedText);
    await missing.unmount();
  });

  it('has stars and no bookmarks, anywhere a person keeps things', async () => {
    for (const path of ['/basecamp-101', '/knowledge', '/you', '/knowledge/explore']) {
      const { el, unmount } = await open(path);
      expect(`${visibleText(el)} ${labels(el)}`).not.toMatch(/bookmark/i);
      if (path === '/basecamp-101') expect(el.querySelector('button[aria-pressed] svg')).not.toBeNull();
      await unmount();
    }
  });

  it('offers a copy link on every section, to the canonical address with only the section after it', async () => {
    const { el, unmount } = await open('/basecamp-101');
    const sections = el.querySelectorAll('.reading h2[data-section]');
    expect(sections.length).toBeGreaterThan(1);
    const copies = el.querySelectorAll('.reading h2[data-section] button, .reading .ab-copy');
    expect(copies.length).toBeGreaterThanOrEqual(sections.length);
    await unmount();
  });
});

describe('Ask before Basecamp is connected', () => {
  it('links to knowledge and offers one connection button in the request section', async () => {
    const { el, unmount, calls } = await open('/', 'staff', 0.02, { basecamp: 'off' });
    expect(el.querySelector('#ask-input')).toBeNull();
    expect(el.querySelector('.home a[href="/knowledge"]')?.textContent).toBe('open your knowledge');
    expect(el.querySelector('button[aria-label="Send"]')).toBeNull();
    const connect = [...el.querySelectorAll<HTMLButtonElement>('[aria-labelledby="starts-req"] button')];
    expect(connect.map((b) => b.textContent?.trim())).toEqual(['connect your Basecamp']);
    await act(async () => connect[0]!.click());
    await settle(4);
    const start = calls.find((c) => c.path === '/v1/connections/basecamp/start');
    expect(start?.method).toBe('POST');
    expect(start?.body).toEqual({ return: '/' });
    await unmount();
  });

  it('keeps an independently granted Ask composer enabled while offering to reconnect a request account', async () => {
    const { el, unmount, calls } = await open('/?connection=denied', 'staff', 0.02, {
      basecamp: 'reconnect', askWithoutBasecamp: true,
    });
    expect(el.querySelector<HTMLTextAreaElement>('#ask-input')?.disabled).toBe(false);
    const requests = el.querySelector('[aria-labelledby="starts-req"]');
    expect(requests?.querySelector('button')?.textContent?.trim()).toBe('reconnect Basecamp');
    expect(requests?.querySelector('[role="status"]')?.textContent).toContain('connection was canceled');
    expect(calls.some((call) => call.method === 'POST')).toBe(false);
    await unmount();
  });

  it('explains an unavailable connection in settings without showing a connect action', async () => {
    const { el, unmount, calls } = await open('/you#basecamp', 'staff', 0.02, { basecamp: 'unavailable' });
    const settings = el.querySelector('[aria-labelledby="basecamp"]');
    expect(settings?.textContent).toContain('You can file directly in Basecamp');
    expect(settings?.querySelector('button')).toBeNull();
    expect(calls.some((call) => call.path.startsWith('/v1/connections/basecamp'))).toBe(false);
    await unmount();
  });
});

describe('copying an answer', () => {
  const copyButton = (el: HTMLElement) =>
    [...el.querySelectorAll<HTMLButtonElement>('.msg__tools button')].find((b) => b.textContent?.trim() === 'copy');
  const clip = (writeText: () => Promise<void>) =>
    Object.defineProperty(navigator, 'clipboard', { configurable: true, value: { writeText } });

  it('says copied only once the browser has taken the text', async () => {
    clip(() => Promise.resolve());
    const { el, unmount } = await open('/ask/c-email');
    const button = copyButton(el);
    expect(button).toBeDefined();
    await act(async () => button?.click());
    expect(button?.textContent?.trim()).toBe('copied');
    await unmount();
  });

  it('says it could not copy when the browser refuses', async () => {
    clip(() => Promise.reject(new Error('refused')));
    const { el, unmount } = await open('/ask/c-email');
    const button = copyButton(el);
    await act(async () => button?.click());
    expect(button?.textContent?.trim()).toBe('couldn’t copy');
    expect(el.querySelector('.msg__tools [role="status"]')?.textContent).toContain('did not let idk copy');
    Object.defineProperty(navigator, 'clipboard', { configurable: true, value: undefined });
    await unmount();
  });
});

describe('trying a reply again', () => {
  const tryButtons = (el: HTMLElement) =>
    [...el.querySelectorAll<HTMLButtonElement>('.msg__tools button')].filter((b) => /try again|retry/.test(b.textContent ?? ''));

  it('offers no retry on a finished answer, which the service would refuse', async () => {
    const { el, unmount } = await open('/ask/c-email');
    expect(tryButtons(el)).toEqual([]);
    await unmount();
  });

  it('offers it on a reply that failed, even after B3 wrote below it', async () => {
    const { el, unmount } = await open('/ask/c-email');
    const c = getState().conversations.find((x) => x.id === 'c-email')!;
    const reply = c.messages.findLast((m) => m.from === 'idk')!;
    await act(async () => actions.patchConversation('c-email', (x) => ({
      ...x,
      messages: [...x.messages.map((m) => (m.id === reply.id ? { ...m, failed: true } : m)),
        { id: 'm-synthetic-follow-up', from: 'idk', text: 'Synthetic follow-up from B3.', followUp: 'gap-synthetic' }],
    })));
    await settle(4);
    const buttons = tryButtons(el);
    expect(buttons).toHaveLength(1);
    expect(buttons[0]?.textContent?.trim()).toBe('try again');
    expect(buttons[0]?.closest('li')?.textContent).not.toContain('Synthetic follow-up from B3.');
    await unmount();
  });
});

describe('editing a field of a request', () => {
  async function editing() {
    const view = await open('/ask/c-email');
    const toggle = [...view.el.querySelectorAll('button')].find((b) => b.textContent?.trim() === 'request')!;
    if (toggle.getAttribute('aria-pressed') !== 'true') await act(async () => toggle.click());
    const pencil = view.el.querySelector<HTMLButtonElement>('button[aria-label="Edit Request title"]')!;
    await act(async () => pencil.click());
    return view;
  }
  const setTitle = (fn: (fields: { key: string; value: string }[]) => { key: string; value: string }[]) =>
    act(async () =>
      actions.patchConversation('c-email', (c) =>
        c.artifact ? { ...c, artifact: { ...c.artifact, fields: fn(c.artifact.fields) as typeof c.artifact.fields } } : c,
      ),
    );
  const submitButton = (el: HTMLElement) =>
    [...el.querySelectorAll<HTMLButtonElement>('button')].find((b) => b.textContent?.trim() === 'submit to Basecamp');

  it('keeps a newer value when the edit is saved untouched', async () => {
    const { el, unmount } = await editing();
    await setTitle((fields) => fields.map((f) => (f.key === 'title' ? { ...f, value: 'Synthetic newer title' } : f)));
    const save = [...el.querySelectorAll<HTMLButtonElement>('.field__acts button')].find((b) => b.textContent?.trim() === 'save')!;
    await act(async () => save.click());
    await settle(4);
    const title = getState().conversations.find((c) => c.id === 'c-email')?.artifact?.fields.find((f) => f.key === 'title');
    expect(title?.value).toBe('Synthetic newer title');
    await unmount();
  });

  it('lets the request be submitted when the field being edited goes away', async () => {
    const { el, unmount } = await editing();
    expect(submitButton(el)?.disabled).toBe(true);
    await setTitle((fields) => fields.filter((f) => f.key !== 'title'));
    expect(submitButton(el)?.disabled).toBe(false);
    await unmount();
  });
});

describe('the request as a sheet on a narrow screen', () => {
  it('takes focus when opened, steps the conversation back, and gives focus back when closed', async () => {
    const { el, unmount } = await open('/ask/c-email');
    const toggle = [...el.querySelectorAll<HTMLButtonElement>('button')].find((b) => b.textContent?.trim() === 'request')!;
    if (toggle.getAttribute('aria-pressed') === 'true') {
      await act(async () => toggle.click());
      await settle(2);
    }
    toggle.focus();
    await act(async () => toggle.click());
    await settle(4);
    expect(document.activeElement?.classList.contains('req__title')).toBe(true);
    expect(el.querySelector('.talk')?.hasAttribute('inert')).toBe(true);
    const sheet = el.querySelector('.req') as HTMLElement;
    await act(async () => {
      sheet.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }));
    });
    await settle(4);
    expect(sheet.hasAttribute('data-open')).toBe(false);
    expect(el.querySelector('.talk')?.hasAttribute('inert')).toBe(false);
    expect(document.activeElement).toBe(toggle);
    await unmount();
  });
});

describe('Escape in a request field being edited', () => {
  it('cancels the edit and leaves the sheet open, with focus on the field', async () => {
    const { el, unmount } = await open('/ask/c-email');
    const toggle = [...el.querySelectorAll<HTMLButtonElement>('button')].find((b) => b.textContent?.trim() === 'request')!;
    if (toggle.getAttribute('aria-pressed') !== 'true') {
      await act(async () => toggle.click());
      await settle(4);
    }
    const pencil = el.querySelector<HTMLButtonElement>('.field__pencil')!;
    await act(async () => pencil.click());
    await settle(2);
    const input = el.querySelector<HTMLElement>('.field__edit input, .field__edit textarea, .field__edit select')!;
    await act(async () => { input.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true })); });
    await settle(4);
    expect(el.querySelector('.field__edit')).toBeNull();
    expect(el.querySelector('.req')?.hasAttribute('data-open')).toBe(true);
    expect(document.activeElement?.classList.contains('field__pencil')).toBe(true);
    await unmount();
  });
});

describe('filing a request', () => {
  it('lets a person review a complete draft with an unverified destination for manual filing', async () => {
    const { el, unmount, calls } = await open('/ask/c-email');
    const { basecampFiling, conversations } = getState();
    try {
      const toggle = [...el.querySelectorAll('button')].find((b) => b.textContent?.trim() === 'request')!;
      if (toggle.getAttribute('aria-pressed') !== 'true') await act(async () => toggle.click());
      await act(async () => update((s) => ({
        ...s,
        basecampFiling: false,
        conversations: s.conversations.map((c) => c.id === 'c-email' && c.artifact ? {
          ...c,
          artifact: { ...c.artifact, state: 'needs_information', destination: { ...c.artifact.destination, verified: false } },
        } : c),
      })));
      const panel = el.querySelector<HTMLElement>('.req')!;
      expect(panel.querySelector('.pill')?.textContent).toBe('Routing unavailable');
      expect(panel.textContent).toContain('Destination unverified');
      expect(panel.textContent).toContain('copy them into Basecamp to file this draft yourself');
      expect(panel.textContent).not.toContain('0 needed details');
      expect([...panel.querySelectorAll('button')].some((b) => /review request|submit to Basecamp/.test(b.textContent ?? ''))).toBe(false);
      expect(calls.some((c) => c.path.endsWith('/request/confirm') || c.path.endsWith('/request/submit'))).toBe(false);
    } finally {
      await unmount();
      update((s) => ({ ...s, basecampFiling, conversations }));
    }
  });

  it('asks a second yes in a labelled, described dialog that names what the service said would be filed', async () => {
    const { el, unmount, calls } = await open('/ask/c-email');
    const toggle = [...el.querySelectorAll('button')].find((b) => b.textContent?.trim() === 'request')!;
    if (toggle.getAttribute('aria-pressed') !== 'true') await act(async () => toggle.click());
    const submitBtn = [...el.querySelectorAll('button')].find((b) => b.textContent?.trim() === 'submit to Basecamp')!;
    await act(async () => submitBtn.click());
    await settle(6);
    expect(calls.some((c) => c.path.endsWith('/request/confirm'))).toBe(true);
    const dialog = el.querySelector('[role="alertdialog"]') as HTMLElement;
    expect(dialog).not.toBeNull();
    expect(dialog.getAttribute('aria-modal')).toBe('true');
    const label = document.getElementById(dialog.getAttribute('aria-labelledby')!);
    const desc = document.getElementById(dialog.getAttribute('aria-describedby')!);
    expect(label?.textContent).toBe('Confirm filing');
    expect(desc?.textContent).toContain('SYNTHETIC REQUEST PIPELINE › [FOR TRIAGE]');
    expect(desc?.textContent).toContain('Sam Sample');
    // "keep editing" has focus first, so a stray Enter never files anything.
    expect(document.activeElement?.textContent).toBe('keep editing');
    // Focus stays inside: Tab from the last control comes back to the first.
    const buttons = dialog.querySelectorAll('button');
    (buttons[buttons.length - 1] as HTMLElement).focus();
    await act(async () => {
      dialog.dispatchEvent(new KeyboardEvent('keydown', { key: 'Tab', bubbles: true }));
    });
    expect(document.activeElement).toBe(buttons[0]);
    // Everything else steps back while the question is asked.
    expect(el.querySelector('.talk')?.hasAttribute('inert')).toBe(true);
    await unmount();
  });

  it('is locked while filing, and shows only the service’s verified receipt', async () => {
    const { el, unmount } = await open('/ask/c-email', 'staff', 0.5);
    const find = (t: string) => [...el.querySelectorAll('button')].find((b) => b.textContent?.trim() === t);
    const toggle = find('request')!;
    if (toggle.getAttribute('aria-pressed') !== 'true') await act(async () => toggle.click());
    await act(async () => find('submit to Basecamp')!.click());
    await settle(6);
    await new Promise((r) => setTimeout(r, 750)); // the second yes arms after a moment
    await act(async () => find('yes, submit to Basecamp')!.click());
    await settle(2);
    expect(getState().conversations.find((c) => c.id === 'c-email')!.artifact!.state).toBe('submitting');
    expect(el.querySelectorAll('.req .field__pencil')).toHaveLength(0);
    await until(() => getState().conversations.find((c) => c.id === 'c-email')!.artifact!.state === 'submitted', 5000);
    await settle(2);
    expect(el.querySelector('.receipt')?.textContent).toContain('Reference SYNTHETIC-0042');
    await unmount();
  });
});

describe('failures that are said, not swallowed', () => {
  const failing = async (calls: { method: string; path: string; body?: unknown }[], fake: { fetch: (i: string, init?: RequestInit) => Promise<Response> },
    when: (path: string, method: string) => boolean) => {
    const { setFetch } = await import('../src/api/http');
    const state = { on: true };
    setFetch(async (input, init) => {
      const method = (init?.method ?? 'GET').toUpperCase();
      calls.push({ method, path: input, body: init?.body });
      if (state.on && when(input, method)) {
        return new Response(JSON.stringify({ error: 'unavailable' }), { status: 503, headers: { 'content-type': 'application/json' } });
      }
      return fake.fetch(input, init);
    });
    return state;
  };

  it('offers to try a conversation again when it could not be read, instead of waiting for good', async () => {
    const { el, unmount, fake, calls } = await open('/');
    const state = await failing(calls, fake, (path, method) => method === 'GET' && path.startsWith('/v1/conversations/c-projector'));
    update((s) => ({ ...s, loaded: { ...s.loaded, 'c-projector': false } }));
    await act(async () => navigate('/ask/c-projector'));
    await settle(4);
    expect(el.textContent).toMatch(/couldn’t open that page/);
    state.on = false;
    const again = [...el.querySelectorAll('button')].find((b) => /try again/.test(b.textContent ?? ''))!;
    await act(async () => again.click());
    await settle(4);
    expect(el.textContent).not.toMatch(/couldn’t open that page/);
    expect(el.textContent).toContain('portable projector');
    await unmount();
  });

  it('says a question was not taken back when the service refused', async () => {
    const { el, unmount, fake, calls } = await open('/ask/c-projector');
    await failing(calls, fake, (path, method) => method === 'POST' && path.endsWith('/withdraw'));
    const takeBack = [...el.querySelectorAll('button')].find((b) => b.textContent?.trim() === 'take it back')!;
    await act(async () => takeBack.click());
    const yes = [...document.querySelectorAll('[role="alertdialog"] button, dialog button')].find((b) => b.textContent?.trim() === 'take it back') as HTMLButtonElement;
    await act(async () => yes.click());
    await settle(4);
    expect(el.textContent).toMatch(/wasn’t taken back/);
    await unmount();
  });
});

describe('search', () => {
  it('asks idk only once the search has answered and found nothing, and only once', async () => {
    const { el, unmount, calls } = await open('/');
    await act(async () => setSearching(true));
    const input = document.querySelector<HTMLInputElement>('dialog input')!;
    const asked = () => calls.filter((c) => c.method === 'POST' && c.path === '/v1/conversations').length;
    const typeAndEnter = async (value: string) => {
      await act(async () => {
        Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')?.set?.call(input, value);
        input.dispatchEvent(new Event('input', { bubbles: true }));
      });
      await act(async () => { input.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true })); });
    };
    // Enter before the results arrive does nothing.
    await typeAndEnter('zzq synthetic nothing matches');
    await settle(1);
    expect(asked()).toBe(0);
    // Once the search found nothing, Enter asks idk, once.
    await until(() => (document.querySelector('.find__none')?.textContent ?? '').includes('Nothing of yours'));
    await act(async () => { input.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true })); });
    await settle(4);
    expect(asked()).toBe(1);
    void el;
    await unmount();
  });
});

describe('the search dialog’s own buttons', () => {
  it('closes on Enter at its close button, without opening the first result', async () => {
    const { unmount } = await open('/');
    await act(async () => setSearching(true));
    const input = document.querySelector<HTMLInputElement>('dialog input')!;
    await act(async () => {
      Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')?.set?.call(input, 'basecamp');
      input.dispatchEvent(new Event('input', { bubbles: true }));
    });
    await until(() => document.querySelector('.find__hit') !== null);
    const esc = document.querySelector<HTMLButtonElement>('.find__esc')!;
    await act(async () => { esc.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true })); });
    await settle(2);
    expect(location.pathname).toBe('/');
    await act(async () => setSearching(false));
    await unmount();
  });
});

describe('the sidebar as a drawer', () => {
  it('takes focus when it opens, and gives it back to its button when Escape closes it', async () => {
    const { el, unmount } = await open('/knowledge?embed=rock');
    const button = el.querySelector<HTMLButtonElement>('[aria-label="Open the sidebar"]')!;
    expect(button).not.toBeNull();
    await act(async () => button.click());
    await settle(2);
    expect(document.activeElement?.closest('nav.side')).not.toBeNull();
    await act(async () => { document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true })); });
    await settle(2);
    expect(document.activeElement).toBe(el.querySelector('[aria-label="Open the sidebar"]'));
    await unmount();
    // The embed parameter follows every later address: leave it behind for the next test.
    history.replaceState(null, '', '/');
  });
});

describe('the page behind the drawer', () => {
  it('cannot be reached while the drawer is open, and can again once it closes', async () => {
    const { el, unmount } = await open('/knowledge?embed=rock');
    const stage = () => el.querySelector('.stagearea');
    expect(stage()?.hasAttribute('inert')).toBe(false);
    await act(async () => el.querySelector<HTMLButtonElement>('[aria-label="Open the sidebar"]')!.click());
    await settle(2);
    expect(stage()?.hasAttribute('inert')).toBe(true);
    await act(async () => { document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true })); });
    await settle(2);
    expect(stage()?.hasAttribute('inert')).toBe(false);
    expect(document.activeElement).toBe(el.querySelector('[aria-label="Open the sidebar"]'));
    await unmount();
    history.replaceState(null, '', '/');
  });
});

describe('Escape inside the drawer', () => {
  it('closes the search opened from the drawer, and leaves the drawer open', async () => {
    const { el, unmount } = await open('/knowledge?embed=rock');
    await act(async () => el.querySelector<HTMLButtonElement>('[aria-label="Open the sidebar"]')!.click());
    await settle(2);
    expect(el.querySelector('nav.side')).not.toBeNull();
    await act(async () => setSearching(true));
    const input = document.querySelector<HTMLInputElement>('dialog input')!;
    await act(async () => { input.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true })); });
    await settle(2);
    expect(el.querySelector('nav.side')).not.toBeNull();
    await act(async () => setSearching(false));
    await unmount();
    history.replaceState(null, '', '/');
  });
});

describe('a search that could not reach the knowledge base', () => {
  it('says so, instead of saying nothing in the knowledge base matches', async () => {
    const { el, unmount, fake } = await open('/');
    const { setFetch } = await import('../src/api/http');
    setFetch(async (input, init) =>
      /\/v1\/knowledge\/search/.test(input)
        ? new Response(JSON.stringify({ error: 'unavailable' }), { status: 503, headers: { 'content-type': 'application/json' } })
        : fake.fetch(input, init),
    );
    await act(async () => setSearching(true));
    const input = document.querySelector<HTMLInputElement>('dialog input');
    await act(async () => {
      if (!input) return;
      Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')?.set?.call(input, 'zzq synthetic nothing matches');
      input.dispatchEvent(new Event('input', { bubbles: true }));
    });
    await until(() => document.querySelector('.find__none') !== null);
    const text = document.querySelector('.find__results')?.textContent ?? '';
    expect(text).toMatch(/could not search the knowledge base this time/);
    expect(text).not.toMatch(/nothing in the knowledge base, matches/);
    expect(text).toMatch(/Nothing in your conversations matches/);
    await act(async () => setSearching(false));
    void el;
    await unmount();
  });
});

describe('starting a conversation from the home page', () => {
  async function home(answer: (n: number) => Promise<Response | void> | null) {
    const { setFetch } = await import('../src/api/http');
    const got = useFake('staff', 0.02);
    let starts = 0;
    setFetch(async (input, init) => {
      if (input === '/v1/conversations' && (init?.method ?? 'GET').toUpperCase() === 'POST') {
        starts += 1;
        const held = answer(starts);
        const early = held ? await held : undefined;
        if (early) return early;
      }
      return got.fake.fetch(input, init);
    });
    update((s) => ({ ...s, phase: 'booting' }));
    await act(async () => navigate('/'));
    const view = await render(<App />);
    await until(() => getState().phase !== 'booting');
    await settle(6);
    return { ...view, starts: () => starts };
  }
  const typeIn = async (el: HTMLElement, value: string) => {
    const box = el.querySelector<HTMLTextAreaElement>('#ask-input');
    await act(async () => {
      if (!box) return;
      Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, 'value')?.set?.call(box, value);
      box.dispatchEvent(new Event('input', { bubbles: true }));
    });
  };
  const sendButton = (el: HTMLElement) => el.querySelector<HTMLButtonElement>('button.send');

  it('starts one conversation when send is pressed twice while the first is starting', async () => {
    let release: () => void = () => undefined;
    const { el, unmount, starts } = await home((n) => (n === 1 ? new Promise<void>((done) => (release = done)) : null));
    await typeIn(el, 'How do requests work at Favor?');
    await act(async () => sendButton(el)?.click());
    await typeIn(el, 'And who is B3?');
    await act(async () => sendButton(el)?.click());
    await act(async () => release());
    await settle(8);
    expect(starts()).toBe(1);
    await unmount();
  });

  it('tries the start again for a file whose first start failed', async () => {
    const { el, unmount, starts } = await home((n) =>
      n === 1 ? Promise.resolve(new Response(JSON.stringify({ error: 'unavailable' }), { status: 503, headers: { 'content-type': 'application/json' } })) : null);
    await typeIn(el, 'See the picture.');
    const pick = el.querySelector<HTMLInputElement>('input[type="file"]');
    expect(pick).not.toBeNull();
    await act(async () => {
      if (!pick) return;
      Object.defineProperty(pick, 'files', { configurable: true, value: [new File(['hello'], 'notes.txt', { type: 'text/plain' })] });
      pick.dispatchEvent(new Event('change', { bubbles: true }));
    });
    await settle(6);
    expect(starts()).toBe(1);
    const retry = el.querySelector<HTMLButtonElement>('button[aria-label="Try notes.txt again"]') ?? undefined;
    expect(retry).toBeDefined();
    await act(async () => retry?.click());
    await settle(8);
    expect(starts()).toBe(2);
    await unmount();
  });
});

describe('a file attached on the home page and never sent', () => {
  async function attachOnHome() {
    const got = useFake('staff', 0.02);
    update((s) => ({ ...s, phase: 'booting' }));
    await act(async () => navigate('/'));
    const view = await render(<App />);
    await until(() => getState().phase !== 'booting');
    await settle(6);
    const before = new Set(getState().conversations.map((c) => c.id));
    const pick = view.el.querySelector<HTMLInputElement>('input[type="file"]');
    expect(pick).not.toBeNull();
    await act(async () => {
      Object.defineProperty(pick!, 'files', { configurable: true, value: [new File(['hello'], 'notes.txt', { type: 'text/plain' })] });
      pick!.dispatchEvent(new Event('change', { bubbles: true }));
    });
    await settle(6);
    const made = getState().conversations.find((c) => !before.has(c.id));
    expect(made).toBeDefined();
    return { ...view, ...got, id: made!.id };
  }

  it('takes away the empty conversation started for it when the person leaves', async () => {
    const { unmount, id } = await attachOnHome();
    await act(async () => navigate('/knowledge'));
    await settle(8);
    expect(getState().conversations.some((c) => c.id === id)).toBe(false);
    await unmount();
  });

  it('keeps it when the person opens that conversation', async () => {
    const { unmount, id } = await attachOnHome();
    await act(async () => navigate(`/ask/${id}`));
    await settle(8);
    expect(getState().conversations.some((c) => c.id === id)).toBe(true);
    await unmount();
  });
});

describe('the access log', () => {
  it('names a locked conversation as the sidebar does', async () => {
    const { el, unmount } = await open('/you');
    const now = new Date().toISOString();
    await act(async () =>
      update((s) => ({
        ...s,
        conversations: [{ id: 'c-sealed', owner: s.viewerId, title: '', startedAt: now, updatedAt: now, busy: false, artifact: null, protection: 'device', deviceKeyId: 'key-held-elsewhere', messages: [] }, ...s.conversations],
        privacy: { deviceKeys: s.privacy?.deviceKeys ?? [], accessLog: [{ id: 'log-sealed', conversationId: 'c-sealed', at: now, reason: 'a synthetic review', outcome: 'device-locked' }] },
      })),
    );
    await settle(2);
    const line = [...el.querySelectorAll('ul.access li')].map((x) => x.textContent).join(' ');
    expect(line).toContain('“Locked conversation”');
    await unmount();
  });
});

describe('an article that does not load', () => {
  it('says the service did not answer, not "idk that page", and opens it on try again', async () => {
    const { setFetch } = await import('../src/api/http');
    const got = useFake('staff', 0.02);
    let down = true;
    setFetch(async (input, init) => {
      if (down && /\/v1\/knowledge\/articles\/connect-basecamp$/.test(input)) {
        return new Response(JSON.stringify({ error: 'unavailable' }), { status: 503, headers: { 'content-type': 'application/json' } });
      }
      return got.fake.fetch(input, init);
    });
    update((s) => ({ ...s, phase: 'booting' }));
    await act(async () => navigate('/connect-basecamp'));
    const { el, unmount } = await render(<App />);
    await until(() => getState().phase !== 'booting');
    await settle(8);
    expect(el.querySelector('h1')?.textContent).toMatch(/couldn’t open that page/);
    expect(visibleText(el)).not.toMatch(/idk that page/);
    down = false;
    const again = [...el.querySelectorAll<HTMLButtonElement>('button')].find((b) => /try again/.test(b.textContent ?? ''))!;
    await act(async () => again.click());
    await settle(8);
    expect(el.querySelector('h1')?.textContent).toMatch(/Basecamp/);
    await unmount();
  });
});

describe('an old address for a renamed article', () => {
  // The service answers an old slug with the article and its current slug.
  async function openOld(path: string) {
    const { setFetch } = await import('../src/api/http');
    const got = useFake('staff', 0.02);
    setFetch(async (input, init) => got.fake.fetch(input.replace(/\/articles\/basecamp-intro($|\?)/, '/articles/basecamp-101$1'), init));
    update((s) => ({ ...s, phase: 'booting' }));
    await act(async () => navigate(path));
    const view = await render(<App />);
    await until(() => getState().phase !== 'booting');
    await settle(10);
    return view;
  }

  it('moves to the current address and shows the article, keeping the section', async () => {
    const { el, unmount } = await openOld('/basecamp-intro#first-steps');
    expect(location.pathname).toBe('/basecamp-101');
    expect(location.hash).toBe('#first-steps');
    expect(el.querySelector('h1')?.textContent).toMatch(/Basecamp 101/);
    expect(el.querySelector('.loading')).toBeNull();
    await unmount();
  });

  it('opens the editor at the current address', async () => {
    const { el, unmount } = await openOld('/basecamp-intro/edit');
    expect(location.pathname).toBe('/basecamp-101/edit');
    expect(el.querySelector('.loading')).toBeNull();
    await unmount();
  });
});

describe('an editor whose article does not load', () => {
  it('says the service did not answer and opens on try again', async () => {
    const { setFetch } = await import('../src/api/http');
    const got = useFake('staff', 0.02);
    let down = true;
    setFetch(async (input, init) => {
      if (down && /\/v1\/knowledge\/articles\/email-merge-fields$/.test(input)) {
        return new Response(JSON.stringify({ error: 'unavailable' }), { status: 503, headers: { 'content-type': 'application/json' } });
      }
      return got.fake.fetch(input, init);
    });
    // Not read in full yet, so the editor has to read it.
    update((s) => ({ ...s, phase: 'booting', full: { ...s.full, 'email-merge-fields': false } }));
    await act(async () => navigate('/email-merge-fields/edit'));
    const { el, unmount } = await render(<App />);
    await until(() => getState().phase !== 'booting');
    await settle(8);
    expect(el.querySelector('h1')?.textContent).toMatch(/couldn’t open that page/);
    down = false;
    const again = [...el.querySelectorAll<HTMLButtonElement>('button')].find((b) => /try again/.test(b.textContent ?? ''));
    expect(again).toBeDefined();
    await act(async () => again?.click());
    await settle(8);
    expect(el.querySelector('h1')?.textContent ?? '').not.toMatch(/couldn’t open that page/);
    expect(el.querySelector('.loading')).toBeNull();
    await unmount();
  });
});

describe('a suggestion that saved, read back while the service is down', () => {
  it('goes to Your writing instead of saying it did not save', async () => {
    const { setFetch } = await import('../src/api/http');
    const got = useFake('writer', 0.02);
    let sent = 0;
    setFetch(async (input, init) => {
      if (/\/v1\/knowledge\/contributions$/.test(input) && init?.method === 'POST') {
        sent += 1;
        return got.fake.fetch(input, init);
      } else if (sent > 0 && /\/v1\/me\/knowledge$/.test(input)) {
        return new Response(JSON.stringify({ error: 'unavailable' }), { status: 503, headers: { 'content-type': 'application/json' } });
      }
      return got.fake.fetch(input, init);
    });
    update((s) => ({ ...s, phase: 'booting' }));
    await act(async () => navigate('/first-week/edit'));
    const { el, unmount } = await render(<App />);
    await until(() => getState().phase !== 'booting');
    await settle(8);
    const title = el.querySelector<HTMLInputElement>('#e-title');
    expect(title).not.toBeNull();
    await act(async () => {
      if (!title) return;
      const set = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')?.set;
      set?.call(title, `${title.value} (clearer)`);
      title.dispatchEvent(new Event('input', { bubbles: true }));
    });
    await act(async () => el.querySelector<HTMLFormElement>('form.form')?.requestSubmit());
    await settle(10);
    expect(sent).toBe(1);
    expect(visibleText(el)).not.toMatch(/did not save/);
    expect(location.pathname).toBe('/knowledge/yours');
    await unmount();
  });
});

describe('a suggestion refused because B3 published meanwhile', () => {
  it('keeps the text and, once the writer chooses, sends it as a change to the new version', async () => {
    const { setFetch } = await import('../src/api/http');
    const got = useFake('writer', 0.02);
    const bases: string[] = [];
    let moved = false;
    setFetch(async (input, init) => {
      if (/\/v1\/knowledge\/contributions$/.test(input) && init?.method === 'POST') {
        bases.push((JSON.parse(String(init.body)) as { baseRevisionId: string }).baseRevisionId);
        if (!moved) {
          moved = true;
          return new Response(JSON.stringify({ error: 'stale', detail: ['The article changed since you opened it.'] }), { status: 409, headers: { 'content-type': 'application/json' } });
        }
        return got.fake.fetch(input, init);
      }
      const answer = await got.fake.fetch(input, init);
      if (!moved || !/\/v1\/knowledge\/articles\/first-week$/.test(input)) return answer;
      const article = (await answer.json()) as Record<string, unknown>;
      return new Response(JSON.stringify({ ...article, revisionId: 'synthetic-newer-revision', version: Number(article.version) + 1 }), { headers: { 'content-type': 'application/json' } });
    });
    update((s) => ({ ...s, phase: 'booting' }));
    await act(async () => navigate('/first-week/edit'));
    const { el, unmount } = await render(<App />);
    await until(() => getState().phase !== 'booting');
    await settle(8);
    const title = el.querySelector<HTMLInputElement>('#e-title')!;
    await act(async () => {
      Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')?.set?.call(title, `${title.value} (clearer)`);
      title.dispatchEvent(new Event('input', { bubbles: true }));
    });
    const typed = title.value;
    await act(async () => el.querySelector<HTMLFormElement>('form.form')?.requestSubmit());
    await settle(8);
    expect(el.querySelector<HTMLInputElement>('#e-title')?.value).toBe(typed);
    const onNew = [...el.querySelectorAll<HTMLButtonElement>('button')].find((b) => /^write on version/.test(b.textContent ?? ''));
    expect(onNew).toBeDefined();
    await act(async () => onNew?.click());
    await act(async () => el.querySelector<HTMLFormElement>('form.form')?.requestSubmit());
    await settle(10);
    expect(bases).toHaveLength(2);
    expect(bases[1]).toBe('synthetic-newer-revision');
    await unmount();
  });
});

describe('saying what was missing or wrong', () => {
  it('says thanks only once B3 has the note, and keeps the words when it was refused', async () => {
    const { el, unmount, fake, calls } = await open('/connect-basecamp');
    const { setFetch } = await import('../src/api/http');
    let refuse = false;
    setFetch(async (input, init) => {
      calls.push({ method: (init?.method ?? 'GET').toUpperCase(), path: input, body: init?.body });
      if (refuse && input.includes('/helpfulness')) {
        return new Response(JSON.stringify({ error: 'unavailable' }), { status: 503, headers: { 'content-type': 'application/json' } });
      }
      return fake.fetch(input, init);
    });
    const not = [...el.querySelectorAll<HTMLButtonElement>('.useful__acts button')].find((b) => /Not useful/.test(b.textContent ?? ''))!;
    await act(async () => not.click());
    await settle(3);
    const open_ = [...el.querySelectorAll<HTMLButtonElement>('button')].find((b) => /say what was missing or wrong/.test(b.textContent ?? ''))!;
    await act(async () => open_.click());
    const box = el.querySelector<HTMLTextAreaElement>('textarea#wrong')!;
    await act(async () => {
      const set = Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, 'value')!.set!;
      set.call(box, 'The second step names the wrong menu.');
      box.dispatchEvent(new Event('input', { bubbles: true }));
    });
    refuse = true;
    await act(async () => el.querySelector<HTMLFormElement>('form.feedback__form')!.requestSubmit());
    await settle(4);
    expect(el.querySelector('.feedback__done')).toBeNull();
    expect(el.querySelector('form.feedback__form [role="alert"]')?.textContent).toMatch(/didn’t reach B3/);
    expect(el.querySelector<HTMLTextAreaElement>('textarea#wrong')?.value).toBe('The second step names the wrong menu.');
    refuse = false;
    await act(async () => el.querySelector<HTMLFormElement>('form.feedback__form')!.requestSubmit());
    await settle(4);
    expect(el.querySelector('.feedback__done')).not.toBeNull();
    await unmount();
  });
});

describe('saying whether an article was useful', () => {
  it('answers about the version on screen, and waits while a newer one is held back', async () => {
    const { el, unmount, calls } = await open('/connect-basecamp');
    const shown = getState().articles['connect-basecamp']!.version;
    // B3 publishes a newer version while the page is open. The page keeps the one being read.
    await act(async () =>
      update((s) => ({ ...s, articles: { ...s.articles, 'connect-basecamp': { ...s.articles['connect-basecamp']!, version: shown + 1 } } })),
    );
    await settle(2);
    const buttons = () => [...el.querySelectorAll<HTMLButtonElement>('.useful button')];
    expect(buttons().some((b) => /This is useful/.test(b.textContent ?? ''))).toBe(false);
    expect(el.querySelector('.useful')?.textContent).toMatch(/newer version/);
    expect(calls.some((c) => c.path.includes('/helpfulness'))).toBe(false);
    // Opening the new version brings the question back, and the answer is about that version.
    await act(async () => buttons().find((b) => /open the new version/.test(b.textContent ?? ''))!.click());
    await settle(2);
    await act(async () => buttons().find((b) => /This is useful/.test(b.textContent ?? ''))!.click());
    await settle(3);
    const sent = calls.filter((c) => c.path.includes('/helpfulness'));
    expect(sent).toHaveLength(1);
    expect((sent[0]!.body as { version: number }).version).toBe(shown + 1);
    await unmount();
  });
});

describe('an answer about a version B3 has since replaced', () => {
  it('reads the article again and offers the new version', async () => {
    const { el, unmount, fake } = await open('/connect-basecamp');
    const shown = getState().articles['connect-basecamp']!.version;
    const { setFetch } = await import('../src/api/http');
    setFetch(async (input, init) => {
      if (input.includes('/helpfulness') && (init?.method ?? 'GET').toUpperCase() === 'PUT') {
        return new Response(JSON.stringify({ error: 'stale', detail: ['The article has changed.'] }), { status: 409, headers: { 'content-type': 'application/json' } });
      }
      const answer = await fake.fetch(input, init);
      if (!/\/v1\/knowledge\/articles\/connect-basecamp$/.test(input)) return answer;
      const article = (await answer.json()) as { version: number };
      return new Response(JSON.stringify({ ...article, version: shown + 1 }), { headers: { 'content-type': 'application/json' } });
    });
    const buttons = () => [...el.querySelectorAll<HTMLButtonElement>('.useful button')];
    await act(async () => buttons().find((b) => /Not useful/.test(b.textContent ?? ''))!.click());
    await settle(6);
    expect(el.querySelector('.useful')?.textContent).toMatch(/newer version/);
    await unmount();
  });

  it('keeps a note being written when B3 publishes a newer version meanwhile', async () => {
    const { el, unmount } = await open('/which-request-template');
    const shown = getState().articles['which-request-template']!.version;
    const buttons = () => [...el.querySelectorAll<HTMLButtonElement>('.useful button')];
    await act(async () => buttons().find((b) => /Not useful/.test(b.textContent ?? ''))!.click());
    await settle(3);
    await act(async () => [...el.querySelectorAll<HTMLButtonElement>('button')].find((b) => /say what was missing/.test(b.textContent ?? ''))!.click());
    const box = el.querySelector<HTMLTextAreaElement>('#wrong')!;
    await act(async () => {
      Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, 'value')?.set?.call(box, 'A synthetic note.');
      box.dispatchEvent(new Event('input', { bubbles: true }));
    });
    await act(async () =>
      update((s) => ({ ...s, articles: { ...s.articles, 'which-request-template': { ...s.articles['which-request-template']!, version: shown + 1 } } })),
    );
    await settle(2);
    expect(el.querySelector('#wrong')).toBeNull();
    await act(async () => buttons().find((b) => /open the new version/.test(b.textContent ?? ''))!.click());
    await settle(2);
    await act(async () => buttons().find((b) => /Not useful/.test(b.textContent ?? ''))!.click());
    await settle(3);
    expect(el.querySelector<HTMLTextAreaElement>('#wrong')?.value).toBe('A synthetic note.');
    await unmount();
  });
});

describe('an owner deciding what B3 raised', () => {
  it('says when what needs a person could not be read, rather than nothing is waiting or no such page', async () => {
    const { setFetch } = await import('../src/api/http');
    const got = useFake('owner', 0.02);
    let fails = 2;
    setFetch(async (input, init) => {
      if (/\/v1\/knowledge\/escalations$/.test(input) && fails > 0) {
        fails -= 1;
        return new Response(JSON.stringify({ error: 'unavailable' }), { status: 503, headers: { 'content-type': 'application/json' } });
      }
      return got.fake.fetch(input, init);
    });
    update((s) => ({ ...s, phase: 'booting', escalations: [] }));
    await act(async () => navigate('/knowledge/needs-a-person'));
    const list = await render(<App />);
    await until(() => getState().phase !== 'booting');
    await settle(8);
    expect(visibleText(list.el)).not.toMatch(/Nothing is waiting on you/);
    expect(list.el.querySelector('[role="alert"]')?.textContent).toMatch(/could not read what is waiting/);
    await list.unmount();
    await act(async () => navigate('/knowledge/needs-a-person/esc-1'));
    const one = await render(<App />);
    await settle(8);
    expect(visibleText(one.el)).toMatch(/couldn’t open that page/);
    const again = [...one.el.querySelectorAll<HTMLButtonElement>('button')].find((b) => /^try again$/.test(b.textContent ?? ''));
    await act(async () => again?.click());
    await settle(8);
    expect(visibleText(one.el)).not.toMatch(/couldn’t open that page|idk that page/);
    await one.unmount();
  });

  it('offers only keeping a proposal written on an older version, which the service will not publish', async () => {
    const { el, unmount } = await open('/knowledge/needs-a-person/esc-1', 'owner');
    await act(async () =>
      update((s) => ({
        ...s,
        // Written on version 1; readers see version 2.
        escalations: s.escalations.map((x) => (x.id === 'esc-1' && x.proposal ? { ...x, proposal: { ...x.proposal, from: 1 } } : x)),
        articles: { ...s.articles, 'email-cut-offs': { ...s.articles['email-cut-offs']!, version: 2 } },
      })),
    );
    await settle(4);
    expect(visibleText(el)).toMatch(/can’t be published as it is/);
    const [publish, keep] = [...el.querySelectorAll<HTMLInputElement>('input[name="choice"]')];
    expect(publish?.disabled).toBe(true);
    expect(keep?.checked).toBe(true);
    expect([...el.querySelectorAll('button')].some((b) => b.textContent === 'publish the new version')).toBe(false);
    await unmount();
  });

  it('reads the article again after a stale refusal, so the next try names the current revision', async () => {
    const { el, unmount, fake, calls } = await open('/knowledge/needs-a-person/esc-1', 'owner');
    const { setFetch } = await import('../src/api/http');
    let moved = false;
    setFetch(async (input, init) => {
      calls.push({ method: (init?.method ?? 'GET').toUpperCase(), path: input, body: init?.body });
      if (input.endsWith('/decide')) {
        moved = true;
        return new Response(JSON.stringify({ error: 'stale', detail: ['The article has moved on since you looked.'] }), {
          status: 409, headers: { 'content-type': 'application/json' },
        });
      }
      const answer = await fake.fetch(input, init);
      if (!moved || !/\/v1\/knowledge\/articles\/email-cut-offs$/.test(input)) return answer;
      const article = (await answer.json()) as Record<string, unknown>;
      return new Response(JSON.stringify({ ...article, revisionId: 'synthetic-newer-revision' }), { headers: { 'content-type': 'application/json' } });
    });
    const keep = el.querySelector<HTMLInputElement>('input[name="choice"]:not(:checked)')!;
    await act(async () => keep.click());
    const form = () => el.querySelector<HTMLFormElement>('form.decide')!;
    await act(async () => form().requestSubmit());
    await settle(6);
    await act(async () => form().requestSubmit());
    await settle(6);
    const sent = calls.filter((c) => c.path.endsWith('/decide')).map((c) => (JSON.parse(String(c.body)) as { sawRevisionId: string }).sawRevisionId);
    expect(sent).toHaveLength(2);
    expect(sent[1]).toBe('synthetic-newer-revision');
    expect(sent[0]).not.toBe(sent[1]);
    await unmount();
  });

  it('says why a decision was refused, and sends it once while it is on its way', async () => {
    const { el, unmount, fake, calls } = await open('/knowledge/needs-a-person/esc-1', 'owner');
    const { setFetch } = await import('../src/api/http');
    let held: (() => void) | null = null;
    setFetch(async (input, init) => {
      calls.push({ method: (init?.method ?? 'GET').toUpperCase(), path: input, body: init?.body });
      if (input.endsWith('/decide')) {
        await new Promise<void>((done) => (held = done));
        return new Response(JSON.stringify({ error: 'stale', detail: ['The article has moved on since you looked.'] }), {
          status: 409,
          headers: { 'content-type': 'application/json' },
        });
      }
      return fake.fetch(input, init);
    });
    const keep = el.querySelector<HTMLInputElement>('input[name="choice"]:not(:checked)')!;
    await act(async () => keep.click());
    const form = el.querySelector<HTMLFormElement>('form.decide')!;
    await act(async () => form.requestSubmit());
    await act(async () => form.requestSubmit());
    await until(() => held !== null);
    expect(form.querySelector('button')?.disabled).toBe(true);
    await act(async () => held!());
    await settle(4);
    expect(calls.filter((c) => c.path.endsWith('/decide'))).toHaveLength(1);
    expect(el.querySelector('form.decide [role="alert"]')?.textContent).toBe('The article has moved on since you looked.');
    expect(form.querySelector('button')?.disabled).toBe(false);
    await unmount();
  });
});

describe('an owner deciding before the published version is read', () => {
  it('shows no comparison and cannot publish until the article is read in full', async () => {
    const { setFetch } = await import('../src/api/http');
    const got = useFake('owner', 0.02);
    let down = true;
    setFetch(async (input, init) => {
      if (down && /\/v1\/knowledge\/articles\/email-cut-offs$/.test(input)) {
        return new Response(JSON.stringify({ error: 'unavailable' }), { status: 503, headers: { 'content-type': 'application/json' } });
      }
      return got.fake.fetch(input, init);
    });
    // Only the index summary is held, with no body.
    update((s) => ({ ...s, phase: 'booting', full: { ...s.full, 'email-cut-offs': false } }));
    await act(async () => navigate('/knowledge/needs-a-person/esc-1'));
    const { el, unmount } = await render(<App />);
    await until(() => getState().phase !== 'booting');
    await settle(8);
    expect(el.querySelector('ul.diff')).toBeNull();
    expect(visibleText(el)).toMatch(/could not read the published version/);
    const box = el.querySelector<HTMLInputElement>('form.decide input[type="checkbox"]');
    await act(async () => box?.click());
    const publish = el.querySelector<HTMLButtonElement>('form.decide button.btn--go');
    expect(publish?.disabled).toBe(true);
    down = false;
    const again = [...el.querySelectorAll<HTMLButtonElement>('button')].find((b) => /try again/.test(b.textContent ?? ''));
    await act(async () => again?.click());
    await settle(8);
    expect(el.querySelector('ul.diff')).not.toBeNull();
    // The tick given before the comparison was there does not count.
    expect(el.querySelector<HTMLInputElement>('form.decide input[type="checkbox"]')?.checked).toBe(false);
    await act(async () => el.querySelector<HTMLInputElement>('form.decide input[type="checkbox"]')?.click());
    expect(el.querySelector<HTMLButtonElement>('form.decide button.btn--go')?.disabled).toBe(false);
    await unmount();
  });
});

describe('what changed, a page at a time', () => {
  it('reads older changes on asking, and keeps a filter honest while more are left', async () => {
    const { setFetch } = await import('../src/api/http');
    const got = useFake('staff', 0.02);
    const asked: string[] = [];
    setFetch(async (input, init) => {
      const m = /\/v1\/knowledge\/changes(\?before=([^&]+))?$/.exec(input);
      if (!m) return got.fake.fetch(input, init);
      asked.push(m[2] ?? '');
      const page = (await (await got.fake.fetch('/v1/knowledge/changes', init)).json()) as { entries: { at: string; action: string }[]; next: string | null };
      if (!m[2]) return new Response(JSON.stringify({ ...page, entries: page.entries.filter((e) => e.action !== 'rolled-back'), next: 'page-2' }), { headers: { 'content-type': 'application/json' } });
      // The older page: one roll-back, from a year ago.
      const one = page.entries[0];
      const older = { ...one, at: '2025-11-02T03:00:00.000Z', action: 'rolled-back', version: 1 };
      return new Response(JSON.stringify({ ...page, entries: [older], next: null }), { headers: { 'content-type': 'application/json' } });
    });
    update((s) => ({ ...s, phase: 'booting', changes: [], changesBefore: null }));
    await act(async () => navigate('/knowledge/record'));
    const { el, unmount } = await render(<App />);
    await until(() => getState().phase !== 'booting');
    await settle(8);
    const button = (words: RegExp) => [...el.querySelectorAll<HTMLButtonElement>('button')].find((b) => words.test(b.textContent ?? ''));
    await act(async () => button(/^roll-backs$/)?.click());
    // More of the record is left to read, so "nothing" is said about what was read.
    expect(visibleText(el)).toMatch(/Nothing of that kind among the latest changes/);
    await act(async () => button(/show older changes/)?.click());
    await settle(6);
    expect(asked).toEqual(['', 'page-2']);
    expect(visibleText(el)).not.toMatch(/Nothing of that kind/);
    expect(el.querySelectorAll('ol.record li').length).toBe(1);
    // All of it is read: no more to ask for.
    expect(button(/show older changes/)).toBeUndefined();
    await unmount();
  });

  it('says when the record could not be read, offers to try again, and does not call it empty', async () => {
    const { setFetch } = await import('../src/api/http');
    const got = useFake('staff', 0.02);
    let fails = 1;
    setFetch(async (input, init) => {
      if (!/\/v1\/knowledge\/changes/.test(input)) return got.fake.fetch(input, init);
      if (fails > 0) {
        fails -= 1;
        return new Response(JSON.stringify({ error: 'unavailable' }), { status: 503, headers: { 'content-type': 'application/json' } });
      }
      return got.fake.fetch(input, init);
    });
    update((s) => ({ ...s, phase: 'booting', changes: [], changesBefore: null }));
    await act(async () => navigate('/knowledge/record'));
    const { el, unmount } = await render(<App />);
    await until(() => getState().phase !== 'booting');
    await settle(8);
    expect(visibleText(el)).not.toMatch(/Nothing of that kind/);
    expect(el.querySelector('[role="alert"]')?.textContent).toMatch(/could not read the record/);
    const again = [...el.querySelectorAll<HTMLButtonElement>('button')].find((b) => /^try again$/.test(b.textContent ?? ''));
    await act(async () => again?.click());
    await settle(8);
    expect(el.querySelector('[role="alert"]')).toBeNull();
    expect(el.querySelectorAll('ol.record li').length).toBeGreaterThan(0);
    await unmount();
  });

  it('puts a change under the day it was where the person is', async () => {
    const was = process.env.TZ;
    process.env.TZ = 'Asia/Manila';
    try {
      const { setFetch } = await import('../src/api/http');
      const got = useFake('staff', 0.02);
      setFetch(async (input, init) => {
        if (!/\/v1\/knowledge\/changes/.test(input)) return got.fake.fetch(input, init);
        const page = (await (await got.fake.fetch('/v1/knowledge/changes', init)).json()) as { entries: { at: string }[] };
        // 11:30pm UTC on Nov 1 is 7:30am on Nov 2 in Manila.
        return new Response(JSON.stringify({ ...page, entries: [{ ...page.entries[0], at: '2025-11-01T23:30:00.000Z' }], next: null }), { headers: { 'content-type': 'application/json' } });
      });
      update((s) => ({ ...s, phase: 'booting', changes: [], changesBefore: null }));
      await act(async () => navigate('/knowledge/record'));
      const { el, unmount } = await render(<App />);
      await until(() => getState().phase !== 'booting');
      await settle(8);
      expect([...el.querySelectorAll('.days h2')].map((h) => h.textContent)).toEqual(['Nov 2, 2025']);
      await unmount();
    } finally {
      process.env.TZ = was;
    }
  });
});

describe('questions sent to B3, a page at a time', () => {
  it('reads older questions on asking, and does not say nothing is waiting while some are unread', async () => {
    const { setFetch } = await import('../src/api/http');
    const got = useFake('staff', 0.02);
    const gap = (id: string, status: string, kept: boolean) => ({
      id, status, resolution: null, triage: 'knowledge', kept, sentAt: '2026-12-01T00:00:00.000Z', updatedAt: '2026-12-01T00:00:00.000Z',
      expectedBy: null, answers: 0, shared: { kind: 'summary', summary: `Question ${id}`, messages: [], files: [] },
    });
    const json = (body: unknown) => new Response(JSON.stringify(body), { headers: { 'content-type': 'application/json' } });
    const asked: string[] = [];
    setFetch(async (input, init) => {
      if (/\/v1\/me$/.test(input)) {
        const me = (await (await got.fake.fetch(input, init)).json()) as { capabilities: string[] };
        return json({ ...me, capabilities: [...me.capabilities, 'operate'] });
      }
      const m = /\/v1\/admin\/gaps(\?before=([^&]+))?$/.exec(input);
      if (m) {
        asked.push(m[2] ?? '');
        // The newest page is all answered; an open one is on the older page.
        return m[2] ? json({ gaps: [gap('g-old', 'received', true)], next: null }) : json({ gaps: [gap('g-new', 'answered', true)], next: 'page-2' });
      }
      return got.fake.fetch(input, init);
    });
    update((s) => ({ ...s, phase: 'booting' }));
    await act(async () => navigate('/knowledge/b3-questions'));
    const { el, unmount } = await render(<App />);
    await until(() => getState().phase !== 'booting');
    await settle(8);
    expect(visibleText(el)).not.toMatch(/Nothing is waiting\. B3 has the rest/);
    expect(visibleText(el)).toMatch(/Older ones may still be open/);
    const older = () => [...el.querySelectorAll<HTMLButtonElement>('button')].find((b) => /show older questions/.test(b.textContent ?? ''));
    await act(async () => older()?.click());
    await settle(6);
    expect(asked).toEqual(['', 'page-2']);
    expect(visibleText(el)).toMatch(/Question g-old/);
    expect(older()).toBeUndefined();
    await unmount();
  });
});

describe('the Basecamp connection on your page', () => {
  it('says so when disconnecting did not go through, and keeps the button for another try', async () => {
    const { el, unmount, fake } = await open('/you');
    update((s) => ({ ...s, basecampConnected: true }));
    await settle(2);
    const { setFetch } = await import('../src/api/http');
    setFetch(async (input, init) =>
      input.startsWith('/v1/connections/basecamp') && (init?.method ?? 'GET').toUpperCase() === 'DELETE'
        ? new Response('{}', { status: 503, headers: { 'content-type': 'application/json' } })
        : fake.fetch(input, init),
    );
    const section = el.querySelector('section[aria-labelledby="basecamp"]') as HTMLElement;
    expect(section).not.toBeNull();
    const off = [...section.querySelectorAll<HTMLButtonElement>('button')].find((b) => b.textContent?.trim() === 'disconnect')!;
    await act(async () => off.click());
    const yes = [...document.querySelectorAll<HTMLButtonElement>('dialog button')].find((b) => b.textContent?.trim() === 'disconnect')!;
    await act(async () => yes.click());
    await settle(6);
    expect(section.querySelector('[role="alert"]')?.textContent).toContain('couldn’t confirm the disconnect');
    const again = [...section.querySelectorAll<HTMLButtonElement>('button')].find((b) => b.textContent?.trim() === 'disconnect');
    expect(again?.disabled).toBe(false);
    await unmount();
  });
});

describe('usage running out with a file attached', () => {
  it('keeps the file, so it is still there when usage comes back', async () => {
    const { el, unmount, fake, calls } = await open('/ask/c-email');
    let out = false;
    const { setFetch } = await import('../src/api/http');
    setFetch(async (input, init) =>
      input === '/v1/usage/availability'
        ? new Response(JSON.stringify({ reason: out ? 'budget' : null, resetsAt: '2026-12-23T00:00:00.000Z' }), { status: 200, headers: { 'content-type': 'application/json' } })
        : fake.fetch(input, init),
    );
    const pick = el.querySelector<HTMLInputElement>('.talk__dock input[type="file"]');
    expect(pick).not.toBeNull();
    await act(async () => {
      if (!pick) return;
      Object.defineProperty(pick, 'files', { configurable: true, value: [new File(['hello'], 'notes.txt', { type: 'text/plain' })] });
      pick.dispatchEvent(new Event('change', { bubbles: true }));
    });
    await settle(6);
    const chip = () => [...el.querySelectorAll('.talk__dock .att__name')].map((n) => n.textContent);
    expect(chip()).toContain('notes.txt');
    out = true;
    await act(async () => window.dispatchEvent(new Event('idk:usage-changed')));
    await settle(6);
    out = false;
    await act(async () => window.dispatchEvent(new Event('idk:usage-changed')));
    await settle(6);
    expect(chip()).toContain('notes.txt');
    expect(calls.some((c) => c.method === 'DELETE' && c.path.includes('/attachments/'))).toBe(false);
    await unmount();
  });
});

describe('deleting every conversation', () => {
  it('says so when the service did not delete them, and keeps the ones it still has', async () => {
    const { el, unmount, fake } = await open('/you');
    const before = getState().conversations.length;
    expect(before).toBeGreaterThan(0);
    const { setFetch } = await import('../src/api/http');
    setFetch(async (input, init) =>
      (init?.method ?? 'GET').toUpperCase() === 'DELETE' && input.includes('/conversations/')
        ? new Response('{}', { status: 503, headers: { 'content-type': 'application/json' } })
        : fake.fetch(input, init),
    );
    const all = [...el.querySelectorAll<HTMLButtonElement>('button')].find((b) => b.textContent === 'delete all')!;
    await act(async () => all.click());
    const yes = [...document.querySelectorAll<HTMLButtonElement>('dialog button')].find((b) => b.textContent === 'delete all of them')!;
    await act(async () => yes.click());
    await settle(4);
    expect(el.querySelector('[role="alert"]')?.textContent).toContain('didn’t delete');
    expect(getState().conversations).toHaveLength(before);
    await unmount();
  });

  it('counts one the service no longer has as deleted, and goes on to the rest', async () => {
    const { el, unmount, fake } = await open('/you');
    expect(getState().conversations.length).toBeGreaterThan(1);
    const { setFetch } = await import('../src/api/http');
    let first = true;
    setFetch(async (input, init) => {
      if ((init?.method ?? 'GET').toUpperCase() === 'DELETE' && input.includes('/conversations/') && first) {
        first = false;
        return new Response(JSON.stringify({ error: 'not_found' }), { status: 404, headers: { 'content-type': 'application/json' } });
      }
      return fake.fetch(input, init);
    });
    const all = [...el.querySelectorAll<HTMLButtonElement>('button')].find((b) => b.textContent === 'delete all')!;
    await act(async () => all.click());
    const yes = [...document.querySelectorAll<HTMLButtonElement>('dialog button')].find((b) => b.textContent === 'delete all of them')!;
    await act(async () => yes.click());
    await settle(8);
    expect(getState().conversations).toHaveLength(0);
    expect(el.querySelector('[role="alert"]')?.textContent ?? '').not.toContain('didn’t delete');
    await unmount();
  });

  it('tries every one even when one fails, and says so once', async () => {
    const { el, unmount, fake } = await open('/you');
    const before = getState().conversations.length;
    expect(before).toBeGreaterThan(1);
    const { setFetch } = await import('../src/api/http');
    let first = true;
    setFetch(async (input, init) => {
      if ((init?.method ?? 'GET').toUpperCase() === 'DELETE' && input.includes('/conversations/') && first) {
        first = false;
        return new Response('{}', { status: 503, headers: { 'content-type': 'application/json' } });
      }
      return fake.fetch(input, init);
    });
    const all = [...el.querySelectorAll<HTMLButtonElement>('button')].find((b) => b.textContent === 'delete all')!;
    await act(async () => all.click());
    const yes = [...document.querySelectorAll<HTMLButtonElement>('dialog button')].find((b) => b.textContent === 'delete all of them')!;
    await act(async () => yes.click());
    await settle(8);
    expect(getState().conversations).toHaveLength(1);
    expect(el.querySelector('[role="alert"]')?.textContent).toContain('didn’t delete');
    await unmount();
  });
});

describe('deleting one conversation from the sidebar', () => {
  it('says so under the conversation when the service did not delete it, and keeps it listed', async () => {
    const { el, unmount, fake } = await open('/');
    const before = getState().conversations.length;
    const row = el.querySelector<HTMLLIElement>('li.conv');
    expect(row).not.toBeNull();
    const { setFetch } = await import('../src/api/http');
    setFetch(async (input, init) =>
      (init?.method ?? 'GET').toUpperCase() === 'DELETE' && input.includes('/conversations/')
        ? new Response('{}', { status: 503, headers: { 'content-type': 'application/json' } })
        : fake.fetch(input, init),
    );
    await act(async () => row!.querySelector<HTMLButtonElement>('button[aria-haspopup="menu"]')!.click());
    const remove = [...document.querySelectorAll<HTMLButtonElement>('[role="menuitem"]')].find((b) => b.textContent === 'Delete')!;
    await act(async () => remove.click());
    const yes = [...document.querySelectorAll<HTMLButtonElement>('dialog button')].find((b) => b.textContent === 'delete it')!;
    await act(async () => yes.click());
    await settle(4);
    expect(row!.querySelector('[role="alert"]')?.textContent).toContain('couldn’t delete it');
    expect(getState().conversations).toHaveLength(before);
    await unmount();
  });

  it('names a conversation with no title as the list does, not with empty quotes', async () => {
    const { el, unmount } = await open('/');
    const now = new Date().toISOString();
    await act(async () =>
      actions.putConversation({ id: 'c-untitled', owner: getState().viewerId, title: '', startedAt: now, updatedAt: now, busy: false, artifact: null, messages: [{ id: 'm-untitled', from: 'you', text: 'Synthetic question.' }] }),
    );
    const row = [...el.querySelectorAll<HTMLLIElement>('li.conv')].find((r) => r.textContent?.includes('New conversation'));
    expect(row).toBeDefined();
    await act(async () => row!.querySelector<HTMLButtonElement>('button[aria-haspopup="menu"]')!.click());
    const remove = [...document.querySelectorAll<HTMLButtonElement>('[role="menuitem"]')].find((b) => b.textContent === 'Delete')!;
    await act(async () => remove.click());
    expect(document.querySelector('dialog')?.textContent).toContain('“New conversation” goes for good');
    await unmount();
  });
});

describe('moving between pages', () => {
  it('moves focus to the new page’s heading when the pressed link went away with its page', async () => {
    const { el, unmount } = await open('/knowledge');
    const link = [...el.querySelectorAll<HTMLAnchorElement>('.view a[href="/basecamp-101"]')][0];
    if (!link) throw new Error('no link to the article');
    link.focus();
    await act(async () => link.click());
    await until(() => el.querySelector('.view h1')?.textContent?.includes('Basecamp 101') === true);
    await until(() => document.activeElement?.tagName === 'H1');
    expect(document.activeElement?.textContent).toContain('Basecamp 101');
    await unmount();
  });
});

describe('the tab title', () => {
  it('names the kind of page and never an article or conversation title', async () => {
    const { unmount } = await open('/basecamp-101');
    expect(document.title).toBe('article · idk.favor.church');
    await act(async () => navigate('/knowledge'));
    await settle(4);
    expect(document.title).toBe('knowledge · idk.favor.church');
    await act(async () => navigate('/'));
    await settle(4);
    expect(document.title).toBe('idk.favor.church');
    await unmount();
  });
});
