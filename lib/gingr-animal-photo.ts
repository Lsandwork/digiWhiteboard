import { extractPhotoUrl, extractPhotoUrls, isLegacyGingrPhotoUrl } from "@/lib/board-utils";
import {
  ANIMAL_PHOTO_COOLDOWN_MS,
  canFetchAnimalPhoto,
  canCallGingrEndpoint,
  isGingrPhotoFetchEnabled,
  markAnimalPhotoFetch,
  markGingrEndpointCalled
} from "@/lib/gingr-request-guard";

type UnknownRecord = Record<string, unknown>;

type CachedPhoto = {
  photoUrl: string | null;
  cachedAt: number;
};

const ANIMAL_PHOTO_MISS_COOLDOWN_MS = 5 * 60 * 1000;
const PHOTO_FETCH_SPACING_MS = 200;

const animalPhotoCache = new Map<string, CachedPhoto>();

function getGingrConfig(options?: GingrAnimalPhotoOptions) {
  return {
    subdomain: options?.subdomain ?? process.env.GINGR_SUBDOMAIN ?? "fitdog",
    apiKey: options?.apiKey ?? process.env.GINGR_API_KEY ?? process.env.TL_GINGR_KEY
  };
}

function gingrUrl(subdomain: string, path: string, params: Record<string, string>) {
  const url = new URL(`https://${subdomain}.gingrapp.com${path}`);
  for (const [key, value] of Object.entries(params)) {
    url.searchParams.set(key, value);
  }
  return url.toString();
}

