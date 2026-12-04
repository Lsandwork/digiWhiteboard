/** Authorized Brecken intelligence fields exposed to staff clients (no raw DB rows). */

export type BreckenRecordKind =
  | "staff_attributed"
  | "ai_interpretation"
  | "ai_interpretation_unverified"
  | "verified_staff_feedback";

export type BreckenCapabilityFlags = {
  audioAnalysis: false;
  activityFeed: false;
  trainingHistory: false;
  usageCostMetrics: false;
  gingrLinkedIdentity: boolean;
  /** True when this sign-in may view Gingr-scoped track incidents (admin Track Incidents gate). */
  trackIncidentsAuthorized: boolean;
};

export type BreckenMemorySummaryView = {
  id: string;
  entryKind: string;
  recordKind: BreckenRecordKind;
  content: string;
  createdAt: string;
  provenanceSource: string | null;
};

export type BreckenPriorAssessmentView = {
  id: string;
  createdAt: string;
  urgency: string;
  status: string;
  summary: string;
  createdByCurrentUser: boolean;
  recordKind: "ai_interpretation_unverified";
};

export type BreckenBodyCheckView = {
  id: string;
  inspectedAt: string;
  severity: string;
  followUpStatus: string;
  findings: string[];
  notes: string | null;
};

export type BreckenIncidentView = {
  id: string;
  occurredAt: string | null;
  incidentType: string;
  status: string;
  priority: string;
  notesExcerpt: string | null;
};

export type BreckenFeedbackHistoryView = {
  id: string;
  assessmentId: string;
  kind: string;
  notes: string;
  verified: true;
  recordKind: "verified_staff_feedback";
  createdAt: string;
  verifierIsCurrentUser: boolean;
  authorIsCurrentUser: boolean;
};

export type BreckenDogIntelligenceProfile = {
  opsDogId: string;
  dogName: string;
  gingrAnimalId: string | null;
  capabilities: BreckenCapabilityFlags;
  memorySummaries: BreckenMemorySummaryView[];
  priorAssessments: BreckenPriorAssessmentView[];
  bodyChecks: BreckenBodyCheckView[];
  incidents: BreckenIncidentView[];
  feedbackHistory: BreckenFeedbackHistoryView[];
};