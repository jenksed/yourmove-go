import { useEffect, useMemo, useState } from "react";
import { addOpportunity, fetchOpportunities, type OpportunityJob } from "../opportunities/api";
import { fetchWorkspace, type WorkspaceSnapshot } from "./api";
import { browserAction, fetchContinuation, type ContinuationSnapshot } from "./continuationApi";
import { fetchQuestions, type QuestionsSnapshot } from "./writingApi";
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
  const [questions, setQuestions] = useState<QuestionsSnapshot | null>(null);
  const [continuation, setContinuation] = useState<ContinuationSnapshot | null>(null);
  const [contextLoaded, setContextLoaded] = useState(false);
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  const [captureMessage, setCaptureMessage] = useState("");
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
    if (!matched) {
      setWorkspace(null);
      setQuestions(null);
      setContinuation(null);
      setContextLoaded(false);
      return;
    }
    let cancelled = false;
    setContextLoaded(false);
    void Promise.all([fetchWorkspace(matched.id), fetchQuestions(matched.id), fetchContinuation(matched.id)])
      .then(([nextWorkspace, nextQuestions, nextContinuation]) => {
        if (cancelled) return;
        setWorkspace(nextWorkspace);
        setQuestions(nextQuestions);
        setContinuation(nextContinuation);
        setError("");
      })
      .catch((reason: unknown) => {
        if (!cancelled) setError(reason instanceof Error ? reason.message : "YourMove could not load application context.");
      })
      .finally(() => {
        if (!cancelled) setContextLoaded(true);
      });
    return () => { cancelled = true; };
  }, [matched]);

  async function keepCurrent(): Promise<void> {
    if (!current) return;
    setBusy(true);
    setError("");
    try {
      const saved = await addOpportunity(current, "", false);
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

  async function capture(): Promise<void> {
    if (!matched || !associatedID || !continuation?.editingAllowed || !continuation.ownsPosting) return;
    setBusy(true);
    setError("");
    setCaptureMessage("");
    try {
      if (!continuation.browser.active) {
        const started = await browserAction(matched.id, "start");
        if (!started.ok) throw new Error(started.message || "Open the saved application page first.");
      }
      const result = await browserAction(matched.id, "observe");
      if (!result.ok) throw new Error(result.message || "YourMove could not inspect the application page.");
      const [nextWorkspace, nextQuestions, nextContinuation] = await Promise.all([
        fetchWorkspace(matched.id), fetchQuestions(matched.id), fetchContinuation(matched.id),
      ]);
      setWorkspace(nextWorkspace);
      setQuestions(nextQuestions);
      setContinuation(nextContinuation);
      setCaptureMessage("Questions refreshed from the open application.");
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : "YourMove could not capture application questions.");
    } finally {
      setBusy(false);
    }
  }

  const selectedResume = workspace?.resumeOptions.find((item) => item.selected);
  const answerQuestions = questions?.questions.filter((question) => question.triageCategory === "answer").slice(0, 3) ?? [];
  const needsAnswerCount = questions?.questions.filter((question) =>
    question.triageCategory === "answer" && question.localStatus.startsWith("Needs your answer"),
  ).length ?? 0;
  const savedAnswerCount = questions?.questions.filter((question) =>
    question.triageCategory === "answer" && question.localStatus.startsWith("Answer saved locally"),
  ).length ?? 0;
  const applicationPath = matched ? `/jobs/${matched.id}` : "#";

  return (
    <main className="browser-companion">
      <header className="companion-header">
        <span className="companion-brand">YourMove</span>
        {associatedID > 0 && <span className="companion-open-state">Saved opportunity</span>}
      </header>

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

          {!contextLoaded ? (
            <p className="companion-loading" role="status">Loading saved application work…</p>
          ) : workspace && questions && continuation ? (
            <>
              <section className="companion-work" aria-labelledby="companion-work-title">
                <div className="companion-section-heading">
                  <h2 id="companion-work-title">Application work</h2>
                </div>

                <div className="companion-material">
                  <span>Résumé</span>
                  <strong>{selectedResume?.name || "None selected"}</strong>
                </div>

                {questions.questions.length > 0 ? (
                  <>
                    <p className="companion-question-count">
                      {needsAnswerCount > 0
                        ? `${needsAnswerCount} questions need answers`
                        : savedAnswerCount > 0
                          ? `${savedAnswerCount} answers saved`
                          : "No written answers to prepare"}
                    </p>
                    {questions.partial && (
                      <p className="companion-manual">Capture was partial. Check the employer page for missed questions.</p>
                    )}
                    {answerQuestions.length > 0 && (
                      <ul className="companion-question-list" aria-label="Captured questions">
                        {answerQuestions.map((question) => <li key={question.key}>{question.label}</li>)}
                      </ul>
                    )}
                  </>
                ) : (
                  <p className="companion-empty">No application questions captured yet.</p>
                )}

                {continuation.browser.active && (questions.manualReviewCount > 0 || questions.unidentifiedCount > 0) && (
                  <p className="companion-manual">Review the remaining controls on the employer page.</p>
                )}
                {!continuation.ownsPosting && (
                  <p className="companion-manual">Complete the employer form manually for this posting.</p>
                )}
              </section>

              <div className="companion-actions">
                {!!associatedID && continuation.editingAllowed && continuation.ownsPosting && (
                  <button className="companion-primary" onClick={() => void capture()} disabled={busy}>
                    {busy ? "Reading application…" : questions.questions.length ? "Refresh questions" : "Capture questions"}
                  </button>
                )}
                {!associatedID ? (
                  <a className="companion-secondary" href={applicationPath}>Open saved opportunity</a>
                ) : (
                  <>
                    <a className="companion-secondary" href={`${applicationPath}#questions`}>Prepare answers</a>
                    <a className="companion-secondary" href={`${applicationPath}#documents`}>Select documents</a>
                    <a className="companion-secondary" href={`${applicationPath}#apply`}>Review and fill</a>
                  </>
                )}
              </div>
              {captureMessage && <p className="companion-status" role="status">{captureMessage}</p>}
              {error && <p className="companion-error" role="alert">{error}</p>}
              <p className="companion-note">Review each transfer. Finish and submit on the employer’s site.</p>
            </>
          ) : error ? (
            <p className="companion-error" role="alert">{error}</p>
          ) : null}
        </>
      ) : (
        <section className="companion-save" aria-labelledby="companion-save-title">
          <p className="companion-section-label">{new URL(current).hostname}</p>
          <h1 id="companion-save-title">Save this posting</h1>
          <p className="companion-save-copy">Keep it in YourMove, then review the opportunity details before you rely on them.</p>
          <button className="companion-primary" onClick={() => void keepCurrent()} disabled={busy}>
            {busy ? "Saving…" : "Add to opportunities"}
          </button>
          {error && <p className="companion-error" role="alert">{error}</p>}
        </section>
      )}
    </main>
  );
}
