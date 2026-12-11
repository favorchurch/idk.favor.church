import type { Campus } from '../../domain/idk/access-v2.js';
import type { GrantEnvironment } from '../../ports/idk/identity.js';

// rock-security data/guids.csv at 571e570. All three use the shared Guid column in this registry.
const campusGuids: Readonly<Record<Campus, string>> = {
  MNL: '89ea905f-e892-434e-89da-91c9e56ffc1a',
  BNE: 'cce8f3a1-dedd-4638-ab5e-8941c67eaf1a',
  SEL: '8e216a80-d700-40ef-abbf-896cf6af67f4',
};

export const rockCampusGuids: Readonly<Record<GrantEnvironment, Readonly<Record<Campus, string>>>> = {
  preview: campusGuids,
  production: campusGuids,
};
