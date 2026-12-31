import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { DiscoveryRunDetails, zeroResultSummary } from "./DiscoveryRunDetails";
import { AppNavigation, AppTopbar } from "../../shared/AppNavigation";
import {
  addDiscoveryBoard,
  fetchDiscovery,
  importDiscoveryResult,
  refreshDiscovery,
  reviewDiscoveryResult,
  saveDiscoverySearch,
  type DiscoveryBoard,
  type DiscoveryResponse,
  type DiscoveryResult,
  type DiscoverySearch,
  type RefreshResult,
} from "./api";

type ReviewFilter = "active" | "new" | "all" | "unreviewed" | "shortlisted" | "dismissed";
type SortKey = "relevance" | "firstObserved" | "publishedAt" | "updatedAt" | "lastObserved";

interface SearchForm {
  id: number;
  name: string;
  include: string;
  exclude: string;
  location: string;
  remote: string;
  freshness: string;
  days: string;
  minAnnualUSD: string;
  includeUnknownPay: boolean;
  providers: string[];
  enabled: boolean;
}

const blankForm: SearchForm = {
  id: 0,
  name: "",
  include: "",
  exclude: "",
  location: "",
  remote: "any",
  freshness: "any",
  days: "0",
  minAnnualUSD: "0",
  includeUnknownPay: false,
  providers: [],
  enabled: true,
};

function formFromSearch(search: DiscoverySearch): SearchForm {
  return {
    id: search.id,
    name: search.name ?? "",
    include: search.include ?? "",
    exclude: search.exclude ?? "",
    location: search.location ?? "",
    remote: search.remote ?? "any",
    freshness: search.freshness ?? "any",
    days: String(search.days ?? 0),
    minAnnualUSD: String(search.minAnnualUSD ?? 0),
    includeUnknownPay: Boolean(search.includeUnknownPay),
    providers: [...(search.providers ?? [])],
    enabled: Boolean(search.enabled),
  };
}

function formatWhen(value?: string): string {
  if (!value) return "Not recorded";
  const parsed = new Date(value);
  if (Number.isNaN(parsed.valueOf())) return value;
  return parsed.toLocaleString(undefined, { dateStyle: "medium", timeStyle: "short" });
}

function formatDate(value: string): string {
  return new Date(value).toLocaleDateString(undefined, { month: "short", day: "numeric" });
}

function dateValue(value?: string): number {
  if (!value) return 0;
  const parsed = Date.parse(value);
  return Number.isNaN(parsed) ? 0 : parsed;
}

function calendarDay(value: string): string {
  return new Date(value).toDateString();
}

function firstFoundToday(result: DiscoveryResult): boolean {
  return calendarDay(result.firstObserved) === new Date().toDateString();
}

function criteriaSummary(search: DiscoverySearch): string {
  const parts: string[] = [];
  if (search.include) {
    const phrases = search.include.split(",").map((phrase) => phrase.trim().replace(/^(title|keyword):/i, ""));
    const extra = phrases.length > 3 ? ` +${phrases.length - 3} more` : "";
    parts.push(phrases.slice(0, 3).join(", ") + extra);
  } else parts.push("Any role");
  if (search.exclude) parts.push(`Excludes “${search.exclude}”`);
  if (search.location) parts.push(search.location);
  if (search.remote && search.remote !== "any") parts.push(search.remote);
  if (search.days) parts.push(`${search.freshness === "published" ? "Published" : "First found"} in the last ${search.days} days`);
  if (search.minAnnualUSD) parts.push(`$${search.minAnnualUSD.toLocaleString()}+`);
  if (search.includeUnknownPay) parts.push("Unknown pay included");
  if ((search.providers ?? []).length > 0) parts.push((search.providers ?? []).join(", "));
  return parts.length > 0 ? parts.join(" · ") : "No criteria yet";
}

function reviewLabel(review: string): string {
  if (review === "shortlisted") return "Shortlisted";
  if (review === "dismissed") return "Dismissed";
  return "Unreviewed";
}

function SourceStatus({ lastSuccess, lastAttempt, error }: Pick<DiscoveryBoard, "lastSuccess" | "lastAttempt" | "error">) {
  return (
    <div className="discovery-status-lines">
      {lastSuccess && <span>Last success: {formatWhen(lastSuccess)}</span>}
      {lastAttempt && <span>Last attempt: {formatWhen(lastAttempt)}</span>}
      {error && <span className="discovery-error-text" role="alert">{error}</span>}
    </div>
  );
}