function sleep(ms: number) {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

function readPhotoFromGingrData(data: unknown, animalId?: string) {
  if (!data) return null;

  const targetId = animalId?.trim();
  const candidates: Array<{ record: UnknownRecord; inheritedId: string }> = [];
  const seen = new Set<object>();
  const recordId = (record: UnknownRecord) =>
    String(record.id ?? record.system_id ?? record.animal_id ?? record.a_id ?? "").trim();

  function collect(value: unknown, depth = 0, inheritedId = "") {
    if (!value || typeof value !== "object" || depth > 6 || seen.has(value as object)) return;
    seen.add(value as object);

    if (Array.isArray(value)) {
      for (const item of value) collect(item, depth + 1, inheritedId);
      return;
    }

    const record = value as UnknownRecord;
    const currentId = recordId(record) || inheritedId;
    candidates.push({ record, inheritedId: currentId });
    for (const nested of Object.values(record)) {
      if (nested && typeof nested === "object") collect(nested, depth + 1, currentId);
    }
  }

  collect(data);

  const matchingCandidates = targetId
    ? candidates.filter((candidate) => candidate.inheritedId === targetId)
    : candidates;

  for (const candidate of matchingCandidates) {
    const photoUrl = extractPhotoUrl(candidate.record);
    if (photoUrl) return photoUrl;
  }

  // Gingr sometimes returns a keyed object whose animal record omits its ID.
  // Only use ID-less records as the fallback so another animal's photo cannot leak in.
  if (targetId) {
    for (const candidate of candidates) {
      if (candidate.inheritedId) continue;
      const photoUrl = extractPhotoUrl(candidate.record);
      if (photoUrl) return photoUrl;
    }
  }

  return null;
}

function readAllPhotosFromGingrData(data: unknown, animalId?: string, requireMatchingAnimal = false): string[] {
  if (!data) return [];

  const targetId = animalId?.trim();
  const candidates: Array<{ record: UnknownRecord; inheritedId: string }> = [];
  const seen = new Set<object>();
  const recordId = (record: UnknownRecord) =>
    String(record.id ?? record.system_id ?? record.animal_id ?? record.a_id ?? "").trim();

  function collect(value: unknown, depth = 0, inheritedId = "") {
    if (!value || typeof value !== "object" || depth > 6 || seen.has(value as object)) return;
    seen.add(value as object);

    if (Array.isArray(value)) {
      for (const item of value) collect(item, depth + 1, inheritedId);
      return;
    }

    const record = value as UnknownRecord;
    const currentId = recordId(record) || inheritedId;
    candidates.push({ record, inheritedId: currentId });
    for (const nested of Object.values(record)) {
      if (nested && typeof nested === "object") collect(nested, depth + 1, currentId);
    }
  }

  collect(data);

  const scoped = targetId
    ? candidates.filter((candidate) => candidate.inheritedId === targetId)
    : candidates;
  // Legacy display callers may accept unscoped URLs. Private import requires a matching animal.
  const pools = targetId && !requireMatchingAnimal
    ? [scoped, candidates.filter((candidate) => !candidate.inheritedId)]
    : [scoped];

  const urls: string[] = [];
  for (const pool of pools) {
    for (const candidate of pool) {
      for (const url of extractPhotoUrls(candidate.record)) {
        if (!urls.includes(url)) urls.push(url);
      }
    }
  }
  return urls;
}

function unwrapGingrBody(body: unknown) {
  if (!body || typeof body !== "object") return null;
  const wrapped = body as { success?: boolean; error?: unknown; data?: unknown };
  if ("data" in wrapped) {
    if (wrapped.error) return null;
    return wrapped.data ?? null;
  }
  return body;
}

function readPhotoFromAnimalBody(body: unknown, animalId?: string) {
  const data = unwrapGingrBody(body);
  return readPhotoFromGingrData(data, animalId);
}

async function postGingrAnimals(
  subdomain: string,
  apiKey: string,
  animalId: string,
  idField: "id" | "system_id",
  signal: AbortSignal
) {
  const animalsPostUrl = `https://${subdomain}.gingrapp.com/api/v1/animals`;
  const body = new URLSearchParams();
  body.set("key", apiKey);
  body.set(`params[${idField}]`, animalId);
  return fetchGingrJson(
    animalsPostUrl,
    {
      method: "POST",
      headers: { "Content-Type": "application/x-www-form-urlencoded; charset=utf-8" },
      body
    },
    signal
  );
}

async function fetchGingrJson(url: string, init: RequestInit, signal: AbortSignal) {
  const response = await fetch(url, {
    ...init,
    headers: {
      Accept: "application/json",
      ...(init.headers ?? {})
    },
    cache: "no-store",
    signal
  });

  if (!response.ok) return null;
  const body = (await response.json()) as unknown;
  return unwrapGingrBody(body);
}

async function fetchGingrAnimalRecords(
  animalId: string,
  subdomain: string,
  apiKey: string,
  signal: AbortSignal
) {
  let data = await postGingrAnimals(subdomain, apiKey, animalId, "id", signal);
  if (data) return data;

  data = await postGingrAnimals(subdomain, apiKey, animalId, "system_id", signal);
  if (data) return data;

  const ownerUrl = gingrUrl(subdomain, "/api/v1/owner", {
    key: apiKey,
    animal_id: animalId
  });
  data = await fetchGingrJson(ownerUrl, { method: "GET" }, signal);
  if (data) return data;

  const animalsGetUrl = gingrUrl(subdomain, "/api/v1/animals", {
    key: apiKey,
    "params[id]": animalId
  });
  return fetchGingrJson(animalsGetUrl, { method: "GET" }, signal);
}

function isCacheFresh(cached: CachedPhoto, now = Date.now()) {
  const ttl = cached.photoUrl ? ANIMAL_PHOTO_COOLDOWN_MS : ANIMAL_PHOTO_MISS_COOLDOWN_MS;
  return now - cached.cachedAt <= ttl;
}

export function getCachedGingrAnimalPhotoUrl(animalId: string) {
  const trimmedAnimalId = animalId.trim();
  if (!trimmedAnimalId) return undefined;

  const cached = animalPhotoCache.get(trimmedAnimalId);
  if (!cached) return undefined;
  if (!isCacheFresh(cached)) {
    animalPhotoCache.delete(trimmedAnimalId);
    return undefined;
  }

  return cached.photoUrl;
}

function rememberAnimalPhoto(animalId: string, photoUrl: string | null) {
  animalPhotoCache.set(animalId, { photoUrl, cachedAt: Date.now() });
}

/** Drop a cached photo URL that no longer downloads so the next lookup re-asks Gingr. */
export function invalidateGingrAnimalPhoto(animalId: string) {
  const trimmedAnimalId = animalId.trim();
  if (trimmedAnimalId) animalPhotoCache.delete(trimmedAnimalId);
}

type GingrAnimalPhotoOptions = {
  bypassFetchGate?: boolean;
  apiKey?: string;
  subdomain?: string;
  requireMatchingAnimal?: boolean;
};

async function waitForGingrAnimalPhotoSlot() {
  const startedAt = Date.now();
  while (!canCallGingrEndpoint("animal_photo")) {
    if (Date.now() - startedAt >= 400) return;
    await sleep(50);
  }
}

export async function getGingrAnimalPhotoUrl(
  animalId: string,
  timeoutMs = 4000,
  options?: GingrAnimalPhotoOptions
) {
  const trimmedAnimalId = animalId.trim();
  if (!trimmedAnimalId) return null;

  const cached = getCachedGingrAnimalPhotoUrl(trimmedAnimalId);
  if (cached !== undefined) return cached;

  if (!options?.bypassFetchGate && !isGingrPhotoFetchEnabled()) {
    return null;
  }

  if (!canFetchAnimalPhoto(trimmedAnimalId, Date.now(), options)) {
    return null;
  }

  await waitForGingrAnimalPhotoSlot();

  const { subdomain, apiKey } = getGingrConfig(options);
  if (!apiKey) {
    rememberAnimalPhoto(trimmedAnimalId, null);
    return null;
  }

  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), timeoutMs);

  try {
    markGingrEndpointCalled("animal_photo");
    const data = await fetchGingrAnimalRecords(trimmedAnimalId, subdomain, apiKey, controller.signal);
    const photoUrl = readPhotoFromGingrData(data, trimmedAnimalId);
    rememberAnimalPhoto(trimmedAnimalId, photoUrl);
    if (photoUrl && !options?.bypassFetchGate) {
      markAnimalPhotoFetch(trimmedAnimalId);
    }
    return photoUrl;
  } catch {
    return null;
  } finally {
    clearTimeout(timeout);
  }
}

