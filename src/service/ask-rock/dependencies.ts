import type { RuntimeEnvironment } from '../../config/environment.js';
import type { RequestDraft } from '../../domain/request-draft.js';
import type { ModelGateway } from '../../model-gateway/gateway.js';
import type { StateStore } from '../../ports/state-store.js';
import type { AskRockArtifact, AskRockReadiness } from './contract.js';
import type { TemplateView } from './present-draft.js';

/** The signed-in person, as the sign-in proved them. Never taken from a request body. */
export interface AskRockViewer {
  readonly rockPersonId: string;
  readonly displayName: string;
}

/**
 * Who is calling. `anonymous` answers 401 and `no_internal_access` answers 403; both
 * leave the page saying so and doing nothing else. Whether someone can see
 * internal Rock is decided against Rock on every request, not by the token.
 */
export type AskRockCaller =
  | { readonly kind: 'anonymous' }
  | { readonly kind: 'no_internal_access' }
  | { readonly kind: 'internal'; readonly viewer: AskRockViewer };

/** A template Ask Rock may draft from, with where it is filed once the registry has verified it. */
export interface AskRockTemplate extends TemplateView {
  /** Model-facing guidance on when this template fits. Operator text: written by Favor, never by a requester. */
  readonly whenToUse: string;
  /** `null` until the registry has resolved where it goes. A request is never ready without it. */
  readonly destination: AskRockArtifact['destination'];
  readonly version: string;
}

export interface AskRockTemplateCatalog {
  list(): Promise<readonly AskRockTemplate[]>;
}

/** What a request system confirmed after filing. Present only when the record exists. */
export interface AskRockFilingReceipt {
  readonly url: string;
  readonly destination: string;
  readonly submittedAt: string;
}

/**
 * Files a confirmed request as the signed-in person, through their own grant
 * (decision 7A). The deployment supplies one only where filing is allowed;
 * until then Ask Rock drafts and never files.
 */
export interface AskRockFiler {
  /** How this person's link to the request system stands, for readiness. */
  status(viewer: AskRockViewer): Promise<AskRockReadiness['connectors']['basecamp']>;
  /**
   * File exactly this draft. The same key always yields the same record, so a
   * retried call never files twice. Throws when the outcome is unknown.
   */
  file(input: {
    readonly idempotencyKey: string;
    readonly draft: RequestDraft;
    readonly title: string;
    readonly viewer: AskRockViewer;
  }): Promise<AskRockFilingReceipt>;
  /** Whether a filing with this key exists, for "Check status". `null` when it does not. */
  find(idempotencyKey: string, viewer: AskRockViewer): Promise<AskRockFilingReceipt | null>;
}

export interface AskRockDependencies {
  readonly environment: RuntimeEnvironment;
  /** The Rock page's origin. The only one allowed to call these routes from a browser. */
  readonly allowedOrigin: string;
  readonly store: StateStore;
  readonly identify: (request: Request) => Promise<AskRockCaller>;
  readonly templates: AskRockTemplateCatalog;
  /** `null` turns conversation off: readiness says so, and turns are refused. */
  readonly gateway: ModelGateway | null;
  /** The model ID every Ask Rock call names. Must be on the deployment's allowlist when live. */
  readonly model: string;
  /** `null` means filing is not set up here; drafts can still be prepared and downloaded. */
  readonly filer: AskRockFiler | null;
  readonly now?: () => number;
  readonly newId?: () => string;
}
