import { describe, expect, it } from 'vitest';
import {
  EnvironmentError,
  isDeployed,
  requireDeployedEnvironment,
  resolveEnvironment,
} from '../src/config/environment.js';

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

  it('treats a CI runner as CI whatever non-deployed value is declared', () => {
    expect(resolveEnvironment({ CI: 'true' })).toBe('ci');
    expect(resolveEnvironment({ GITHUB_ACTIONS: 'true', RI_ENVIRONMENT: 'local' })).toBe('ci');
    expect(resolveEnvironment({ CI: '1', RI_ENVIRONMENT: 'test' })).toBe('ci');
  });

  it('refuses a process that is on a CI runner and also declares itself deployed', () => {
    // Neither answer is safe: "deployed" would let CI spend credits, and "ci" would
    // quietly turn a misconfigured deployment into one that serves mock answers.
    expect(() => resolveEnvironment({ CI: 'true', RI_ENVIRONMENT: 'deployed-preview' })).toThrow(EnvironmentError);
    expect(() =>
      resolveEnvironment({ GITHUB_ACTIONS: 'true', RI_ENVIRONMENT: 'deployed-production' }),
    ).toThrow(EnvironmentError);
  });

  it('still rejects an unrecognised value on a CI runner', () => {
    expect(() => resolveEnvironment({ CI: 'true', RI_ENVIRONMENT: 'staging' })).toThrow(EnvironmentError);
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

describe('requireDeployedEnvironment', () => {
  it('returns the environment when a deployment says what it is', () => {
    expect(requireDeployedEnvironment({ RI_ENVIRONMENT: 'deployed-preview' })).toBe('deployed-preview');
    expect(requireDeployedEnvironment({ RI_ENVIRONMENT: 'deployed-production' })).toBe('deployed-production');
  });

  it('refuses to start a deployment that forgot to say what it is', () => {
    expect(() => requireDeployedEnvironment({})).toThrow(/resolved to "local"/);
    expect(() => requireDeployedEnvironment({ RI_ENVIRONMENT: 'test' })).toThrow(EnvironmentError);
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
