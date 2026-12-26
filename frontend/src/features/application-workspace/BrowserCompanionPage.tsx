import { useEffect, useMemo, useState } from "react";
import { addOpportunity, fetchOpportunities, type OpportunityJob } from "../opportunities/api";
import { fetchWorkspace, type WorkspaceSnapshot } from "./api";
import { browserAction, fetchContinuation, type ContinuationSnapshot } from "./continuationApi";
import { ContinuationSection } from "./ContinuationSection";
import { yourmoveDesktop } from "../../shared/yourmoveDesktop";
import { OpportunityReview } from "./OpportunityReview";
import { WritingSection } from "./WritingSection";
import "./browserCompanion.css";

function comparableURL(value: string): string {
  try {
    const url = new URL(value);
    const path = url.pathname.replace(/\/(application|apply)\/?$/i, "").replace(/\/$/, "");
    return `${url.origin}${path}`;
  } catch {
    return "";
  }
}

export function BrowserCompanionPage(): React.JSX.Element {
  const current = useMemo(() => {
    const candidate = new URLSearchParams(window.location.search).get("current") ?? "";
    try {
      const url = new URL(candidate);
      return url.protocol === "http:" || url.protocol === "https:" ? url.href : "";
    } catch {
      return "";
    }
  }, []);
  const associatedID = Number(new URLSearchParams(window.location.search).get("job"));
  const [jobs, setJobs] = useState<OpportunityJob[]>([]);
  const [jobsLoaded, setJobsLoaded] = useState(false);
  const [workspace, setWorkspace] = useState<WorkspaceSnapshot | null>(null);
  const [continuation, setContinuation] = useState<ContinuationSnapshot | null>(null);
  const [contextLoaded, setContextLoaded] = useState(false);
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  const [postingTitle, setPostingTitle] = useState("");
  const [reviewing, setReviewing] = useState(false);
  const [reviewOpened, setReviewOpened] = useState(false);
  const [draftDirty, setDraftDirty] = useState(false);

  useEffect(() => {
    yourmoveDesktop?.setPostingReview(reviewing);
  }, [reviewing]);
  const matched = useMemo(() => {
    if (associatedID) return jobs.find((job) => job.id === associatedID);
    const address = comparableURL(current);
    return address ? jobs.find((job) => comparableURL(job.url) === address) : undefined;
  }, [associatedID, current, jobs]);

  useEffect(() => {
    if (!current) {
      setError("The current page is not an HTTP or HTTPS address.");
      setJobsLoaded(true);
      return;
    }
    void fetchOpportunities()
      .then((result) => setJobs(result.jobs))
      .catch((reason: unknown) => {
        setError(reason instanceof Error ? reason.message : "YourMove could not load opportunities.");
      })
      .finally(() => setJobsLoaded(true));
  }, [current]);

  useEffect(() => {
    if (!matched || !associatedID) return;
    let cancelled = false;
    void Promise.all([fetchWorkspace(matched.id), fetchContinuation(matched.id)])
      .then(([nextWorkspace, nextContinuation]) => {
        if (cancelled) return;
        setWorkspace(nextWorkspace);
        setContinuation(nextContinuation);
      })
      .catch((reason: unknown) => {
        if (!cancelled) setError(reason instanceof Error ? reason.message : "YourMove could not load application context.");
      })
      .finally(() => {
        if (!cancelled) setContextLoaded(true);
      });
    return () => { cancelled = true; };
  }, [matched, associatedID]);

  async function keepCurrent(): Promise<void> {
    if (!current) return;
    setBusy(true);
    setError("");
    try {
      const saved = await addOpportunity(current, postingTitle, false);
      const updated = await fetchOpportunities();
      if (!updated.jobs.some((item) => item.id === saved.id)) {
        throw new Error("The page was saved, but YourMove could not reload its opportunity.");
      }
      window.location.assign(`/jobs/${saved.id}`);
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : "YourMove could not save this page.");
    } finally {
      setBusy(false);
    }
  }

  return (
    <main className={associatedID ? "browser-companion application-desk" : "browser-companion"}>
      {!associatedID && (
        <header className="companion-header"><span className="companion-brand">YourMove</span></header>
      )}

      {!current || error && !jobsLoaded ? (
        <p className="companion-error" role="alert">{error || "YourMove could not identify this page."}</p>
      ) : !jobsLoaded ? (
        <p className="companion-loading" role="status">Checking your opportunities…</p>
      ) : matched ? (
        <>
          <section className="companion-opportunity" aria-labelledby="companion-title">
            <p className="companion-section-label">{matched.companyOrHost || matched.host}</p>
            <h1 id="companion-title">{matched.displayTitle || matched.title || matched.host}</h1>
            <p className="companion-stage">{matched.stageLabel}</p>
          </section>

          {!associatedID ? (
            <>
              <a className="companion-secondary" href={`/jobs/${matched.id}`}>Open saved opportunity</a>
              <OpportunityReview jobId={matched.id} workspace={null} />
            </>
          ) : !contextLoaded ? (
            <p className="companion-loading" role="status">Loading saved application work…</p>
          ) : workspace && continuation ? (
            <>
              <nav className="desk-actions" aria-label="Opportunity workspace">
                <button className="button" type="button" aria-pressed={reviewing} disabled={draftDirty} onClick={() => {
                  setReviewOpened(true);
                  setReviewing(true);
                }}>Review posting</button>
                <button className="button" type="button" aria-pressed={!reviewing} onClick={() => setReviewing(false)}>
                  Application preparation
                </button>
              </nav>
              {reviewOpened && <div hidden={!reviewing}>
                <OpportunityReview jobId={matched.id} workspace={workspace} />
              </div>}
              <div hidden={reviewing}>
                <ApplicationDesk key={matched.id} workspace={workspace} continuation={continuation} onDraftChange={setDraftDirty} />
              </div>
            </>
          ) : (
            <p className="companion-error" role="alert">{error || "Could not load this opportunity."}</p>
          )}
        </>
      ) : associatedID || error ? (
        <p className="companion-error" role="alert">{error || "This saved opportunity is no longer available."}</p>
      ) : (
        <section className="companion-save" aria-labelledby="companion-save-title">
          <p className="companion-section-label">{new URL(current).hostname}</p>
          <h1 id="companion-save-title">Review this posting</h1>
          <OpportunityReview jobId={0} workspace={null} onReadTitle={setPostingTitle} />
          <button className="companion-primary" onClick={() => void keepCurrent()} disabled={busy}>
            {busy ? "Saving…" : "Add to opportunities"}
          </button>
          {error && <p className="companion-error" role="alert">{error}</p>}
        </section>
      )}
    </main>
  );
}

