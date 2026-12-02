import type { UsageRecord } from '../model-gateway/types.js';
import type { UsageLedger } from '../model-gateway/usage-ledger.js';

/**
 * Test double for the usage ledger. `record` has the shape of the gateway's
 * `recordUsage` option, so one instance can be both the sink and the ledger.
 * Not for a deployment: it forgets everything when the process ends, and
 * each instance of a deployed function would see only its own calls.
 */
/** The marker tests arm their ledgers with, matching `RI_USAGE_LEDGER_ARMED` in their environments. */
export const SYNTHETIC_ARMED_MARKER = 'synthetic-armed-2026-12';

export class InMemoryUsageLedger implements UsageLedger {
  readonly records: UsageRecord[] = [];

  /** The arming marker, as an operator would set it. `null` is an unarmed or wiped ledger. */
  marker: string | null;

  constructor(initial: readonly UsageRecord[] = [], marker: string | null = SYNTHETIC_ARMED_MARKER) {
    this.records.push(...initial);
    this.marker = marker;
  }

  armedMarker(): Promise<string | null> {
    return Promise.resolve(this.marker);
  }

  readonly record = (record: UsageRecord): void => {
    this.records.push(record);
  };

  recordsBetween(from: Date, to: Date): Promise<readonly UsageRecord[]> {
    const start = from.getTime();
    const end = to.getTime();
    return Promise.resolve(
      this.records.filter((record) => {
        const at = Date.parse(record.at);
        return at >= start && at < end;
      }),
    );
  }
}
