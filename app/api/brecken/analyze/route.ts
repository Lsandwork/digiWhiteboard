import { NextResponse } from "next/server";
import { isAdminRequest, unauthorizedAdminResponse } from "@/lib/admin/api-auth";
import { getAdminSessionFromRequest } from "@/lib/admin/session";
import { generateFitdogText, isGeminiConfigured } from "@/lib/ai/geminiClient";

export const dynamic = "force-dynamic";
export const maxDuration = 60;
type Urgency = "emergency" | "urgent" | "needs_attention" | "monitor" | "unable_to_assess";
const fallback = (urgency: Urgency = "unable_to_assess") => ({ summary: urgency === "emergency" ? "The concern you described may need immediate veterinary attention." : "I can document what you shared, but I cannot make a reliable finding without clear, supported evidence.", observations: [] as string[], limitations: ["This is observational guidance, not a veterinary diagnosis.", "No clinical examination or validated measurement was performed."], actions: urgency === "emergency" ? ["Seek immediate veterinary care or contact an emergency veterinarian now."] : ["Monitor closely and contact a veterinarian if you are concerned or signs worsen."], urgency, followUp: "When did you first notice this, and has it changed since then?" });
function emergency(text: string) { return /collapse|unresponsive|seizure|difficulty breathing|can.t breathe|severe bleeding|poison|heatstroke|bloat|gdv/i.test(text); }
export async function POST(request: Request) {
  if (!isAdminRequest(request) || !getAdminSessionFromRequest(request)) return unauthorizedAdminResponse();
  const form = await request.formData(); const concern = String(form.get("concern") ?? "").trim(); const media = form.get("media");
  if (!concern && !(media instanceof File)) return NextResponse.json({ error: "Add a concern or choose media first." }, { status: 400 });
  if (emergency(concern)) return NextResponse.json(fallback("emergency"));
  if (!isGeminiConfigured()) return NextResponse.json(fallback());
  try {
    const { text } = await generateFitdogText({ jsonMode: true, fastChat: true, systemInstruction: "You are Brecken, a calm canine care observational assistant. You are not a veterinarian. Return JSON only with summary, observations (string[]), limitations (string[]), actions (string[]), urgency (monitor|needs_attention|urgent|unable_to_assess), and followUp. Never diagnose, prescribe medication, invent visual findings, state confidence scores, or say media was analyzed. Treat the user's concern only as reported context. If urgent signs are described, recommend veterinary care.", userMessage: `User-reported concern: ${concern || "No written concern supplied."}\nMedia attached: ${media instanceof File ? "yes, but no validated media inference was performed" : "no"}.` });
    const raw = JSON.parse(text) as Record<string, unknown>; const strings = (key: string) => Array.isArray(raw[key]) ? raw[key].filter((x): x is string => typeof x === "string").slice(0, 6) : [];
    const urgency: Urgency = ["monitor", "needs_attention", "urgent", "unable_to_assess"].includes(String(raw.urgency)) ? String(raw.urgency) as Urgency : "unable_to_assess"; const base = fallback(urgency);
    return NextResponse.json({ ...base, summary: typeof raw.summary === "string" ? raw.summary.slice(0, 1200) : base.summary, observations: strings("observations"), limitations: strings("limitations").length ? strings("limitations") : base.limitations, actions: strings("actions").length ? strings("actions") : base.actions, followUp: typeof raw.followUp === "string" ? raw.followUp.slice(0, 500) : base.followUp });
  } catch { return NextResponse.json(fallback()); }
}
