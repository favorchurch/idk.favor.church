// B3's activity feed, as the host applies it: polled while visible, paused while hidden, stopped
// for good on 401, and never moved by a repeated, older, expired or unknown event.
import { describe, expect, it } from 'vitest';
import { api, ApiError, onSignedOut, setFetch } from '../src/api/http';
import type { ActivityResponse } from '../src/api/types';
import { applyFeed, current, resetActivity, subscribe, type Snapshot } from '../src/services/activity';
import { pollActivity } from '../src/services/live';

const later = (ms: number) => new Promise((r) => setTimeout(r, ms));

describe('the activity feed', () => {
  it('drops a repeated or older event, an expired one, and a kind it does not know', () => {
    resetActivity();
    const seen: Snapshot[] = [];
    const off = subscribe('article:basecamp-101', (s) => seen.push(s));
    const slugOf = (id: string) => (id === 'art-1' ? 'basecamp-101' : undefined);
    const now = Date.now();
    expect(applyFeed([{ articleId: 'art-1', sequence: 5, kind: 'verifying', expiresAt: now + 10_000 }], slugOf, now)).toBe(1);
    expect(applyFeed([{ articleId: 'art-1', sequence: 5, kind: 'verifying', expiresAt: now + 10_000 }], slugOf, now)).toBe(0);
    expect(applyFeed([{ articleId: 'art-1', sequence: 4, kind: 'published', expiresAt: now + 10_000 }], slugOf, now)).toBe(0);
    // A new kind issued in the same instant is new: verifying, then published.
    expect(applyFeed([{ articleId: 'art-1', sequence: 5, kind: 'published', expiresAt: now + 4_000 }], slugOf, now)).toBe(1);
    expect(current('article:basecamp-101')?.kind).toBe('published');
    expect(applyFeed([{ articleId: 'art-1', sequence: 5, kind: 'published', expiresAt: now + 4_000 }], slugOf, now)).toBe(0);
    expect(applyFeed([{ articleId: 'art-1', sequence: 6, kind: 'dancing' as never, expiresAt: now + 10_000 }], slugOf, now)).toBe(0);
    // Within one response only the newest per article counts.
    applyFeed(
      [
        { articleId: 'art-1', sequence: 8, kind: 'revising', expiresAt: now + 10_000 },
        { articleId: 'art-1', sequence: 7, kind: 'reading', expiresAt: now + 10_000 },
      ],
      slugOf,
      now,
    );
    expect(current('article:basecamp-101')?.kind).toBe('revising');
    // Already past its expiry when it arrived: B3 goes idle, it does not mime old work.
    applyFeed([{ articleId: 'art-1', sequence: 9, kind: 'drafting', expiresAt: now - 1 }], slugOf, now);
    expect(current('article:basecamp-101')).toBeNull();
    // An expiry further out than Astra's 30 seconds is not trusted.
    applyFeed([{ articleId: 'art-1', sequence: 10, kind: 'reading', expiresAt: now + 3_600_000 }], slugOf, now);
    expect(seen.at(-1)!.expiresAt - now).toBeLessThanOrEqual(30_000 + 50);
    // What reaches <b3-pet> is Astra's four fields and nothing else, with a strictly rising sequence.
    expect(Object.keys(seen.at(-1)!).sort()).toEqual(['expiresAt', 'kind', 'sequence', 'version']);
    expect(seen.map((s) => s.sequence)).toEqual([...seen.map((s) => s.sequence)].sort((a, b) => a - b));
    off();
  });

  it('shows an event once the article gets an address, though it came before', () => {
    resetActivity();
    const seen: Snapshot[] = [];
    const off = subscribe('article:basecamp-202', (s) => seen.push(s));
    let known = false;
    const slugOf = (id: string) => (id === 'art-2' && known ? 'basecamp-202' : undefined);
    const now = Date.now();
    const event = { articleId: 'art-2', sequence: 3, kind: 'revising' as const, expiresAt: now + 10_000 };
    // Published or opened to this person after the page loaded: no address yet.
    expect(applyFeed([event], slugOf, now)).toBe(0);
    known = true;
    expect(applyFeed([event], slugOf, now)).toBe(1);
    expect(current('article:basecamp-202')?.kind).toBe('revising');
    off();
  });

  it('asks only while the tab is visible, and goes on from the cursor', async () => {
    let visible = false;
    const asked: (string | undefined)[] = [];
    const poll = pollActivity({
      fetch: async (after) => {
        asked.push(after);
        return { cursor: String(asked.length), events: [] } satisfies ActivityResponse;
      },
      visible: () => visible,
      every: 5,
    });
    await later(40);
    expect(asked).toEqual([]);
    visible = true;
    for (let i = 0; i < 200 && asked.length < 2; i++) await later(10);
    expect(asked.length).toBeGreaterThan(1);
    expect(asked[0]).toBeUndefined();
    expect(asked[1]).toBe('1');
    poll.stop();
  });

  it('keeps to one read at a time when the tab is shown again while a read is out', async () => {
    let open = 0;
    let most = 0;
    let release: () => void = () => undefined;
    const poll = pollActivity({
      fetch: async () => {
        open += 1;
        most = Math.max(most, open);
        await new Promise<void>((done) => { release = done; });
        open -= 1;
        return { cursor: 'c', events: [] } satisfies ActivityResponse;
      },
      visible: () => true,
      every: 5,
    });
    await later(10);
    // The tab is hidden and shown again, twice, while the first read is still out.
    document.dispatchEvent(new Event('visibilitychange'));
    document.dispatchEvent(new Event('visibilitychange'));
    await later(10);
    expect(most).toBe(1);
    for (let i = 0; i < 5; i++) {
      release();
      await later(15);
    }
    expect(most).toBe(1);
    poll.stop();
    release();
  });

  it('stops for good on 401 and puts B3 back to idle', async () => {
    let asked = 0;
    let signedOut = 0;
    const poll = pollActivity({
      fetch: async () => {
        asked += 1;
        throw new ApiError(401, 'signed_out');
      },
      visible: () => true,
      every: 5,
      onSignedOut: () => (signedOut += 1),
    });
    for (let i = 0; i < 200 && !signedOut; i++) await later(5);
    await later(50);
    expect(asked).toBe(1);
    expect(signedOut).toBe(1);
    poll.stop();
  });
});