export function extractGingrAnimalPhotoFromData(data: unknown, animalId?: string) {
  return readPhotoFromGingrData(data, animalId);
}

/**
 * Every photo URL Gingr exposes for an animal, live URLs first.
 * Some records (e.g. Sadie, animal 371) still carry a dead Rackspace link
 * alongside a usable one, so callers can try each until the bytes download.
 */
export async function getGingrAnimalPhotoUrlCandidates(
  animalId: string,
  timeoutMs = 5000,
  options?: GingrAnimalPhotoOptions
): Promise<string[]> {
  const trimmedAnimalId = animalId.trim();
  if (!trimmedAnimalId) return [];

  const { subdomain, apiKey } = getGingrConfig(options);
  if (!apiKey) return [];

  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), timeoutMs);
  try {
    markGingrEndpointCalled("animal_photo");
    const data = await fetchGingrAnimalRecords(trimmedAnimalId, subdomain, apiKey, controller.signal);
    const urls = readAllPhotosFromGingrData(data, trimmedAnimalId, options?.requireMatchingAnimal);
    const live = urls.filter((url) => !isLegacyGingrPhotoUrl(url));
    const legacy = urls.filter((url) => isLegacyGingrPhotoUrl(url));
    return [...live, ...legacy];
  } catch {
    return [];
  } finally {
    clearTimeout(timeout);
  }
}

export async function getGingrAnimalPhotoUrlMap(
  animalIds: Array<string | null | undefined>,
  options?: GingrAnimalPhotoOptions & { timeoutMs?: number }
) {
  const map = new Map<string, string | null>();
  const uniqueIds = [...new Set(animalIds.map((id) => id?.trim()).filter(Boolean) as string[])];

  for (let index = 0; index < uniqueIds.length; index += 1) {
    const animalId = uniqueIds[index];
    const cached = getCachedGingrAnimalPhotoUrl(animalId);
    if (cached !== undefined) {
      map.set(animalId, cached);
      continue;
    }

    const photoUrl = await getGingrAnimalPhotoUrl(animalId, options?.timeoutMs ?? 4000, options);
    map.set(animalId, photoUrl);

    if (index < uniqueIds.length - 1) {
      await sleep(PHOTO_FETCH_SPACING_MS);
    }
  }

  return map;
}
