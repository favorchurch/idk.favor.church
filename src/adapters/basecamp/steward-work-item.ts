import {
  AmbiguousDeliveryError, RejectedDeliveryError, type StewardWorkItemChannel,
} from '../../ports/idk/steward-runtime.js';

/**
 * Bananabot's own Basecamp work item: a to-do in one configured list, opened with Bananabot's own
 * OAuth grant. Never a person's delegated grant, and never a request filed as a person. The
 * transport and the token are injected; the composition root supplies them only when
 * `IDK_STEWARD_DELIVERY=enabled` and the account, project and list are configured.
 *
 * Basecamp takes no idempotency key, so a timeout or a server error after sending is ambiguous:
 * the outbox marks it uncertain and does not open a second one by guessing.
 */
export type HttpTransport = (url: string, init: RequestInit) => Promise<Response>;

export interface BasecampWorkItemOptions {
  readonly transport: HttpTransport;
  readonly accountId: string;
  readonly projectId: string;
  readonly todolistId: string;
  /** Bananabot's own access token, from the secret store. */
  readonly token: () => Promise<string>;
  /** Basecamp asks every client to name itself and a contact. */
  readonly userAgent: string;
}

const ID = /^\d{1,20}$/;

function escapeHtml(text: string): string {
  return text.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
}

export function basecampStewardWorkItems(options: BasecampWorkItemOptions): StewardWorkItemChannel {
  for (const id of [options.accountId, options.projectId, options.todolistId]) {
    if (!ID.test(id)) throw new Error('A steward work item destination id is not a number.');
  }
  const url = `https://3.basecampapi.com/${options.accountId}/buckets/${options.projectId}/todolists/${options.todolistId}/todos.json`;
  return {
    async open({ title, body }) {
      const description = body.split(/\n{2,}/).map((paragraph) => `<p>${escapeHtml(paragraph).replace(/\n/g, '<br>')}</p>`).join('');
      let response: Response;
      try {
        response = await options.transport(url, {
          method: 'POST',
          headers: {
            authorization: `Bearer ${await options.token()}`,
            'content-type': 'application/json; charset=utf-8',
            'user-agent': options.userAgent,
          },
          body: JSON.stringify({ content: title, description }),
          signal: AbortSignal.timeout(15_000),
        });
      } catch {
        throw new AmbiguousDeliveryError('The work item may or may not have been opened.');
      }
      if (response.status >= 500) throw new AmbiguousDeliveryError(`Basecamp answered ${response.status}; the item may exist.`);
      if (response.status === 429) throw new Error('Basecamp asked to slow down.');
      if (!response.ok) throw new RejectedDeliveryError(`Basecamp refused the work item (${response.status}).`);
      const created = await response.json().catch(() => ({})) as { id?: unknown; app_url?: unknown };
      if (typeof created.id !== 'number' && typeof created.id !== 'string') {
        throw new AmbiguousDeliveryError('Basecamp answered without the item it opened.');
      }
      return { reference: String(created.id), url: typeof created.app_url === 'string' ? created.app_url : null };
    },
  };
}
