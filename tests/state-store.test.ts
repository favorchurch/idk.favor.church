import { describe, expect, it } from 'vitest';
import { UpstashStateStore } from '../src/adapters/upstash/index.js';
import { CONDITIONAL_WRITE_SCRIPT } from '../src/adapters/upstash/state-store.js';
import type { StateStore } from '../src/ports/state-store.js';
import { FakeUpstashTransport } from '../src/testing/fake-upstash-transport.js';
import { InMemoryStateStore } from '../src/testing/in-memory-state-store.js';

class Clock {
  private ms = 1_000_000;
  readonly now = (): number => this.ms;
  advanceSeconds(seconds: number): void {
    this.ms += seconds * 1000;
  }
}

/**
 * What every StateStore must do. The in-memory double and the Upstash adapter
 * (over a fake that answers as Redis does) run the same rules, so the double
 * cannot drift from the real thing.
 */
function behavesAsAStateStore(name: string, build: (clock: Clock) => StateStore): void {
  describe(name, () => {
    it('returns what was set, and null for a key that was never set', async () => {
      const store = build(new Clock());
      await store.set('draft:1', 'synthetic value');
      await expect(store.get('draft:1')).resolves.toBe('synthetic value');
      await expect(store.get('draft:2')).resolves.toBeNull();
    });

    it('keeps an entry without a ttl until it is deleted', async () => {
      const clock = new Clock();
      const store = build(clock);
      await store.set('k', 'v');
      clock.advanceSeconds(10 * 365 * 24 * 3600);
      await expect(store.get('k')).resolves.toBe('v');
      await store.delete('k');
      await expect(store.get('k')).resolves.toBeNull();
    });

    it('forgets an entry when its ttl is reached, and not before', async () => {
      const clock = new Clock();
      const store = build(clock);
      await store.set('k', 'v', { ttlSeconds: 60 });
      clock.advanceSeconds(59);
      await expect(store.get('k')).resolves.toBe('v');
      clock.advanceSeconds(1);
      await expect(store.get('k')).resolves.toBeNull();
    });

    it('lets a plain set replace the value and the earlier expiry', async () => {
      const clock = new Clock();
      const store = build(clock);
      await store.set('k', 'old', { ttlSeconds: 10 });
      await store.set('k', 'new');
      clock.advanceSeconds(3600);
      await expect(store.get('k')).resolves.toBe('new');
    });

    it('setIfAbsent stores once and reports who won', async () => {
      const store = build(new Clock());
      await expect(store.setIfAbsent('dedupe:1', 'first')).resolves.toBe(true);
      await expect(store.setIfAbsent('dedupe:1', 'second')).resolves.toBe(false);
      await expect(store.get('dedupe:1')).resolves.toBe('first');
    });

    it('setIfAbsent gives exactly one of many concurrent callers the win', async () => {
      const store = build(new Clock());
      const results = await Promise.all(
        Array.from({ length: 10 }, (_, index) => store.setIfAbsent('dedupe:2', `caller-${index}`)),
      );
      expect(results.filter(Boolean)).toHaveLength(1);
    });

    it('setIfAbsent succeeds again once the earlier value has expired or been deleted', async () => {
      const clock = new Clock();
      const store = build(clock);
      await store.setIfAbsent('k', 'a', { ttlSeconds: 5 });
      clock.advanceSeconds(5);
      await expect(store.setIfAbsent('k', 'b', { ttlSeconds: 5 })).resolves.toBe(true);
      await store.delete('k');
      await expect(store.setIfAbsent('k', 'c')).resolves.toBe(true);
      await expect(store.get('k')).resolves.toBe('c');
    });

    it('setIfAbsent leaves a live value and its expiry untouched when it loses', async () => {
      const clock = new Clock();
      const store = build(clock);
      await store.set('k', 'a', { ttlSeconds: 10 });
      await store.setIfAbsent('k', 'b', { ttlSeconds: 1000 });
      clock.advanceSeconds(10);
      await expect(store.get('k')).resolves.toBeNull();
    });

    it('treats deleting an absent key as fine', async () => {
      await expect(build(new Clock()).delete('never-set')).resolves.toBeUndefined();
    });

    it.each([0, -1, 1.5, Number.NaN, Number.POSITIVE_INFINITY])('refuses a ttl of %s', async (ttlSeconds) => {
      const store = build(new Clock());
      await expect(store.set('k', 'v', { ttlSeconds })).rejects.toThrow(RangeError);
      await expect(store.setIfAbsent('k', 'v', { ttlSeconds })).rejects.toThrow(RangeError);
      await expect(store.get('k')).resolves.toBeNull();
    });

    it('applies a conditional change only when every key still holds what was expected', async () => {
      const store = build(new Clock());
      await store.set('draft', 'v1');
      const change = {
        expect: [
          { key: 'draft', value: 'v1' },
          { key: 'claim', value: null },
        ],
        write: [
          { key: 'draft', value: 'v2' },
          { key: 'claim', value: 'held', ttlSeconds: 60 },
        ],
      };
      await expect(store.applyIfUnchanged(change)).resolves.toBe(true);
      await expect(store.get('draft')).resolves.toBe('v2');
      await expect(store.get('claim')).resolves.toBe('held');
      // The same change again: the draft is no longer v1 and the claim is no longer absent.
      await expect(store.applyIfUnchanged(change)).resolves.toBe(false);
      await expect(store.get('draft')).resolves.toBe('v2');
    });

    it('writes nothing at all when any one expectation fails', async () => {
      const store = build(new Clock());
      await store.set('draft', 'v1');
      await store.set('claim', 'someone else');
      const applied = await store.applyIfUnchanged({
        expect: [
          { key: 'draft', value: 'v1' },
          { key: 'claim', value: null },
        ],
        write: [
          { key: 'draft', value: 'v2' },
          { key: 'other', value: 'x' },
        ],
      });
      expect(applied).toBe(false);
      await expect(store.get('draft')).resolves.toBe('v1');
      await expect(store.get('other')).resolves.toBeNull();
    });

    it('gives exactly one of many concurrent conditional writers the win', async () => {
      const store = build(new Clock());
      await store.set('draft', 'v1');
      const results = await Promise.all(
        Array.from({ length: 8 }, (_, n) =>
          store.applyIfUnchanged({ expect: [{ key: 'draft', value: 'v1' }], write: [{ key: 'draft', value: `w${String(n)}` }] }),
        ),
      );
      expect(results.filter(Boolean)).toHaveLength(1);
    });

    it('deletes, expires and treats an expired key as absent in a conditional change', async () => {
      const clock = new Clock();
      const store = build(clock);
      await store.set('claim', 'held', { ttlSeconds: 5 });
      await store.set('draft', 'v1');
      const freeClaim = { expect: [{ key: 'claim', value: null }], write: [{ key: 'claim', value: 'mine', ttlSeconds: 5 }] };
      await expect(store.applyIfUnchanged(freeClaim)).resolves.toBe(false);
      clock.advanceSeconds(5);
      await expect(store.applyIfUnchanged(freeClaim)).resolves.toBe(true);
      await expect(
        store.applyIfUnchanged({ expect: [{ key: 'draft', value: 'v1' }], write: [{ key: 'claim', value: null }] }),
      ).resolves.toBe(true);
      await expect(store.get('claim')).resolves.toBeNull();
      await store.applyIfUnchanged({ expect: [], write: [{ key: 'short', value: 'v', ttlSeconds: 2 }] });
      clock.advanceSeconds(2);
      await expect(store.get('short')).resolves.toBeNull();
    });

    it('refuses a conditional change that writes nothing or carries a bad ttl', async () => {
      const store = build(new Clock());
      await expect(store.applyIfUnchanged({ expect: [], write: [] })).rejects.toThrow(RangeError);
      await expect(
        store.applyIfUnchanged({ expect: [], write: [{ key: 'k', value: 'v', ttlSeconds: 0 }] }),
      ).rejects.toThrow(RangeError);
      await expect(store.get('k')).resolves.toBeNull();
    });
  });
}

