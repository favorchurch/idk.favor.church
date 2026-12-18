// Edits to the request beside a conversation.
import { beforeEach, describe, expect, it } from 'vitest';
import { editField } from '../src/services/request';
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
