// A turn's stream always ends with done or error, even when the code behind it throws.
import { describe, expect, it } from 'vitest';
import { sseResponse } from '../src/service/idk/ask/turns.js';

describe('the event stream of a turn', () => {
  it('ends with an error for the reply when the work behind it throws', async () => {
    const response = sseResponse(async (emit) => {
      emit('message', { messageId: 'm-1', replyId: 'r-1' });
      throw new Error('the database went away');
    }, 'r-1');
    const text = await response.text();
    expect(text).toContain('event: message');
    expect(text).toContain('event: error');
    const line = /event: error\ndata: (.*)\n/.exec(text)?.[1] ?? '{}';
    const error = JSON.parse(line) as Record<string, unknown>;
    expect(error).toMatchObject({ replyId: 'r-1', code: 'unavailable', retryable: true });
    expect(JSON.stringify(error)).not.toContain('database');
  });

  it('adds nothing when the work ends by itself', async () => {
    const response = sseResponse(async (emit) => {
      emit('done', { replyId: 'r-2', status: 'complete' });
    }, 'r-2');
    const text = await response.text();
    expect(text).toContain('event: done');
    expect(text).not.toContain('event: error');
  });
});
