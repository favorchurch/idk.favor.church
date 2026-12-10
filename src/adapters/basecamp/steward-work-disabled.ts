import type { StewardWorkItems } from '../../ports/idk/gaps.js';

/** Distinct from delegated requester filing. No connector or token is installed. */
export const disabledStewardWorkItems: StewardWorkItems = {
  async create() { throw new Error('Steward work items are disabled'); },
};
