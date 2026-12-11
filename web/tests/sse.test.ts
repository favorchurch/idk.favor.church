import { describe, expect, it } from 'vitest';
import { readSse, SseParser } from '../src/api/sse';

const stream = (chunks: (string | Uint8Array)[]) =>
  new ReadableStream<Uint8Array>({
    start(c) {
      for (const ch of chunks) c.enqueue(typeof ch === 'string' ? new TextEncoder().encode(ch) : ch);
      c.close();
    },
  });

describe('the turn stream parser', () => {
  it('reads named events with JSON data', () => {
    const p = new SseParser();
    expect(p.push('event: delta\ndata: {"replyId":"r1","text":"hi"}\n\n')).toEqual([{ event: 'delta', data: '{"replyId":"r1","text":"hi"}' }]);
  });

  it('holds an event split across chunks anywhere, even mid-field and between \\r and \\n', () => {
    const p = new SseParser();
    const whole = 'event: step\r\ndata: {"a":1}\r\n\r\nevent: done\r\ndata: {"b":2}\r\n\r\n';
    const out = [];
    for (const ch of whole) out.push(...p.push(ch));
    expect(out).toEqual([
      { event: 'step', data: '{"a":1}' },
      { event: 'done', data: '{"b":2}' },
    ]);
  });

  it('joins multi-line data, skips comments, and defaults the event name', () => {
    const p = new SseParser();
    expect(p.push(': keep-alive\ndata: one\ndata: two\n\n')).toEqual([{ event: 'message', data: 'one\ntwo' }]);
  });

  it('does not dispatch an event the stream cut off before its blank line', () => {
    const p = new SseParser();
    expect(p.push('event: delta\ndata: {"text":"half')).toEqual([]);
    expect(p.end()).toEqual([]);
  });

  it('decodes a UTF-8 character split between two network chunks', async () => {
    const bytes = new TextEncoder().encode('event: delta\ndata: {"text":"idk’s"}\n\n');
    const cut = bytes.indexOf(0xe2) + 1; // inside the three bytes of ’
    const got: string[] = [];
    await readSse(stream([bytes.slice(0, cut), bytes.slice(cut)]), (e) => got.push(e.data));
    expect(JSON.parse(got[0]!)).toEqual({ text: 'idk’s' });
  });
});