behavesAsAStateStore('InMemoryStateStore', (clock) => new InMemoryStateStore(clock.now));

behavesAsAStateStore('UpstashStateStore over a fake Redis', (clock) => {
  const fake = new FakeUpstashTransport({ token: 'synthetic-token', now: clock.now });
  return new UpstashStateStore({
    url: 'https://synthetic-db.example.test',
    token: 'synthetic-token',
    transport: fake.transport,
  });
});

describe('InMemoryStateStore', () => {
  it('uses the real clock when none is injected', async () => {
    const store = new InMemoryStateStore();
    await store.set('k', 'v', { ttlSeconds: 60 });
    await expect(store.get('k')).resolves.toBe('v');
  });

  it('does not count expired entries', async () => {
    const clock = new Clock();
    const store = new InMemoryStateStore(clock.now);
    await store.set('a', '1', { ttlSeconds: 1 });
    await store.set('b', '2');
    clock.advanceSeconds(1);
    expect(store.size).toBe(1);
  });
});

describe('the conditional-write script and the fake that stands in for it', () => {
  it('sends the script the fake emulates, with the argument layout it reads', async () => {
    const sent: string[][] = [];
    const fake = new FakeUpstashTransport({ token: 'synthetic-token', now: () => 0 });
    const store = new UpstashStateStore({
      url: 'https://synthetic-db.example.test',
      token: 'synthetic-token',
      transport: (url, init) => {
        sent.push(JSON.parse(String(init.body)) as string[]);
        return fake.transport(url, init);
      },
    });
    await store.applyIfUnchanged({
      expect: [{ key: 'a', value: null }],
      write: [
        { key: 'a', value: 'x', ttlSeconds: 9 },
        { key: 'b', value: null },
      ],
    });
    expect(sent[0]).toEqual(['EVAL', CONDITIONAL_WRITE_SCRIPT, '3', 'a', 'a', 'b', '1', '2', '0', '', 'S', 'x', '9', 'D', '', '0']);
  });
});
