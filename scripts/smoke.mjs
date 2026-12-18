#!/usr/bin/env node
// Signed-out smoke checks for a deployed idk preview.
//
//   node scripts/smoke.mjs <preview-url> [--slug <article-slug>]
//
// Every check is a plain GET with no cookie and no credential, so it reads nothing private and
// changes nothing. It covers what a stranger can see: health, the page shell, an article address,
// the start of sign-in, and that private reads are refused. A real sign-in, with a person's account,
// stays a manual check.
//
// For preview deploys only. It refuses an address that does not look like a preview, and it stops
// after the first check unless the deployment itself reports that it is the preview.
//
// If the deployment sits behind Vercel's deployment protection, set the variable
// VERCEL_AUTOMATION_BYPASS_SECRET in the environment. Its value is sent as a header and never printed.

const PRIVATE_READS = ['/v1/me', '/v1/knowledge/tree', '/v1/conversations', '/v1/steward/articles', '/v1/admin/gaps'];

/**
 * Runs every check and returns one result per check. Never throws for a failed check.
 * @param {string} base The deployment's origin, such as https://example.test
 * @param {{ slug?: string, fetch?: typeof fetch, bypass?: string }} [options]
 * @returns {Promise<{ name: string, ok: boolean, detail: string }[]>}
 */
export async function runSmoke(base, options = {}) {
  const origin = new URL(base).origin;
  const doFetch = options.fetch ?? globalThis.fetch;
  const slug = options.slug ?? 'smoke-check-no-such-article';
  const headers = options.bypass ? { 'x-vercel-protection-bypass': options.bypass } : {};
  /** @param {string} path */
  const get = (path) => doFetch(`${origin}${path}`, { redirect: 'manual', headers });
  const results = [];
  /**
   * @param {string} name
   * @param {() => Promise<string | null>} check Returns null when it passes, or what went wrong.
   */
  const check = async (name, run) => {
    try {
      const problem = await run();
      results.push({ name, ok: problem === null, detail: problem ?? 'ok' });
    } catch (error) {
      results.push({ name, ok: false, detail: `request failed: ${error instanceof Error ? error.message : String(error)}` });
    }
  };

  await check('health answers', async () => {
    const res = await get('/health');
    if (res.status !== 200) return `status ${res.status}`;
    const body = await res.json();
    if (body?.status !== 'ok') return 'status is not ok';
    const keys = Object.keys(body).sort().join(',');
    if (keys !== 'environment,modelMode,status') return `health says more than it should: ${keys}`;
    if (body.environment !== 'deployed-preview') return `environment is ${String(body.environment)}, not the preview`;
    return null;
  });
  // Not the preview, or not answering: stop here rather than send anything more.
  if (!results[0]?.ok) return results;

  for (const [name, path] of [['the page shell loads', '/'], ['an article address loads the page shell', `/${encodeURIComponent(slug)}`]]) {
    await check(name, async () => {
      const res = await get(path);
      if (res.status !== 200) return `status ${res.status}`;
      if (!(res.headers.get('content-type') ?? '').includes('text/html')) return 'not HTML';
      if (res.headers.get('x-content-type-options') !== 'nosniff') return 'x-content-type-options is not nosniff';
      if (!(res.headers.get('content-security-policy') ?? '').includes('frame-ancestors')) return 'no frame-ancestors policy';
      const html = await res.text();
      if (!html.includes('<div id="root"')) return 'no app root in the page';
      return null;
    });
  }

  await check('sign-in starts at the identity provider', async () => {
    const res = await get('/auth/sign-in');
    if (res.status !== 302 && res.status !== 303) return `status ${res.status}`;
    const location = res.headers.get('location');
    if (!location) return 'no location';
    const to = new URL(location, origin);
    if (to.protocol !== 'https:') return 'sign-in is not sent over https';
    if (to.origin === origin) return 'sign-in stays on this site';
    const params = to.searchParams;
    for (const name of ['client_id', 'state', 'code_challenge']) if (!params.get(name)) return `no ${name}`;
    if (params.get('response_type') !== 'code') return 'response_type is not code';
    if (params.get('code_challenge_method') !== 'S256') return 'code_challenge_method is not S256';
    if (params.get('redirect_uri') !== `${origin}/auth/callback`) return 'redirect_uri is not this deployment';
    const cookie = res.headers.get('set-cookie') ?? '';
    for (const flag of ['HttpOnly', 'Secure', 'SameSite=Lax']) if (!cookie.includes(flag)) return `sign-in cookie lacks ${flag}`;
    return null;
  });

  await check('a callback without a sign-in is turned away', async () => {
    const res = await get('/auth/callback?state=smoke&code=smoke');
    if (res.status !== 302 && res.status !== 303) return `status ${res.status}`;
    const location = new URL(res.headers.get('location') ?? '/', origin);
    if (location.origin !== origin || location.searchParams.get('signin') !== 'expired') return 'does not return to the sign-in page';
    if (/__Host-idk_session=[^;]/.test(res.headers.get('set-cookie') ?? '')) return 'a session cookie was set';
    return null;
  });

  for (const path of [...PRIVATE_READS, `/v1/knowledge/articles/${encodeURIComponent(slug)}`]) {
    await check(`${path} is refused without a sign-in`, async () => {
      const res = await get(path);
      if (res.status !== 401) return `status ${res.status}`;
      return null;
    });
  }

  return results;
}

/** True for an address that names a preview, so a slip cannot aim this at production. */
export function looksLikePreview(base) {
  const host = new URL(base).hostname;
  return /(^|[.-])preview([.-]|$)/.test(host) || host.endsWith('.vercel.app') || host === 'localhost' || host.endsWith('.test');
}

async function main(argv) {
  const [base, ...rest] = argv;
  if (!base) {
    console.error('usage: node scripts/smoke.mjs <preview-url> [--slug <article-slug>]');
    return 2;
  }
  /** @type {Record<string, string>} */
  const flags = {};
  for (let i = 0; i < rest.length; i += 2) flags[String(rest[i]).replace(/^--/, '')] = String(rest[i + 1]);
  if (!looksLikePreview(base)) {
    console.error('This address does not look like a preview, so nothing was sent. These checks are for preview deploys only.');
    return 2;
  }
  const results = await runSmoke(base, {
    ...(flags.slug ? { slug: flags.slug } : {}),
    ...(process.env.VERCEL_AUTOMATION_BYPASS_SECRET ? { bypass: process.env.VERCEL_AUTOMATION_BYPASS_SECRET } : {}),
  });
  for (const r of results) console.log(`${r.ok ? 'pass' : 'FAIL'}  ${r.name}${r.ok ? '' : `: ${r.detail}`}`);
  const failed = results.filter((r) => !r.ok).length;
  console.log(failed ? `${failed} of ${results.length} checks failed.` : `All ${results.length} checks passed.`);
  return failed ? 1 : 0;
}

if (import.meta.url === `file://${process.argv[1]}`) {
  process.exitCode = await main(process.argv.slice(2));
}
