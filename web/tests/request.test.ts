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

  it('never says a request already filed was not filed', async () => {
    await refuse('already_filed');
    expect(artifact()?.problem?.message ?? '').not.toMatch(/not filed/);
  });
});
