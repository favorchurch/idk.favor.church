// Turning device protection on says what went wrong, not one message for every failure.
import { describe, expect, it } from 'vitest';
import { ApiError } from '../src/api/http';
import { PASSKEY_TROUBLE } from '../src/data/privacy';
import { troubleOf } from '../src/pages/You';
import { DeviceError } from '../src/services/device';

describe('a passkey that could not be turned on', () => {
  it('says the service refusal as itself, and does not blame the passkey when idk did not answer', () => {
    expect(troubleOf(new ApiError(409, 'challenge_expired'))).toBe('challenge_expired');
    expect(troubleOf(new ApiError(409, 'too_many_keys'))).toBe('too_many_keys');
    expect(troubleOf(new ApiError(503, 'unavailable'))).toBe('unavailable');
    expect(troubleOf(new ApiError(0, 'network'))).toBe('unavailable');
    expect(troubleOf(new ApiError(422, 'passkey_bad_signature'))).toBe('refused');
    expect(troubleOf(new DeviceError('cancelled'))).toBe('cancelled');
    for (const code of ['challenge_expired', 'too_many_keys', 'unavailable']) expect(PASSKEY_TROUBLE[code]).toBeTruthy();
  });
});
