/** Thrown when claim_executive_outbox_batch is missing or errors — production must fail closed. */
export class ExecutiveOutboxClaimUnavailableError extends Error {
  readonly code = "executive_outbox_claim_unavailable";

  constructor(message: string, cause?: unknown) {
    super(message);
    this.name = "ExecutiveOutboxClaimUnavailableError";
    if (cause !== undefined) {
      (this as Error & { cause?: unknown }).cause = cause;
    }
  }
}