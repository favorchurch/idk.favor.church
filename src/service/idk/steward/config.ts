import type { EnvSource } from '../../../config/environment.js';

/**
 * Stewardship settings, read from environment variable names (values never logged). Every limit
 * here is abuse protection the deployment can tune, not a quota on Bananabot's judgement.
 * Delivery to anything outside idk is off unless `IDK_STEWARD_DELIVERY=enabled` and a destination
 * is composed.
 */
export interface StewardConfig {
  /** The service's own origin. Unsafe person requests must come from it. Unset: they are refused. */
  readonly serviceOrigin: string | null;
  /** Questions one person may send to Bananabot in 24 hours. */
  readonly gapSendsPerDay: number;
  /** The largest confirmed payload one question may carry, in bytes of its canonical JSON. */
  readonly gapMaxPayloadBytes: number;
  /** Google Chat messages Bananabot may queue in 24 hours, across every recipient. */
  readonly chatMessagesPerDay: number;
  /** Follow-up messages Bananabot may queue into one asker's conversation about one question. */
  readonly followUpsPerQuestion: number;
  /** Answers one operator may add in 24 hours. */
  readonly operatorAnswersPerDay: number;
  readonly deliveryEnabled: boolean;
  /** Google Chat spaces Bananabot may name, by key. The addresses themselves live with the adapter. */
  readonly chatSpaces: readonly string[];
  /** The worker subject Bananabot's credential carries (`IDK_WORKER_SUBJECTS`). */
  readonly stewardSubject: string;
  /** The actor the scheduled runner records itself as. Never a person. */
  readonly runnerActor: string;
  /**
   * When true, Bananabot may not close a question in the way that deletes what the person sent
   * (`closed`): it answers 409 `purge_disabled`, and `insufficient-evidence` still works. For a
   * deployment that shares its database with another, so a bot there cannot delete what people
   * sent to the other one. Set with `IDK_STEWARD_KEEP_SUBMISSIONS=enabled`. Absent: false.
   */
  readonly keepSubmissions?: boolean;
}

function positive(raw: string | undefined, fallback: number, max: number): number {
  if (raw === undefined || raw.trim() === '') return fallback;
  const value = Number(raw);
  if (!Number.isInteger(value) || value < 0 || value > max) {
    throw new Error('A steward limit is not a whole number in range.');
  }
  return value;
}

const SPACE_KEY = /^[a-z0-9]+(-[a-z0-9]+)*$/;

export function stewardConfigFromEnv(env: EnvSource): StewardConfig {
  const origin = env['IDK_SERVICE_ORIGIN']?.trim();
  const spaces = (env['IDK_STEWARD_CHAT_SPACES'] ?? '').split(',').map((s) => s.trim()).filter((s) => s !== '');
  if (spaces.some((s) => !SPACE_KEY.test(s))) throw new Error('A chat space key is lower case words joined by dashes.');
  return {
    serviceOrigin: origin === undefined || origin === '' ? null : new URL(origin).origin,
    gapSendsPerDay: positive(env['IDK_GAP_SENDS_PER_DAY'], 20, 1000),
    gapMaxPayloadBytes: positive(env['IDK_GAP_MAX_PAYLOAD_BYTES'], 131_072, 1_048_576),
    chatMessagesPerDay: positive(env['IDK_STEWARD_CHAT_PER_DAY'], 50, 1000),
    followUpsPerQuestion: positive(env['IDK_STEWARD_FOLLOW_UPS_PER_QUESTION'], 10, 100),
    operatorAnswersPerDay: positive(env['IDK_OPERATOR_ANSWERS_PER_DAY'], 50, 1000),
    deliveryEnabled: env['IDK_STEWARD_DELIVERY']?.trim() === 'enabled',
    chatSpaces: spaces,
    stewardSubject: env['IDK_STEWARD_SUBJECT']?.trim() || 'worker:bananabot',
    runnerActor: 'runner:steward',
    keepSubmissions: env['IDK_STEWARD_KEEP_SUBMISSIONS']?.trim() === 'enabled',
  };
}
