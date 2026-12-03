const encoder = new TextEncoder();

export const SCHEDULER_SIGNATURE_MAX_SKEW_MS = 5 * 60 * 1000;

export type SignatureVerdict = "ok" | "unconfigured" | "missing" | "stale" | "mismatch";

function toHex(buffer: ArrayBuffer): string {
  return [...new Uint8Array(buffer)].map((byte) => byte.toString(16).padStart(2, "0")).join("");
}

export async function signSchedulerBody(secret: string, timestamp: string, body: string): Promise<string> {
  const key = await crypto.subtle.importKey(
    "raw",
    encoder.encode(secret),
    { name: "HMAC", hash: "SHA-256" },
    false,
    ["sign"]
  );
  const mac = await crypto.subtle.sign("HMAC", key, encoder.encode(`${timestamp}.${body}`));
  return toHex(mac);
}

function timingSafeEqualBytes(left: Uint8Array, right: Uint8Array): boolean {
  let diff = left.byteLength ^ right.byteLength;
  const length = Math.max(left.byteLength, right.byteLength);
  for (let index = 0; index < length; index += 1) {
    diff |= (left[index] ?? 0) ^ (right[index] ?? 0);
  }
  return diff === 0;
}

async function digestsMatch(provided: string, expected: string): Promise<boolean> {
  const [providedHash, expectedHash] = await Promise.all([
    crypto.subtle.digest("SHA-256", encoder.encode(provided)),
    crypto.subtle.digest("SHA-256", encoder.encode(expected))
  ]);
  const subtle = crypto.subtle as SubtleCrypto & {
    timingSafeEqual?: (left: ArrayBuffer, right: ArrayBuffer) => boolean;
  };
  if (typeof subtle.timingSafeEqual === "function") {
    return subtle.timingSafeEqual(providedHash, expectedHash);
  }
  return timingSafeEqualBytes(new Uint8Array(providedHash), new Uint8Array(expectedHash));
}

export async function verifySchedulerRequest(input: {
  secret: string | undefined | null;
  timestamp: string | null;
  signature: string | null;
  body: string;
  nowMs: number;
}): Promise<SignatureVerdict> {
  const secret = input.secret?.trim() ?? "";
  if (!secret) return "unconfigured";
  if (!input.timestamp || !input.signature) return "missing";
  if (!/^\d{10}$/.test(input.timestamp)) return "stale";
  const timestampMs = Number(input.timestamp) * 1000;
  if (!Number.isFinite(timestampMs) || Math.abs(input.nowMs - timestampMs) > SCHEDULER_SIGNATURE_MAX_SKEW_MS) {
    return "stale";
  }
  const expected = await signSchedulerBody(secret, input.timestamp, input.body);
  return (await digestsMatch(input.signature, expected)) ? "ok" : "mismatch";
}
