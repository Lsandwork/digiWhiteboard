import { NextResponse } from "next/server";
import { unauthorizedAdminResponse } from "@/lib/admin/api-auth";
import { getAdminSessionFromRequest } from "@/lib/admin/session";
import { BreckenRequestError } from "@/lib/brecken/assessment-input";
import { resolveBreckenDog } from "@/lib/brecken/dogs";
import { breckenMediaMime } from "@/lib/brecken/media-policy";
import { getGingrAnimalPhotoUrlCandidates } from "@/lib/gingr-animal-photo";
import { isAllowedGingrPhotoUrl, parseHttpUrl } from "@/lib/gingr-photo-display";
import { createFreshLookupGate, fetchProxiedImage } from "@/lib/gingr-photo-proxy";
import { isGingrPhotoFetchEnabled } from "@/lib/gingr-request-guard";
import { getServiceSupabase } from "@/lib/supabase/server";

export const dynamic = "force-dynamic";
export const maxDuration = 18;

const MAX_IMAGE_BYTES = 8 * 1024 * 1024;
const FETCH_TIMEOUT_MS = 6_000;
const canLookup = createFreshLookupGate({ cooldownMs: 15_000, perMinute: 15 });
const PRIVATE_HEADERS = {
  "Cache-Control": "private, no-store",
  "Cross-Origin-Resource-Policy": "same-origin",
  "X-Content-Type-Options": "nosniff",
  "Content-Security-Policy": "default-src 'none'; sandbox"
} as const;

function privateError(error: string, status: number) {
  return NextResponse.json({ error }, { status, headers: PRIVATE_HEADERS });
}

function isTrustedPhotoUrl(raw: string) {
  const result = parseHttpUrl(raw);
  return result?.protocol === "https:" && isAllowedGingrPhotoUrl(result);
}

const fetchFromGingr: typeof fetch = (input, init) => {
  if (typeof input !== "string" || !isTrustedPhotoUrl(input)) {
    return Promise.resolve(new Response(null, { status: 403 }));
  }
  return fetch(input, { ...init, cache: "no-store" });
};

export async function GET(request: Request, context: { params: Promise<{ dogId: string }> }) {
  const session = getAdminSessionFromRequest(request);
  if (!session) return unauthorizedAdminResponse();

  try {
    const dog = await resolveBreckenDog(getServiceSupabase(), session, (await context.params).dogId);
    if (!dog?.gingrAnimalId || !/^[a-zA-Z0-9_-]{1,80}$/.test(dog.gingrAnimalId)) {
      return privateError("This dog has no linked Gingr profile.", 404);
    }
    if (!isGingrPhotoFetchEnabled()) {
      return privateError("Gingr photo import is unavailable at this location.", 503);
    }
    if (!canLookup(dog.gingrAnimalId)) {
      return privateError("Wait a moment and retry the Gingr photo import.", 429);
    }

    const candidates = await getGingrAnimalPhotoUrlCandidates(dog.gingrAnimalId, 4_000, { requireMatchingAnimal: true });
    const deadline = Date.now() + FETCH_TIMEOUT_MS;
    for (const url of candidates.filter(isTrustedPhotoUrl).slice(0, 3)) {
      const timeoutMs = deadline - Date.now();
      if (timeoutMs <= 0) break;
      const image = await fetchProxiedImage(url, { maxBytes: MAX_IMAGE_BYTES, timeoutMs, fetchImpl: fetchFromGingr });
      if (image && breckenMediaMime(image.contentType)) {
        return new NextResponse(new Uint8Array(image.buffer), {
          headers: { ...PRIVATE_HEADERS, "Content-Type": image.contentType }
        });
      }
    }
    return privateError("No supported Gingr profile photo was available for this dog.", 404);
  } catch (error) {
    if (error instanceof BreckenRequestError) return privateError(error.message, error.status);
    return privateError("Unable to load the Gingr profile photo. Try again.", 503);
  }
}
