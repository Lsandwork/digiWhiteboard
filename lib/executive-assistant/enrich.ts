import { isGeminiConfigured } from "@/lib/hr/gemini-config";
import { resolveGeminiModel } from "@/lib/hr/gemini-config";
import { sanitizeUserText } from "@/lib/executive-assistant/escape";

/** Optional enrichment only — never blocks urgent event email. */
export async function maybeEnrichBriefingHints(existingHints: string[]): Promise<string[]> {
  if (!isGeminiConfigured() || existingHints.length === 0) return existingHints;
  const apiKey = process.env.GEMINI_API_KEY?.trim();
  if (!apiKey) return existingHints;

  const model = resolveGeminiModel();
  const prompt = [
    "You are a read-only executive briefing assistant for a dog daycare GM.",
    "Given these operational pattern notes, add at most two short agenda hints.",
    "No discipline scores, no auto-close suggestions, no imperatives to terminate staff.",
    "Output plain lines only, no markdown.",
    "Pattern notes:",
    ...existingHints.map((h) => sanitizeUserText(h, 240))
  ].join("\n");

  try {
    const url = `https://generativelanguage.googleapis.com/v1beta/models/${encodeURIComponent(model)}:generateContent?key=${encodeURIComponent(apiKey)}`;
    const response = await fetch(url, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        contents: [{ role: "user", parts: [{ text: prompt }] }],
        generationConfig: { maxOutputTokens: 120, temperature: 0.3 }
      })
    });
    if (!response.ok) return existingHints;
    const json = (await response.json()) as {
      candidates?: Array<{ content?: { parts?: Array<{ text?: string }> } }>;
    };
    const text = json.candidates?.[0]?.content?.parts?.[0]?.text?.trim() ?? "";
    if (!text) return existingHints;
    const extra = text
      .split(/\n+/)
      .map((line) => sanitizeUserText(line.replace(/^[-*•]\s*/, ""), 200))
      .filter(Boolean)
      .slice(0, 2);
    return [...existingHints, ...extra];
  } catch {
    return existingHints;
  }
}