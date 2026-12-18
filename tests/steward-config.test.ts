import { describe, expect, it } from 'vitest';
import { stewardConfigFromEnv } from '../src/service/idk/steward/config.js';

describe('steward settings from the environment', () => {
  it('lets Bananabot close and delete unless the deployment keeps submissions', () => {
    expect(stewardConfigFromEnv({}).keepSubmissions).toBe(false);
    expect(stewardConfigFromEnv({ IDK_STEWARD_KEEP_SUBMISSIONS: 'enabled' }).keepSubmissions).toBe(true);
    expect(stewardConfigFromEnv({ IDK_STEWARD_KEEP_SUBMISSIONS: ' enabled ' }).keepSubmissions).toBe(true);
    for (const other of ['', 'true', '1', 'Enabled', 'disabled']) {
      expect(stewardConfigFromEnv({ IDK_STEWARD_KEEP_SUBMISSIONS: other }).keepSubmissions).toBe(false);
    }
  });

  it('keeps chat delivery off unless it is enabled', () => {
    expect(stewardConfigFromEnv({}).deliveryEnabled).toBe(false);
    expect(stewardConfigFromEnv({ IDK_STEWARD_DELIVERY: 'enabled' }).deliveryEnabled).toBe(true);
    expect(stewardConfigFromEnv({ IDK_STEWARD_DELIVERY: 'on' }).deliveryEnabled).toBe(false);
  });

  it('refuses a limit that is not a whole number in range', () => {
    expect(() => stewardConfigFromEnv({ IDK_GAP_SENDS_PER_DAY: '2.5' })).toThrow();
    expect(() => stewardConfigFromEnv({ IDK_GAP_SENDS_PER_DAY: '1001' })).toThrow();
    expect(stewardConfigFromEnv({ IDK_GAP_SENDS_PER_DAY: '7' }).gapSendsPerDay).toBe(7);
  });

  it('refuses a chat space key that is not lower case words joined by dashes', () => {
    expect(() => stewardConfigFromEnv({ IDK_STEWARD_CHAT_SPACES: 'Synthetic Tech' })).toThrow();
    expect(stewardConfigFromEnv({ IDK_STEWARD_CHAT_SPACES: 'synthetic-tech, synthetic-ops' }).chatSpaces)
      .toEqual(['synthetic-tech', 'synthetic-ops']);
  });
});