describe('every request', () => {
  it('sends the session cookie same-origin, and turns a 401 into "signed out" for the whole page', async () => {
    let init: RequestInit | undefined;
    setFetch(async (_input, i) => {
      init = i;
      return new Response(JSON.stringify({ error: 'signed_out' }), { status: 401 });
    });
    let heard = 0;
    const off = onSignedOut(() => (heard += 1));
    await expect(api('/v1/me')).rejects.toMatchObject({ status: 401, code: 'signed_out' });
    expect(init?.credentials).toBe('same-origin');
    expect(heard).toBe(1);
    off();
  });

  it('reads a JSON error with its safe words, and a 404 as not found', async () => {
    setFetch(async () => new Response(JSON.stringify({ error: 'not_found' }), { status: 404 }));
    const e = await api('/v1/knowledge/articles/x').catch((x: ApiError) => x);
    expect(e).toBeInstanceOf(ApiError);
    expect((e as ApiError).notFound).toBe(true);
    setFetch(async () => new Response(JSON.stringify({ error: 'stale', detail: ['The request changed.'] }), { status: 409 }));
    const s = await api('/v1/x', { method: 'POST', body: {} }).catch((x: ApiError) => x);
    expect((s as ApiError).detail).toEqual(['The request changed.']);
  });
});

describe('questions sent to B3', () => {
  it('keeps reading while B3 may still write, including the few minutes after it answers', async () => {
    const { stillHearing, FOLLOW_UP_WINDOW } = await import('../src/services/live');
    const now = Date.parse('2026-12-21T12:00:00Z');
    const at = (ms: number) => new Date(now - ms).toISOString();
    expect(stillHearing({ status: 'researching', updatedAt: at(3_600_000) }, now)).toBe(true);
    // Answered a minute ago: the follow-up job has not run yet, so the conversation is read again.
    expect(stillHearing({ status: 'answered', updatedAt: at(60_000) }, now)).toBe(true);
    expect(stillHearing({ status: 'answered', updatedAt: at(FOLLOW_UP_WINDOW + 1) }, now)).toBe(false);
  });
});
