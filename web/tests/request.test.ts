// Edits to the request beside a conversation.
import { beforeEach, describe, expect, it } from 'vitest';
import { setFetch } from '../src/api/http';
import { confirm, editField, submit } from '../src/services/request';
import { getState, loadConversation } from '../src/store/store';
import { bootAs } from './helpers';

const artifact = () => getState().conversations.find((c) => c.id === 'c-email')?.artifact ?? null;

describe('editing a request', () => {
  beforeEach(async () => {
    await bootAs('staff');
    await loadConversation('c-email', true);
  });

  it('sends overlapping edits one after the other, each with the revision before it, and keeps both', async () => {
    const before = artifact()!;
    const [first, second] = before.fields.filter((f) => f.editable);
    expect(first && second).toBeTruthy();
    await Promise.all([editField('c-email', first!.key, 'Synthetic first value'), editField('c-email', second!.key, 'Synthetic second value')]);
    const after = artifact()!;
    expect(after.revision).toBe(before.revision + 2);
    expect(after.problem ?? null).toBeNull();
    expect(after.fields.find((f) => f.key === first!.key)?.value).toBe('Synthetic first value');
    expect(after.fields.find((f) => f.key === second!.key)?.value).toBe('Synthetic second value');
  });
});

describe('checking a request before it is filed', () => {
  it('says why it could not be checked, so the button never just stops with nothing on the page', async () => {
    const { fake } = await bootAs('staff');
    await loadConversation('c-email', true);
    expect(artifact()?.state).toBe('ready_for_review');
    setFetch(async (input, init) => input.endsWith('/request/confirm')
      ? new Response(JSON.stringify({ error: 'unavailable' }), { status: 503, headers: { 'content-type': 'application/json' } })
      : fake.fetch(input, init));
    expect(await confirm('c-email')).toBeNull();
    expect(artifact()?.problem?.message).toMatch(/couldn’t check this request just now/);
  });

  it('reads the request again when it changed elsewhere, so the next check is for what is now there', async () => {
    const { fake } = await bootAs('staff');
    await loadConversation('c-email', true);
    const before = artifact()!;
    const field = before.fields.find((f) => f.editable)!;
    // Changed in another tab: the service moves on, this page does not know yet.
    await fake.fetch('/v1/conversations/c-email/request', {
      method: 'PATCH', headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ revision: before.revision, fields: { [field.key]: 'Synthetic change elsewhere' } }),
    });
    expect(await confirm('c-email')).toBeNull();
    expect(artifact()?.problem?.message).toMatch(/The request changed/);
    expect(artifact()?.revision).toBe(before.revision + 1);
    expect(artifact()?.fields.find((f) => f.key === field.key)?.value).toBe('Synthetic change elsewhere');
    expect(await confirm('c-email')).not.toBeNull();
  });
});

describe('filing a request the service refuses', () => {
  const refuse = async (code: string) => {
    const { fake } = await bootAs('staff');
    await loadConversation('c-email', true);
    const confirmation = await confirm('c-email');
    expect(confirmation).not.toBeNull();
    setFetch(async (input, init) => input.endsWith('/request/submit')
      ? new Response(JSON.stringify({ error: code }), { status: 409, headers: { 'content-type': 'application/json' } })
      : fake.fetch(input, init));
    await submit('c-email', confirmation!);
  };

  it('asks for a status check when an earlier filing has no answer yet, not to file again', async () => {
    await refuse('filing_unresolved');
    expect(artifact()?.problem?.action).toBe('check_status');
    expect(artifact()?.problem?.message).not.toMatch(/not filed/);
  });

  it('offers to connect Basecamp when the connection is gone', async () => {
    await refuse('not_connected');
    expect(artifact()?.problem?.action).toBe('reconnect');
  });

  it('says in words why the service would not file, never its short names', async () => {
    const { fake } = await bootAs('staff');
    await loadConversation('c-email', true);
    const confirmation = await confirm('c-email');
    setFetch(async (input, init) => input.endsWith('/request/submit')
      ? new Response(JSON.stringify({ error: 'refused', detail: ['template-source-changed', 'unknowns-outstanding'] }), { status: 422, headers: { 'content-type': 'application/json' } })
      : fake.fetch(input, init));
    await submit('c-email', confirmation!);
    const message = artifact()?.problem?.message ?? '';
    expect(message).toMatch(/The request form changed since you read it/);
    expect(message).toMatch(/idk still has questions/);
    expect(message).not.toMatch(/template-source-changed|unknowns-outstanding/);
  });

  it('says a file passed its 30 days, instead of a bare "not filed"', async () => {
    const { fake } = await bootAs('staff');
    await loadConversation('c-email', true);
    const confirmation = await confirm('c-email');
    setFetch(async (input, init) => input.endsWith('/request/submit')
      ? new Response(JSON.stringify({ error: 'attachment_expired' }), { status: 422, headers: { 'content-type': 'application/json' } })
      : fake.fetch(input, init));
    await submit('c-email', confirmation!);
    expect(artifact()?.problem?.message).toMatch(/passed its 30 days/);
  });

  it('never says a request already filed was not filed', async () => {
    await refuse('already_filed');
    expect(artifact()?.problem?.message ?? '').not.toMatch(/not filed/);
  });
});

