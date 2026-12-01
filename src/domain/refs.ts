import { z } from 'zod';

/**
 * A pointer to a request held by whichever system is the request record.
 *
 * Every part is opaque to the core. The core never interprets a provider's
 * identifiers or URL shapes, which is what keeps a future request system a
 * matter of writing another adapter. See docs/adr/0010-provider-ports.md.
 */
export const ExternalRequestRefSchema = z
  .object({
    provider: z.string().min(1),
    account: z.string().min(1),
    container: z.string().min(1),
    recordId: z.string().min(1),
    url: z.url(),
  })
  .strict();

export type ExternalRequestRef = z.infer<typeof ExternalRequestRefSchema>;
