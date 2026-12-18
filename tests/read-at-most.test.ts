import { describe, expect, it } from 'vitest';
import { readAtMost } from '../src/service/idk/ask/routes.js';

const streamed = (chunks: number[]) => new Request('https://idk.example.test/upload', {
  method: 'PUT',
  body: new ReadableStream<Uint8Array>({
    start(controller) {
      for (const size of chunks) controller.enqueue(new Uint8Array(size).fill(7));
      controller.close();
    },
  }),
  duplex: 'half',
} as RequestInit & { duplex: 'half' });

describe('reading an upload body with a limit', () => {
  it('returns the whole body when it fits, across chunks', async () => {
    const bytes = await readAtMost(streamed([3, 4, 5]), 12);
    expect(bytes?.byteLength).toBe(12);
    expect([...(bytes ?? [])].every((b) => b === 7)).toBe(true);
  });

  it('stops at the first chunk past the limit, though no length was declared', async () => {
    expect(await readAtMost(streamed([8, 8, 8]), 12)).toBeNull();
  });

  it('reads an empty body as no bytes', async () => {
    expect((await readAtMost(new Request('https://idk.example.test/upload', { method: 'PUT' }), 12))?.byteLength).toBe(0);
  });
});
