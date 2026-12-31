export interface QueueComparison {
  id: number;
  related: number;
  preferred: number;
  mentions: number;
  hasCriteria: boolean;
  document?: string;
  support?: string;
  supportKind?: "posting" | "evidence";
  evidence: number;
  open: number;
  eligibility?: string;
}

export async function compareQueue(resumeId: number, evidenceId: number, postingIds: number[], signal: AbortSignal): Promise<QueueComparison[]> {
  const response = await fetch("/api/alignment/queue", {
    method: "POST",
    headers: { "Content-Type": "application/json", Accept: "application/json" },
    body: JSON.stringify({ resumeId, evidenceId, postingIds }),
    signal,
  });
  if (!response.ok) {
    const error = await response.json() as { error?: string };
    throw new Error(error.error || "Could not compare this queue.");
  }
  return response.json() as Promise<QueueComparison[]>;
}

export function queueComparisonLabel(result: QueueComparison): string {
  if (!result.hasCriteria) return "Requirements unclear";
  const evidence = [
    result.related ? `${result.related} résumé ${result.related === 1 ? "excerpt" : "excerpts"}` : "",
    result.preferred ? `${result.preferred} preferred` : "",
    result.evidence ? `${result.evidence} reviewed ${result.evidence === 1 ? "example" : "examples"}` : "",
  ].filter(Boolean);
  if (evidence.length) return evidence.join(" · ");
  if (result.mentions) return `${result.mentions} with mentions only`;
  return "No related excerpts";
}
