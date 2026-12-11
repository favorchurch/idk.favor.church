import { z } from 'zod';

export const CampusSettings = z.array(z.enum(['MNL', 'BNE', 'SEL'])).min(1).max(3);
export const AudienceSettings = z.array(z.enum(['signed-in', 'leaders', 'staff', 'admins'])).min(1).max(4);
export const KindSetting = z.string().regex(/^[a-z][a-z0-9 -]{0,63}$/);
export const StateSetting = z.enum(['active', 'outdated', 'inactive', 'proposed']);
export const AuthorshipSetting = z.enum(['fully-ai', 'partially-ai', 'human']);

export const SettingsBody = z.object({
  campuses: CampusSettings,
  audiences: AudienceSettings,
  kind: KindSetting,
  state: StateSetting,
  authorship: AuthorshipSetting.nullable().optional(),
}).strict();

export const AgentVersionBody = z.object({
  repo: z.literal('favorchurch/favor-skills'),
  path: z.string().min(1).max(500),
  commit: z.string().regex(/^[a-f0-9]{40}$/),
}).strict();
