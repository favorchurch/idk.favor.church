// One function per route in docs/architecture/idk-api.md that the web client uses. Nothing here
// decides access: the service does, before it reads anything. A 401 anywhere signs the page out.
// Every answer passes through ./wire.ts on its way in, so pages only ever see ./types.ts shapes.
import type { ArticleSettings, KnowledgeCampus, ViewTier, Artifact, Contribution, Conversation, DeviceKey, Gap, PrivacySettings, RequestOffer } from '@contract/idk';
import { ApiError, api, doFetch, errorFrom, init, noteSignedOut, seg } from './http';
import { readSse } from './sse';
import type {
  ActivityResponse,
  AdminAnswer,
  AdminGap,
  ArticleResponse,
  BasecampConnection,
  ChangesResponse,
  Confirmation,
  ConversationItem,
  DecideBody,
  DeleteConversationResponse,
  FilingResult,
  GapPreview,
  IndexResponse,
  MeResponse,
  ModelSettings,
  UsageReading,
  OperatorUsage,
  MyKnowledgeResponse,
  OwnAgent,
  PathsResponse,
  PersonRef,
  Preferences,
  Reservation,
  SearchResponse,
  StewardEscalation,
  TreeResponse,
  TurnEvent,
  Uploaded,
} from './types';
import {
  fromActivity,
  fromArticle,
  fromChanges,
  fromConfirmation,
  fromConnection,
  fromContribution,
  fromEscalations,
  fromFiling,
  fromGapPreview,
  fromItem,
  fromMyKnowledge,
  fromPaths,
  fromSearch,
  fromSummary,
  fromTree,
  fromTurnEvent,
  type WireActivity,
  type WireArticle,
  type WireArtifact,
  type WireChanges,
  type WireConfirmation,
  type WireConnection,
  type WireContribution,
  type WireConversationItem,
  type WireEscalations,
  type WireFiling,
  type WireGapPreview,
  type WireMyKnowledge,
  type WirePaths,
  type WireSearch,
  type WireSummary,
  type WireTree,
  type WireTurnEvent,
} from './wire';

const q = (params: Record<string, string | number | undefined | null>) => {
  const s = new URLSearchParams();
  for (const [k, v] of Object.entries(params)) if (v !== undefined && v !== null && v !== '') s.set(k, String(v));
  const out = s.toString();
  return out ? `?${out}` : '';
};

/** A same-origin path, or `/`. Never another host. */
const samePath = (path: string) => (path.startsWith('/') && !path.startsWith('//') ? path : '/');

// ----- Session -----

export const me = () => api<MeResponse>('/v1/me');
/** Sign-in is a full-page navigation to Rock Auth0. The return path is same-origin only. */
export const signInUrl = (returnTo: string) => `/auth/sign-in${q({ return: samePath(returnTo) })}`;
export const signOut = () => api<unknown>('/auth/sign-out', { method: 'POST' });

// ----- Knowledge -----

export const tree = async (): Promise<TreeResponse> => fromTree(await api<WireTree>('/v1/knowledge/tree'));
export const index = async (): Promise<IndexResponse> => ({
  articles: (await api<{ articles: WireSummary[] }>('/v1/knowledge/index')).articles.map(fromSummary),
});
/** The service answers at most 25 hits. */
export const search = async (text: string, limit = 20, signal?: AbortSignal): Promise<SearchResponse> =>
  fromSearch(await api<WireSearch>(`/v1/knowledge/search${q({ q: text, limit: Math.min(Math.max(limit, 1), 25) })}`, { signal }));
export const article = async (slug: string): Promise<ArticleResponse> =>
  fromArticle(await api<WireArticle>(`/v1/knowledge/articles/${seg(slug)}`));
export const sectionAnchor = (slug: string, anchor: string) =>
  api<{ canonicalSlug: string; anchor: string }>(`/v1/knowledge/articles/${seg(slug)}/sections/${seg(anchor)}`);
export const paths = async (): Promise<PathsResponse> => fromPaths(await api<WirePaths>('/v1/knowledge/paths'));
export const changes = async (before?: string): Promise<ChangesResponse> =>
  fromChanges(await api<WireChanges>(`/v1/knowledge/changes${q({ before })}`));
/** An approved asset's bytes, same-origin. Used as an <img> or a download link, never fetched into script. */
export const assetUrl = (id: string) => `/v1/knowledge/assets/${seg(id)}`;

export const star = (articleId: string, on: boolean) => api<void>(`/v1/me/stars/${seg(articleId)}`, { method: on ? 'PUT' : 'DELETE' });
export const helpfulness = (articleId: string, body: { version: number; value: 'useful' | 'not' | null; note?: string }) =>
  api<void>(`/v1/me/helpfulness/${seg(articleId)}`, { method: 'PUT', body });
