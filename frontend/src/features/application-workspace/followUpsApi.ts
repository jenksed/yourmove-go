export interface ApplicationInterview {
  id: number;
  submissionId: number;
  title: string;
  startsAt: string;
  completed: boolean;
  submissionCorrected: boolean;
}

export interface ApplicationAction {
  id: number;
  submissionId: number;
  title: string;
  dueDate: string;
  completed: boolean;
  submissionCorrected: boolean;
}

export interface FollowUpSubmission {
  id: number;
  submittedAt: string;
  resumeName: string;
}

export interface ApplicationFollowUps {
  interviews: ApplicationInterview[];
  actions: ApplicationAction[];
  submissions: FollowUpSubmission[];
}

async function followUpError(response: Response): Promise<string> {
  const text = await response.text();
  if (text.trim() === "") return `Request failed (${response.status})`;
  try {
    const payload = JSON.parse(text) as { error?: unknown };
    if (typeof payload.error === "string") return payload.error;
  } catch {
    // The Go transport normally returns JSON; keep a readable fallback.
  }
  return text;
}

async function followUpRequest<T>(path: string, init?: RequestInit): Promise<T> {
  const response = await fetch(path, {
    headers: { Accept: "application/json", "Content-Type": "application/json", ...(init?.headers ?? {}) },
    ...init,
  });
  if (!response.ok) throw new Error(await followUpError(response));
  return (await response.json()) as T;
}

export function fetchApplicationFollowUps(jobId: number): Promise<ApplicationFollowUps> {
  return followUpRequest(`/api/jobs/${jobId}/follow-ups`, { headers: { Accept: "application/json" } });
}

export function saveInterview(
  jobId: number,
  input: { submissionId: number; title: string; startsAt: string },
): Promise<ApplicationInterview> {
  return followUpRequest(`/api/jobs/${jobId}/interviews`, {
    method: "POST",
    body: JSON.stringify(input),
  });
}

export function updateInterview(
  jobId: number,
  interviewId: number,
  input: { title: string; startsAt: string; completed: boolean },
): Promise<ApplicationInterview> {
  return followUpRequest(`/api/jobs/${jobId}/interviews/${interviewId}`, {
    method: "POST",
    body: JSON.stringify(input),
  });
}

export function saveNextAction(
  jobId: number,
  input: { submissionId: number; title: string; dueDate: string },
): Promise<ApplicationAction> {
  return followUpRequest(`/api/jobs/${jobId}/next-actions`, {
    method: "POST",
    body: JSON.stringify(input),
  });
}

export function updateNextAction(
  jobId: number,
  actionId: number,
  input: { title: string; dueDate: string; completed: boolean },
): Promise<ApplicationAction> {
  return followUpRequest(`/api/jobs/${jobId}/next-actions/${actionId}`, {
    method: "POST",
    body: JSON.stringify(input),
  });
}
