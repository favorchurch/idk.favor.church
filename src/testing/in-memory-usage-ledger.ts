import type { UsageRecord } from '../model-gateway/types.js';
import type { UsageLedger } from '../model-gateway/usage-ledger.js';

/**
 * Test double for the usage ledger. `record` has the shape of the gateway's
 * `recordUsage` option, so one instance can be both the sink and the ledger.
 * Not for a deployment: it forgets everything when the process ends, and
 * each instance of a deployed function would see only its own calls.
 */
export class InMemoryUsageLedger implements UsageLedger {
  readonly records: UsageRecord[] = [];

  constructor(initial: readonly UsageRecord[] = []) {
    this.records.push(...initial);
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
