// Narrow React -> Go JSON transport for the Discovery slice.
// Go remains authoritative for validation, matching, refresh, review, and
// import. React renders the returned state and posts the documented payloads.

export interface DiscoverySearch {
  id: number;
  name: string;
  include: string;
  exclude: string;
  location: string;
  remote: string;
  freshness: string;
  days: number;
  minAnnualUSD: number;
  includeUnknownPay: boolean;
  providers: string[];
  enabled: boolean;
  newToday: number;
}

export interface DiscoveryBoard {
  id: string;
  url: string;
  name: string;
  provider: string;
  enabled: boolean;
  lastSuccess?: string;
  lastAttempt?: string;
  error?: string;
}

export interface DiscoveryProvider {
  id: string;
  label: string;
  mode: string;
  detail: string;
  lastSuccess?: string;
  lastAttempt?: string;
  error?: string;
}

export interface DiscoveryMatch {
  searchId: number;
  reasons: string[];
  relevance: number;
  firstMatched: string;
}

export interface DiscoveryResult {
  id: number;
  title: string;
  company: string;
  url: string;
  location: string;
  workplace: string;
  salary: string;
  description: string;
  provider: string;
  publishedAt?: string;
  updatedAt?: string;
  firstObserved: string;
  lastObserved: string;
  lastSourceCheck?: string;
  review: string;
  opportunityId?: number;
  matches: DiscoveryMatch[];
  external: boolean;
}

export interface DiscoveryLink {
  label: string;
  url: string;
  searchId: number;
}

export interface DiscoveryResponse {
  searches: DiscoverySearch[];
  boards: DiscoveryBoard[];
  suggestions: DiscoveryBoard[];
  results: DiscoveryResult[];
  providers: DiscoveryProvider[];
  links: DiscoveryLink[];
}

export interface DiscoverySearchInput {
  id: number;
  name: string;
  include: string;
  exclude: string;
  location: string;
  remote: string;
  freshness: string;
  days: number;
  minAnnualUSD: number;
  includeUnknownPay: boolean;
  providers: string[];
  enabled: boolean;
}

export interface SourceCheck {
  id: string;
  name: string;
  provider: string;
  state: "live" | "cached" | "failed";
  received: number;
  lastSuccess?: string;
  cachedUntil?: string;
  error?: string;
  searches: Array<{
    searchId: number;
    evaluated: number;
    matched: number;
    rejected: Record<string, number>;
  }>;
}

export interface RefreshResult {
  sources: number;
  requests: number;
  observations: number;
  matches: number;
  failures: number;
  elapsedMs: number;
  checks: SourceCheck[];
  uncoveredSearches: number[];
}

async function readError(response: Response): Promise<string> {
  const text = await response.text();
  const trimmed = text.trim();
  if (trimmed !== "") {
    try {
      const data = JSON.parse(trimmed) as { error?: unknown };
      if (data && typeof data.error === "string" && data.error.trim() !== "") {
        return data.error.trim();
      }
    } catch {
      // Fall through to the raw body text.
    }
    return trimmed;
  }
  return `Request failed (${response.status})`;
}

async function readJson<T>(response: Response): Promise<T> {
  if (!response.ok) throw new Error(await readError(response));
  return (await response.json()) as T;
}

function jsonHeaders(): HeadersInit {
  return { "Content-Type": "application/json", Accept: "application/json" };
}

export async function fetchDiscovery(): Promise<DiscoveryResponse> {
  const response = await fetch("/api/discovery", {
    headers: { Accept: "application/json" },
  });
  const data = await readJson<Partial<DiscoveryResponse>>(response);
  return {
    searches: data.searches ?? [],
    boards: data.boards ?? [],
    suggestions: data.suggestions ?? [],
    results: data.results ?? [],
    providers: data.providers ?? [],
    links: data.links ?? [],
  };
}

export async function saveDiscoverySearch(input: DiscoverySearchInput): Promise<{ id: number }> {
  const response = await fetch("/api/discovery/search", {
    method: "POST",
    headers: jsonHeaders(),
    body: JSON.stringify(input),
  });
  return readJson<{ id: number }>(response);
}

export async function addDiscoveryBoard(input: {
  url: string;
  name?: string;
  enabled: boolean;
}): Promise<unknown> {
  const response = await fetch("/api/discovery/board", {
    method: "POST",
    headers: jsonHeaders(),
    body: JSON.stringify(input),
  });
  return readJson<unknown>(response);
}

export async function refreshDiscovery(searchId?: number, force = false): Promise<RefreshResult> {
  const response = await fetch("/api/discovery/refresh", {
    method: "POST",
    headers: jsonHeaders(),
    body: JSON.stringify({ searchId, force }),
  });
  return readJson<RefreshResult>(response);
}

export async function reviewDiscoveryResult(id: number, review: string): Promise<unknown> {
  const response = await fetch("/api/discovery/review", {
    method: "POST",
    headers: jsonHeaders(),
    body: JSON.stringify({ id, review }),
  });
  return readJson<unknown>(response);
}

export async function importDiscoveryResult(
  id: number,
  focus: boolean,
): Promise<{ opportunityId: number; duplicate: boolean; attention: "focus" | "saved" | "history" }> {
  const response = await fetch("/api/discovery/import", {
    method: "POST",
    headers: jsonHeaders(),
    body: JSON.stringify({ id, focus }),
  });
  return readJson<{ opportunityId: number; duplicate: boolean; attention: "focus" | "saved" | "history" }>(response);
}
