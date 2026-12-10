import type { StewardEscalationNotice } from '../../ports/idk/gaps.js';

/** Not composed into the service. This adapter can't contact a recipient. */
export const disabledStewardEscalation: StewardEscalationNotice = {
  async send() { throw new Error('Steward notices are disabled'); },
};