describe('an edit answered after a newer draft arrived', () => {
  it('keeps the newer draft', async () => {
    const { fake } = await bootAs('staff');
    await loadConversation('c-email', true);
    const before = artifact()!;
    const field = before.fields.find((f) => f.editable)!;
    setFetch(async (input, init) => {
      const answer = await fake.fetch(input, init);
      if ((init?.method ?? 'GET').toUpperCase() !== 'PATCH' || !input.endsWith('/request')) return answer;
      // A reply's newer draft lands first, while this edit's answer is on its way.
      const { actions } = await import('../src/store/store');
      actions.patchConversation('c-email', (c) => ({ ...c, artifact: c.artifact ? { ...c.artifact, revision: before.revision + 5, title: 'Synthetic newer draft' } : c.artifact }));
      return answer;
    });
    await editField('c-email', field.key, 'Synthetic edit');
    expect(artifact()?.revision).toBe(before.revision + 5);
    expect(artifact()?.title).toBe('Synthetic newer draft');
  });
});

describe('an edit to a request waiting on a status check', () => {
  it('keeps the status check when the service refuses the edit', async () => {
    const { fake } = await bootAs('staff');
    await loadConversation('c-email', true);
    const field = artifact()!.fields.find((f) => f.editable)!;
    const json = (status: number, value: unknown) => new Response(JSON.stringify(value), { status, headers: { 'content-type': 'application/json' } });
    setFetch(async (input, init) => {
      const method = (init?.method ?? 'GET').toUpperCase();
      if (method === 'PATCH' && input.endsWith('/request')) return json(409, { error: 'locked' });
      if (method === 'GET' && input.endsWith('/v1/conversations/c-email')) {
        const body = (await (await fake.fetch(input, init)).json()) as { conversation: { artifact: Record<string, unknown> } };
        body.conversation.artifact = { ...body.conversation.artifact, state: 'action_required',
          problem: { message: 'idk could not tell whether Basecamp got this. Check its status before doing anything else.', action: 'check_status' } };
        return json(200, body);
      }
      return fake.fetch(input, init);
    });
    await editField('c-email', field.key, 'Synthetic value');
    expect(artifact()?.problem?.action).toBe('check_status');
  });
});

describe('confirming a request while an edit is saving', () => {
  it('waits for the edit, so what is confirmed is the request as edited', async () => {
    const { fake } = await bootAs('staff');
    await loadConversation('c-email', true);
    const before = artifact()!;
    const field = before.fields.find((f) => f.editable)!;
    const confirmed: number[] = [];
    setFetch(async (input, init) => {
      const method = (init?.method ?? 'GET').toUpperCase();
      if (method === 'PATCH' && input.endsWith('/request')) await new Promise((resolve) => setTimeout(resolve, 60));
      if (input.endsWith('/request/confirm')) confirmed.push((JSON.parse(String(init?.body)) as { revision: number }).revision);
      return fake.fetch(input, init);
    });
    const saving = editField('c-email', field.key, 'Synthetic edit on its way');
    const confirmation = await confirm('c-email');
    await saving;
    expect(confirmed).toEqual([before.revision + 1]);
    expect(confirmation).not.toBeNull();
  });
});
