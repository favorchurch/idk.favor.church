import { describe, expect, it } from 'vitest';
import { resolveRedisKeyPrefix } from '../src/config/key-prefix.js';

describe('the Redis key prefix', () => {
  it('follows REDIS_KEY_PREFIX, the namespace the Redis owner assigns on the shared server', () => {
    expect(resolveRedisKeyPrefix({ REDIS_KEY_PREFIX: 'ri:preview:' }, 'deployed-preview')).toBe('ri:preview:');
    expect(resolveRedisKeyPrefix({ REDIS_KEY_PREFIX: 'askrock:prod:' }, 'deployed-production')).toBe('askrock:prod:');
    expect(resolveRedisKeyPrefix({ REDIS_KEY_PREFIX: ' ri:preview:main: ' }, 'deployed-preview')).toBe('ri:preview:main:');
    // The founder's choice, as typed: the trailing colon is added.
    expect(resolveRedisKeyPrefix({ REDIS_KEY_PREFIX: 'ri:preview' }, 'deployed-preview')).toBe('ri:preview:');
  });

  it('keeps its own namespace per environment when none is assigned', () => {
    expect(resolveRedisKeyPrefix({}, 'deployed-preview')).toBe('ri:preview:');
    expect(resolveRedisKeyPrefix({ REDIS_KEY_PREFIX: '' }, 'deployed-production')).toBe('ri:prod:');
  });

  it('refuses a placeholder or a value without the <app>:<environment>: shape', () => {
    for (const value of ['XXX', 'ri', 'ri:', 'ri::', 'RI:PREVIEW:', 'ri preview:', ':preview:']) {
      expect(() => resolveRedisKeyPrefix({ REDIS_KEY_PREFIX: value }, 'deployed-preview')).toThrow(/REDIS_KEY_PREFIX/);
    }
  });

  it('refuses a prefix that names another environment, so preview never writes into production keys', () => {
    expect(() => resolveRedisKeyPrefix({ REDIS_KEY_PREFIX: 'ri:prod:' }, 'deployed-preview')).toThrow(/environment/);
    expect(() => resolveRedisKeyPrefix({ REDIS_KEY_PREFIX: 'ri:preview:' }, 'deployed-production')).toThrow(/environment/);
    expect(() => resolveRedisKeyPrefix({ REDIS_KEY_PREFIX: 'ri:local:' }, 'deployed-preview')).toThrow(/environment/);
  });

  it('refuses a prefix naming both environments, since preview and production share one database', () => {
    expect(() => resolveRedisKeyPrefix({ REDIS_KEY_PREFIX: 'ri:preview:prod:' }, 'deployed-preview')).toThrow(/another environment/);
    expect(() => resolveRedisKeyPrefix({ REDIS_KEY_PREFIX: 'ri:preview:prod:' }, 'deployed-production')).toThrow(/another environment/);
    expect(() => resolveRedisKeyPrefix({ REDIS_KEY_PREFIX: 'ri:production:preview:' }, 'deployed-production')).toThrow(/another environment/);
  });

  it('gives the two environments namespaces where neither is inside the other', () => {
    const preview = resolveRedisKeyPrefix({}, 'deployed-preview');
    const production = resolveRedisKeyPrefix({}, 'deployed-production');
    expect(preview.startsWith(production) || production.startsWith(preview)).toBe(false);
  });
});
