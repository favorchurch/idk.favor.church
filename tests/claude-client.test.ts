import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import * as publicSurface from '../src/index.js';
import {
  CLAUDE_API_BASE_URL,
  createClaudeClient,
  createClaudeProviderFactory,
  MODEL_CALL_TIMEOUT_MS,
} from '../src/model-gateway/claude-client.js';
import { createModelGateway, decideModelAccess, ModelAccessError } from '../src/model-gateway/gateway.js';
import type { LiveModelAccess } from '../src/model-gateway/gateway.js';
import type { ModelRequest } from '../src/model-gateway/types.js';
import { InMemoryUsageLedger } from '../src/testing/in-memory-usage-ledger.js';

/**
 * These tests drive the real SDK client over a fake transport. No request
 * leaves the process: the global fetch is replaced with one that fails the
 * test, and every client gets an explicit fake that answers from memory.
 * Every identifier and credential below is a synthetic placeholder.
 */

interface SentRequest {
  readonly url: string;
  readonly method: string;
  readonly headers: Headers;
  readonly body: unknown;
}

const SYNTHETIC_ACCESS_TOKEN = 'synthetic-access-token-0001';
const SYNTHETIC_IDENTITY_TOKEN = 'synthetic.identity.token';

function messageResponse(): Response {
  return new Response(
    JSON.stringify({
      id: 'msg_synthetic_0001',
      type: 'message',
      role: 'assistant',
      model: 'claude-sonnet-5-5',
      content: [{ type: 'text', text: 'Which date is the lunch?', citations: null }],
      stop_reason: 'end_turn',
      stop_sequence: null,
      stop_details: null,
      usage: {
        input_tokens: 40,
        output_tokens: 12,
        cache_read_input_tokens: 0,
        cache_creation_input_tokens: 700,
      },
    }),
    { status: 200, headers: { 'content-type': 'application/json', 'request-id': 'req_synthetic_0001' } },
  );
}

function fakeTransport(respond?: (sent: SentRequest) => Response) {
  const sent: SentRequest[] = [];
  const fetch = vi.fn((input: string | URL | Request, init?: RequestInit): Promise<Response> => {
    const url = input instanceof Request ? input.url : String(input);
    const request: SentRequest = {
      url,
      method: init?.method ?? 'GET',
      headers: new Headers(init?.headers),
      body: typeof init?.body === 'string' ? JSON.parse(init.body) : null,
    };
    sent.push(request);
    if (respond !== undefined) {
      return Promise.resolve(respond(request));
    }
    if (url.endsWith('/v1/oauth/token')) {
      return Promise.resolve(
        new Response(
          JSON.stringify({ access_token: SYNTHETIC_ACCESS_TOKEN, token_type: 'Bearer', expires_in: 600 }),
          { status: 200, headers: { 'content-type': 'application/json' } },
        ),
      );
    }
    return Promise.resolve(messageResponse());
  });
  return { fetch, sent };
}

beforeEach(() => {
  vi.stubGlobal('fetch', () => {
    throw new Error('A test tried to use the real network.');
  });
});

afterEach(() => {
  vi.unstubAllGlobals();
  vi.unstubAllEnvs();
});

const spendEnv = {
  RI_MODEL_MONTHLY_LIMIT_USD: '120',
  RI_USAGE_LEDGER_ARMED: 'synthetic-armed-2026-12',
  RI_MODEL_BILLING_RESET_DAY: '23',
};

const previewApiKeyEnv = {
  RI_ENVIRONMENT: 'deployed-preview',
  RI_MODEL_CALLS: 'enabled',
  RI_MODEL_ALLOWLIST: 'claude-sonnet-5-5',
  RI_MODEL_EFFORT: 'medium',
  RI_CLAUDE_CREDENTIAL: 'api-key',
  ANTHROPIC_API_KEY: 'synthetic-placeholder-key',
  ...spendEnv,
};

const previewFederationEnv = {
  RI_ENVIRONMENT: 'deployed-preview',
  RI_MODEL_CALLS: 'enabled',
  RI_MODEL_ALLOWLIST: 'claude-sonnet-5-5',
  RI_MODEL_EFFORT: 'medium',
  RI_CLAUDE_CREDENTIAL: 'federation',
  ANTHROPIC_FEDERATION_RULE_ID: 'fdrl_synthetic',
  ANTHROPIC_ORGANIZATION_ID: '00000000-0000-4000-8000-000000000000',
  ANTHROPIC_WORKSPACE_ID: 'wrkspc_synthetic',
  ...spendEnv,
};

