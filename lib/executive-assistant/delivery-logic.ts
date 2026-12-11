export type ProviderSendResult = {
  ok: boolean;
  providerMessageId?: string;
  error?: string;
};

export type SendDisposition =
  | { disposition: "provider_accepted"; providerMessageId: string }
  | { disposition: "failed"; message: string }
  | { disposition: "ambiguous"; message: string };

/** Never treat arbitrary provider error text (e.g. containing "duplicate") as verified acceptance. */
export function classifyProviderSendResult(result: ProviderSendResult): SendDisposition {
  if (result.ok) {
    const id = result.providerMessageId?.trim();
    if (id) {
      return { disposition: "provider_accepted", providerMessageId: id };
    }
    return {
      disposition: "ambiguous",
      message: "Provider returned success without a verifiable message id."
    };
  }
  return { disposition: "failed", message: result.error?.trim() || "send failed" };
}

export function canFinalizeWithActiveClaim(input: {
  rowClaimToken: string | null | undefined;
  activeClaimToken: string | null | undefined;
  claimExpiresAt: string | null | undefined;
  nowMs: number;
}): boolean {
  const token = input.activeClaimToken?.trim();
  if (!token) return false;
  if (input.rowClaimToken?.trim() !== token) return false;
  if (input.claimExpiresAt) {
    const exp = Date.parse(input.claimExpiresAt);
    if (Number.isFinite(exp) && exp < input.nowMs) return false;
  }
  return true;
}