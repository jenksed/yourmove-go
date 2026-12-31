import type { DiscoverySearch, RefreshResult, SourceCheck } from "./api";

const rejectionLabels: Record<string, string> = {
  expired: "Posting expired",
  workplace_unknown: "Work arrangement unavailable",
  workplace_mismatch: "Different work arrangement",
  location_mismatch: "Location did not match",
  excluded_term: "Contained an excluded term",
  role_mismatch: "Role terms did not match",
  publication_unknown: "Publication date unavailable",
  publication_window: "Outside the publication window",
  observed_window: "Outside the first-found window",
  pay_unknown: "Comparable annual USD pay unavailable",
  pay_below_target: "Reported range below pay target",
};

function reasonLabel(reason: string): string {
  return rejectionLabels[reason] ?? "Other search criterion";
}

export function zeroResultSummary(report: RefreshResult): string {
  const counts = new Map<string, number>();
  for (const source of report.checks) {
    for (const search of source.searches) {
      for (const [reason, count] of Object.entries(search.rejected)) {
        counts.set(reason, (counts.get(reason) ?? 0) + count);
      }
    }
  }
  const ranked = [...counts].sort((left, right) => right[1] - left[1]);
  if (ranked.length === 0) return "The checked sources had no postings available to evaluate.";
  return `The filters excluded the available postings. Most common reasons: ${ranked.slice(0, 2).map(([reason, count]) =>
    `${reasonLabel(reason)} (${count})`).join(", ")}. Open Latest search for the breakdown.`;
}

function dateTime(value: string): string {
  return new Date(value).toLocaleString(undefined, { dateStyle: "medium", timeStyle: "short" });
}

function checkStatus(check: SourceCheck): string {
  if (check.state === "failed") {
    const message = check.error || "Check failed";
    return check.received > 0 ? `${message} · ${check.received} postings received before the check ended` : message;
  }
  if (check.state === "cached") {
    return check.cachedUntil ? `Used saved results until ${dateTime(check.cachedUntil)}` : "Used saved results";
  }
  return `Checked live · ${check.received} received`;
}

export function DiscoveryRunDetails({ report, searches }: {
  report: RefreshResult;
  searches: Map<number, DiscoverySearch>;
}) {
  return (
    <details className="discovery-run-details">
      <summary>Latest search · {report.sources} {report.sources === 1 ? "source" : "sources"}{report.failures > 0 && ` · ${report.failures} with issues`}</summary>
      {report.uncoveredSearches.length > 0 && <p className="discovery-error-text">
        No compatible sources for {report.uncoveredSearches.map((id) => searches.get(id)?.name).join(", ")}.
      </p>}
      <p className="small-muted">Evaluation includes previously found postings. Each excluded posting counts once per search, under the first filter it did not pass.</p>
      <ul className="discovery-list">
        {report.checks.map((check) => (
          <li key={check.id} className="discovery-run-source">
            <strong>{check.name}</strong>
            <span className={check.state === "failed" ? "discovery-error-text" : undefined}>{checkStatus(check)}</span>
            {check.state !== "live" && check.lastSuccess && <span>Last successful check {dateTime(check.lastSuccess)}</span>}
            <ul className="discovery-list">
              {check.searches.map((count) => (
                <li key={count.searchId}>
                  <strong>{searches.get(count.searchId)?.name} </strong>
                  <span>{count.matched} matched out of {count.evaluated} evaluated</span>
                  {Object.keys(count.rejected).length > 0 && <ul>
                    {Object.entries(count.rejected).sort((left, right) => right[1] - left[1]).map(([reason, total]) => (
                      <li key={reason}>{reasonLabel(reason)} · {total}</li>
                    ))}
                  </ul>}
                </li>
              ))}
            </ul>
          </li>
        ))}
      </ul>
    </details>
  );
}
