export interface QueueComparison {
  id: number;
  related: number;
  mentions: number;
  hasCriteria: boolean;
}

export async function compareQueue(resumeId: number, postingIds: number[], signal: AbortSignal): Promise<QueueComparison[]> {
  const response = await fetch("/api/alignment/queue", {
    method: "POST",
    headers: { "Content-Type": "application/json", Accept: "application/json" },
    body: JSON.stringify({ resumeId, postingIds }),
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
  if (result.related) return `${result.related} with related excerpts`;
  if (result.mentions) return `${result.mentions} with mentions only`;
  return "No related excerpts";
}