const request: ModelRequest = {
  purpose: 'compiler.clarify',
  model: 'claude-sonnet-5-5',
  system: 'Help a staff member complete the synthetic event-signup template.',
  input: [
    { role: 'staff', text: 'Please check my request.' },
    { role: 'untrusted-record', text: 'UNTRUSTED-MARKER: lunch for 40.' },
  ],
  maxOutputTokens: 2_000,
};

function liveAccess(env: Record<string, string>): LiveModelAccess {
  const access = decideModelAccess(env);
  if (access.mode !== 'live') {
    throw new Error('expected a live decision');
  }
  return access;
}

describe('the credit boundary holds for the real client', () => {
  // Every variable a fully provisioned deployment would have, both credential kinds at once.
  const everything = {
    ...previewApiKeyEnv,
    ...previewFederationEnv,
    ANTHROPIC_IDENTITY_TOKEN_FILE: '/synthetic/token',
    ANTHROPIC_AUTH_TOKEN: 'synthetic-placeholder-token',
  };

  for (const environment of ['local', 'test', 'ci']) {
    it(`never builds a client or sends a request in ${environment}, whatever is set`, async () => {
      const { fetch } = fakeTransport();
      const identityTokenProvider = vi.fn(() => SYNTHETIC_IDENTITY_TOKEN);
      const gateway = publicSurface.createModelGateway({
        env: { ...everything, RI_ENVIRONMENT: environment },
        liveProviderFactory: createClaudeProviderFactory({ fetch, identityTokenProvider }),
        usageLedger: new InMemoryUsageLedger(),
      });

      expect(gateway.access.mode).toBe('mock');
      await expect(gateway.complete(request)).resolves.toMatchObject({ stopReason: 'end' });
      expect(fetch).not.toHaveBeenCalled();
      expect(identityTokenProvider).not.toHaveBeenCalled();
    });
  }

  it('does not export the live client from the public surface', () => {
    expect(Object.keys(publicSurface)).not.toEqual(
      expect.arrayContaining(['createClaudeClient']),
    );
    expect(Object.keys(publicSurface).filter((name) => /claude/i.test(name))).toEqual([]);
  });

  it('refuses to build a client for a decision the gateway did not issue', () => {
    const forged = { mode: 'live', environment: 'deployed-preview', allowedModels: ['claude-sonnet-5-5'] } as const;
    const { fetch } = fakeTransport();
    expect(() => createClaudeClient(previewApiKeyEnv, forged, { fetch })).toThrow(ModelAccessError);
    expect(() => createClaudeProviderFactory({ fetch })(previewApiKeyEnv, forged)).toThrow(ModelAccessError);
    // A copy of a real decision is not the decision.
    expect(() => createClaudeClient(previewApiKeyEnv, { ...liveAccess(previewApiKeyEnv) }, { fetch })).toThrow(
      ModelAccessError,
    );
  });

  it('refuses a mock decision passed off as live', () => {
    const mock = decideModelAccess({ ...everything, RI_ENVIRONMENT: 'test' });
    expect(() => createClaudeClient(everything, mock as unknown as LiveModelAccess)).toThrow(ModelAccessError);
  });
});

