import { useCallback, useEffect, useMemo, useState } from "react";
import { addOpportunity, fetchOpportunities, type OpportunityJob } from "../opportunities/api";
import { fetchWorkspace, type WorkspaceSnapshot } from "./api";
import { browserAction, fetchContinuation, type ContinuationSnapshot } from "./continuationApi";
import { ContinuationSection } from "./ContinuationSection";
import { yourmoveDesktop, type ObservedWritingPrompt } from "../../shared/yourmoveDesktop";
import { PreparationAlignment } from "../career-alignment/AlignmentPanel";
import { OpportunityReview } from "./OpportunityReview";
import { questionId, triageOf, WritingSection, type PreparationRequest } from "./WritingSection";
import { CompanionQuestion, hasQuestionReferences } from "./CompanionQuestion";
import { createManualQuestion, discoverQuestions, fetchQuestions, type QuestionsSnapshot, type WritingQuestion } from "./writingApi";
import "./browserCompanion.css";

function workablePromptLabel(label: string): string {
  return label.trim().replace(/^\*\s*/, "").replace(/\s*\((?:optional|required)\)\s*$/i, "").trim().toLowerCase();
}

interface PostingContext {
  marketplace: string;
  recognized: boolean;
  savedId: number;
}

async function getPostingContext(url: string): Promise<PostingContext> {
  const response = await fetch(`/api/opportunities/posting-context?${new URLSearchParams({ url })}`);
  if (!response.ok) throw new Error("Could not check whether this posting is saved.");
  return response.json();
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
  const [postingContext, setPostingContext] = useState<PostingContext | null>(null);
  const [postingNotes, setPostingNotes] = useState("");
  const [savedHere, setSavedHere] = useState(false);
  const marketplace = postingContext?.marketplace ?? "";
  const [jobsLoaded, setJobsLoaded] = useState(false);
  const [workspace, setWorkspace] = useState<WorkspaceSnapshot | null>(null);
  const [continuation, setContinuation] = useState<ContinuationSnapshot | null>(null);
  const [contextLoaded, setContextLoaded] = useState(false);
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  const [postingTitle, setPostingTitle] = useState("");
  const [postingCompany, setPostingCompany] = useState("");
  const [titleEdited, setTitleEdited] = useState(false);
  const [companyEdited, setCompanyEdited] = useState(false);
  const [browserAttempt, setBrowserAttempt] = useState(0);
  const [browserError, setBrowserError] = useState("");
  const [discoveredIdentity, setDiscoveredIdentity] = useState<{ title: string; company: string } | null>(null);

  useEffect(() => {
    if (associatedID || !current || !postingContext || marketplace) return;
    let active = true;
    void yourmoveDesktop?.readPosting(false).then((posting) => {
      if (active && posting) setDiscoveredIdentity(posting);
    }).catch(() => {});
    return () => { active = false; };
  }, [current, associatedID, postingContext, marketplace]);
  const [activity, setActivity] = useState<"posting" | "preparation" | "employer" | "transfer">(() => {
    const initial = new URLSearchParams(window.location.search).get("view");
    return initial === "employer" || initial === "preparation" ? initial : "posting";
  });
  const [reviewOpened, setReviewOpened] = useState(false);
  const [browserReady, setBrowserReady] = useState(false);
  const [openingBrowser, setOpeningBrowser] = useState(false);
  const [draftDirty, setDraftDirty] = useState(false);
  const [capturing, setCapturing] = useState(false);

  const browserMode = activity === "transfer" ? "employer" : activity;
  useEffect(() => {
    if (!associatedID || !yourmoveDesktop) return;
    let live = true;
    setBrowserError("");
    setBrowserReady(false);
    if (browserMode !== "preparation") setOpeningBrowser(true);
    void yourmoveDesktop.setWorkspaceView(browserMode).then((ready) => {
      if (!live) return;
      setBrowserReady(ready && browserMode !== "preparation");
      if (browserMode === "posting") setReviewOpened(true);
      if (!ready && browserMode !== "preparation") setBrowserError("The employer page could not be opened.");
    }).catch(() => { if (live) { setBrowserReady(false); setBrowserError("The employer browser is unavailable."); } }).finally(() => { if (live) setOpeningBrowser(false); });
    return () => { live = false; };
  }, [associatedID, browserMode, browserAttempt]);
  useEffect(() => yourmoveDesktop?.onShowEmployer(() => setActivity("employer")), []);
  const matched = jobs.find((job) => job.id === (associatedID || postingContext?.savedId));

  useEffect(() => {
    let live = true;
    if (!current) {
      setError("The current page is not an HTTP or HTTPS address.");
      setJobsLoaded(true);
      return;
    }
    void Promise.all([fetchOpportunities(), getPostingContext(current)])
      .then(([result, context]) => {
        if (!live) return;
        setJobs(result.jobs);
        setPostingContext(context);
      })
      .catch((reason: unknown) => { if (live) setError(reason instanceof Error ? reason.message : "YourMove could not load opportunities."); })
      .finally(() => { if (live) setJobsLoaded(true); });
    return () => { live = false; };
  }, [current]);

  const notesDirty = Boolean(marketplace && !matched && (postingTitle || postingCompany || postingNotes));
  useEffect(() => {
    if (!marketplace || associatedID) return;
    yourmoveDesktop?.setDraftDirty(notesDirty);
    return () => yourmoveDesktop?.setDraftDirty(false);
  }, [marketplace, associatedID, notesDirty]);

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

  const roleTitle = titleEdited ? postingTitle : discoveredIdentity?.title || postingTitle;
  const employerName = companyEdited ? postingCompany : discoveredIdentity?.company || "";

  async function keepCurrent(): Promise<void> {
    if (!current) return;
    setBusy(true);
    setError("");
    try {
      const saved = await addOpportunity(current, roleTitle.trim(), false, employerName.trim(), postingNotes.trim());
      const updated = await fetchOpportunities();
      if (!updated.jobs.some((item) => item.id === saved.id)) {
        throw new Error("The page was saved, but YourMove could not reload its opportunity.");
      }
      if (marketplace) {
        setJobs(updated.jobs);
        setPostingContext((context) => context && { ...context, savedId: saved.id });
        setSavedHere(saved.added);
      } else {
        window.location.assign(`/jobs/${saved.id}`);
      }
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : "YourMove could not save this page.");
    } finally {
      setBusy(false);
    }
  }

  return (
    <main className={associatedID
      ? `browser-companion application-desk ${activity === "preparation" ? "dedicated-preparation" : "employer-companion"}`
      : "browser-companion"}>
      {!current || error && !jobsLoaded ? (
        <p className="companion-error" role="alert">{error || "YourMove could not identify this page."}</p>
      ) : !jobsLoaded ? (
        <p className="companion-loading" role="status">Checking your opportunities…</p>
      ) : matched ? (
        <>
          <section className="companion-opportunity" aria-labelledby="companion-title">
            <h1 id="companion-title">{matched.displayTitle || matched.title || matched.host}</h1>
            <p className="companion-section-label">{matched.companyOrHost || matched.host}{matched.stageLabel && <span className="companion-opportunity-context"> · {matched.stageLabel}</span>}</p>
          </section>

          {!associatedID ? (
            <>
              {marketplace && <p role="status">{savedHere ? "Saved for later. Keep browsing or open preparation." : "Already saved in YourMove."}</p>}
              <a className="companion-secondary" href={`/jobs/${matched.id}`}>Open saved opportunity</a>
              <OpportunityReview jobId={matched.id} workspace={null} savedOnly={Boolean(marketplace)} />
            </>
          ) : !contextLoaded ? (
            <p className="companion-loading" role="status">Loading saved application work…</p>
          ) : workspace && continuation ? (
            <>
              <nav className="desk-actions" aria-label="Opportunity workspace">
                <button type="button" aria-pressed={activity === "posting"} disabled={draftDirty || capturing}
                  onClick={() => setActivity("posting")}>Review posting</button>
                <button type="button" aria-pressed={activity === "preparation"} disabled={capturing}
                  onClick={() => setActivity("preparation")}>Preparation</button>
                <button type="button" aria-pressed={activity === "employer" || activity === "transfer"} disabled={draftDirty || capturing}
                  onClick={() => setActivity("employer")}>Employer application</button>
                {matched.submissionCount > 0 && <a className="desk-history" href={`/jobs/${matched.id}#history`}>Application history</a>}
              </nav>
              {openingBrowser && activity !== "preparation" && <p className="companion-loading" role="status">Opening employer page…</p>}
              {browserError && activity !== "preparation" && (
                <div className="companion-recovery">
                  <p role="alert">{browserError}</p>
                  <button className="button button-secondary" type="button" onClick={() => setBrowserAttempt((value) => value + 1)}>Retry employer page</button>
                  <a href={`/jobs/${matched.id}?posting`}>Open original posting</a>
                </div>
              )}
              <ApplicationDesk key={matched.id} workspace={workspace} continuation={continuation}
                onDraftChange={setDraftDirty} draftDirty={draftDirty} capturing={capturing} onCaptureChange={setCapturing}
                browserReady={browserReady && !openingBrowser} activity={activity} onPrepare={() => setActivity("preparation")} onReviewTransfer={() => setActivity("transfer")}
                onBackToEmployer={() => setActivity("employer")} onReviewPosting={() => setActivity("posting")} />
              {reviewOpened && <div hidden={activity !== "posting"}>
                <OpportunityReview jobId={matched.id} workspace={workspace} savedOnly={Boolean(marketplace)} />
              </div>}
              {activity === "posting" && !openingBrowser && <a className="desk-link" href={`/jobs/${matched.id}?posting`}>Original posting</a>}
            </>
          ) : (
            <p className="companion-error" role="alert">{error || "Could not load this opportunity."}</p>
          )}
        </>
      ) : associatedID || !postingContext ? (
        <p className="companion-error" role="alert">{error || "This saved opportunity is no longer available."}</p>
      ) : marketplace && !postingContext.recognized ? (
        <section className="companion-save">
          <h1>Browse {marketplace}</h1>
          <p>Open a specific job posting to save it to YourMove. You can also paste a direct job link into Fielddesk.</p>
        </section>
      ) : (
        <section className="companion-save" aria-labelledby="companion-save-title">
          <p className="companion-section-label">{new URL(current).hostname}</p>
          <h1 id="companion-save-title">{marketplace ? "Keep this posting" : "Review this posting"}</h1>
          {marketplace ? <p>Enter the title, employer and your notes. YourMove saves them locally for review and preparation.</p> : <>
            <a className="button button-secondary posting-save-link" href="#save-opportunity">Save opportunity</a>
            <OpportunityReview jobId={0} workspace={null} onReadTitle={(title) => { if (!titleEdited) setPostingTitle(title); }} />
          </>}
          <form id="save-opportunity" className="posting-retain" onSubmit={(event) => { event.preventDefault(); void keepCurrent(); }}>
            <h2>Save opportunity</h2>
            {(!roleTitle || !employerName) && <p className="small-muted">Add any missing details from the employer page.</p>}
            <label>Role title<input value={roleTitle} maxLength={200} placeholder="Title on the employer page"
              onChange={(event) => { setTitleEdited(true); setPostingTitle(event.target.value); }} /></label>
            <label>Employer<input value={employerName} maxLength={200} placeholder="Employer name"
              onChange={(event) => { setCompanyEdited(true); setPostingCompany(event.target.value); }} /></label>
            {marketplace && <label>Posting notes<textarea rows={5} value={postingNotes} maxLength={12000}
              placeholder="Requirements, location, or pay you want to remember"
              onChange={(event) => setPostingNotes(event.target.value)} /></label>}
            <button className="companion-primary" disabled={busy}>
              {busy ? "Saving…" : "Add to opportunities"}
            </button>
            {notesDirty && <button type="button" className="companion-secondary" disabled={busy}
              onClick={() => { setPostingTitle(""); setPostingCompany(""); setPostingNotes(""); }}>
              Discard posting notes
            </button>}
            {error && <p className="companion-error" role="alert">{error}</p>}
          </form>
        </section>
      )}
    </main>
  );
}

