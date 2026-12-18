// The steward routes' JSON body reader: refused by size before it is read whole. Synthetic bodies only.
import { describe, expect, it } from 'vitest';
import { HttpError, readJson } from '../src/service/idk/steward/http.js';

/** A body streamed in chunks, with no content-length, as a chunked upload arrives. */
function streamed(chunks: readonly string[], seen = { pulled: 0 }): Request {
  const encoder = new TextEncoder();
  const body = new ReadableStream<Uint8Array>({
    pull(controller) {
      const next = chunks[seen.pulled];
      seen.pulled += 1;
      if (next === undefined) controller.close();
      else controller.enqueue(encoder.encode(next));
    },
  });
  return new Request('https://idk.example.test/v1/steward/gaps', {
    method: 'POST', headers: { 'content-type': 'application/json' }, body, duplex: 'half',
  } as RequestInit);
}

async function refusal(promise: Promise<unknown>): Promise<{ status: number; code: string } | null> {
  try {
    await promise;
    return null;
  } catch (error) {
    if (error instanceof HttpError) return { status: error.status, code: error.code };
    throw error;
  }
}

describe('readJson', () => {
  it('reads a small streamed body', async () => {
    expect(await readJson(streamed(['{"a":', '1}']), 64)).toEqual({ a: 1 });
  });

  it('refuses a streamed body with no length once it passes the limit, without reading the rest', async () => {
    const chunks = ['{"a":"', 'x'.repeat(40), 'x'.repeat(40), 'x'.repeat(40), '"}'];
    const seen = { pulled: 0 };
    expect(await refusal(readJson(streamed(chunks, seen), 64))).toEqual({ status: 413, code: 'too_large' });
    expect(seen.pulled).toBeLessThan(chunks.length);
  });

  it('counts bytes, not characters', async () => {
    // 30 three-byte characters: 30 characters, 90 bytes.
    expect(await refusal(readJson(streamed([`"${'€'.repeat(30)}"`]), 64))).toEqual({ status: 413, code: 'too_large' });
  });
});