describe('a live call through the real SDK, over a fake transport', () => {
  function gatewayFor(env: Record<string, string>, fetch: ReturnType<typeof fakeTransport>['fetch'], extra = {}) {
    const ledger = new InMemoryUsageLedger();
    const gateway = createModelGateway({
      env,
      liveProviderFactory: createClaudeProviderFactory({ fetch, ...extra }),
      recordUsage: ledger.record,
      usageLedger: ledger,
    });
    return { gateway, ledger };
  }

  it('gives each call a timeout below the serverless function limit, not the SDK’s ten minutes', () => {
    const client = createClaudeClient(previewApiKeyEnv, liveAccess(previewApiKeyEnv), { fetch: fakeTransport().fetch });
    expect(client.timeout).toBe(MODEL_CALL_TIMEOUT_MS);
    expect(MODEL_CALL_TIMEOUT_MS).toBeLessThan(300_000);
  });

  it('sends one Messages request with the expected shape, using the workspace key', async () => {
    const { fetch, sent } = fakeTransport();
    const { gateway, ledger } = gatewayFor(previewApiKeyEnv, fetch);

    await expect(gateway.complete(request)).resolves.toEqual({
      text: 'Which date is the lunch?',
      stopReason: 'end',
      usage: { inputTokens: 40, outputTokens: 12, cacheReadInputTokens: 0, cacheWriteInputTokens: 700 },
    });

    expect(sent).toHaveLength(1);
    const [call] = sent;
    expect(call?.url).toBe(`${CLAUDE_API_BASE_URL}/v1/messages`);
    expect(call?.method).toBe('POST');
    expect(call?.headers.get('authorization')).toBe('Bearer synthetic-placeholder-key');
    expect(call?.body).toMatchObject({
      model: 'claude-sonnet-5-5',
      max_tokens: 2_000,
      output_config: { effort: 'medium' },
      system: [
        { type: 'text', text: request.system },
        { type: 'text', cache_control: { type: 'ephemeral' } },
      ],
    });
    expect(call?.body).not.toHaveProperty('thinking');
    expect(JSON.stringify((call?.body as { system: unknown }).system)).not.toContain('UNTRUSTED-MARKER');
    expect(ledger.records[0]).toMatchObject({ outcome: 'completed', cacheWriteInputTokens: 700 });
  });

  it('exchanges the host identity token, then calls with the short-lived token', async () => {
    const { fetch, sent } = fakeTransport();
    const identityTokenProvider = vi.fn(() => SYNTHETIC_IDENTITY_TOKEN);
    const { gateway } = gatewayFor(previewFederationEnv, fetch, { identityTokenProvider });

    await gateway.complete(request);

    expect(sent.map((call) => new URL(call.url).pathname)).toEqual(['/v1/oauth/token', '/v1/messages']);
    const [exchange, messages] = sent;
    expect(exchange?.url.startsWith(CLAUDE_API_BASE_URL)).toBe(true);
    expect(exchange?.body).toMatchObject({
      grant_type: 'urn:ietf:params:oauth:grant-type:jwt-bearer',
      assertion: SYNTHETIC_IDENTITY_TOKEN,
      federation_rule_id: 'fdrl_synthetic',
      organization_id: '00000000-0000-4000-8000-000000000000',
      workspace_id: 'wrkspc_synthetic',
    });
    expect(messages?.headers.get('authorization')).toBe(`Bearer ${SYNTHETIC_ACCESS_TOKEN}`);
    expect(identityTokenProvider).toHaveBeenCalledTimes(1);
  });

  it('reuses the short-lived token rather than exchanging on every call', async () => {
    const { fetch, sent } = fakeTransport();
    const { gateway } = gatewayFor(previewFederationEnv, fetch, {
      identityTokenProvider: () => SYNTHETIC_IDENTITY_TOKEN,
    });
    await gateway.complete(request);
    await gateway.complete(request);
    expect(sent.filter((call) => call.url.endsWith('/v1/oauth/token'))).toHaveLength(1);
  });

  it('maps a refused token exchange to an authentication failure, and never calls Messages', async () => {
    const { fetch, sent } = fakeTransport(
      () =>
        new Response(JSON.stringify({ type: 'error', error: { type: 'authentication_error', message: 'x' } }), {
          status: 401,
          headers: { 'content-type': 'application/json' },
        }),
    );
    const { gateway, ledger } = gatewayFor(previewFederationEnv, fetch, {
      identityTokenProvider: () => SYNTHETIC_IDENTITY_TOKEN,
    });
    await expect(gateway.complete(request)).rejects.toMatchObject({
      name: 'ModelProviderError',
      failure: 'authentication',
      status: 401,
    });
    expect(sent.some((call) => call.url.endsWith('/v1/messages'))).toBe(false);
    expect(ledger.records[0]).toMatchObject({ outcome: 'failed' });
  });

  it('ignores ANTHROPIC_BASE_URL in the process environment', async () => {
    vi.stubEnv('ANTHROPIC_BASE_URL', 'https://elsewhere.invalid');
    const { fetch, sent } = fakeTransport();
    const { gateway } = gatewayFor(previewApiKeyEnv, fetch);
    await gateway.complete(request);
    expect(sent[0]?.url.startsWith(CLAUDE_API_BASE_URL)).toBe(true);
  });

  it('maps an HTTP error from the API to a neutral failure and records it', async () => {
    const { fetch } = fakeTransport(
      () =>
        new Response(JSON.stringify({ type: 'error', error: { type: 'authentication_error', message: 'x' } }), {
          status: 401,
          headers: { 'content-type': 'application/json', 'request-id': 'req_synthetic_0002' },
        }),
    );
    const { gateway, ledger } = gatewayFor(previewApiKeyEnv, fetch);
    await expect(gateway.complete(request)).rejects.toMatchObject({
      name: 'ModelProviderError',
      failure: 'authentication',
      status: 401,
      requestId: 'req_synthetic_0002',
    });
    expect(ledger.records[0]).toMatchObject({ outcome: 'failed', inputTokens: null });
  });
});

