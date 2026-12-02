import type { BreckenAssessmentSummary } from "@/lib/brecken/types";

export type BreckenComparisonGroup = {
  key: string;
  label: string;
  assessments: BreckenAssessmentSummary[];
};

/** Groups only the current user's saved assessments; unassociated assessments cannot be compared. */
export function buildBreckenComparisonGroups(assessments: BreckenAssessmentSummary[]): BreckenComparisonGroup[] {
  const groups = new Map<string, BreckenComparisonGroup>();

  for (const assessment of assessments) {
    const externalId = assessment.dogExternalId?.trim();
    const dogName = assessment.dogName?.trim();
    if (!externalId || !["analyzed", "reviewed"].includes(assessment.status)) continue;
    const key = `dog:${externalId}`;

    const group = groups.get(key) ?? { key, label: dogName || "Associated dog", assessments: [] };
    group.assessments.push(assessment);
    groups.set(key, group);
  }

  return [...groups.values()]
    .map((group) => ({
      ...group,
      assessments: [...group.assessments].sort(
        (a, b) => new Date(a.createdAt).getTime() - new Date(b.createdAt).getTime()
      )
    }))
    .filter((group) => group.assessments.length >= 2)
    .sort((a, b) => b.assessments.at(-1)!.createdAt.localeCompare(a.assessments.at(-1)!.createdAt));
}