export const ticks = (articleId: string, checklistId: string, items: number[]) =>
  api<unknown>(`/v1/me/ticks/${seg(articleId)}/${seg(checklistId)}`, { method: 'PUT', body: { items } });
export const reading = (body: { articleId: string; version: number; section: string | null; progress: number }) =>
  api<unknown>('/v1/me/reading', { method: 'POST', body });
export const clearReading = () => api<void>('/v1/me/reading', { method: 'DELETE' });
/** `by` is the viewer: the service lists only their own contributions. */
export const myKnowledge = async (by: string): Promise<MyKnowledgeResponse> =>
  fromMyKnowledge(await api<WireMyKnowledge>('/v1/me/knowledge'), by);
export const preferences = () => api<Preferences>('/v1/me/preferences');
/** `dismiss` adds one suggestion to those set aside, keeping what another tab set aside meanwhile. */
export const patchPreferences = (patch: Partial<Preferences> & { dismiss?: string }) =>
  api<Preferences>('/v1/me/preferences', { method: 'PATCH', body: patch });

/**
 * A correction to an article, against the revision the writer had open. New articles are not
 * taken by the service yet; the writer is told so rather than shown a send that fails.
 */
export const contribute = async (
  body: { articleId: string; baseRevisionId: string; title: string; summary: string; blocks: Contribution['blocks']; note: string; audiences?: readonly ViewTier[]; campuses?: readonly KnowledgeCampus[]; clientId?: string },
  by: string,
): Promise<Contribution> => fromContribution(await api<WireContribution>('/v1/knowledge/contributions', { method: 'POST', body }), by);
export const escalations = async (): Promise<{ escalations: StewardEscalation[]; people?: PersonRef[] }> =>
  fromEscalations(await api<WireEscalations>('/v1/knowledge/escalations'));
export const decide = (id: string, body: DecideBody) =>
  api<{ decision: 'publish' | 'keep'; version: number }>(`/v1/knowledge/escalations/${seg(id)}/decide`, { method: 'POST', body });

// ----- Conversations -----

/** `owner` is the viewer: the service lists only their own. */
export const conversations = async (owner: string, text?: string, signal?: AbortSignal): Promise<{ conversations: ConversationItem[] }> => ({
  conversations: (await api<{ conversations: WireConversationItem[] }>(`/v1/conversations${q({ q: text })}`, { signal })).conversations.map((c) =>
    fromItem(c, owner),
  ),
});
export const startConversation = async (title: string): Promise<Conversation> =>
  (await api<{ conversation: Conversation }>('/v1/conversations', { method: 'POST', body: { title } })).conversation;
/** Device protection: no title in clear, only what this browser sealed, and the passkey it is sealed with. */
export const startDeviceConversation = async (deviceKeyId: string, sealedTitle?: string): Promise<Conversation> =>
  (await api<{ conversation: Conversation }>('/v1/conversations', {
    method: 'POST',
    body: { protection: 'device', deviceKeyId, ...(sealedTitle ? { sealedTitle } : {}) },
  })).conversation;
/** Device protection: hand back what this browser sealed after a turn. The service never opens it. */
export const putSealed = (id: string, body: { title?: string; messages?: { id: string; sealed: string }[] }) =>
  api<{ stored: number; title: boolean }>(`/v1/conversations/${seg(id)}/sealed`, { method: 'PUT', body });
export const conversation = async (id: string): Promise<Conversation> =>
  (await api<{ conversation: Conversation }>(`/v1/conversations/${seg(id)}`)).conversation;
export const deleteConversation = (id: string) => api<DeleteConversationResponse>(`/v1/conversations/${seg(id)}`, { method: 'DELETE' });
export const renameConversation = (id: string, title: string) =>
  api<{ id: string; title: string; updatedAt: string }>(`/v1/conversations/${seg(id)}`, { method: 'PATCH', body: { title } });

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
    if (!parsed || typeof parsed !== 'object') return;
    const e = fromTurnEvent({ event, data: parsed } as WireTurnEvent);
    if (e) onEvent(e);
  });
}

