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

export type BreckenAssessmentSummary = BreckenResult & {
  id: string;
  concern: string;
  dogExternalId: string | null;
  dogName: string | null;
  analysisMode: BreckenAnalysisMode;
  status: "draft" | "analyzed" | "reviewed" | "archived";
  createdAt: string;
  media: Array<{ id: string; mimeType: string; originalFilename: string | null; signedUrl: string | null }>;
  messages: BreckenConversationMessage[];
};
