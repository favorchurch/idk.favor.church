// One function per route in docs/architecture/idk-api.md that the web client uses. Nothing here
// decides access: the service does, before it reads anything. A 401 anywhere signs the page out.
import type { Artifact, Contribution, Conversation, Escalation, Gap } from '@contract/idk';
import { ApiError, api, doFetch, errorFrom, init, noteSignedOut, seg } from './http';
import { readSse } from './sse';
import type {
  ActivityResponse,
  ArticleResponse,
  BasecampConnection,
  ChangesResponse,
  Confirmation,
  ConversationsResponse,
  DecideBody,
  DeleteConversationResponse,
  FilingResult,
  GapPreview,
  IndexResponse,
  MeResponse,
  MyKnowledgeResponse,
  PathsResponse,
  Preferences,
  Reservation,
  SearchResponse,
  TreeResponse,
  TurnEvent,
  Uploaded,
} from './types';

const q = (params: Record<string, string | number | undefined | null>) => {
  const s = new URLSearchParams();
  for (const [k, v] of Object.entries(params)) if (v !== undefined && v !== null && v !== '') s.set(k, String(v));
  const out = s.toString();
  return out ? `?${out}` : '';
};

// ----- Session -----

export const me = () => api<MeResponse>('/v1/me');
/** Sign-in is a full-page navigation to Rock Auth0. The return path is same-origin only. */
export const signInUrl = (returnTo: string) => `/auth/sign-in${q({ return: returnTo.startsWith('/') && !returnTo.startsWith('//') ? returnTo : '/' })}`;
export const signOut = () => api<void>('/auth/sign-out', { method: 'POST' });

// ----- Knowledge -----

export const tree = () => api<TreeResponse>('/v1/knowledge/tree');
export const index = () => api<IndexResponse>('/v1/knowledge/index');
export const search = (text: string, limit = 20, signal?: AbortSignal) =>
  api<SearchResponse>(`/v1/knowledge/search${q({ q: text, limit })}`, { signal });
export const article = (slug: string) => api<ArticleResponse>(`/v1/knowledge/articles/${seg(slug)}`);
export const sectionAnchor = (slug: string, anchor: string) =>
  api<{ canonicalSlug: string; anchor: string }>(`/v1/knowledge/articles/${seg(slug)}/sections/${seg(anchor)}`);
export const paths = () => api<PathsResponse>('/v1/knowledge/paths');
export const changes = (before?: string) => api<ChangesResponse>(`/v1/knowledge/changes${q({ before })}`);
/** An approved asset's bytes, same-origin. Used as an <img> or a download link, never fetched into script. */
export const assetUrl = (id: string) => `/v1/knowledge/assets/${seg(id)}`;

export const star = (articleId: string, on: boolean) => api<void>(`/v1/me/stars/${seg(articleId)}`, { method: on ? 'PUT' : 'DELETE' });
export const helpfulness = (articleId: string, body: { version: number; value: 'useful' | 'not' | null; note?: string }) =>
  api<void>(`/v1/me/helpfulness/${seg(articleId)}`, { method: 'PUT', body });
export const ticks = (articleId: string, checklistId: string, items: number[]) =>
  api<void>(`/v1/me/ticks/${seg(articleId)}/${seg(checklistId)}`, { method: 'PUT', body: { items } });
export const reading = (body: { articleId: string; version: number; section: string | null; progress: number }) =>
  api<void>('/v1/me/reading', { method: 'POST', body });
export const clearReading = () => api<void>('/v1/me/reading', { method: 'DELETE' });
export const myKnowledge = () => api<MyKnowledgeResponse>('/v1/me/knowledge');
export const preferences = () => api<Preferences>('/v1/me/preferences');
export const patchPreferences = (patch: Partial<Preferences>) => api<Preferences>('/v1/me/preferences', { method: 'PATCH', body: patch });

export const contribute = (body: Omit<Contribution, 'id' | 'by' | 'at' | 'status' | 'outcome'> & { baseRevisionId: number | null }) =>
  api<Contribution>('/v1/knowledge/contributions', { method: 'POST', body });
export const endorse = (articleId: string, on: boolean, version: number) =>
  api<void>(`/v1/knowledge/articles/${seg(articleId)}/endorse`, { method: on ? 'POST' : 'DELETE', body: on ? { version } : undefined });
export const escalations = () => api<{ escalations: Escalation[] }>('/v1/knowledge/escalations');
export const decide = (id: string, body: DecideBody) =>
  api<{ escalation: Escalation }>(`/v1/knowledge/escalations/${seg(id)}/decide`, { method: 'POST', body });

// ----- Conversations -----

export const conversations = (text?: string, signal?: AbortSignal) =>
  api<ConversationsResponse>(`/v1/conversations${q({ q: text })}`, { signal });
export const startConversation = (title: string) => api<Conversation>('/v1/conversations', { method: 'POST', body: { title } });
export const conversation = (id: string) => api<Conversation>(`/v1/conversations/${seg(id)}`);
export const deleteConversation = (id: string) =>
  api<DeleteConversationResponse | undefined>(`/v1/conversations/${seg(id)}`, { method: 'DELETE' });