export function DiscoveryPage(): React.JSX.Element {
  const [data, setData] = useState<DiscoveryResponse | null>(null);
  const [loading, setLoading] = useState<boolean>(true);
  const [loadError, setLoadError] = useState<string>("");
  const [mutationError, setMutationError] = useState<string>("");
  const [refreshResult, setRefreshResult] = useState<RefreshResult | null>(null);
  const [refreshing, setRefreshing] = useState<boolean>(false);
  const [form, setForm] = useState<SearchForm>(blankForm);
  const [editingSearch, setEditingSearch] = useState(false);
  const [searchFilter, setSearchFilter] = useState(0);
  const [providerFilter, setProviderFilter] = useState("");
  const [resultQuery, setResultQuery] = useState("");
  const [sourceScope, setSourceScope] = useState<"all" | "boards" | "feed">("all");
  const [providerQuery, setProviderQuery] = useState("");
  const [savingSearch, setSavingSearch] = useState<boolean>(false);
  const [boardUrl, setBoardUrl] = useState<string>("");
  const [boardName, setBoardName] = useState<string>("");
  const [boardEnabled, setBoardEnabled] = useState<boolean>(true);
  const [addingBoard, setAddingBoard] = useState<boolean>(false);
  const [addingSuggestionId, setAddingSuggestionId] = useState<string>("");
  const [reviewFilter, setReviewFilter] = useState<ReviewFilter>("active");
  const [selectedId, setSelectedId] = useState<number | null>(null);
  const [offset, setOffset] = useState(0);
  const previewRef = useRef<HTMLElement>(null);
  const [sortKey, setSortKey] = useState<SortKey>("relevance");
  const [reviewingId, setReviewingId] = useState<number | null>(null);
  const [importingId, setImportingId] = useState<number | null>(null);
  const dataRef = useRef<DiscoveryResponse | null>(null);
  dataRef.current = data;

  const reload = useCallback(async () => {
    try {
      const next = await fetchDiscovery();
      setData(next);
      setLoadError("");
    } catch (error) {
      const message = error instanceof Error ? error.message : "Discovery could not be loaded.";
      if (dataRef.current) {
        setMutationError(message);
      } else {
        setLoadError(message);
      }
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    document.title = "Discovery · YourMove";
    void reload();
  }, [reload]);

  const searches = data?.searches ?? [];
  const boards = data?.boards ?? [];
  const suggestions = data?.suggestions ?? [];
  const results = data?.results ?? [];
  const providers = data?.providers ?? [];
  const links = data?.links ?? [];

  const searchById = useMemo(() => {
    const map = new Map<number, DiscoverySearch>();
    for (const search of searches) map.set(search.id, search);
    return map;
  }, [searches]);

  const providerLabels = new Map(providers.map(({ id, label }) => [id, label]));

  const visibleResults = useMemo(() => results.filter((result) => {
    if (searchFilter && !result.matches.some((match) => match.searchId === searchFilter)) return false;
    if (providerFilter && result.provider !== providerFilter) return false;
    if (sourceScope === "boards" && result.external) return false;
    if (sourceScope === "feed" && !result.external) return false;
    const query = resultQuery.trim().toLocaleLowerCase();
    if (query && ![result.title, result.company, result.location, result.workplace, result.salary]
      .some((value) => value?.toLocaleLowerCase().includes(query))) return false;
    if (reviewFilter === "new") return result.review === "unreviewed" && firstFoundToday(result);
    if (reviewFilter === "active") return result.review !== "dismissed";
    return reviewFilter === "all" || result.review === reviewFilter;
  }).sort((a, b) => {
    if (sortKey === "relevance") {
      const score = (result: DiscoveryResult) => (result.matches ?? []).reduce((total, match) =>
        total + (searchFilter && match.searchId !== searchFilter ? 0 : (match.reasons ?? []).reduce((sum, reason) => sum + (reason.startsWith("Title:") ? 3 : reason.startsWith("Description:") ? 1 : 0), 0)), 0);
      return score(b) - score(a) || dateValue(b.publishedAt) - dateValue(a.publishedAt) || dateValue(b.firstObserved) - dateValue(a.firstObserved);
    }
    return dateValue(b[sortKey]) - dateValue(a[sortKey]) || b.id - a.id;
  }),
  [results, searchFilter, providerFilter, sourceScope, resultQuery, reviewFilter, sortKey]);

  useEffect(() => {
    setOffset(0);
    setSelectedId(null);
  }, [searchFilter, providerFilter, sourceScope, resultQuery, reviewFilter, sortKey]);

  const pageSize = 20;
  const currentOffset = Math.min(offset, Math.max(0, Math.floor((visibleResults.length - 1) / pageSize) * pageSize));
  const pageResults = visibleResults.slice(currentOffset, currentOffset + pageSize);
  const selected = pageResults.find((result) => result.id === selectedId) ?? pageResults[0];
  const activeSearch = searchById.get(searchFilter);
  const hasSearchResults = results.some((result) => !searchFilter || result.matches.some((match) => match.searchId === searchFilter));

  useEffect(() => {
    if (previewRef.current) previewRef.current.scrollTop = 0;
  }, [selected?.id]);
  const sourceProblems = [...boards.filter((board) => board.enabled && board.error),
    ...providers.filter((provider) => provider.mode === "feed" && provider.error).map((provider) => ({ ...provider, name: provider.label }))];

  const groupedLinks = useMemo(() => {
    const groups = new Map<number, typeof links>();
    for (const link of links) {
      const group = groups.get(link.searchId) ?? [];
      group.push(link);
      groups.set(link.searchId, group);
    }
    return [...groups.entries()];
  }, [links]);

  const runMutation = async (action: () => Promise<void>, reloadAfter = true) => {
    setMutationError("");
    try {
      await action();
      if (reloadAfter) await reload();
    } catch (error) {
      setMutationError(error instanceof Error ? error.message : "That change could not be saved.");
    }
  };

  const checkSources = async (searchId?: number, force = false) => {
    setRefreshing(true);
    setRefreshResult(null);
    try {
      const report = await refreshDiscovery(searchId, force);
      await reload();
      setRefreshResult(report);
    } finally {
      setRefreshing(false);
    }
  };

  const handleRefresh = (searchId?: number) => {
    void runMutation(() => checkSources(searchId, true), false);
  };

  const focusSearch = (searchId: number) => {
    setSearchFilter(searchId);
    setRefreshResult(null);
    setMutationError("");
    setReviewFilter("active");
    setProviderFilter("");
    setSourceScope("all");
    setResultQuery("");
    setSelectedId(null);
    setOffset(0);
  };

  const handleSaveSearch = (event: React.FormEvent) => {
    event.preventDefault();
    void runMutation(async () => {
      const enabled = form.enabled;
      setSavingSearch(true);
      let searchId: number;
      try {
        const saved = await saveDiscoverySearch({
          id: form.id,
          name: form.name.trim(),
          include: form.include.trim(),
          exclude: form.exclude.trim(),
          location: form.location.trim(),
          remote: form.remote,
          freshness: form.freshness,
          days: Number(form.days) || 0,
          minAnnualUSD: Number(form.minAnnualUSD) || 0,
          includeUnknownPay: form.includeUnknownPay,
          providers: form.providers,
          enabled: form.enabled,
        });
        searchId = saved.id;
        focusSearch(enabled ? searchId : 0);
        setForm(blankForm);
        setEditingSearch(false);
      } finally {
        setSavingSearch(false);
      }
      if (enabled) {
        try {
          await checkSources(searchId);
        } catch (error) {
          await reload();
          throw new Error(`Search saved. ${error instanceof Error ? error.message : "Checking sources failed."}`);
        }
      } else {
        await reload();
      }
    }, false);
  };

  const toggleProvider = (providerId: string, checked: boolean) => {
    const available = providers.filter((provider) => provider.mode === "board" || provider.mode === "feed").map((provider) => provider.id);
    setForm((current) => ({
      ...current,
      providers: checked
        ? (current.providers.length === 0 ? available.filter((id) => id !== providerId) : [...current.providers, providerId])
        : current.providers.filter((id) => id !== providerId),
    }));
  };

  const handleAddBoard = (event: React.FormEvent) => {
    event.preventDefault();
    const url = boardUrl.trim();
    if (!url) return;
    const name = boardName.trim();
    void runMutation(async () => {
      setAddingBoard(true);
      try {
        await addDiscoveryBoard({ url, ...(name ? { name } : {}), enabled: boardEnabled });
        setBoardUrl("");
        setBoardName("");
        setBoardEnabled(true);
      } finally {
        setAddingBoard(false);
      }
    });
  };

  const handleAddSuggestion = (board: DiscoveryBoard) => {
    void runMutation(async () => {
      setAddingSuggestionId(board.id);
      try {
        await addDiscoveryBoard({ url: board.url, name: board.name, enabled: true });
      } finally {
        setAddingSuggestionId("");
      }
    });
  };

  const handleReview = (result: DiscoveryResult, review: string) => {
    void runMutation(async () => {
      setReviewingId(result.id);
      try {
        await reviewDiscoveryResult(result.id, review);
      } finally {
        setReviewingId(null);
      }
    });
  };

  const handleImport = (result: DiscoveryResult) => {
    void (async () => {
      setMutationError("");
      setImportingId(result.id);
      try {
        const imported = await importDiscoveryResult(result.id);
        if (!imported.opportunityId) {
          throw new Error("Import did not return an opportunity to open.");
        }
        window.location.assign(`/jobs/${imported.opportunityId}?preparation`);
      } catch (error) {
        setImportingId(null);
        setMutationError(error instanceof Error ? error.message : "This result could not be imported.");
      }
    })();
  };

  return (
    <div className="app-shell fielddesk-shell discovery-page">
      <a className="skip-link" href="#main-content">
        Skip to content
      </a>
      <AppNavigation active="discovery" />
      <div className="app-main">
        <AppTopbar />
        <main id="main-content" className="page-container">
          <div className="page-heading">
            <div>
              <h1>Discovery</h1>
              <p className="page-description">Find and review roles from the employers and feeds you follow.</p>
            </div>
          </div>

          {loading && <p role="status">Loading discovery…</p>}

          {!loading && loadError !== "" && !data && (
            <section className="panel" aria-label="Loading error">
              <p role="alert">{loadError}</p>
              <button
                className="button button-secondary"
                type="button"
                onClick={() => {
                  setLoading(true);
                  void reload();
                }}
              >
                Retry
              </button>
            </section>
          )}

          {mutationError !== "" && (
            <section className="panel discovery-alert" aria-label="Discovery error">
              <p role="alert">{mutationError}</p>
            </section>
          )}

          {data && (
            <>
              <section className="discovery-searches" aria-labelledby="discovery-searches-title">
                <div className="discovery-search-bar">
                  <label htmlFor="discovery-filter-search" id="discovery-searches-title">Saved search</label>
                  <select id="discovery-filter-search" value={searchFilter} disabled={refreshing || savingSearch}
                    onChange={(event) => focusSearch(Number(event.target.value))}>
                    <option value={0}>All searches</option>
                    {searches.map((search) => <option key={search.id} value={search.id}>
                      {search.name}{search.enabled ? "" : " (paused)"}
                    </option>)}
                  </select>
                  {activeSearch && <button className="button button-secondary" type="button" disabled={refreshing || savingSearch} aria-expanded={editingSearch}
                    onClick={() => { setForm(formFromSearch(activeSearch)); setEditingSearch(true); }}>Edit search</button>}
                  <button className="button button-secondary" type="button" disabled={refreshing || savingSearch} aria-expanded={editingSearch}
                    onClick={() => { setForm(blankForm); setEditingSearch(true); }}>New search</button>
                  <button className="button button-primary discovery-run" type="button"
                    disabled={refreshing || savingSearch || (activeSearch ? !activeSearch.enabled : !searches.some((search) => search.enabled))}
                    onClick={() => handleRefresh(activeSearch?.id)}>
                    {refreshing ? "Checking sources…" : activeSearch ? "Run live search" : "Run all live searches"}
                  </button>
                </div>
                {activeSearch && <p className="discovery-criteria">{criteriaSummary(activeSearch)}</p>}

                {editingSearch && <form className="discovery-form" onSubmit={handleSaveSearch}>
                  <h3>{form.id ? `Edit “${form.name || `Search ${form.id}`}` : "New saved search"}</h3>
                  <div className="discovery-form-grid">
                    <div className="discovery-field">
                      <label htmlFor="discovery-search-name">Name</label>
                      <input
                        id="discovery-search-name"
                        autoFocus
                        maxLength={120}
                        value={form.name}
                        onChange={(event) => setForm({ ...form, name: event.target.value })}
                        required
                      />
                    </div>
                    <div className="discovery-field">
                      <label htmlFor="discovery-search-location">Location</label>
                      <input
                        id="discovery-search-location"
                        value={form.location}
                        onChange={(event) => setForm({ ...form, location: event.target.value })}
                      />
                    </div>
                    <div className="discovery-field">
                      <label htmlFor="discovery-search-include">Role titles</label>
                      <input
                        id="discovery-search-include"
                        placeholder="Software engineer, platform engineer"
                        aria-describedby="discovery-include-help"
                        value={form.include}
                        onChange={(event) => setForm({ ...form, include: event.target.value })}
                      />
                      <small id="discovery-include-help">Enter role titles, separated by commas. Any title can match. Add keyword: only when a phrase should also match the description.</small>
                      {!form.include.trim() && <small className="discovery-filter-note">No role terms means every posting passing the other filters is included.</small>}
                    </div>
                    <div className="discovery-field">
                      <label htmlFor="discovery-search-remote">Work arrangement</label>
                      <select
                        id="discovery-search-remote"
                        value={form.remote}
                        onChange={(event) => setForm({ ...form, remote: event.target.value })}
                      >
                        <option value="any">Any</option>
                        <option value="remote">Remote</option>
                        <option value="hybrid">Hybrid</option>
                        <option value="onsite">Onsite</option>
                      </select>
                    </div>
                  </div>
                  <details className="discovery-advanced">
                    <summary>Advanced criteria and sources</summary>
                    <div className="discovery-form-grid">
                    <div className="discovery-field">
                      <label htmlFor="discovery-search-exclude">Exclude terms</label>
                      <input
                        id="discovery-search-exclude"
                        aria-describedby="discovery-exclude-help"
                        value={form.exclude}
                        onChange={(event) => setForm({ ...form, exclude: event.target.value })}
                      />
                      <small id="discovery-exclude-help">Comma-separated. Plain terms exclude title matches; use keyword: to also check descriptions.</small>
                    </div>
                    <div className="discovery-field">
                      <label htmlFor="discovery-search-freshness">Freshness</label>
                      <select
                        id="discovery-search-freshness"
                        value={form.freshness}
                        onChange={(event) => setForm({ ...form, freshness: event.target.value, days: Number(form.days) > 0 ? form.days : "7" })}
                      >
                        <option value="any">Any</option>
                        <option value="published">Published by the source</option>
                        <option value="observed">First found by YourMove</option>
                      </select>
                    </div>
                    <div className="discovery-field">
                      <label htmlFor="discovery-search-days">Days</label>
                      <input
                        id="discovery-search-days"
                        type="number"
                        min="1"
                        max="365"
                        disabled={form.freshness === "any"}
                        inputMode="numeric"
                        value={form.freshness === "any" ? "" : form.days}
                        onChange={(event) => setForm({ ...form, days: event.target.value })}
                      />
                    </div>
                    <div className="discovery-field">
                      <label htmlFor="discovery-search-min-pay">Minimum annual pay (USD)</label>
                      <input
                        id="discovery-search-min-pay"
                        type="number"
                        min="0"
                        inputMode="numeric"
                        value={form.minAnnualUSD}
                        onChange={(event) => setForm({ ...form, minAnnualUSD: event.target.value })}
                      />
                    </div>
                    <div className="discovery-field discovery-field-full">
                        <fieldset className="discovery-provider-picker">
                          <legend>Where to look</legend>
                          <label className="discovery-provider-all">
                            <input type="checkbox" checked={form.providers.length === 0}
                              onChange={(event) => setForm({ ...form, providers: event.target.checked ? [] : providers.filter((provider) => provider.mode === "board" || provider.mode === "feed").map((provider) => provider.id) })} />
                            All available platforms
                          </label>
                          {form.providers.length > 0 && <input className="discovery-provider-search" aria-label="Find a platform"
                            placeholder="Find a platform…" value={providerQuery} onChange={(event) => setProviderQuery(event.target.value)} />}
                          {form.providers.length > 0 && <div className="discovery-provider-options">
                          {providers.filter((provider) => (provider.mode === "board" || provider.mode === "feed") &&
                            `${provider.label} ${provider.id}`.toLocaleLowerCase().includes(providerQuery.toLocaleLowerCase())).map((provider) => (
                            <label key={provider.id} className="discovery-check">
                              <input
                                type="checkbox"
                                checked={form.providers.includes(provider.id)}
                                disabled={form.providers.length === 1 && form.providers.includes(provider.id)}
                                onChange={(event) => toggleProvider(provider.id, event.target.checked)}
                              />
                              {provider.label || provider.id}
                            </label>
                          ))}
                          </div>}
                        </fieldset>
                    </div>
                    <label className="discovery-check">
                      <input
                        type="checkbox"
                        checked={form.includeUnknownPay}
                        onChange={(event) => setForm({ ...form, includeUnknownPay: event.target.checked })}
                      />
                      Include results with unknown pay
                    </label>
                    <label className="discovery-check">
                      <input
                        type="checkbox"
                        checked={form.enabled}
                        onChange={(event) => setForm({ ...form, enabled: event.target.checked })}
                      />
                      Enabled
                    </label>
                    </div>
                  </details>
                  <div className="discovery-form-actions">
                    <button className="button button-secondary" type="button"
                      onClick={() => { setForm(blankForm); setEditingSearch(false); }}>
                      Cancel
                    </button>
                    <button className="button button-primary" type="submit" disabled={savingSearch || refreshing}>
                      {savingSearch ? "Saving…" : form.enabled ? "Save and search" : "Save paused search"}
                    </button>
                  </div>
                </form>}
              </section>

              <section className="discovery-results-panel" aria-labelledby="discovery-results-title">
                <div className="discovery-results-heading">
                  <div>
                    <h2 id="discovery-results-title">Role matches</h2>
                    <span>{visibleResults.length} {visibleResults.length === 1 ? "role" : "roles"}</span>
                    {refreshResult && <span className="discovery-refresh-result" role="status">
                      {`${refreshResult.checks.filter((check) => check.state === "live").length} live · ${refreshResult.checks.filter((check) => check.state === "cached").length} cached`}
                      {refreshResult.failures > 0 && ` · ${refreshResult.failures} with issues`}
                    </span>}
                  </div>
                  <a href="#discovery-providers-title" onClick={() => {
                    const coverage = document.querySelector<HTMLDetailsElement>("#discovery-providers-title");
                    if (coverage) coverage.open = true;
                  }}>
                    {sourceProblems.length > 0 ? `Source coverage · ${sourceProblems.length} with issues` : "Source coverage"}
                  </a>
                </div>
                {refreshResult && <DiscoveryRunDetails report={refreshResult} searches={searchById} />}
                <div className="discovery-result-controls">
                  <div className="discovery-review-tabs" aria-label="Review filters">
                    {([
                      ["active", "Active"], ["new", "Found today"], ["shortlisted", "Shortlisted"],
                      ["dismissed", "Dismissed"], ["all", "All"],
                    ] as const).map(([value, label]) => (
                      <button type="button" key={value} aria-pressed={reviewFilter === value}
                        onClick={() => setReviewFilter(value)}>{label}</button>
                    ))}
                  </div>
                  <div className="discovery-toolbar">
                    <input aria-label="Filter loaded results" type="search" placeholder="Filter title, employer or location"
                      value={resultQuery} onChange={(event) => setResultQuery(event.target.value)} />
                    <select aria-label="Source type" value={sourceScope} onChange={(event) => setSourceScope(event.target.value as typeof sourceScope)}>
                      <option value="all">All sources</option>
                      <option value="boards">Employer boards</option>
                      <option value="feed">Public job feed</option>
                    </select>
                    <select aria-label="Provider" value={providerFilter} onChange={(event) => setProviderFilter(event.target.value)}>
                      <option value="">All providers</option>
                      {providers.filter((provider) => provider.mode === "board" || provider.mode === "feed").map((provider) =>
                        <option key={provider.id} value={provider.id}>{provider.label}</option>)}
                    </select>
                    <select aria-label="Sort results" value={sortKey} onChange={(event) => setSortKey(event.target.value as SortKey)}>
                      <option value="relevance">Best title match</option>
                      <option value="firstObserved">First found</option>
                      <option value="lastObserved">Last seen</option>
                      <option value="publishedAt">Recently published</option>
                      <option value="updatedAt">Recently updated</option>
                    </select>
                  </div>
                </div>
                {visibleResults.length === 0 ? (
                  <div className="discovery-empty">
                    <h3>{refreshing ? "Checking sources" : searches.length === 0 ? "Start with a role search" :
                      activeSearch && !activeSearch.enabled ? "This search is paused" :
                      mutationError ? "Search could not run" : refreshResult?.failures ? "Source check incomplete" :
                      hasSearchResults ? "No roles in this view" : refreshResult ? "No roles matched" : "No roles found yet"}</h3>
                    <p>{refreshing ? "Matches will appear here when the check finishes." :
                      searches.length === 0 ? "Try a few related titles, separated by commas. You can narrow by location or work arrangement." :
                      activeSearch && !activeSearch.enabled ? "Edit the search and enable it to check for matches." :
                      mutationError ? "Use the message above to resolve the issue before retrying." :
                      refreshResult?.failures ? "Open Latest search to see which sources failed and what could still be checked." :
                      hasSearchResults ? "Try another review filter, clear the text filter, or select all sources." :
                      refreshResult ? zeroResultSummary(refreshResult) :
                      "Run a saved search to check its sources for current openings."}</p>
                  </div>
                ) : selected && (
                  <div className="discovery-triage">
                    <div className="discovery-inbox">
                      <ul className="discovery-list">
                        {pageResults.map((result) => (
                          <li key={result.id}>
                            <button type="button" className="discovery-role" aria-pressed={result.id === selected.id}
                              onClick={() => {
                                setSelectedId(result.id);
                                if (window.matchMedia("(max-width: 760px)").matches) {
                                  previewRef.current?.focus({ preventScroll: true });
                                  previewRef.current?.scrollIntoView({ block: "start" });
                                }
                              }}>
                              <span className="discovery-role-title">{result.title}</span>
                              <span className="discovery-role-company">{[result.company, result.location || result.workplace].filter(Boolean).join(" · ")}</span>
                              <span className="discovery-role-source">
                                {providerLabels.get(result.provider) ?? result.provider}
                                {result.publishedAt && <span>Published {formatDate(result.publishedAt)}</span>}
                                {firstFoundToday(result) && <span className="discovery-new">Found today</span>}
                                {result.review !== "unreviewed" && <span>{reviewLabel(result.review)}</span>}
                                {result.opportunityId ? <span>In Fielddesk</span> : null}
                              </span>
                            </button>
                          </li>
                        ))}
                      </ul>
                      {visibleResults.length > pageSize && (
                        <nav className="discovery-pagination" aria-label="Result pages">
                          <button type="button" className="button button-secondary" disabled={currentOffset === 0}
                            onClick={() => setOffset(currentOffset - pageSize)}>Previous</button>
                          <span>{currentOffset + 1}–{currentOffset + pageResults.length} of {visibleResults.length}</span>
                          <button type="button" className="button button-secondary" disabled={currentOffset + pageSize >= visibleResults.length}
                            onClick={() => setOffset(currentOffset + pageSize)}>Next</button>
                        </nav>
                      )}
                    </div>
                    <article className="discovery-preview" ref={previewRef} tabIndex={-1} aria-labelledby="discovery-preview-title">
                      <div className="discovery-preview-heading">
                        <p className="discovery-preview-company">{selected.company || "Employer not reported"}</p>
                        <h3 id="discovery-preview-title">{selected.title}</h3>
                        <p>{[
                          selected.location,
                          selected.workplace && !selected.location?.toLowerCase().includes(selected.workplace) ? selected.workplace : "",
                          selected.salary,
                        ].filter(Boolean).join(" · ")}</p>
                        <p className="discovery-preview-source">
                          <a href={selected.url} target="_blank" rel="noopener noreferrer">{providerLabels.get(selected.provider) ?? selected.provider}</a>
                          <span>{selected.publishedAt ? `Published ${formatDate(selected.publishedAt)}` : "Publication date unavailable"}</span>
                          <span>First found {firstFoundToday(selected) ? "today" : formatDate(selected.firstObserved)}</span>
                        </p>
                        <div className="discovery-review-actions">
                          {selected.external ? (
                            <a className="button button-primary" href={selected.url} target="_blank" rel="noopener noreferrer">Open on {providerLabels.get(selected.provider)}</a>
                          ) : selected.opportunityId ? (
                            <a className="button button-primary" href={`/jobs/${selected.opportunityId}?preparation`}>Open opportunity</a>
                          ) : (
                            <button className="button button-primary" type="button" disabled={importingId !== null || refreshing}
                              onClick={() => handleImport(selected)}>
                              {importingId === selected.id ? "Saving…" : "Save & open opportunity"}
                            </button>
                          )}
                          {selected.review === "unreviewed" ? (
                            <button className="button button-secondary" type="button" disabled={reviewingId !== null || refreshing}
                              onClick={() => handleReview(selected, "shortlisted")}>Shortlist</button>
                          ) : (
                            <button className="button button-secondary" type="button" disabled={reviewingId !== null || refreshing}
                              onClick={() => handleReview(selected, "unreviewed")}>
                              {selected.review === "shortlisted" ? "Remove from shortlist" : "Restore"}
                            </button>
                          )}
                          {selected.review !== "dismissed" && (
                            <button className="button button-secondary" type="button" disabled={reviewingId !== null || refreshing}
                              onClick={() => handleReview(selected, "dismissed")}>Dismiss</button>
                          )}
                        </div>
                      </div>
                      {selected.matches.length > 0 && <section className="discovery-reasons" aria-label="Why it matched">
                        <h4>Why it matched</h4>
                        <ul className="discovery-match-list">
                          {selected.matches.filter((match) => !searchFilter || match.searchId === searchFilter).map((match) => (
                            <li key={match.searchId}><strong>{searchById.get(match.searchId)?.name}</strong>
                              <span>{match.reasons.join(" · ")}</span>
                            </li>
                          ))}
                        </ul>
                      </section>}
                      <div className="discovery-description-section">
                        <h4>About the role</h4>
                        <p className="discovery-description">{selected.description || "The source did not include a description."}</p>
                      </div>
                      <section className="discovery-provenance" aria-label="Posting source and dates">
                        <h4>Source and dates</h4>
                        <a href={selected.url} target="_blank" rel="noopener noreferrer">View posting on {providerLabels.get(selected.provider) ?? selected.provider}</a>
                        {selected.external && <p className="small-muted">To save this role in Fielddesk, open the listing and add the employer’s posting URL.</p>}
                        <dl className="discovery-detail-list">
                          <div><dt>Published</dt><dd>{formatWhen(selected.publishedAt)}</dd></div>
                          <div><dt>First found</dt><dd>{formatWhen(selected.firstObserved)}</dd></div>
                          <div><dt>Last seen</dt><dd>{formatWhen(selected.lastObserved)}</dd></div>
                          <div><dt>Last successful check</dt><dd>{formatWhen(selected.lastSourceCheck)}</dd></div>
                        </dl>
                      </section>
                    </article>
                  </div>
                )}
              </section>
              <details className="panel discovery-coverage" id="discovery-providers-title">
                <summary>Source coverage{sourceProblems.length > 0 ? ` · ${sourceProblems.length} with issues` : ""}</summary>
                <p className="discovery-criteria">{boards.filter((board) => board.enabled).length} watched employer boards and the Jobicy remote feed. Results are limited to the sources selected for each search.</p>
                {sourceProblems.length > 0 && <ul className="discovery-source-problems">
                  {sourceProblems.map((source) => <li key={source.id}><strong>{source.name}</strong> · {source.error}</li>)}
                </ul>}
                {providers.length === 0 ? (
                  <p className="small-muted">No providers reported.</p>
                ) : (
                  <ul className="discovery-list">
                    {providers.map((provider) => (
                      <li key={provider.id} className="discovery-row">
                        <div className="discovery-row-body">
                          <div className="discovery-row-meta">
                            <span className="status">{{ board: "Employer boards", feed: "Public feed", link: "External search", unavailable: "Unavailable" }[provider.mode] ?? provider.mode}</span>
                            {provider.error && <span className="status discovery-status-error">Error</span>}
                          </div>
                          <h3>{provider.label || provider.id}</h3>
                          {provider.detail && <p className="discovery-row-detail">{provider.detail}</p>}
                          <SourceStatus
                            lastSuccess={provider.lastSuccess}
                            lastAttempt={provider.lastAttempt}
                            error={provider.error}
                          />
                        </div>
                      </li>
                    ))}
                  </ul>
                )}

              <div className="discovery-two-column">
                <section className="panel" aria-labelledby="discovery-boards-title">
                  <h2 id="discovery-boards-title">Watched employers</h2>
                  {boards.length === 0 ? (
                    <p className="small-muted">No watched employer boards yet.</p>
                  ) : (
                    <ul className="discovery-list">
                      {boards.map((board) => (
                        <li key={board.id} className="discovery-row discovery-row-compact">
                          <div className="discovery-row-body">
                            <div className="discovery-row-meta">
                              <span className="status">{board.provider || "Provider not reported"}</span>
                              <span className="status">{board.enabled ? "Enabled" : "Paused"}</span>
                            </div>
                            <h3>
                              {board.url ? (
                                <a href={board.url} target="_blank" rel="noopener noreferrer">
                                  {board.name || board.url}
                                </a>
                              ) : (
                                board.name || board.id
                              )}
                            </h3>
                            <SourceStatus
                              lastSuccess={board.lastSuccess}
                              lastAttempt={board.lastAttempt}
                              error={board.error}
                            />
                          </div>
                        </li>
                      ))}
                    </ul>
                  )}

                  <form className="discovery-board-form" onSubmit={handleAddBoard}>
                    <h3>Add a board by URL</h3>
                    <div className="discovery-field">
                      <label htmlFor="discovery-board-url">Board URL</label>
                      <input
                        id="discovery-board-url"
                        type="url"
                        value={boardUrl}
                        onChange={(event) => setBoardUrl(event.target.value)}
                        placeholder="https://boards.example.com/company"
                        required
                      />
                    </div>
                    <div className="discovery-field">
                      <label htmlFor="discovery-board-name">Name (optional)</label>
                      <input
                        id="discovery-board-name"
                        value={boardName}
                        onChange={(event) => setBoardName(event.target.value)}
                      />
                    </div>
                    <label className="discovery-check">
                      <input
                        type="checkbox"
                        checked={boardEnabled}
                        onChange={(event) => setBoardEnabled(event.target.checked)}
                      />
                      Enabled
                    </label>
                    <button className="button button-primary" type="submit" disabled={addingBoard}>
                      {addingBoard ? "Adding…" : "Add board"}
                    </button>
                  </form>
                </section>

                <section className="panel" aria-labelledby="discovery-suggestions-title">
                  <h2 id="discovery-suggestions-title">Suggested boards</h2>
                  {suggestions.length === 0 ? (
                    <p className="small-muted">No suggested boards right now.</p>
                  ) : (
                    <ul className="discovery-list">
                      {suggestions.map((board) => (
                        <li key={board.id} className="discovery-row discovery-row-compact">
                          <div className="discovery-row-body">
                            <div className="discovery-row-meta">
                              <span className="status">{board.provider || "Provider not reported"}</span>
                            </div>
                            <h3>
                              {board.url ? (
                                <a href={board.url} target="_blank" rel="noopener noreferrer">
                                  {board.name || board.url}
                                </a>
                              ) : (
                                board.name || board.id
                              )}
                            </h3>
                            <SourceStatus
                              lastSuccess={board.lastSuccess}
                              lastAttempt={board.lastAttempt}
                              error={board.error}
                            />
                          </div>
                          <button
                            className="button button-secondary"
                            type="button"
                            disabled={addingSuggestionId === board.id}
                            onClick={() => handleAddSuggestion(board)}
                          >
                            {addingSuggestionId === board.id ? "Adding…" : "Add board"}
                          </button>
                        </li>
                      ))}
                    </ul>
                  )}

                  <h3>External searches</h3>
                  {groupedLinks.length === 0 ? (
                    <p className="small-muted">No search links reported.</p>
                  ) : (
                    groupedLinks.map(([searchId, group]) => (
                      <div key={searchId} className="discovery-link-group">
                        <p className="discovery-link-group-title">
                          {searchById.get(searchId)?.name || `Search ${searchId}`}
                        </p>
                        <ul className="discovery-link-list">
                          {group.map((link, index) => (
                            <li key={`${link.url}-${index}`}>
                              <a href={link.url} target="_blank" rel="noopener noreferrer">
                                {link.label || link.url}
                              </a>
                            </li>
                          ))}
                        </ul>
                      </div>
                    ))
                  )}
                </section>
              </div>
              </details>
            </>
          )}
        </main>
      </div>
    </div>
  );
}