function ApplicationDesk({ workspace, continuation, onDraftChange, draftDirty, capturing, onCaptureChange, activity,
  browserReady, onReviewTransfer, onBackToEmployer, onPrepare, onReviewPosting }: {
  workspace: WorkspaceSnapshot;
  continuation: ContinuationSnapshot;
  onDraftChange: (dirty: boolean) => void;
  draftDirty: boolean;
  capturing: boolean;
  onCaptureChange: (capturing: boolean) => void;
  activity: "posting" | "preparation" | "employer" | "transfer";
  browserReady: boolean;
  onReviewTransfer: () => void;
  onPrepare: () => void;
  onReviewPosting: () => void;
  onBackToEmployer: () => void;
}) {
  const { id, url, provider } = workspace.job;
  const [discoveryStatus, setDiscoveryStatus] = useState("");
  const loadPublishedQuestions = useCallback(() => {
    setDiscoveryStatus("checking");
    void discoverQuestions(id).then(setDiscoveryStatus).catch(() => setDiscoveryStatus("failed"));
  }, [id]);

  useEffect(() => {
    if (activity === "preparation" && provider === "greenhouse" && workspace.answerEditingAllowed && discoveryStatus === "") {
      loadPublishedQuestions();
    }
  }, [activity, provider, workspace.answerEditingAllowed, discoveryStatus, loadPublishedQuestions]);
  const [workablePrompts, setWorkablePrompts] = useState<ObservedWritingPrompt[]>([]);
  const isWorkable = new URL(url).origin === "https://apply.workable.com";
  const [captureNotice, setCaptureNotice] = useState("");
  const [captureCanPrepare, setCaptureCanPrepare] = useState(false);
  const [captureError, setCaptureError] = useState("");
  const [materialRevision, setMaterialRevision] = useState(0);
  const [questions, setQuestions] = useState<QuestionsSnapshot | null>(null);
  const [capturedSnapshot, setCapturedSnapshot] = useState<QuestionsSnapshot | null>(null);
  const [questionsError, setQuestionsError] = useState("");
  const [activeQuestionId, setActiveQuestionId] = useState("");
  const [preparationRequest, setPreparationRequest] = useState<PreparationRequest | null>(null);
  const writingTasks = (questions?.questions ?? []).filter((question) => triageOf(question) === "answer");
  const activeQuestion = writingTasks.find((question) => questionId(question) === activeQuestionId)
    ?? writingTasks.find((question) => (!question.value || question.libraryAutoPrepared) && hasQuestionReferences(question))
    ?? writingTasks.find((question) => !question.value)
    ?? writingTasks[0];
  const questionProgress = questions?.progress;
  const selectedResume = workspace.resumeOptions.find((item) => item.selected);
  const [adoptedResumeName, setAdoptedResumeName] = useState("");

  useEffect(() => {
    let active = true;
    void fetchQuestions(id).then((snapshot) => {
      if (!active) return;
      setQuestions(snapshot);
      setQuestionsError("");
    }).catch((reason: unknown) => {
      if (active) setQuestionsError(reason instanceof Error ? reason.message : "Could not load saved questions.");
    });
    return () => { active = false; };
  }, [id, activity, materialRevision, discoveryStatus]);

  async function readWorkable(): Promise<void> {
    onCaptureChange(true);
    setCaptureError("");
    setCaptureNotice("");
    setCaptureCanPrepare(false);
    setWorkablePrompts([]);
    try {
      const prompts = await yourmoveDesktop?.readWorkablePrompts();
      if (!prompts) throw new Error("Open this opportunity’s Application tab on Workable, then try again.");
      setWorkablePrompts(prompts);
      if (prompts.length === 0) setCaptureNotice("No visible writing fields were found. You can add a question in Preparation.");
      else if (prompts.every((prompt) => savedManualPrompt(prompt.label))) setCaptureNotice("The visible writing fields are already in Preparation.");
    } catch (reason) {
      setCaptureError(reason instanceof Error ? reason.message : "Could not read the application.");
    } finally {
      onCaptureChange(false);
    }
  }

  function savedManualPrompt(label: string): WritingQuestion | undefined {
    return writingTasks.find((question) => question.isManual && workablePromptLabel(question.label) === workablePromptLabel(label));
  }

  const newWorkablePrompts = workablePrompts.filter((prompt) => !savedManualPrompt(prompt.label));

  function prepareQuestion(question: WritingQuestion): void {
    setActiveQuestionId(questionId(question));
    setPreparationRequest({ questionId: questionId(question), showReferences: hasQuestionReferences(question) });
    onPrepare();
  }

  async function keepWorkablePrompt(label: string): Promise<void> {
    if (savedManualPrompt(label)) return;
    onCaptureChange(true);
    setCaptureError("");
    setCaptureCanPrepare(false);
    try {
      const created = await createManualQuestion(id, label);
      setCaptureNotice("Question added to Preparation.");
      setActiveQuestionId(`live:${created.question.key}`);
      setWorkablePrompts((prompts) => prompts.filter((prompt) => workablePromptLabel(prompt.label) !== workablePromptLabel(label)));
      setMaterialRevision((revision) => revision + 1);
    } catch (reason) {
      setCaptureError(reason instanceof Error ? reason.message : "Could not save the prompt.");
    } finally {
      onCaptureChange(false);
    }
  }

  async function inspectEmployer(reviewTransfer = false): Promise<void> {
    if (reviewTransfer && (!continuation.editingAllowed || !continuation.ownsPosting)) {
      onReviewTransfer();
      return;
    }
    onCaptureChange(true);
    setCaptureError("");
    setCaptureNotice("");
    setCaptureCanPrepare(false);
    try {
      const latest = await fetchContinuation(id);
      if (!latest.browser.active) {
        const started = await browserAction(id, "start");
        if (!started.ok) throw new Error(started.message || "Open the saved application page first.");
      }
      const result = await browserAction(id, "observe");
      if (!result.ok) throw new Error(result.message || "YourMove could not inspect the application page.");
      if (reviewTransfer) {
        setMaterialRevision((revision) => revision + 1);
        onReviewTransfer();
        return;
      }
      if (result.capture?.outcome === "no_fields") {
        const emptyMessage = result.capture.onSavedPosting
          ? "No application fields are visible on the saved posting. Use the employer's visible Apply control to open the form, then capture again."
          : "No application fields are visible on this page yet. It may still be loading or may not expose supported controls. Wait and capture again, or continue with manual preparation.";
        const retained = questions?.inspection.liveId ? " Previously captured fields are still available in Preparation." : "";
        setCaptureNotice(emptyMessage + retained);
        setCaptureCanPrepare(true);
        return;
      }
      if (result.capture?.outcome !== "captured") {
        throw new Error("YourMove did not receive a capture result. The employer page may still be loading; try again after it settles.");
      }
      const latestQuestions = await fetchQuestions(id).catch(() => null);
      if (!latestQuestions) {
        setCaptureNotice(`${result.capture.fieldCount} application fields were observed. Open Preparation to refresh the question list.`);
        setCaptureCanPrepare(true);
        return;
      }
      const alreadyCaptured = questions?.inspection.liveId === result.capture.inspectionId;
      setQuestions(latestQuestions);
      setCapturedSnapshot(latestQuestions);
      setQuestionsError("");
      const sameCapture = latestQuestions.inspection.liveId === result.capture.inspectionId;
      const capturedQuestions = sameCapture
        ? latestQuestions.live.filter((question) => triageOf(question) === "answer").length
        : 0;
      const savedCapturedQuestions = sameCapture
        ? latestQuestions.live.filter((question) => triageOf(question) === "answer" && Boolean(question.value) && !question.libraryAutoPrepared).length
        : 0;
      const openCapturedQuestions = sameCapture ? capturedQuestions - savedCapturedQuestions : 0;
      const manualQuestions = sameCapture
        ? latestQuestions.live.filter((question) => triageOf(question) === "employer" || triageOf(question) === "review").length
        : 0;
      const status = sameCapture
        ? capturedQuestions > 0
          ? ` ${capturedQuestions} can be prepared in YourMove (${savedCapturedQuestions} saved, ${openCapturedQuestions} need an answer); ${manualQuestions} need review or manual completion on the employer site.`
          : " No supported writing questions were identified yet. You can add the exact question manually in Preparation."
        : " The captured fields were saved; refresh Preparation to review the current question list.";
      const captureSummary = alreadyCaptured ? " These fields were already captured." : "";
      setCaptureNotice(`${result.capture.fieldCount} application fields observed.${captureSummary}${status}`);
      setCaptureCanPrepare(true);
    } catch (reason) {
      // Transfer review can still show saved materials on an unobservable page,
      // but surface the failed observation there instead of swallowing it.
      // Go-side destination/revision checks still gate any Fill.
      setCaptureError(reason instanceof Error ? reason.message : "YourMove could not capture application questions.");
      if (reviewTransfer) onReviewTransfer();
    } finally {
      onCaptureChange(false);
    }
  }

  const saved = questionProgress?.saved ?? 0;
  const open = questionProgress?.open ?? 0;
  const manual = questionProgress?.manual ?? 0;
  return (
    <>
      <div hidden={activity !== "preparation"}>
        <div className="preparation-materials">
          <div className="preparation-status">
            <strong>{questionsError || (questionProgress ? saved || open ? `${saved} local drafts, ${open} without a saved draft` : questions?.available ? "No writing questions to prepare" : "No questions captured yet" : "Checking questions…")}</strong>
            {manual > 0 && <span>{manual} to check on the employer site</span>}
            {draftDirty && <span className="preparation-draft-status">Unsaved answer edits</span>}
            {saved + open > 0 && !draftDirty && <button type="button" className="text-link" onClick={onBackToEmployer}>Open employer application</button>}
          </div>
          <a className="preparation-document-link" href={`/jobs/${id}?materials#documents`}>
            <strong>Manage documents</strong>
            <span>{adoptedResumeName || selectedResume?.name || "No résumé selected"}{continuation.letter?.hasBody && " · Cover letter saved"}</span>
          </a>
        </div>
        {questionProgress && saved === 0 && open === 0 && manual === 0 && !questions?.available && (
          <section className="preparation-start" aria-label="Start preparation">
            <div>
              <h2>Start with the opportunity</h2>
              <p>Review the role, then open the application to find its questions.</p>
              <button type="button" className="button button-secondary" onClick={onReviewPosting}>Review posting</button>
              <button type="button" className="button button-primary" onClick={onBackToEmployer}>Open employer application</button>
            </div>
            <div>
              <h3>Bring your experience</h3>
              <p>Look through your career evidence and previous writing as you prepare.</p>
              <a href="/career-evidence">Career Evidence</a>
              <a href="/answer-library">Previous writing</a>
            </div>
          </section>
        )}
        {activity === "preparation" && <PreparationAlignment key={id} id={id} onAdopt={(name) => { setAdoptedResumeName(name); setMaterialRevision((revision) => revision + 1); }} />}
        <WritingSection jobId={id} destination={url} active={activity === "preparation"}
          readOnly={!workspace.answerEditingAllowed}
          capturedSnapshot={capturedSnapshot} discoveryStatus={discoveryStatus} onRetryDiscovery={loadPublishedQuestions}
          onMaterialSaved={() => setMaterialRevision((revision) => revision + 1)}
          onDraftChange={onDraftChange} preparationRequest={preparationRequest} embeddedDesk />
      </div>
      {activity === "posting" && continuation.editingAllowed && (
        <section className="posting-capture" aria-label="Capture application questions">
          <h2>Application questions</h2>
          {continuation.ownsPosting ? <>
            <p>Use the employer&apos;s Apply button to open the form. Then capture the questions visible on that page.</p>
            <button type="button" className="button button-primary" disabled={capturing || !browserReady} onClick={() => void inspectEmployer()}>
              {capturing ? "Reading application…" : "Capture Questions"}
            </button>
          </> : <p>You can add questions manually in Preparation.{isWorkable && " You can also look for writing fields in Employer application."}</p>}
          {captureNotice && <p className="companion-status" role="status">{captureNotice}</p>}
          {captureError && <p className="companion-error" role="alert">{captureError}</p>}
          {(captureCanPrepare || captureError || !continuation.ownsPosting) &&
            <button type="button" className="button button-secondary" onClick={onPrepare}>Prepare Answers</button>}
        </section>
      )}
      {activity === "employer" && (
        <section className="execution-summary" aria-label="Employer application">
          <h2>Application readiness</h2>
          {questionsError && <p className="companion-error" role="alert">{questionsError}</p>}
          {!questions && !questionsError && <p role="status" className="small-muted">Loading application questions…</p>}
          {questionProgress && saved + open + manual > 0 && (
            <p>{saved} saved here · {open} still need an answer{manual > 0 && ` · ${manual} to check on the employer site`}</p>
          )}
          {activeQuestion && (
            <CompanionQuestion questions={writingTasks} active={activeQuestion} onSelect={setActiveQuestionId}
              onPrepare={() => prepareQuestion(activeQuestion)} />
          )}
          {continuation.editingAllowed && continuation.ownsPosting ? (
            <button type="button" className="button button-secondary" disabled={capturing || !browserReady} onClick={() => void inspectEmployer()}>
              {capturing ? "Reading application…" : "Capture questions"}
            </button>
          ) : isWorkable && continuation.editingAllowed && yourmoveDesktop ? (
            <div className="companion-workable">
              <button type="button" className="button button-secondary" disabled={capturing || !browserReady} onClick={() => void readWorkable()}>
                {capturing ? "Reading application…" : "Find writing fields"}
              </button>
              <p className="small-muted">Reads writing fields visible on the Workable Application tab.</p>
              {newWorkablePrompts.length > 0 && (
                <ul className="workable-writing-prompts">
                  {newWorkablePrompts.map((prompt) => (
                    <li key={prompt.label}>
                      <strong>{prompt.label.replace(/^\*\s*/, "")}</strong>
                      <p className="small-muted">{prompt.required ? "Required" : "Not marked required"}{prompt.maxLength ? ` · ${prompt.maxLength} character limit` : ""}</p>
                      <button type="button" className="text-link" disabled={capturing}
                        onClick={() => void keepWorkablePrompt(prompt.label)}>Add to Preparation</button>
                    </li>
                  ))}
                </ul>
              )}
            </div>
          ) : <p className="small-muted">Automatic Capture and Fill are unavailable for this posting. You can add questions and prepare answers in YourMove.</p>}
          {captureNotice && <p className="companion-status" role="status">{captureNotice}</p>}
          {captureCanPrepare && (
            <button type="button" className="button button-secondary capture-prepare-action" onClick={onPrepare}>
              Open Preparation
            </button>
          )}
          {captureError && <p className="companion-error" role="alert">{captureError}</p>}
          <div className="execution-actions">
            {!continuation.ownsPosting && !activeQuestion && (
              <button type="button" className="button button-secondary" onClick={onPrepare}>Add questions in Preparation</button>
            )}
            <button type="button" className="button button-primary"
              disabled={capturing || !browserReady} onClick={() => void inspectEmployer(true)}>
              {continuation.ownsPosting && continuation.editingAllowed ? "Review saved materials for Fill" : "Review materials"}
            </button>
            <a className="desk-link" href={`/jobs/${id}?posting`}>Original posting</a>
          </div>
          <div className="companion-documents">
            {selectedResume && workspace.resumeValid ? (
              <a href={`/resumes/${selectedResume.id}/download`} download>Download selected résumé <span>{selectedResume.name}</span></a>
            ) : <a href={`/jobs/${id}?materials#documents`}>{selectedResume ? "Review unavailable résumé" : "Choose a résumé"}</a>}
          </div>
        </section>
      )}
      {activity === "transfer" && (
        <>
          <button type="button" className="execution-back" onClick={onBackToEmployer}>← Application readiness</button>
          {captureError && <p className="companion-error" role="alert">Could not inspect the application page: {captureError}</p>}
          {browserReady && <ContinuationSection jobId={id} materialRevision={materialRevision} active />}
        </>
      )}
    </>
  );
}