describe('credential and effort configuration fails loudly', () => {
  const { fetch } = fakeTransport();
  const build = (env: Record<string, string | undefined>, deps = {}) =>
    createClaudeProviderFactory({ fetch, ...deps })(env, liveAccess(previewApiKeyEnv));

  it('needs an effort level', () => {
    expect(() => build({ ...previewApiKeyEnv, RI_MODEL_EFFORT: undefined })).toThrow(/RI_MODEL_EFFORT/);
    expect(() => build({ ...previewApiKeyEnv, RI_MODEL_EFFORT: 'medium-ish' })).toThrow(/RI_MODEL_EFFORT/);
  });

  it('needs to be told which credential to use', () => {
    expect(() => build({ ...previewApiKeyEnv, RI_CLAUDE_CREDENTIAL: undefined })).toThrow(/RI_CLAUDE_CREDENTIAL/);
    expect(() => build({ ...previewApiKeyEnv, RI_CLAUDE_CREDENTIAL: 'auto' })).toThrow(/RI_CLAUDE_CREDENTIAL/);
  });

  it('needs the key in api-key mode, and refuses federation settings beside it', () => {
    expect(() => build({ ...previewApiKeyEnv, ANTHROPIC_API_KEY: '' })).toThrow(/ANTHROPIC_API_KEY must be set/);
    expect(() => build({ ...previewApiKeyEnv, ANTHROPIC_FEDERATION_RULE_ID: 'fdrl_synthetic' })).toThrow(
      /Refusing to choose/,
    );
    expect(() => build(previewApiKeyEnv, { identityTokenProvider: () => SYNTHETIC_IDENTITY_TOKEN })).toThrow(
      /Refusing to choose/,
    );
  });

  it('needs the rule, the organization and a token source in federation mode', () => {
    const provider = { identityTokenProvider: () => SYNTHETIC_IDENTITY_TOKEN };
    expect(() => build({ ...previewFederationEnv, ANTHROPIC_FEDERATION_RULE_ID: undefined }, provider)).toThrow(
      /ANTHROPIC_FEDERATION_RULE_ID/,
    );
    expect(() => build({ ...previewFederationEnv, ANTHROPIC_ORGANIZATION_ID: undefined }, provider)).toThrow(
      /ANTHROPIC_ORGANIZATION_ID/,
    );
    expect(() => build(previewFederationEnv)).toThrow(/identity token/);
    expect(() =>
      build({ ...previewFederationEnv, ANTHROPIC_IDENTITY_TOKEN_FILE: '/synthetic/token' }, provider),
    ).toThrow(/Refusing to choose/);
  });

  it('accepts a token file instead of a provider, without reading it until a call', () => {
    expect(
      build({ ...previewFederationEnv, ANTHROPIC_IDENTITY_TOKEN_FILE: '/synthetic/does-not-exist' }).kind,
    ).toBe('live');
  });

  it('refuses a key, a fixed token, a bearer token or a profile beside federation', () => {
    const provider = { identityTokenProvider: () => SYNTHETIC_IDENTITY_TOKEN };
    for (const extra of [
      { ANTHROPIC_API_KEY: 'synthetic-placeholder-key' },
      { ANTHROPIC_IDENTITY_TOKEN: SYNTHETIC_IDENTITY_TOKEN },
      { ANTHROPIC_AUTH_TOKEN: 'synthetic-placeholder-token' },
      { ANTHROPIC_PROFILE: 'synthetic-profile' },
    ]) {
      expect(() => build({ ...previewFederationEnv, ...extra }, provider)).toThrow(ModelAccessError);
    }
  });

  it('names variables in its errors, never their values', () => {
    let message = '';
    try {
      build({ ...previewFederationEnv, ANTHROPIC_API_KEY: 'synthetic-placeholder-key' }, {
        identityTokenProvider: () => SYNTHETIC_IDENTITY_TOKEN,
      });
    } catch (error) {
      message = (error as Error).message;
    }
    expect(message).toContain('ANTHROPIC_API_KEY');
    expect(message).not.toContain('synthetic-placeholder-key');
  });
});
