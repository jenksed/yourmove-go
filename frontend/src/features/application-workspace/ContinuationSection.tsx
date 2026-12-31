// YM-004C employer continuation inside the React Application Workspace.
// Reviews the exact Go-derived transfer scope, authorizes only selected
// material through the existing guarded commands, and renders truthful
// browser outcomes. Submitting the application stays a manual,
// personally completed act recorded separately.

import { useCallback, useEffect, useRef, useState } from "react";
import { isPostingClosedBlock, openPosting } from "../opportunities/api";
import {
  authorizeContinue,
  browserAction,
  checkAvailability,
  fetchContinuation,
  type BrowserAction,
  type ContinuationSnapshot,
} from "./continuationApi";
import { coverLetterStatusText } from "./coverLetterStatus";

function ManagedBrowserSetup({ jobId }: { jobId: number }) {
  const [state, setState] = useState<{phase:string;message:string;progress:number;total:number;embedded?:boolean}>({phase:"checking",message:"Checking browser…",progress:0,total:0});
  const [busy,setBusy]=useState(false);
  const refresh=useCallback(async()=>{try{const r=await fetch("/api/browser/runtime",{cache:"no-store"});if(!r.ok)throw new Error("Could not check browser availability.");setState(await r.json());}catch(e){setState({phase:"failed",message:e instanceof Error?e.message:"Could not check browser availability.",progress:0,total:0});}},[]);
  useEffect(()=>{void refresh();const timer=window.setInterval(()=>void refresh(),1000);return()=>window.clearInterval(timer);},[refresh]);
  const install=async()=>{setBusy(true);try{const r=await fetch("/api/browser/runtime/install",{method:"POST"});if(!r.ok){const x=await r.json().catch(()=>({}));throw new Error(x.error||"Could not start browser installation.");}await refresh();}catch(e){setState({phase:"failed",message:e instanceof Error?e.message:"Installation failed.",progress:0,total:0});}finally{setBusy(false);}};
  const open=async()=>{setBusy(true);try{const r=await fetch(`/jobs/${jobId}/browser/start`,{method:"POST",headers:{Accept:"application/json"}});if(!r.ok){const x=await r.json().catch(()=>({}));throw new Error(x.error||"Could not open the application browser.");}setState({...state,phase:"ready",message:"Application opened in YourMove browser."});}catch(e){setState({...state,phase:"failed",message:e instanceof Error?e.message:"Could not open application."});}finally{setBusy(false);}};
  const pct=state.total>0?Math.min(100,Math.round(state.progress/state.total*100)):0;
  if (state.embedded) return null;
  return <section className="panel apply-browser-setup" aria-label="YourMove application browser"><div className="section-heading"><div><h2>YourMove browser</h2><p className="small-muted">Open the employer application in a separate window. Transfers remain a separate choice.</p></div></div><p role="status">{state.message}</p>{state.phase==="downloading"&&<progress max={100} value={pct} aria-label="Browser download progress"/>}{state.phase==="ready"?<button className="button button-primary" type="button" disabled={busy} onClick={()=>void open()}>{busy?"Opening…":"Open employer application"}</button>:<button className="button button-primary" type="button" disabled={busy||state.phase==="downloading"||state.phase==="installing"} onClick={()=>void install()}>{state.phase==="failed"?"Retry browser setup":"Install YourMove browser"}</button>}</section>;
}

function letterEditedSuffix(editedAt: string): string {
  if (editedAt === "") return "";
  const parsed = new Date(editedAt);
  if (Number.isNaN(parsed.getTime())) return "";
  return ` · edited ${parsed.toLocaleDateString(undefined, { month: "short", day: "numeric", year: "numeric" })}`;
}

function outcomeText(status: string): string {
  switch (status) {
    case "filled":
      return "Filled and verified in the browser";
    case "correct":
      return "Already present; left unchanged";
    case "uncertain":
      return "Uncertain; inspect this field in the employer browser before continuing";
    case "complete":
      return "Complete";
    case "waiting":
      return "Waiting for the current form";
    case "checking":
      return "Checking the current form";
    case "attention":
      return "Requires manual work";
    case "review":
      return "Review in the employer browser";
    case "selected":
      return "Selected and verified in the browser";
    case "present":
      return "Already present; left unchanged";
    default:
      return status === "" ? "Not started" : status;
  }
}

