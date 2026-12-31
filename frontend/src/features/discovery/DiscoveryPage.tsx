import { useCallback, useEffect, useMemo, useRef, useState } from "react";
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

type ReviewFilter = "active" | "all" | "unreviewed" | "shortlisted" | "dismissed";
type SortKey = "relevance" | "firstObserved" | "publishedAt" | "updatedAt";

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

function dateValue(value?: string): number {
  if (!value) return 0;
  const parsed = Date.parse(value);
  return Number.isNaN(parsed) ? 0 : parsed;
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
  if (search.freshness && search.freshness !== "any") parts.push(`Freshness: ${search.freshness}`);
  if (search.days) parts.push(`Last ${search.days} days`);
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
  const [reviewFilter, setReviewFilter] = useState<ReviewFilter>("unreviewed");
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
  const boardCount = boards.filter((board) => board.enabled).length;
  const providerErrorCount = providers.filter((provider) => provider.error).length;

  const visibleResults = useMemo(() => results.filter((result) => {
    if (searchFilter && !result.matches.some((match) => match.searchId === searchFilter)) return false;
    if (providerFilter && result.provider !== providerFilter) return false;
    if (sourceScope === "boards" && result.external) return false;
    if (sourceScope === "feed" && !result.external) return false;
    const query = resultQuery.trim().toLocaleLowerCase();
    if (query && ![result.title, result.company, result.location, result.workplace, result.salary]
      .some((value) => value?.toLocaleLowerCase().includes(query))) return false;
    if (reviewFilter === "active") return result.review !== "dismissed";
    return reviewFilter === "all" || result.review === reviewFilter;
  }).sort((a, b) => {
    if (sortKey === "relevance") {
      const score = (result: DiscoveryResult) => (result.matches ?? []).reduce((total, match) =>
        total + (match.reasons ?? []).reduce((sum, reason) => sum + (reason.startsWith("Title:") ? 3 : reason.startsWith("Description:") ? 1 : 0), 0), 0);
      return score(b) - score(a) || Number(a.external) - Number(b.external) || dateValue(b.firstObserved) - dateValue(a.firstObserved);
    }
    return dateValue(b[sortKey]) - dateValue(a[sortKey]) || b.id - a.id;
  }),
  [results, searchFilter, providerFilter, sourceScope, resultQuery, reviewFilter, sortKey]);

  const groupedLinks = useMemo(() => {
    const groups = new Map<number, typeof links>();
    for (const link of links) {
      const group = groups.get(link.searchId) ?? [];
      group.push(link);
      groups.set(link.searchId, group);
    }
    return [...groups.entries()];
  }, [links]);

  const runMutation = async (action: () => Promise<void>) => {
    setMutationError("");
    try {
      await action();
      await reload();
    } catch (error) {
      setMutationError(error instanceof Error ? error.message : "That change could not be saved.");
    }
  };

  const handleRefresh = (searchId?: number) => {
    void runMutation(async () => {
      setRefreshing(true);
      try {
        const result = await refreshDiscovery(searchId);
        setRefreshResult(result);
      } finally {
        setRefreshing(false);
      }
    });
  };

  const handleSaveSearch = (event: React.FormEvent) => {
    event.preventDefault();
    void runMutation(async () => {
      setSavingSearch(true);
      try {
        await saveDiscoverySearch({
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
        setForm(blankForm);
        setEditingSearch(false);
      } finally {
        setSavingSearch(false);
      }
    });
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
              <p className="page-description">Find roles across watched employers and public feeds.</p>
            </div>
            <div className="heading-actions">
              <button
                className="button button-primary"
                type="button"
                disabled={refreshing || loading || !searches.some((search) => search.enabled)}
                onClick={() => handleRefresh()}
              >
                {refreshing ? "Refreshing…" : "Refresh all searches"}
              </button>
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

          {refreshResult && (
            <div className="discovery-refresh-result" role="status">
              <p>
                <strong>Last refresh</strong>{" "}
                {refreshResult.sources} sources · {refreshResult.requests} requests ·{" "}
                {refreshResult.observations} observations · {refreshResult.matches} search matches ·{" "}
                {refreshResult.failures} {refreshResult.failures === 1 ? "failure" : "failures"} ·{" "}
                {(refreshResult.elapsedMs / 1000).toFixed(1)} s
              </p>
            </div>
          )}

          {data && (
            <>
              <section className="discovery-radar" aria-labelledby="discovery-radar-title">
                <h2 id="discovery-radar-title">Daily radar</h2>
                <span>{boardCount} watched {boardCount === 1 ? "board" : "boards"}</span>
                <a href="#discovery-boards-title">Manage boards</a>
                <a href="#discovery-providers-title" onClick={() => {
                  const coverage = document.querySelector<HTMLDetailsElement>(".discovery-coverage");
                  if (coverage) coverage.open = true;
                }}>{providerErrorCount > 0 ? `Provider coverage · ${providerErrorCount} with errors` : "Provider coverage"}</a>
                {searches.filter((search) => search.enabled).map((search) => (
                  <button className="text-link" type="button" key={search.id} aria-pressed={searchFilter === search.id}
                    onClick={() => setSearchFilter(searchFilter === search.id ? 0 : search.id)}>
                    {search.name} <strong>{search.newToday} first matched today</strong>
                  </button>
                ))}
              </section>

              <div className="discovery-workbench">
              <section className="panel discovery-searches" aria-labelledby="discovery-searches-title">
                <div className="discovery-section-heading">
                  <div>
                    <h2 id="discovery-searches-title">Saved searches</h2>

                  </div>
                  <button className="button button-secondary" type="button" aria-expanded={editingSearch}
                    onClick={() => { setForm(blankForm); setEditingSearch(true); }}>
                    New search
                  </button>
                </div>
                {searches.length === 0 ? (
                  <p className="small-muted">Create a search to start finding roles.</p>
                ) : (
                  <ul className="discovery-list">
                    {searches.map((search) => (
                      <li key={search.id} className="discovery-row">
                        <div className="discovery-row-body">
                          <h3>{search.name}</h3>
                          {!search.enabled && <span className="status">Paused</span>}
                          <p className="discovery-row-detail">{criteriaSummary(search)}</p>
                        </div>
                        <div className="discovery-row-actions">
                          <button className="button button-secondary" type="button"
                            disabled={!search.enabled || refreshing} onClick={() => handleRefresh(search.id)}
                            aria-label={`Run ${search.name}`}>Run</button>
                          <button className="button button-secondary" type="button"
                            onClick={() => { setForm(formFromSearch(search)); setEditingSearch(true); }}
                            aria-label={`Edit ${search.name}`}>Edit</button>
                        </div>
                      </li>
                    ))}
                  </ul>
                )}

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
                      <label htmlFor="discovery-search-include">Include terms (any match)</label>
                      <input
                        id="discovery-search-include"
                        aria-describedby="discovery-include-help"
                        value={form.include}
                        onChange={(event) => setForm({ ...form, include: event.target.value })}
                      />
                      <small id="discovery-include-help">Enter role titles, separated by commas. Any title can match. Add keyword: only when a phrase should also match the description.</small>
                      {!form.include.trim() && <small className="discovery-filter-note">No role terms means every posting passing the other filters is included.</small>}
                    </div>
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
                      <label htmlFor="discovery-search-remote">Remote</label>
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
                    <div className="discovery-field">
                      <label htmlFor="discovery-search-freshness">Freshness</label>
                      <select
                        id="discovery-search-freshness"
                        value={form.freshness}
                        onChange={(event) => setForm({ ...form, freshness: event.target.value })}
                      >
                        <option value="any">Any</option>
                        <option value="published">Published</option>
                        <option value="observed">Observed</option>
                      </select>
                    </div>
                    <div className="discovery-field">
                      <label htmlFor="discovery-search-days">Days</label>
                      <input
                        id="discovery-search-days"
                        type="number"
                        min="0"
                        inputMode="numeric"
                        value={form.days}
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
                  <div className="discovery-form-actions">
                    <button className="button button-secondary" type="button"
                      onClick={() => { setForm(blankForm); setEditingSearch(false); }}>
                      Cancel
                    </button>
                    <button className="button button-primary" type="submit" disabled={savingSearch}>
                      {savingSearch ? "Saving…" : form.id ? "Save search" : "Create search"}
                    </button>
                  </div>
                </form>}
              </section>

              <section className="panel discovery-results-panel" aria-labelledby="discovery-results-title">
                <div className="discovery-section-heading">
                  <div>
                    <h2 id="discovery-results-title">Matches</h2>
                    <p className="section-subtitle">
                      {visibleResults.length} of {results.length} results shown.
                    </p>
                  </div>
                </div>
                <div className="discovery-toolbar">
                  <div className="discovery-field discovery-live-search">
                    <label htmlFor="discovery-live-search">Filter loaded results</label>
                    <input id="discovery-live-search" type="search" placeholder="Title, employer, location…"
                      value={resultQuery} onChange={(event) => setResultQuery(event.target.value)} />
                  </div>
                  <div className="discovery-field">
                    <label htmlFor="discovery-source-scope">Source type</label>
                    <select id="discovery-source-scope" value={sourceScope} onChange={(event) => setSourceScope(event.target.value as typeof sourceScope)}>
                      <option value="all">All sources</option>
                      <option value="boards">Employer boards</option>
                      <option value="feed">Public job feed</option>
                    </select>
                  </div>
                  <div className="discovery-field">
                    <label htmlFor="discovery-filter-search">Saved search</label>
                    <select id="discovery-filter-search" value={searchFilter}
                      onChange={(event) => setSearchFilter(Number(event.target.value))}>
                      <option value={0}>All searches</option>
                      {searches.filter((search) => search.enabled).map((search) =>
                        <option key={search.id} value={search.id}>{search.name}</option>)}
                    </select>
                  </div>
                  <div className="discovery-field">
                    <label htmlFor="discovery-filter-provider">Provider</label>
                    <select id="discovery-filter-provider" value={providerFilter}
                      onChange={(event) => setProviderFilter(event.target.value)}>
                      <option value="">All providers</option>
                      {providers.filter((provider) => provider.mode === "board" || provider.mode === "feed").map((provider) =>
                        <option key={provider.id} value={provider.id}>{provider.label}</option>)}
                    </select>
                  </div>
                  <div className="discovery-field">
                    <label htmlFor="discovery-review-filter">Review state</label>
                    <select
                      id="discovery-review-filter"
                      value={reviewFilter}
                      onChange={(event) => setReviewFilter(event.target.value as ReviewFilter)}
                    >
                      <option value="active">Active, including shortlisted</option>
                      <option value="all">All</option>
                      <option value="unreviewed">Unreviewed</option>
                      <option value="shortlisted">Shortlisted</option>
                      <option value="dismissed">Dismissed</option>
                    </select>
                  </div>
                  <div className="discovery-field">
                    <label htmlFor="discovery-sort">Sort by</label>
                    <select
                      id="discovery-sort"
                      value={sortKey}
                      onChange={(event) => setSortKey(event.target.value as SortKey)}
                    >
                      <option value="relevance">Best title match</option>
                      <option value="firstObserved">Newest first observed</option>
                      <option value="lastObserved">Newest last observed</option>
                      <option value="publishedAt">Newest published</option>
                      <option value="updatedAt">Newest updated</option>
                    </select>
                  </div>
                </div>

                {results.length === 0 ? (
                  <p className="small-muted">No results yet. Refresh discovery after creating a saved search.</p>
                ) : visibleResults.length === 0 ? (
                  <p className="small-muted">No matches for the selected filters.</p>
                ) : (
                  <ul className="discovery-list">
                    {visibleResults.map((result) => {
                      const review = result.review ?? "unreviewed";
                      const busy = reviewingId === result.id;
                      return (
                        <li key={result.id} className="discovery-result">
                          <div className="discovery-result-main">
                            <div className="discovery-row-meta">
                              <span className="status">{providerLabels.get(result.provider) ?? result.provider}</span>
                              {review !== "unreviewed" && <span className={`status ${review === "shortlisted" ? "discovery-status-on" : ""}`}>{reviewLabel(review)}</span>}
                              {result.opportunityId ? <span className="status discovery-status-on">In Fielddesk</span> : null}
                              <span className="discovery-row-detail">
                                {result.publishedAt ? `Published ${formatWhen(result.publishedAt)}` : "Publication date unavailable"}
                              </span>
                            </div>
                            <h3>
                              {result.url ? (
                                <a href={result.url} target="_blank" rel="noopener noreferrer">
                                  {result.title || `Result ${result.id}`}
                                </a>
                              ) : (
                                result.title || `Result ${result.id}`
                              )}
                            </h3>
                            <p className="discovery-row-detail">
                              {[result.company, result.location, result.workplace, result.salary]
                                .filter(Boolean)
                                .join(" · ") || "No company, location, or salary reported"}
                            </p>

                            <div className="discovery-review-actions" aria-label={`Review actions for ${result.title}`}>
                              {result.external ? (
                                <a className="button button-secondary" href={result.url} target="_blank" rel="noopener noreferrer">Open on {providerLabels.get(result.provider)}</a>
                              ) : result.opportunityId ? (
                                <a className="button button-secondary" href={`/jobs/${result.opportunityId}?preparation`}>Open opportunity</a>
                              ) : (
                                <button className="button button-primary" type="button" disabled={importingId === result.id}
                                  onClick={() => handleImport(result)}>
                                  {importingId === result.id ? "Importing…" : "Import and open"}
                                </button>
                              )}
                              {review !== "shortlisted" && (
                                <button
                                  className="button button-secondary"
                                  type="button"
                                  disabled={busy}
                                  onClick={() => handleReview(result, "shortlisted")}
                                >
                                  Shortlist
                                </button>
                              )}
                              {review !== "dismissed" && (
                                <button
                                  className="button button-secondary"
                                  type="button"
                                  disabled={busy}
                                  onClick={() => handleReview(result, "dismissed")}
                                >
                                  Dismiss
                                </button>
                              )}
                              {review !== "unreviewed" && (
                                <button
                                  className="button button-secondary"
                                  type="button"
                                  disabled={busy}
                                  onClick={() => handleReview(result, "unreviewed")}
                                >
                                  Mark unreviewed
                                </button>
                              )}
                            </div>

                            <details className="discovery-details">
                              <summary>Details and match reasons</summary>
                              <div className="discovery-details-body">
                                {result.external && <p className="small-muted">This feed links to the provider listing. Save the employer’s posting URL in Fielddesk when you have it.</p>}
                                {result.description && <p className="discovery-description">{result.description}</p>}
                                <dl className="discovery-detail-list">
                                  <div>
                                    <dt>Salary</dt>
                                    <dd>{result.salary || "Not reported"}</dd>
                                  </div>
                                  <div>
                                    <dt>Published</dt>
                                    <dd>{result.publishedAt ? formatWhen(result.publishedAt) : "Unknown"}</dd>
                                  </div>
                                  <div>
                                    <dt>Updated</dt>
                                    <dd>{formatWhen(result.updatedAt)}</dd>
                                  </div>
                                  <div>
                                    <dt>First observed</dt>
                                    <dd>{formatWhen(result.firstObserved)}</dd>
                                  </div>
                                  <div>
                                    <dt>Last observed</dt>
                                    <dd>{formatWhen(result.lastObserved)}</dd>
                                  </div>
                                  <div>
                                    <dt>Last successful source check</dt>
                                    <dd>{formatWhen(result.lastSourceCheck)}</dd>
                                  </div>
                                </dl>
                                {(result.matches ?? []).length === 0 ? (
                                  <p className="small-muted">No matching searches reported.</p>
                                ) : (
                                  <ul className="discovery-match-list">
                                    {(result.matches ?? []).map((match, index) => (
                                      <li key={`${match.searchId}-${index}`}>
                                        <strong>
                                          {searchById.get(match.searchId)?.name || `Search ${match.searchId}`}
                                        </strong>
                                        <span> · First matched {formatWhen(match.firstMatched)}</span>
                                        {(match.reasons ?? []).length > 0 && (
                                          <ul>
                                            {(match.reasons ?? []).map((reason, reasonIndex) => (
                                              <li key={reasonIndex}>{reason}</li>
                                            ))}
                                          </ul>
                                        )}
                                      </li>
                                    ))}
                                  </ul>
                                )}
                              </div>
                            </details>
                          </div>
                        </li>
                      );
                    })}
                  </ul>
                )}
              </section>
              </div>
              <details className="panel discovery-coverage" id="discovery-providers-title">
                <summary>Provider coverage</summary>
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
              </details>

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

            </>
          )}
        </main>
      </div>
    </div>
  );
}
