/** Deterministic concern relevance for authorized context retrieval (no model). */

const STOP = new Set([
  "after", "today", "still", "about", "there", "their", "would", "could", "should",
  "with", "from", "this", "that", "have", "been", "when", "what", "very", "just"
]);

export function concernKeywords(concern: string, focusAreas: string[] = []) {
  const blob = `${concern} ${focusAreas.join(" ")}`.toLowerCase();
  return [...new Set(
    blob
      .split(/[^a-z0-9]+/)
      .filter((token) => token.length >= 4 && !STOP.has(token))
  )].slice(0, 12);
}

export function textMatchesConcern(haystack: string, keywords: string[]) {
  if (!keywords.length) return false;
  const lower = haystack.toLowerCase();
  return keywords.some((token) => lower.includes(token));
}