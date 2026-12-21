// What the "send to B3" sheet says when the service refuses: only a changed preview is fixed by
// reading it again, so each other refusal says what it is.
import { describe, expect, it } from 'vitest';
import { ApiError } from '../src/api/http';
import { previewFailure, sendFailure } from '../src/components/Gap';

describe('a refused send', () => {
  it('names the reason the service gave', () => {
    expect(sendFailure(new ApiError(409, 'preview_changed', ['What would be sent has changed. Look at it again.']))).toMatch(/changed while you were reading/);
    expect(sendFailure(new ApiError(409, 'already_sent', ['Change the summary to send it again.']))).toBe(
      'Nothing was sent. You have already sent this to B3. Change the summary to send it again.',
    );
    expect(sendFailure(new ApiError(429, 'too_many'))).toMatch(/as many questions as idk takes in a day/);
    expect(sendFailure(new ApiError(413, 'conversation_too_long', ['Send a summary instead.']))).toMatch(/too long to send whole/);
    // The service sends these as a code alone, with no words of its own.
    expect(sendFailure(new ApiError(400, 'summary_too_long'))).toBe('Nothing was sent. The summary is too long. Keep it to 2,000 characters.');
    expect(sendFailure(new ApiError(400, 'summary_required'))).toMatch(/Write a summary/);
    expect(sendFailure(new ApiError(413, 'payload_too_large', ['Send a shorter summary instead.']))).toMatch(/shorter summary/);
  });

  it('says the service did not answer for an outage or a lost connection, not that anything changed', () => {
    for (const e of [new ApiError(503, 'unavailable'), new TypeError('Failed to fetch')]) {
      const said = sendFailure(e);
      expect(said).toMatch(/did not answer/);
      expect(said).not.toMatch(/changed/);
    }
  });
});

describe('a preview that did not come back', () => {
  it('says a long conversation needs a summary, and anything else is the service', () => {
    expect(previewFailure(new ApiError(413, 'conversation_too_long', ['Send a summary instead.']))).toMatch(/Send a summary instead/);
    expect(previewFailure(new ApiError(503, 'unavailable'))).toMatch(/could not put together what would go/);
    expect(previewFailure(new ApiError(400, 'summary_too_long'))).toMatch(/Keep it to 2,000 characters/);
    expect(previewFailure(new ApiError(413, 'payload_too_large', ['Send a shorter summary instead.']))).toMatch(/shorter summary/);
  });
});
