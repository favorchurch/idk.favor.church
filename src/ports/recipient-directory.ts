/** A chat user the system may message privately. Opaque to the core. */
export interface VerifiedChatRecipient {
  readonly chatUserId: string;
}

/**
 * Stored, verified mappings from a request-provider person to a chat user.
 *
 * Only a mapping that was verified is returned. There is no lookup by name,
 * email local part or display text, and an adapter must not add one.
 */
export interface RecipientDirectory {
  /** The verified recipient, or null when there is no verified mapping. Rejects on a failed lookup. */
  verifiedRecipientFor(providerPersonId: string): Promise<VerifiedChatRecipient | null>;
}
