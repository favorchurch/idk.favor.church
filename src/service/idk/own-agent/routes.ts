import { IdentityUnavailableError, type PersonContext, type RequestAuthenticator } from '../../../ports/idk/request-context.js';
import { jsonResponse, type RouteDefinition } from '../../router.js';
import type { IdkAskTemplate, IdkAskTemplateCatalog } from '../ask/dependencies.js';
import { buildOwnAgentPrompt } from './prompt.js';

export const OWN_AGENT_PATH = '/v1/own-agent';

/** Shown beside the prompt (ADR 0014, Resolution): the person's provider sees the request. */
export const OWN_AGENT_NOTICE =
  'Your request goes to your own AI provider, under your own account and its terms. Favor does not see that conversation, and idk cannot check what your AI files. Nothing is filed until you say yes.';

export interface OwnAgentDependencies {
  readonly authenticate: RequestAuthenticator;
  /** The same catalog native Ask drafts from: two doors, one set of templates (ADR 0014 point 1). */
  readonly templates: IdkAskTemplateCatalog;
  /**
   * Which templates this person may use. Defaults to every template in the catalog, which is what
   * native Ask offers anyone holding `request`. A narrower rule must apply to both doors.
   */
  readonly permitted?: (person: PersonContext, template: IdkAskTemplate) => boolean;
}

/**
 * `GET /v1/own-agent`: the copy prompt for the signed-in person's permitted templates. Needs the
 * `request` capability, the same one filing through native Ask needs. Signed out: `401
 * signed_out` and nothing else. Read-only, so no origin check; never cached.
 */
export function createOwnAgentRoutes(deps: OwnAgentDependencies): RouteDefinition[] {
  return [
    {
      pattern: OWN_AGENT_PATH,
      methods: {
        async GET(request) {
          let who: PersonContext | null;
          try {
            who = await deps.authenticate.person(request);
          } catch (error) {
            if (error instanceof IdentityUnavailableError) return jsonResponse(503, { error: 'unavailable' });
            who = null;
          }
          if (who === null) return jsonResponse(401, { error: 'signed_out' });
          if (!who.capabilities.has('request')) return jsonResponse(403, { error: 'forbidden' });
          const person = who;
          let templates: readonly IdkAskTemplate[];
          try {
            templates = await deps.templates.list();
          } catch {
            return jsonResponse(500, { error: 'unavailable' });
          }
          const allowed = templates.filter((template) => deps.permitted?.(person, template) ?? true);
          const built = buildOwnAgentPrompt(allowed);
          return jsonResponse(200, { ...built, notice: OWN_AGENT_NOTICE }, { 'cache-control': 'no-store' });
        },
      },
    },
  ];
}