function ApplicationDesk({ workspace, continuation, onDraftChange }: {
  workspace: WorkspaceSnapshot;
  continuation: ContinuationSnapshot;
  onDraftChange: (dirty: boolean) => void;
}) {
  const { id, url } = workspace.job;
  const [view, setView] = useState<"questions" | "fill">("questions");
  const [dirty, setDirty] = useState(false);
  useEffect(() => onDraftChange(dirty), [dirty, onDraftChange]);
  const [capturing, setCapturing] = useState(false);
  const [captureNotice, setCaptureNotice] = useState("");
  const [captureError, setCaptureError] = useState("");
  const [materialRevision, setMaterialRevision] = useState(0);
  const selectedResume = workspace.resumeOptions.find((item) => item.selected);

  async function capture(): Promise<void> {
    setCapturing(true);
    setCaptureError("");
    setCaptureNotice("");
    try {
      const latest = await fetchContinuation(id);
      if (!latest.browser.active) {
        const started = await browserAction(id, "start");
        if (!started.ok) throw new Error(started.message || "Open the saved application page first.");
      }
      const result = await browserAction(id, "observe");
      if (!result.ok) throw new Error(result.message || "YourMove could not inspect the application page.");
      setCaptureNotice("Questions refreshed from the open application.");
    } catch (reason) {
      setCaptureError(reason instanceof Error ? reason.message : "YourMove could not capture application questions.");
    } finally {
      setCapturing(false);
    }
  }

  return (
    <>
      <div className="desk-materials">
        <span>Résumé: {selectedResume?.name || "None selected"}</span>
        {continuation.letter?.hasBody && <span>Cover letter saved</span>}
        <a href={`/jobs/${id}#documents`}>Manage documents</a>
        <a href={`/jobs/${id}?posting`}>Original posting</a>
      </div>
      <nav className="desk-actions" aria-label="Application preparation">
        <button type="button" className="button" aria-pressed={view === "questions"} onClick={() => setView("questions")}>
          Prepare answers
        </button>
        <button type="button" className="button" aria-pressed={view === "fill"} disabled={dirty || capturing} onClick={() => setView("fill")}>
          Review and fill
        </button>
        {view === "questions" && continuation.editingAllowed && continuation.ownsPosting && (
          <button type="button" className="button button-secondary" disabled={dirty || capturing} onClick={() => void capture()}>
            {capturing ? "Reading application…" : "Capture questions"}
          </button>
        )}
      </nav>
      <div hidden={view !== "questions"}>
        {captureNotice && <p className="companion-status" role="status">{captureNotice}</p>}
        {captureError && <p className="companion-error" role="alert">{captureError}</p>}
        <WritingSection jobId={id} destination={url} active={view === "questions"}
          readOnly={!workspace.answerEditingAllowed}
          onMaterialSaved={() => setMaterialRevision((revision) => revision + 1)}
          onDraftChange={setDirty} embeddedDesk />
      </div>
      {view === "fill" && !dirty && (
        <ContinuationSection jobId={id} materialRevision={materialRevision} active />
      )}
    </>
  );
}