export function ContinuationSection({ jobId, materialRevision, active }: { jobId: number; materialRevision: number; active: boolean }): React.JSX.Element {
  const [snapshot, setSnapshot] = useState<ContinuationSnapshot | null>(null);
  const [loading, setLoading] = useState<boolean>(true);
  const [refreshing, setRefreshing] = useState<boolean>(false);
  const [loadError, setLoadError] = useState<string>("");
  const [confirmRestart, setConfirmRestart] = useState<boolean>(false);
  const [confirmStop, setConfirmStop] = useState<boolean>(false);
  const [busy, setBusy] = useState<boolean>(false);
  const [actionError, setActionError] = useState<string>("");
  const [actionNotice, setActionNotice] = useState<string>("");
  // KAN-16 single-click availability: "view" or "fill" while Go verifies the
  // posting, then automatic continuation. A confirmed closure persists here
  // for the session; the server-derived snapshot notice persists across
  // reloads and restarts.
  const [checking, setChecking] = useState<"view" | "fill" | null>(null);
  const [closureNotice, setClosureNotice] = useState<string>("");
  const [availabilityWarning, setAvailabilityWarning] = useState<string>("");
  const [manualFallbackUrl, setManualFallbackUrl] = useState<string>("");
  const pollRef = useRef<number | null>(null);
  const requestRef = useRef<number>(0);

  const reload = useCallback(async () => {
    const request = ++requestRef.current;
    setRefreshing(true);
    try {
      const next = await fetchContinuation(jobId);
      if (request !== requestRef.current) return;
      setSnapshot(next);
      setLoadError("");
    } catch (error) {
      if (request !== requestRef.current) return;
      setLoadError(error instanceof Error ? error.message : "Unable to load employer continuation");
    } finally {
      if (request === requestRef.current) { setLoading(false); setRefreshing(false); }
    }
  }, [jobId]);

  useEffect(() => {
    setSnapshot(null);
    setLoading(true);
    setLoadError("");
    setActionError("");
    setActionNotice("");
    setClosureNotice("");
    setAvailabilityWarning("");
    setManualFallbackUrl("");
    setChecking(null);
    setConfirmStop(false);
  }, [jobId]);

  useEffect(() => {
    void reload();
  }, [reload, materialRevision]);

  useEffect(() => {
    if (active) void reload();
  }, [active, reload]);

  const needsPoll = snapshot !== null && (
    snapshot.browser.active ||
    snapshot.browser.phase === "opening" ||
    ["waiting", "checking"].includes(snapshot.browser.answer_status) ||
    ["waiting", "checking"].includes(snapshot.browser.letter_status) ||
    snapshot.browser.contact_status === "waiting" ||
    snapshot.browser.contact_status === "checking"
  );

  useEffect(() => {
    if (!needsPoll) {
      if (pollRef.current !== null) {
        window.clearInterval(pollRef.current);
        pollRef.current = null;
      }
      return;
    }
    if (pollRef.current !== null) return;
    pollRef.current = window.setInterval(() => {
      void reload();
    }, 4000);
    return () => {
      if (pollRef.current !== null) {
        window.clearInterval(pollRef.current);
        pollRef.current = null;
      }
    };
  }, [needsPoll, reload]);

  const runBrowser = useCallback(
    async (action: BrowserAction) => {
      // The macOS Wails host does not present window.confirm(), so closing
      // the managed browser uses this inline confirmation instead.
      // Canceling leaves the session open; confirming closes it.
      if (action === "stop" && !confirmStop) {
        setActionError("");
        setConfirmStop(true);
        return;
      }
      setConfirmStop(false);
      setActionError("");
      setActionNotice("");
      setBusy(true);
      try {
        const result = await browserAction(jobId, action, action === "restart" ? confirmRestart : false);
        if (!result.ok) {
          setActionError(result.message ?? "The browser operation could not complete.");
        }
        await reload();
      } catch (error) {
        setActionError(error instanceof Error ? error.message : "The browser operation could not complete.");
      } finally {
        setBusy(false);
      }
    },
    [jobId, confirmRestart, confirmStop, reload],
  );

  const runAuthorize = useCallback(async () => {
    if (!snapshot) return;
    setActionError("");
    setActionNotice("");
    setBusy(true);
    try {
      const contactsOnly = snapshot.browser.active && ["selected", "present"].includes(snapshot.browser.resume_status) && snapshot.browser.contact_status === "" && !!snapshot.resume?.valid;
      const result = await authorizeContinue(jobId, {
        destination: snapshot.destination,
        include_resume: snapshot.preparation.includeResume,
        resume_id: snapshot.resume ? String(snapshot.resume.id) : "",
        resume_hash: snapshot.resume ? snapshot.resume.sha256 : "",
        transfer_contacts: snapshot.preparation.includeResume || contactsOnly,
        profile_revision: String(snapshot.profile.revision),
        include_letter: snapshot.preparation.includeLetter,
        draft_id: snapshot.letter ? String(snapshot.letter.id) : "",
        body_hash: snapshot.letter ? snapshot.letter.contentHash : "",
        mode: "auto",
        include_answers: snapshot.preparation.includeAnswers,
        review_hash: snapshot.preparation.answerReviewHash,
      });
      const failed = result.items.filter((item) => !item.ok);
      if (failed.length === 0) {
        // No success notice: the Fill button and the observed outcomes below
        // already narrate the transfer. A stale notice would linger past review.
        setActionNotice("");
      } else {
        setActionError(failed.map((item) => `${item.item}: ${item.detail}`).join(" "));
      }
      await reload();
    } catch (error) {
      setActionError("Could not confirm the result. Some information may have been filled. Check the application.");
    } finally {
      setBusy(false);
    }
  }, [snapshot, jobId, reload]);

  // Single-click View: show "Checking posting…" in this workspace, then
  // continue automatically. A confirmed closure surfaces the persistent
  // inline notice (same workspace, no redirect, no browser handoff).
  // Inconclusive outcomes proceed with a truthful warning and never close.
  const runViewWithCheck = useCallback(async () => {
    if (!snapshot) return;
    // Returning to an already-open session sends nothing; it stays instant
    // and check-free. Only a fresh launch verifies availability first.
    if (snapshot.browser.active) {
      await runBrowser("focus");
      return;
    }
    setActionError("");
    setAvailabilityWarning("");
    setChecking("view");
    try {
      const availability = await checkAvailability(jobId);
      if (availability.state === "closed") {
        setClosureNotice(availability.notice !== "" ? availability.notice : availability.detail);
        await reload();
        return;
      }
      if (availability.state === "unknown" && availability.detail !== "") {
        setAvailabilityWarning(availability.detail);
      }
      await runBrowser(snapshot.browser.active ? "focus" : "start");
    } catch (error) {
      setActionError(error instanceof Error ? error.message : "Could not check the posting.");
    } finally {
      setChecking(null);
    }
  }, [snapshot, jobId, reload, runBrowser]);

  // Manual View Application: the same Go availability preflight guards the
  // external open. Checking appears inline immediately; a confirmed closure
  // persists the agreed notice with History/Focus actions and never launches
  // externally. Unknown keeps the applicant's manual path with a truthful
  // warning. Viewing never sends saved material and mints no Fill authority.
  // The browser tab is pre-opened synchronously in the click gesture so the
  // later async gate does not trigger popup blockers; it is closed on every
  // closure/failure path and navigated noopener-safe on success. A blocked
  // popup surfaces a truthful inline fallback link (second user click) and
  // never leaks a blank window.
  const runManualOpenWithCheck = useCallback(async () => {
    if (!snapshot) return;
    setActionError("");
    setAvailabilityWarning("");
    setManualFallbackUrl("");
    setChecking("view");
    // Desktop uses the Go system-browser open and never needs a tab.
    const needsTab = !snapshot.desktop && typeof window !== "undefined";
    let pending: Window | null = null;
    if (needsTab) {
      try {
        pending = window.open("about:blank", "_blank");
      } catch {
        pending = null;
      }
      if (pending) {
        try {
          pending.opener = null;
        } catch {
          // about:blank is same-origin; ignore hardening failures.
        }
      }
    }
    const closePending = () => {
      try {
        if (pending && !pending.closed) pending.close();
      } catch {
        // Ignore close failures; the tab is already gone or inaccessible.
      }
      pending = null;
    };
    try {
      const availability = await checkAvailability(jobId);
      if (availability.state === "closed") {
        closePending();
        setClosureNotice(availability.notice !== "" ? availability.notice : availability.detail);
        await reload();
        return;
      }
      if (availability.state === "unknown" && availability.detail !== "") {
        setAvailabilityWarning(availability.detail);
      }
      if (snapshot.desktop) {
        closePending();
        try {
          await openPosting(jobId);
        } catch (error) {
          const message = error instanceof Error ? error.message : "Could not open the application.";
          // The Go gate can retire the posting between the preflight and
          // the open (second check). Surface that as the persistent closure
          // with a refreshed snapshot, never as a generic error or a launch.
          if (isPostingClosedBlock(message)) {
            setClosureNotice(message);
          } else {
            setActionError(message);
          }
          await reload();
        }
      } else if (typeof window !== "undefined") {
        if (pending && !pending.closed) {
          pending.location.href = snapshot.destination;
          // Ownership transferred to the navigated tab; the finally block
          // must not close it.
          pending = null;
        } else {
          pending = null;
          setManualFallbackUrl(snapshot.destination);
          setAvailabilityWarning((previous) =>
            previous !== ""
              ? previous
              : "Your browser blocked the new tab. Use the manual link below to open the posting.",
          );
        }
      }
    } catch (error) {
      closePending();
      setActionError(error instanceof Error ? error.message : "Could not check the posting.");
    } finally {
      // Any retained blank handle is a leak: close it. Navigated tabs were
      // nulled above so they stay open.
      try {
        if (pending && !pending.closed) pending.close();
      } catch {
        // Ignore close failures here as well.
      }
      setChecking(null);
    }
  }, [snapshot, jobId, reload]);

  // Single-click Fill: same preflight, then the ordinary authorized Fill.
  // A confirmed closure blocks every transfer; unknown stays non-blocking.
  const runFillWithCheck = useCallback(async () => {
    if (!snapshot) return;
    setActionError("");
    setAvailabilityWarning("");
    setChecking("fill");
    try {
      const availability = await checkAvailability(jobId);
      if (availability.state === "closed") {
        setClosureNotice(availability.notice !== "" ? availability.notice : availability.detail);
        await reload();
        return;
      }
      if (availability.state === "unknown" && availability.detail !== "") {
        setAvailabilityWarning("Posting availability is unconfirmed. Check the employer page before submitting.");
      }
      await runAuthorize();
    } catch (error) {
      setActionError(error instanceof Error ? error.message : "Could not check the posting.");
    } finally {
      setChecking(null);
    }
  }, [snapshot, jobId, reload, runAuthorize]);

  if (loading) return <p role="status">Loading employer continuation…</p>;
  if (loadError !== "" && !snapshot) {
    return (
      <section className="panel" aria-label="Continuation loading error">
        <p>{loadError}</p>
        <button className="button button-secondary" type="button" onClick={() => void reload()}>
          Retry
        </button>
      </section>
    );
  }
  if (!snapshot) return <></>;

  const prep = snapshot.preparation;
  const browser = snapshot.browser;
  const contactsOnly = browser.active && ["selected", "present"].includes(browser.resume_status) && browser.contact_status === "" && !!snapshot.resume?.valid;
  const activeTransfer = browser.resume_status !== "" || browser.contact_status !== "" || browser.letter_status !== "" || browser.answer_status !== "";
  const filling = busy || browser.phase === "opening" || ["waiting", "checking"].includes(browser.answer_status) || ["waiting", "checking"].includes(browser.letter_status);
  // Eligible transfer is the exact Go-derived scope: the same preparation
  // flags that enable Fill. Unsupported sites never report includes (Go
  // summarizePreparation returns early with OpenExternally), and handled
  // materials report includes false, so neither may claim "Ready to fill".
  const hasEligibleTransfer = prep.includeResume || contactsOnly || prep.includeLetter || prep.includeAnswers;
  const heading = filling
    ? "Filling…"
    : browser.active
      ? "Review in the employer browser"
      : browser.phase === "interrupted"
        ? "Connection lost"
        : activeTransfer
          ? "Browser closed"
          : !snapshot.editingAllowed
              ? (snapshot.closed && !snapshot.applied ? "Posting closed" : "Application recorded as complete")
              : !snapshot.ownsPosting
                ? "Apply on the employer website"
                : !hasEligibleTransfer
                  ? "Nothing pending transfer"
                  : "Ready to fill";
  // Completed takes precedence over unsupported (mirrors Go
  // summarizePreparation: closed/applied returns before the unsupported
  // branch), so a recorded-complete job never directs to View Application.
  const explanation = !browser.active && !activeTransfer && !snapshot.editingAllowed
    ? (snapshot.closed && !snapshot.applied ? "This posting is closed. Your saved work remains available." : "This application is recorded as complete. Transfer is closed; history remains below.")
    : !browser.active && !activeTransfer && !snapshot.ownsPosting
      ? "Automatic filling is unavailable on this site. Use View Application to apply manually; your saved materials are listed below."
      : !browser.active && !activeTransfer && !hasEligibleTransfer
        ? "All saved material is already handled or none is pending. Nothing will be sent automatically; review the outcomes below and submit yourself."
        : !browser.active && !activeTransfer
          ? "Review the included material below, then use Fill Application. Review and submit yourself."
          : "";
  // editingAllowed mirrors the backend per-item transfer guards (applied /
  // closed / submission recorded reject with 409), including the early-answer
  // path that can set includeAnswers after the completed early return in
  // summarizePreparation. Active-browser contacts-only transfers remain
  // available because they occur only when editingAllowed is true.
  const canFill = !busy && !refreshing && loadError === "" && snapshot.ownsPosting && snapshot.editingAllowed && hasEligibleTransfer;
  const stale = loadError !== "";
  // A confirmed closure persists: the session notice first, then the
  // server-derived notice that survives reloads and restarts. This panel
  // never auto-navigates and never disappears on its own.
  const persistentClosure = closureNotice !== "" ? closureNotice : (snapshot.closureNotice ?? "");
  const checkingView = checking === "view";
  const checkingFill = checking === "fill";

  return (
    <>
    <ManagedBrowserSetup jobId={jobId}/>
    <section className="panel" aria-labelledby="continuation-title" id="employer">
      <div className="section-heading">
        <div>
          <h2 id="continuation-title">{heading}</h2>
          <p className="workspace-url">{snapshot.destination}</p>
          {explanation !== "" && <p className="small-muted">{explanation}</p>}
        </div>
      </div>

      {snapshot.otherBrowser && (
        <p className="writing-notice" role="note">
          Another application browser is open for {snapshot.otherBrowser.title}. Return to that application to
          preserve its browser work, or close its employer browser window before opening this job.
        </p>
      )}
      {browser.phase === "interrupted" && (
        <p className="writing-notice" role="alert">
          Connection lost. Some information may already be filled. Check the application before trying again.
        </p>
      )}
      {snapshot.savedBrowser && !browser.active && browser.phase !== "interrupted" && (
        <p className="small-muted" role="note">
          Browser closed. Your saved materials are unchanged.
        </p>
      )}
      {browser.phase === "attention" && browser.message !== "" && (
        <p className="writing-notice" role="alert">
          {browser.message}
        </p>
      )}
      {stale && (
        <p className="writing-notice" role="alert">
          Could not refresh saved materials. Refresh before filling.
          <button className="button button-secondary" type="button" onClick={() => void reload()}>
            Refresh
          </button>
        </p>
      )}
      {checking !== null && (
        <p role="status">
          Checking posting availability before {checkingFill ? "Fill" : "opening the application"}…
        </p>
      )}
      {persistentClosure !== "" && (
        <div className="writing-notice" role="alert" aria-label="Posting closed">
          <p>{persistentClosure}</p>
          <div className="form-actions">
            <a className="button button-secondary" href="/jobs#history-closed">
              View in History → Closed
            </a>
            <a className="button button-secondary" href="/jobs#focus">
              Return to Focus
            </a>
          </div>
        </div>
      )}
      {availabilityWarning !== "" && persistentClosure === "" && checking === null && (
        <p className="writing-notice" role="status">
          {availabilityWarning}
        </p>
      )}
      {manualFallbackUrl !== "" && persistentClosure === "" && (
        <p className="writing-notice" role="status">
          Your browser blocked the new tab.{" "}
          <a href={manualFallbackUrl} target="_blank" rel="noopener noreferrer">
            Open the posting manually
          </a>{" "}
          — viewing sends no saved material.
        </p>
      )}

      <div className="workspace-source-actions">
        {!snapshot.editingAllowed && !browser.active ? (
          <small>{snapshot.closed && !snapshot.applied ? "This posting is closed." : "This application is recorded as complete."}</small>
        ) : !snapshot.ownsPosting ? (
          <button className="button button-secondary" type="button" disabled={busy || checking !== null} onClick={() => void runManualOpenWithCheck()}>
            {checkingView ? "Checking posting…" : "View Application"}
          </button>
        ) : (
          <>
            <button className="button button-secondary" type="button" disabled={busy || checking !== null} onClick={() => void runViewWithCheck()}>
              {checkingView ? "Checking posting…" : busy ? "Opening…" : browser.active ? "Return to Application" : "View Application"}
            </button>
            {browser.active && !confirmStop && (
              <button className="button button-secondary" type="button" disabled={busy} onClick={() => void runBrowser("stop")}>Close browser</button>
            )}
            {browser.active && confirmStop && (
              <div role="alert" aria-label="Confirm closing the employer browser">
                <p className="writing-notice">
                  Closing the employer browser may lose unsaved form work. Close it?
                </p>
                <div className="form-actions">
                  <button className="button button-secondary" type="button" disabled={busy} onClick={() => void runBrowser("stop")}>Close browser</button>
                  <button className="button button-secondary" type="button" onClick={() => setConfirmStop(false)}>Keep open</button>
                </div>
              </div>
            )}
          </>
        )}
        <small>Viewing sends no saved material.</small>
      </div>
      <details className="workspace-source-actions">
        <summary>Browser troubleshooting</summary>
        <a href={`/jobs/${jobId}/inspection`}>Browser details</a>
        {browser.active && <>
          <button className="button button-secondary" type="button" disabled={busy} onClick={() => void runBrowser("observe")}>Recheck form</button>
          <p className="small-muted">Reopening starts a fresh browser and may lose browser-only work. Previous uploads are not replayed.</p>
          <label className="confirm-row">
            <input type="checkbox" checked={confirmRestart} onChange={(event) => setConfirmRestart(event.target.checked)} />
            <span>I understand reopening may lose browser-only work.</span>
          </label>
          <button className="button button-secondary" type="button" disabled={busy || !confirmRestart} onClick={() => void runBrowser("restart")}>Reopen application</button>
        </>}
        {browser.resume_retryable && <button className="button button-secondary" type="button" disabled={busy} onClick={() => void runBrowser("retry-resume")}>Retry resume check</button>}
      </details>

      <div className="continuation-scope" aria-label="Transfer scope">
        <h3>Included saved materials</h3>
        {snapshot.resume ? (
          <div className="continuation-item">
            <p><strong>Résumé:</strong> {snapshot.resume.name} · Version {snapshot.resume.version}
              {snapshot.resume.valid ? "" : " · unavailable"}
            </p>
            {!prep.includeResume && !snapshot.handoff.allowed && <small>{snapshot.handoff.reason}</small>}
            {!prep.includeResume && snapshot.handoff.allowed && ["selected", "present", "complete"].includes(browser.resume_status) && (
              <small>Already handled in this session.</small>
            )}
            {(prep.includeResume || contactsOnly) && (
              <p className="small-muted">
                Contact details: {snapshot.profile.fullName} · {snapshot.profile.email}
                {snapshot.profile.phone !== "" ? ` · ${snapshot.profile.phone}` : ""}
              </p>
            )}
          </div>
        ) : (
          <p className="small-muted">No résumé selected. {snapshot.handoff.reason}</p>
        )}

        {snapshot.letter ? (
          <div className="continuation-item">
            <p><strong>Cover letter:</strong> Selected saved letter{letterEditedSuffix(snapshot.letter.editedAt)}</p>
            {!prep.includeLetter && (
              <small>{coverLetterStatusText(browser.letter_status, snapshot.ownsPosting)}</small>
            )}
          </div>
        ) : (
          <p className="small-muted">Cover letter not included — none selected.</p>
        )}

        {Array.isArray(snapshot.pendingAnswers) && snapshot.pendingAnswers.length > 0 ? (
          <div className="continuation-item">
            <p><strong>{snapshot.pendingAnswers.length} {snapshot.pendingAnswers.length === 1 ? "item" : "items"} ready to fill</strong></p>
            <dl className="contact-facts pending-answer-scope">
              {(Array.isArray(snapshot.pendingAnswers) ? snapshot.pendingAnswers : []).map((answer) => (
                <div key={answer.key}>
                  <dt>{answer.label}</dt>
                  <dd>
                    {answer.value}
                    {answer.source !== "Saved for this application" && (
                      <> — {answer.source === "Approved candidate information" ? "Candidate Profile" : answer.source}</>
                    )}
                  </dd>
                </div>
              ))}
            </dl>
            {!prep.includeAnswers && <small>Answers already handled in this session.</small>}
          </div>
        ) : (
          <p className="small-muted">No items pending transfer.</p>
        )}
        {snapshot.editingAllowed && snapshot.manualProfileFacts.length > 0 && (
          <div className="continuation-item" role="note" aria-label="Required profile fields needing manual completion">
            <p><strong>Required fields to complete manually</strong></p>
            <ul>
              {snapshot.manualProfileFacts.map((fact) => (
                <li key={fact.label}><strong>{fact.label}:</strong> {fact.detail}</li>
              ))}
            </ul>
          </div>
        )}
      </div>

      {actionError !== "" && (
        <p className="job-form-error" role="alert">
          {actionError}
        </p>
      )}
      {actionNotice !== "" && (
        <p className="form-notice" role="status">
          {actionNotice}
        </p>
      )}
      <div className="form-actions">
        {snapshot.ownsPosting && (
          <button
            className="button button-primary"
            type="button"
            disabled={!canFill || checking !== null}
            onClick={() => void runFillWithCheck()}
          >
            {checkingFill ? "Checking posting…" : busy ? "Filling…" : "Fill Application"}
          </button>
        )}
      </div>
      <p className="small-muted">
        {snapshot.ownsPosting
          ? "Fill sends the included saved information to this employer. It does not submit. Review and submit yourself."
          : "Viewing sends no saved material. YourMove cannot confirm employer receipt; submit yourself on the employer site."}
      </p>

      {activeTransfer && (
        <div className="continuation-outcomes" aria-label="Transfer outcomes">
          <h3>{browser.active ? "Observed in the employer browser" : "Last observed browser results"}</h3>
          {browser.resume_status !== "" && (
            <p>
              <strong>Résumé · {outcomeText(browser.resume_status)}</strong>
              <br />
              <small>
                {browser.resume_name} · {browser.resume_message}
              </small>
            </p>
          )}
          {browser.contact_summary !== "" && <p>{browser.contact_summary}</p>}
          {(browser.contact_outcomes ?? []).map((o) => (
            <p key={o.key} role="status" className="inline-hint">
              <strong>{o.key} · {o.status === "missing" ? "Not found on this page" : o.status === "uncertain" ? "Uncertain" : o.status === "skipped" ? "Not provided" : o.status === "filled" ? "Filled and verified" : o.status === "correct" || (o.status === "manual" && o.detail?.startsWith("Existing")) ? "Already present" : "Requires manual entry"}</strong> · {o.detail}
            </p>
          ))}
          {browser.letter_status !== "" && (
            <p>
              <strong>Cover letter · {outcomeText(browser.letter_status)}</strong> · {browser.letter_message}
              {(browser.letter_status === "complete" || browser.letter_status === "attention") && (
                <small>
                  {" "}
                  Local edits do not replace the employer copy. Inspect the existing attachment or text manually.
                </small>
              )}
            </p>
          )}
          {browser.answer_status !== "" && (
            <details open={browser.answer_status === "complete"}>
              <summary>Answer transfer · {outcomeText(browser.answer_status)}</summary>
              {browser.answer_status === "complete" && prep.answerSummary !== "" && <p>{prep.answerSummary}.</p>}
              <ul className="transfer-contact-outcomes">
                {(browser.answer_outcomes ?? []).map((outcome, index) => (
                  <li key={index}>
                    <strong>{outcome.label}</strong>
                    <span>
                      {outcomeText(outcome.status)}
                      {outcome.detail ? ` · ${outcome.detail}` : ""}
                    </span>
                  </li>
                ))}
              </ul>
            </details>
          )}
          <p className="small-muted">
            Review attachments, filled text and manual fields in the employer browser; submit personally.
          </p>
        </div>
      )}
    </section>
    </>
  );
}