/** A device-protected turn also carries `context`: the conversation so far, opened here, for the model only. */
export type TurnContext = { from: 'you' | 'idk'; text: string }[];
export const turn = (
  id: string, body: { clientKey: string; text: string; attachmentIds: string[]; context?: TurnContext }, onEvent: (e: TurnEvent) => void, signal?: AbortSignal,
) => streamTurn(`/v1/conversations/${seg(id)}/turns`, body, onEvent, signal);
/** A device-protected retry carries the question and the history again: the service has neither. */
export const retryTurn = (id: string, replyId: string, onEvent: (e: TurnEvent) => void, signal?: AbortSignal, device?: { text: string; context: TurnContext }) =>
  streamTurn(`/v1/conversations/${seg(id)}/turns/${seg(replyId)}/retry`, device ?? {}, onEvent, signal);
export const stopTurn = (id: string, replyId: string) =>
  api<unknown>(`/v1/conversations/${seg(id)}/turns/${seg(replyId)}/stop`, { method: 'POST' });

// ----- The request -----

/** Device protection: start the request idk offered. It is kept with standard protection from here. */
export const takeOffer = async (id: string, offer: RequestOffer): Promise<Artifact> =>
  (await api<{ artifact: Artifact }>(`/v1/conversations/${seg(id)}/request`, { method: 'POST', body: offer })).artifact;

export const editRequest = async (id: string, revision: number, fields: Record<string, string>): Promise<Artifact> =>
  (await api<{ artifact: WireArtifact }>(`/v1/conversations/${seg(id)}/request`, { method: 'PATCH', body: { revision, fields } })).artifact;
export const confirmRequest = async (id: string, revision: number, fingerprint: string): Promise<Confirmation> =>
  fromConfirmation(
    await api<WireConfirmation>(`/v1/conversations/${seg(id)}/request/confirm`, { method: 'POST', body: { revision, fingerprint } }),
    { revision, fingerprint },
  );
export const submitRequest = async (id: string, body: { revision: number; fingerprint: string; idempotencyKey: string }, had: Artifact): Promise<FilingResult> =>
  fromFiling(await api<WireFiling>(`/v1/conversations/${seg(id)}/request/submit`, { method: 'POST', body }), had);
export const requestStatus = async (id: string, had: Artifact): Promise<FilingResult> =>
  fromFiling(await api<WireFiling>(`/v1/conversations/${seg(id)}/request/status`), had);

export const editVariant = (slug: string, body: {
  baseRevisionId: string; title: string; summary: string; blocks: Contribution['blocks']; note: string; settings: ArticleSettings;
}) => api<{ revisionId: string; version: number }>(`/v1/knowledge/articles/${encodeURIComponent(slug)}/edit`, { method: 'PATCH', body });
export const rollbackVariant = (slug: string, expectedRevisionId: string, reason: string) =>
  api<{ revisionId: string; version: number }>(`/v1/knowledge/articles/${encodeURIComponent(slug)}/rollback`, {
    method: 'POST', body: { expectedRevisionId, reason },
  });

export const basecamp = async (): Promise<BasecampConnection> => fromConnection(await api<WireConnection>('/v1/connections/basecamp'));
/** Basecamp's own consent screen, which comes back to `returnTo` on this site. */
export const connectBasecamp = async (returnTo: string): Promise<{ redirect: string }> => ({
  redirect: (await api<{ authorizeUrl: string }>('/v1/connections/basecamp/start', { method: 'POST', body: { return: samePath(returnTo) } })).authorizeUrl,
});
export const disconnectBasecamp = () => api<unknown>('/v1/connections/basecamp', { method: 'DELETE' });

// ----- Privacy: device protection and the access log -----

export const privacy = () => api<PrivacySettings>('/v1/me/privacy');
export interface DeviceChallenge {
  challengeId: string;
  challenge: string;
  rpId: string;
  user: { id: string; name: string; displayName: string };
  credentials: { id: string; deviceKeyId: string }[];
}
export const deviceChallenge = (purpose: 'register' | 'assert') =>
  api<DeviceChallenge>('/v1/me/device-keys/challenge', { method: 'POST', body: { purpose } });
export const registerDeviceKey = async (body: { challengeId: string; credentialId: string; clientDataJSON: string; attestationObject: string; prf: true }): Promise<DeviceKey> =>
  (await api<{ deviceKey: DeviceKey }>('/v1/me/device-keys', { method: 'POST', body })).deviceKey;
export const assertDeviceKey = (body: { challengeId: string; credentialId: string; clientDataJSON: string; authenticatorData: string; signature: string }) =>
  api<{ deviceKeyId: string }>('/v1/me/device-keys/assert', { method: 'POST', body });
export const disableDeviceKey = (id: string) => api<unknown>(`/v1/me/device-keys/${seg(id)}`, { method: 'DELETE' });

// ----- Attachments -----

export const reserve = (body: { conversationId: string; name: string; type: string; size: number }) =>
  api<Reservation>('/v1/attachments', { method: 'POST', body });
