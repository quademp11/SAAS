/**
 * Email types. No behaviour and no imports, so every other email module can
 * depend on this one without a cycle.
 */

/** The two transactional emails the product sends. */
export type EmailTemplateName = "verification" | "reset";

/** A message rendered from a template, before it is addressed and queued. */
export type RenderedEmail = {
  template: EmailTemplateName;
  subject: string;
  text: string;
  html: string;
};

/** A rendered message with a recipient, ready to be queued. */
export type OutgoingEmail = RenderedEmail & { to: string };

export type EmailStatus = "pending" | "sending" | "sent" | "failed";

/** A row in `email_queue`, as the queue functions return it. */
export type QueuedEmail = {
  id: string;
  to: string;
  subject: string;
  text: string;
  html: string | null;
  template: string;
  status: EmailStatus;
  attempts: number;
  nextAttemptAt: Date | string;
  lastError: string | null;
  createdAt: Date | string;
  sentAt: Date | string | null;
};
