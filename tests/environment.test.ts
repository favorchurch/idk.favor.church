import { describe, expect, it } from 'vitest';
import { EnvironmentError, isDeployed, resolveEnvironment } from '../src/config/environment.js';

describe('resolveEnvironment', () => {
  it('treats an unset environment as a local machine', () => {
    expect(resolveEnvironment({})).toBe('local');
    expect(resolveEnvironment({ RI_ENVIRONMENT: '  ' })).toBe('local');
  });

  it('accepts each known environment', () => {
    expect(resolveEnvironment({ RI_ENVIRONMENT: 'test' })).toBe('test');
    expect(resolveEnvironment({ RI_ENVIRONMENT: 'deployed-preview' })).toBe('deployed-preview');
    expect(resolveEnvironment({ RI_ENVIRONMENT: 'deployed-production' })).toBe('deployed-production');
  });

  it('never lets a CI runner claim to be deployed', () => {
    expect(resolveEnvironment({ CI: 'true', RI_ENVIRONMENT: 'deployed-preview' })).toBe('ci');
    expect(resolveEnvironment({ GITHUB_ACTIONS: 'true', RI_ENVIRONMENT: 'deployed-production' })).toBe('ci');
  });

  it('refuses an unrecognised value instead of guessing', () => {
    expect(() => resolveEnvironment({ RI_ENVIRONMENT: 'prod' })).toThrow(EnvironmentError);
    expect(() => resolveEnvironment({ RI_ENVIRONMENT: 'Deployed-Preview' })).toThrow(EnvironmentError);
  });

  it('does not echo the rejected value', () => {
    expect(() => resolveEnvironment({ RI_ENVIRONMENT: 'sk-not-a-real-value' })).toThrow(
      /^RI_ENVIRONMENT is not a recognised value\. Expected one of: /,
    );
    try {
      resolveEnvironment({ RI_ENVIRONMENT: 'sk-not-a-real-value' });
    } catch (error) {
      expect(String(error)).not.toContain('sk-not-a-real-value');
    }
  });
});

describe('isDeployed', () => {
  it('is true only for deployed environments', () => {
    expect(isDeployed('local')).toBe(false);
    expect(isDeployed('test')).toBe(false);
    expect(isDeployed('ci')).toBe(false);
    expect(isDeployed('deployed-preview')).toBe(true);
    expect(isDeployed('deployed-production')).toBe(true);
  });
});