/** The service scans the bytes before it answers. A refusal throws, with the service's reason as its code. */
export async function upload(r: Reservation, file: Blob, signal?: AbortSignal): Promise<Uploaded> {
  const sameOrigin = r.uploadUrl.startsWith('/') && !r.uploadUrl.startsWith('//');
  const path = sameOrigin ? r.uploadUrl : `/v1/attachments/${seg(r.id)}/content`;
  const done = await api<{ status: 'ready' }>(path, { method: 'PUT', raw: file, signal, headers: { 'Content-Type': file.type || 'application/octet-stream' } });
  return { id: r.id, status: done.status, keptUntil: r.keptUntil };
}
export const attachmentUrl = (id: string) => `/v1/attachments/${seg(id)}`;
export const removeAttachment = (id: string) => api<unknown>(`/v1/attachments/${seg(id)}`, { method: 'DELETE' });

// ----- Questions sent to B3 -----

type GapMessages = { messages?: { from: 'you' | 'idk'; text: string }[] };
export const previewGap = async (id: string, body: { shared: Gap['shared']; summary?: string; attachmentIds: string[] } & GapMessages, signal?: AbortSignal): Promise<GapPreview> =>
  fromGapPreview(await api<WireGapPreview>(`/v1/conversations/${seg(id)}/gaps/preview`, { method: 'POST', body, signal }));
export const sendGap = async (id: string, body: { digest: string; shared: Gap['shared']; summary?: string; attachmentIds: string[] } & GapMessages): Promise<Gap> =>
  (await api<{ receipt: Gap }>(`/v1/conversations/${seg(id)}/gaps`, { method: 'POST', body })).receipt;
export const myGaps = () => api<{ gaps: Gap[] }>('/v1/me/gaps');
export const withdrawGap = async (id: string): Promise<Gap> =>
  (await api<{ receipt: Gap }>(`/v1/me/gaps/${seg(id)}/withdraw`, { method: 'POST' })).receipt;

// ----- Bring your own AI -----

/** The copy prompt for the person's own AI, for the templates they may use. Needs `request`. */
export const ownAgent = () => api<OwnAgent>('/v1/own-agent');

// ----- The operator's view of questions sent to B3 (`operate` only; 404 for anyone else) -----

export const adminGaps = (before?: string) => api<{ gaps: AdminGap[]; next: string | null }>(`/v1/admin/gaps${q({ before })}`);
export const adminGap = (id: string) => api<{ gap: AdminGap; answers: AdminAnswer[] }>(`/v1/admin/gaps/${seg(id)}`);
export const adminAnswer = (id: string, body: { body: string; links: string[] }) =>
  api<{ id: string; caseId: string; createdAt: string }>(`/v1/admin/gaps/${seg(id)}/answers`, { method: 'POST', body });

// ----- The operator's model settings (`operate` only; 404 for anyone else) -----
// The key goes out once, in `saveModelKey`, and never comes back: no answer carries any part of it.

export const usage = () => api<UsageReading>('/v1/usage');
export const adminUsage = () => api<OperatorUsage>('/v1/admin/model/usage');
export const configureUsage = (settings: { limitUsd: number; resetDay: number; resetHour: number; resetMinute: number }) => api<OperatorUsage>('/v1/admin/model/usage', { method: 'PUT', body: settings });
export const adminModel = () => api<ModelSettings>('/v1/admin/model');
export const saveModelKey = (apiKey: string) => api<ModelSettings>('/v1/admin/model/credential', { method: 'PUT', body: { apiKey } });
export const clearModelKey = () => api<ModelSettings>('/v1/admin/model/credential', { method: 'DELETE' });
export const saveAdminKey = (apiKey: string) => api<ModelSettings>('/v1/admin/model/admin-credential', { method: 'PUT', body: { apiKey } });
export const clearAdminKey = () => api<ModelSettings>('/v1/admin/model/admin-credential', { method: 'DELETE' });
export const clearProviderExhaustion = () => api<ModelSettings>('/v1/admin/model/provider-exhaustion', { method: 'DELETE' });
export const usageAvailability = () => api<{ reason: 'budget' | 'provider' | 'paused' | null; resetsAt: string }>('/v1/usage/availability');
export const setModelLive = (on: boolean) => api<ModelSettings>('/v1/admin/model/live', { method: 'POST', body: { on } });

// ----- B3 -----

export const activity = async (after?: string, signal?: AbortSignal): Promise<ActivityResponse> =>
  fromActivity(await api<WireActivity>(`/v1/b3/activity${q({ after })}`, { signal }));
