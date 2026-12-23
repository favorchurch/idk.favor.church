import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { createRockTokenOwner } from '../src/adapters/rock/token-owner.js';
import { isSignInToken } from '../src/service/idk/identity/worker-credentials.js';

const encode = (value: unknown) => Buffer.from(JSON.stringify(value)).toString('base64url');

describe('asking Rock whose token this is', () => {
  function rock(answer: () => Response | Promise<Response>) {
    const calls: { url: string; init: RequestInit }[] = [];
    const owner = createRockTokenOwner({
      apiUrl: 'https://rock.example.test/api',
      transport: async (url, init) => { calls.push({ url, init }); return answer(); },
    });
    return { owner, calls };
  }

  it('sends that token and no key of idk’s own', async () => {
    const { owner, calls } = rock(() => Response.json({ Id: 9001, NickName: 'Ana', FirstName: 'Anabel', LastName: 'Example', Email: 'ana@example.test' }));
    expect(await owner.ownerOf('a.b.c')).toEqual({ rockPersonId: '9001', displayName: 'Ana Example' });
    expect(calls).toHaveLength(1);
    expect(calls[0]?.url).toBe('https://rock.example.test/api/People/GetCurrentPerson');
    expect(calls[0]?.init).toMatchObject({ method: 'GET', redirect: 'error' });
    expect(Object.fromEntries(new Headers(calls[0]?.init.headers))).toEqual({ accept: 'application/json', authorization: 'Bearer a.b.c' });
  });

  it.each([401, 403])('knows nobody when Rock answers %i', async (status) => {
    expect(await rock(() => new Response(null, { status })).owner.ownerOf('a.b.c')).toBeNull();
  });

  it.each<[string, () => Response]>([
    ['fails', () => new Response('no', { status: 500 })],
    ['has no such route', () => new Response('no', { status: 404 })],
    ['answers with no one', () => Response.json(null)],
    ['answers with no usable id', () => Response.json({ Id: 0 })],
    ['answers with a page', () => new Response('<html>')],
    ['cannot be reached', () => { throw new Error('socket'); }],
  ])('never guesses when Rock %s', async (_name, answer) => {
    await expect(rock(answer).owner.ownerOf('a.b.c')).rejects.toThrow('Rock People/GetCurrentPerson');
  });

  it('will not send a token in the clear', () => {
    expect(() => createRockTokenOwner({ apiUrl: 'http://rock.example.test/api', transport: async () => new Response() })).toThrow('https');
  });
});

describe('telling a sign-in token from a bot’s credential', () => {
  it.each([
    ['a sign-in token', `${encode({ alg: 'RS256' })}.${encode({})}.c2ln`, true],
    ['a token idk signed', `${encode({ alg: 'HS256' })}.${encode({})}.c2ln`, false],
    ['a token signed by nobody', `${encode({ alg: 'none' })}.${encode({})}.`, false],
    ['an opaque string', 'synthetic-bot-credential', false],
    ['three parts that are not a token', 'a.b.c', false],
  ])('%s', (_name, value, expected) => {
    expect(isSignInToken(value)).toBe(expected);
  });
});

describe('the generated files', () => {
  it.each(['src/service/idk/chat/chat-app.js', 'src/service/idk/chat/connect-page.js', 'web/src/connect-ai/connect-ai.js'])('%s is as it was generated', (path) => {
    const text = readFileSync(path, 'utf8');
    const stamp = /^\/\* \S+ \S+ sha256:([0-9a-f]{64})\. Generated: do not edit\. \*\/\n/.exec(text);
    const [banner = '', hash = 'no stamp'] = stamp ?? [];
    expect(createHash('sha256').update(text.slice(banner.length)).digest('hex')).toBe(hash);
  });
});