/** Renaming is not in the route map; assumed as PATCH on the conversation. */
export const renameConversation = (id: string, title: string) =>
  api<Conversation>(`/v1/conversations/${seg(id)}`, { method: 'PATCH', body: { title } });

/**
 * Opens a turn and reads its event stream to the end. Each event is handed over parsed, with the
 * reply it belongs to. A malformed event is skipped, never guessed at.
 */
export async function streamTurn(path: string, body: unknown, onEvent: (e: TurnEvent) => void, signal?: AbortSignal): Promise<void> {
  let res: Response;
  try {
    res = await doFetch(path, { ...init({ method: 'POST', body, signal }), headers: { Accept: 'text/event-stream', 'Content-Type': 'application/json' } });
  } catch (error) {
    if ((error as Error)?.name === 'AbortError') throw error;
    throw new ApiError(0, 'network');
  }
  if (!res.ok) {
    const error = await errorFrom(res);
    noteSignedOut(error);
    throw error;
  }
  if (!res.body) throw new ApiError(res.status, 'no_stream');
  await readSse(res.body, ({ event, data }) => {
    let parsed: unknown;
    try {
      parsed = JSON.parse(data);
    } catch {
      return;
    }
    if (parsed && typeof parsed === 'object') onEvent({ event, data: parsed } as TurnEvent);
  });
}

export const turn = (id: string, body: { clientKey: string; text: string; attachmentIds: string[] }, onEvent: (e: TurnEvent) => void, signal?: AbortSignal) =>
  streamTurn(`/v1/conversations/${seg(id)}/turns`, body, onEvent, signal);
export const retryTurn = (id: string, replyId: string, onEvent: (e: TurnEvent) => void, signal?: AbortSignal) =>
  streamTurn(`/v1/conversations/${seg(id)}/turns/${seg(replyId)}/retry`, {}, onEvent, signal);
export const stopTurn = (id: string, replyId: string) =>
  api<void>(`/v1/conversations/${seg(id)}/turns/${seg(replyId)}/stop`, { method: 'POST' });

// ----- The request -----

export const editRequest = (id: string, revision: number, fields: Record<string, string>, detach?: string[]) =>
  api<Artifact>(`/v1/conversations/${seg(id)}/request`, { method: 'PATCH', body: { revision, fields, ...(detach ? { detach } : {}) } });
export const confirmRequest = (id: string, revision: number, fingerprint: string) =>
  api<Confirmation>(`/v1/conversations/${seg(id)}/request/confirm`, { method: 'POST', body: { revision, fingerprint } });
export const submitRequest = (id: string, body: { revision: number; fingerprint: string; idempotencyKey: string }) =>
  api<FilingResult>(`/v1/conversations/${seg(id)}/request/submit`, { method: 'POST', body });
export const requestStatus = (id: string) => api<FilingResult>(`/v1/conversations/${seg(id)}/request/status`);

export const basecamp = () => api<BasecampConnection>('/v1/connections/basecamp');
export const connectBasecamp = () => api<{ redirect: string }>('/v1/connections/basecamp/start', { method: 'POST' });
export const disconnectBasecamp = () => api<void>('/v1/connections/basecamp', { method: 'DELETE' });

// ----- Attachments -----

export const reserve = (body: { conversationId: string; name: string; type: string; size: number }) =>
  api<Reservation>('/v1/attachments', { method: 'POST', body });
export async function upload(r: Reservation, file: Blob, signal?: AbortSignal): Promise<Uploaded> {
  const sameOrigin = r.uploadUrl.startsWith('/') && !r.uploadUrl.startsWith('//');
  const path = sameOrigin ? r.uploadUrl : `/v1/attachments/${seg(r.id)}/content`;
  return api<Uploaded>(path, { method: 'PUT', raw: file, signal, headers: { 'Content-Type': file.type || 'application/octet-stream' } });
}
export const attachmentUrl = (id: string) => `/v1/attachments/${seg(id)}`;
export const removeAttachment = (id: string) => api<void>(`/v1/attachments/${seg(id)}`, { method: 'DELETE' });

// ----- Questions sent to B3 -----

export const previewGap = (id: string, body: { shared: Gap['shared']; summary?: string; attachmentIds: string[] }, signal?: AbortSignal) =>
  api<GapPreview>(`/v1/conversations/${seg(id)}/gaps/preview`, { method: 'POST', body, signal });
export const sendGap = (id: string, body: { digest: string; shared: Gap['shared']; summary?: string; attachmentIds: string[] }) =>
  api<Gap>(`/v1/conversations/${seg(id)}/gaps`, { method: 'POST', body });
export const myGaps = () => api<{ gaps: Gap[] }>('/v1/me/gaps');
export const withdrawGap = (id: string) => api<Gap>(`/v1/me/gaps/${seg(id)}/withdraw`, { method: 'POST' });

// ----- B3 -----

export const activity = (after?: string, signal?: AbortSignal) => api<ActivityResponse>(`/v1/b3/activity${q({ after })}`, { signal });
