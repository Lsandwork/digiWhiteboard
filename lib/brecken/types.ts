import type { BreckenAssessmentType, BreckenFocusArea } from "@/lib/brecken/assessment-input";

export type BreckenUrgency = "emergency" | "urgent" | "needs_attention" | "monitor" | "unable_to_assess";
export type BreckenAnalysisMode = "text" | "image" | "video" | "mixed";

export type BreckenResult = {
  summary: string;
  observations: string[];
  limitations: string[];
  actions: string[];
  urgency: BreckenUrgency;
  followUp: string;
};

export type BreckenConversationMessage = {
  id: string;
  authorType: "staff" | "brecken" | "reviewer";
  content: string;
  createdAt: string;
};

export type BreckenReview = {
  id: string;
  notes: string;
  reviewerUserId: string | null;
  reviewedAt: string;
};

export type BreckenAssessmentSummary = BreckenResult & {
  id: string;
  concern: string;
  dogExternalId: string | null;
  dogName: string | null;
  analysisMode: BreckenAnalysisMode;
  assessmentType?: BreckenAssessmentType;
  focusAreas?: BreckenFocusArea[];
  status: "draft" | "analyzed" | "reviewed" | "archived";
  createdAt: string;
  routeTier?: "lite" | "standard" | "multimodal" | "advanced" | null;
  orchestration?: Record<string, unknown> | null;
  media: Array<{ id: string; mimeType: string; originalFilename: string | null; signedUrl: string | null }>;
  messages: BreckenConversationMessage[];
  canReview?: boolean;
  review?: BreckenReview;
};
