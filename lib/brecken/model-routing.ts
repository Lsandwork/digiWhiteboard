import {
  DEFAULT_GEMINI_MODEL,
  GEMINI_MODEL_FALLBACK,
  GEMINI_MODEL_LITE,
  normalizeGeminiModelId,
  resolveGeminiModel
} from "@/lib/hr/gemini-config";

export type BreckenRouteTier = "lite" | "standard" | "multimodal" | "advanced";

export type BreckenModelCapability = {
  id: string;
  tiers: BreckenRouteTier[];
  multimodal: boolean;
  video: boolean;
};

/** Capability registry from models actually configured in this codebase (no unsupported hardcodes). */
export const BRECKEN_MODEL_CAPABILITIES: BreckenModelCapability[] = [
  { id: GEMINI_MODEL_LITE, tiers: ["lite"], multimodal: false, video: false },
  { id: GEMINI_MODEL_FALLBACK, tiers: ["standard", "multimodal"], multimodal: true, video: true },
  { id: DEFAULT_GEMINI_MODEL, tiers: ["standard", "multimodal", "advanced"], multimodal: true, video: true }
];

export type BreckenRouteInput = {
  hasImage: boolean;
  hasVideo: boolean;
  compareMode?: boolean;
  followUp?: boolean;
};

export type BreckenRouteDecision = {
  tier: BreckenRouteTier;
  model: string;
  reason: string;
};

export function selectBreckenRoute(input: BreckenRouteInput): BreckenRouteDecision {
  const preferred = normalizeGeminiModelId(resolveGeminiModel());
  if (input.hasVideo) {
    const videoCapable =
      BRECKEN_MODEL_CAPABILITIES.find((item) => item.id === preferred && item.video) ??
      BRECKEN_MODEL_CAPABILITIES.find((item) => item.video);
    return {
      tier: "multimodal",
      model: videoCapable?.id ?? preferred,
      reason: "video_bytes_require_multimodal"
    };
  }
  if (input.hasImage) {
    const imageCapable =
      BRECKEN_MODEL_CAPABILITIES.find((item) => item.id === preferred && item.multimodal) ??
      BRECKEN_MODEL_CAPABILITIES.find((item) => item.multimodal);
    return {
      tier: "multimodal",
      model: imageCapable?.id ?? preferred,
      reason: "image_bytes_require_multimodal"
    };
  }
  if (input.compareMode) {
    return { tier: "advanced", model: preferred, reason: "history_compare_justifies_advanced" };
  }
  if (input.followUp) {
    return {
      tier: "lite",
      model: BRECKEN_MODEL_CAPABILITIES.find((item) => item.tiers.includes("lite"))?.id ?? GEMINI_MODEL_LITE,
      reason: "follow_up_text_uses_lite"
    };
  }
  return { tier: "standard", model: preferred, reason: "text_standard" };
}

export function listDiscoverableBreckenModels() {
  return BRECKEN_MODEL_CAPABILITIES.map((item) => ({
    id: item.id,
    multimodal: item.multimodal,
    video: item.video,
    tiers: item.tiers
  }));
}
