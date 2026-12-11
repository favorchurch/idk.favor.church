import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { harness as askHarness, json, newConversation, type Harness as AskHarness } from './idk-ask-support.js';
import { A, knowledgeHarness, type Harness } from './idk-knowledge-fixture.js';

// The small, additive service pieces the web client needed (web/FIDELITY.md, "What the backend
// must match"): a conversation rename, the published revision id on an article, and a reader's own
// section ownership on the tree. Synthetic data only.

describe('the knowledge read model, for the web client', () => {
  let h: Harness;
  beforeAll(async () => { h = await knowledgeHarness(); });
  afterAll(async () => h.db.close());

  it('names the published revision an article shows, so a contribution or a stamp can name it', async () => {
    const { body } = await h.json<{ revisionId: string }>('ana', '/v1/knowledge/articles/weekend-email');
    expect(body.revisionId).toBe(await h.current(A.email));
  });

  it('marks only the sections the reader owns, and says nothing about anyone else’s', async () => {
    type Node = { id: string; owned?: boolean; children: Node[] };
    const flat = (nodes: Node[]): Node[] => nodes.flatMap((n) => [n, ...flat(n.children)]);
    const olu = flat((await h.json<{ categories: Node[] }>('olu', '/v1/knowledge/tree')).body.categories);
    expect(olu.filter((n) => n.owned).map((n) => n.id)).toEqual(['requests']);
    const ana = flat((await h.json<{ categories: Node[] }>('ana', '/v1/knowledge/tree')).body.categories);
    expect(ana.some((n) => 'owned' in n)).toBe(false);
  });
});

describe('renaming a conversation', () => {
  let h: AskHarness;
  beforeAll(async () => { h = await askHarness(); });
  afterAll(async () => h.db.close());

  it('renames the person’s own conversation, and nobody else’s', async () => {
    const id = await newConversation(h);
    const renamed = await h.call('ana', 'PATCH', `/v1/conversations/${id}`, { title: '  The check-in page  ' });
    expect(renamed.status).toBe(200);
    expect(await renamed.json()).toMatchObject({ id, title: 'The check-in page' });
    expect((await json(await h.call('ana', 'GET', `/v1/conversations/${id}`))).conversation.title).toBe('The check-in page');

    // Another person: exactly like a conversation that does not exist.
    expect((await h.call('ben', 'PATCH', `/v1/conversations/${id}`, { title: 'Mine now' })).status).toBe(404);
    expect((await json(await h.call('ana', 'GET', `/v1/conversations/${id}`))).conversation.title).toBe('The check-in page');
  });

  it('refuses an empty title, a foreign origin and a signed-out caller', async () => {
    const id = await newConversation(h);
    expect((await h.call('ana', 'PATCH', `/v1/conversations/${id}`, { title: '   ' })).status).toBe(400);
    expect((await h.call('ana', 'PATCH', `/v1/conversations/${id}`, { title: 'x' }, { origin: 'https://elsewhere.example.test' })).status).toBe(403);
    expect((await h.call(null, 'PATCH', `/v1/conversations/${id}`, { title: 'x' })).status).toBe(401);
  });

  it('cannot rename a deleted conversation', async () => {
    const id = await newConversation(h);
    expect((await h.call('ana', 'DELETE', `/v1/conversations/${id}`)).status).toBe(200);
    expect((await h.call('ana', 'PATCH', `/v1/conversations/${id}`, { title: 'Back again' })).status).toBe(404);
  });
});

describe('the conversation list', () => {
  let h: AskHarness;
  beforeAll(async () => { h = await askHarness(); });
  afterAll(async () => h.db.close());

  it('names the state of a conversation’s request, and nothing else about it', async () => {
    const plain = await newConversation(h);
    const withRequest = await newConversation(h);
    await h.db.admin(`INSERT INTO idk.request_drafts (id, owner_id, conversation_id, state, template_id, template_version, destination, created_at, updated_at)
      VALUES ('00000000-0000-4000-8000-00000000e001', 'person:synthetic-ana', $1, 'ready_for_review', 'synthetic-issue', '1', '{}', now(), now())`, [withRequest]);
    const list = (await json(await h.call('ana', 'GET', '/v1/conversations'))).conversations as Record<string, unknown>[];
    expect(list.find((c) => c.id === withRequest)).toMatchObject({ requestState: 'ready_for_review' });
    expect(list.find((c) => c.id === plain)).not.toHaveProperty('requestState');
    expect(Object.keys(list.find((c) => c.id === withRequest) ?? {}).sort()).toEqual(['id', 'requestState', 'startedAt', 'title', 'updatedAt']);
  });
});
