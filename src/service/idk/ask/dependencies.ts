import type { RequestKindKey } from '../../../domain/template-catalog.js';
import type { Database } from '../../../ports/idk/database.js';
import type { DelegatedAuthorizer, FilingProvider, FilingTarget, SecretStore } from '../../../ports/idk/filing.js';
import type { ObjectStore, UploadScanner } from '../../../ports/idk/object-store.js';
import type { RequestAuthenticator } from '../../../ports/idk/request-context.js';
import type { ModelGateway } from '../../../model-gateway/gateway.js';
import type { AskRockTemplate } from '../../ask-rock/dependencies.js';
import type { Sealer } from '../sealing.js';
import type { KnowledgeRetriever, SavedAnswerGate } from './knowledge.js';

/**
 * A template Ask may draft from. PR 43's registry entry (fields, structural fingerprint, verified
 * destination for display) plus where it files in the request system's own ids.
 */
export interface IdkAskTemplate extends AskRockTemplate {
  /** Null until the registry has resolved and verified it. A request is never filed without it. */
  readonly filingTarget: FilingTarget | null;
  /** Which of the gold design's request kinds this template serves. From the registry. */
  readonly requestKind?: RequestKindKey;
  /**
   * What the registry says beyond the fields, for the person and for their own agent (ADR 0014):
   * roles to tag, approvals, things needed outside the request, lead times and notes. Words only.
   */
  readonly guidance?: TemplateGuidance;
}

export interface TemplateGuidance {
  readonly taggedRoles: readonly string[];
  readonly approvalsNeeded: readonly { readonly role: string; readonly reason: string }[];
  readonly artifacts: readonly string[];
  readonly leadTimes: readonly string[];
  readonly notes: readonly string[];
  /** `proposed` until the registry decision (#19) ratifies it. */
  readonly status: 'proposed' | 'ratified';
}

export interface IdkAskTemplateCatalog {
  list(): Promise<readonly IdkAskTemplate[]>;
}

/**
 * Filing is off unless a deployment turns it on (`IDK_FILING=enabled`) and supplies a provider.
 * While off, drafts are prepared and confirmed but never sent.
 */
export type FilingSettings =
  | { readonly mode: 'disabled' }
  | {
      readonly mode: 'enabled';
      readonly provider: FilingProvider;
      /**
       * How long an uncertain filing stays blocked even when a search does not find it. Only after
       * this window AND a complete negative search by the stable dedupe key may it be filed again.
       */
      readonly reconcileWindowMs: number;
    };

/** The person's delegated connection. Absent: connecting is not offered here. */
export interface ConnectionSettings {
  readonly accountRef?: string;
  readonly authorizer: DelegatedAuthorizer;
  /** This service's own callback address, registered with the provider. */
  readonly redirectUri: string;
}

export interface AskDependencies {
  readonly db: Database;
  readonly authenticate: RequestAuthenticator;
  /** This service's origin. Unsafe methods must come from it. */
  readonly serviceOrigin: string;
  readonly gateway: ModelGateway;
  /** The model id every Ask call names (Sonnet, ADR 0019). Must be on the allowlist when live. */
  readonly model: string;
  readonly templates: IdkAskTemplateCatalog;
  readonly objects: ObjectStore;
  readonly scanner: UploadScanner;
  /** Seals every private value before it reaches the database or the object store. Required. */
  readonly sealer: Sealer;
  readonly secrets: SecretStore;
  readonly filing: FilingSettings;
  readonly connections?: ConnectionSettings;
  /** Absent: questions are answered without articles, and say when idk does not know. */
  readonly knowledge?: KnowledgeRetriever;
  /** Absent: saved knowledge answers are withheld, never shown unchecked. */
  readonly savedAnswers?: SavedAnswerGate;
  readonly now?: () => number;
  /** Operational log. Gets codes and counts only, never a person's words or a model's reply. */
  readonly log?: (message: string) => void;
  readonly newId?: () => string;
}
