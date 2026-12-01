import { z } from 'zod';
import type { QaEvidence } from '../../ports/request-provider.js';
import { ExternalRequestRefSchema } from '../refs.js';

/** A person as the request provider identifies them. Opaque to the core. */
const ProviderPersonIdSchema = z.string().min(1);
const InstantSchema = z.iso.datetime({ offset: true });

const QA_EVIDENCE = ['not-applicable', 'pending', 'approved', 'unknown'] as const satisfies readonly QaEvidence[];

/**
 * The fresh read the notification engine acts on: everything it needs to
 * decide who is told what, and nothing more.
 *
 * It deliberately has no place for a description, a comment body or any other
 * content. The title is the only text, because a notice names the request.
 * Every person in it is a provider person ID taken from a structured field
 * (creator, assignee, completer, structured mention), never a name.
 */
export const RequestStateSchema = z
  .object({
    ref: ExternalRequestRefSchema,
    title: z.string(),
    createdAt: InstantSchema,
    createdBy: ProviderPersonIdSchema,
    /**
     * The person the provider can vouch for as the requester, or null when it
     * cannot say (for example a request filed by hand on someone's behalf).
     * Never guessed from a name typed in the request.
     */
    requester: ProviderPersonIdSchema.nullable(),
    /** The completion tick as it stands now. Null while the request is open. */
    completion: z
      .object({
        completedAt: InstantSchema,
        completedBy: ProviderPersonIdSchema,
      })
      .strict()
      .nullable(),
    qaEvidence: z.enum(QA_EVIDENCE),
    /** Current assignees, each with when and by whom they were assigned. */
    assignments: z.array(
      z
        .object({
          person: ProviderPersonIdSchema,
          assignedAt: InstantSchema,
          assignedBy: ProviderPersonIdSchema,
        })
        .strict(),
    ),
    /** Structured mentions in the request's own text, and who wrote that text. */
    requestText: z
      .object({
        author: ProviderPersonIdSchema,
        mentions: z.array(ProviderPersonIdSchema),
      })
      .strict(),
    /**
     * Comment metadata only: who wrote each comment, when, and whom it
     * mentions through structured mentions. No body. `writtenAt` must not change
     * when a comment is edited.
     */
    comments: z.array(
      z
        .object({
          recordId: z.string().min(1),
          author: ProviderPersonIdSchema,
          writtenAt: InstantSchema,
          mentions: z.array(ProviderPersonIdSchema),
        })
        .strict(),
    ),
  })
  .strict();

export type RequestState = z.infer<typeof RequestStateSchema>;
export type RequestComment = RequestState['comments'][number];
