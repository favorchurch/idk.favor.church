import { randomBytes } from 'node:crypto';
import { jsonResponse, type RouteDefinition } from '../../router.js';
import { createReaderChat, type ChatDependencies } from './app.js';
import { connectPage, connectPageCsp, isPageRequest } from './connect-page.js';
import { createReaderSignInRoutes, READER_PATH, type ReaderSignInDependencies } from './sign-in.js';

/** The reader's own endpoint and sign-in. It shares no address, credential or tool with the bots' `/mcp`. */
export function createReaderRoutes(deps: ChatDependencies & ReaderSignInDependencies): RouteDefinition[] {
  const answer = createReaderChat(deps);
  return [{ pattern: READER_PATH, methods: { POST: (request) => answer(request) } }, ...createReaderSignInRoutes(deps)];
}

/**
 * Adds a page for people at `/mcp`: a browser opening that address chooses an assistant to connect.
 * Any other GET is refused as before, and every other method stays the bots' own, untouched.
 */
export function withConnectPage(routes: readonly RouteDefinition[]): RouteDefinition[] {
  const bots = routes.find((route) => route.pattern === '/mcp');
  const allow = Object.keys(bots?.methods ?? {}).join(', ');
  const page: RouteDefinition = {
    ...bots,
    pattern: '/mcp',
    methods: {
      ...bots?.methods,
      GET: (request) => {
        if (!isPageRequest(request)) return Promise.resolve(jsonResponse(405, { error: 'method_not_allowed' }, { allow }));
        const nonce = randomBytes(16).toString('base64');
        return Promise.resolve(new Response(connectPage({ nonce }), {
          headers: {
            'content-type': 'text/html; charset=utf-8',
            'content-security-policy': connectPageCsp(nonce),
            'cache-control': 'private, no-store',
            vary: 'accept, authorization',
          },
        }));
      },
    },
  };
  return [...routes.filter((route) => route !== bots), page];
}
