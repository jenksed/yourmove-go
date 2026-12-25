import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { setUnsaved } from "../../shared/unsaved";
import {
  fetchApplicationFollowUps,
  saveInterview,
  saveNextAction,
  updateInterview,
  updateNextAction,
  type ApplicationAction,
  type ApplicationFollowUps,
  type ApplicationInterview,
} from "./followUpsApi";

function formatInterviewTime(value: string): string {
  const parsed = new Date(value);
  if (Number.isNaN(parsed.valueOf())) return value;
  return parsed.toLocaleString(undefined, { dateStyle: "medium", timeStyle: "short" });
}

function formatSubmission(value: string, resumeName: string): string {
  const parsed = new Date(value);
  const recorded = Number.isNaN(parsed.valueOf()) ? value : parsed.toLocaleDateString();
  return `${recorded} · ${resumeName}`;
}

export function ApplicationFollowUpsSection({ jobId }: { jobId: number }): React.JSX.Element {
  const [data, setData] = useState<ApplicationFollowUps | null>(null);
  const [loading, setLoading] = useState(true);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");
  const [submissionId, setSubmissionId] = useState(0);
  const [interviewTitle, setInterviewTitle] = useState("Interview");
  const [startsAt, setStartsAt] = useState("");
  const [actionTitle, setActionTitle] = useState("");
  const [dueDate, setDueDate] = useState("");
  const [editingInterviewId, setEditingInterviewId] = useState<number | null>(null);
  const [editingActionId, setEditingActionId] = useState<number | null>(null);
  const [openEditor, setOpenEditor] = useState<"interview" | "action" | null>(null);
  const editorRef = useRef<HTMLFormElement>(null);

  const reload = useCallback(async () => {
    setLoading(true);
    try {
      const next = await fetchApplicationFollowUps(jobId);
      setData(next);
      setSubmissionId((current) =>
        next.submissions.some((row) => row.id === current) ? current : (next.submissions[0]?.id ?? 0),
      );
    } catch (err) {
      setError(err instanceof Error ? err.message : "Unable to load interview and next-action records.");
    } finally {
      setLoading(false);
    }
  }, [jobId]);

  useEffect(() => {
    void reload();
  }, [reload]);

  const selectedAction = useMemo(
    () => data?.actions.find((item) => item.submissionId === submissionId && !item.completed) ?? null,
    [data, submissionId],
  );
  const editingInterview = data?.interviews.find((item) => item.id === editingInterviewId) ?? null;
  const editingAction = data?.actions.find((item) => item.id === editingActionId) ?? null;
  const interviewDirty = editingInterview
    ? interviewTitle !== editingInterview.title || startsAt !== editingInterview.startsAt
    : interviewTitle !== "Interview" || startsAt !== "";
  const actionDirty = editingAction
    ? actionTitle !== editingAction.title || dueDate !== editingAction.dueDate
    : actionTitle !== (selectedAction?.title ?? "") || dueDate !== (selectedAction?.dueDate ?? "");
  const dirty = interviewDirty || actionDirty;

  useEffect(() => {
    setUnsaved("application-follow-ups", dirty);
    if (!dirty) return;
    const guard = (event: BeforeUnloadEvent) => { event.preventDefault(); };
    window.addEventListener("beforeunload", guard);
    return () => window.removeEventListener("beforeunload", guard);
  }, [dirty]);

  useEffect(() => {
    if (editingActionId !== null) return;
    setActionTitle(selectedAction?.title ?? "");
    setDueDate(selectedAction?.dueDate ?? "");
  }, [selectedAction, editingActionId]);

  useEffect(() => {
    if (openEditor === null) return;
    const form = editorRef.current;
    form?.scrollIntoView({ block: "nearest" });
    form?.querySelector<HTMLInputElement>("input")?.focus();
  }, [openEditor]);

  const finishSave = async (message: string) => {
    setNotice(message);
    await reload();
  };

  const submitInterview = async (event: React.FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    if (submissionId === 0) return;
    setBusy(true);
    setError("");
    setNotice("");
    try {
      const interviewStartsAt = editingInterviewId === null
        ? startsAt.trim().replace(" ", "T")
        : startsAt;
      if (editingInterviewId === null) {
        await saveInterview(jobId, { submissionId, title: interviewTitle, startsAt: interviewStartsAt });
      } else {
        const current = data?.interviews.find((item) => item.id === editingInterviewId);
        await updateInterview(jobId, editingInterviewId, {
          title: interviewTitle,
          startsAt: interviewStartsAt,
          completed: current?.completed ?? false,
        });
      }
      setEditingInterviewId(null);
      setOpenEditor(null);
      setInterviewTitle("Interview");
      setStartsAt("");
      await finishSave(editingInterviewId === null ? "Interview saved." : "Interview updated.");
    } catch (err) {
      setError(err instanceof Error ? err.message : "Unable to save interview.");
    } finally {
      setBusy(false);
    }
  };

  const submitAction = async (event: React.FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    if (submissionId === 0) return;
    setBusy(true);
    setError("");
    setNotice("");
    try {
      if (editingActionId === null) {
        await saveNextAction(jobId, { submissionId, title: actionTitle, dueDate });
      } else {
        const current = data?.actions.find((item) => item.id === editingActionId);
        await updateNextAction(jobId, editingActionId, {
          title: actionTitle,
          dueDate,
          completed: current?.completed ?? false,
        });
      }
      setEditingActionId(null);
      setOpenEditor(null);
      await finishSave(editingActionId === null ? "Next action saved." : "Next action updated.");
    } catch (err) {
      setError(err instanceof Error ? err.message : "Unable to save next action.");
    } finally {
      setBusy(false);
    }
  };

  const changeInterviewStatus = async (item: ApplicationInterview) => {
    setBusy(true);
    setError("");
    setNotice("");
    try {
      await updateInterview(jobId, item.id, {
        title: item.title,
        startsAt: item.startsAt,
        completed: !item.completed,
      });
      await finishSave(item.completed ? "Interview returned to upcoming." : "Interview marked complete.");
    } catch (err) {
      setError(err instanceof Error ? err.message : "Unable to update interview status.");
    } finally {
      setBusy(false);
    }
  };

  const changeActionStatus = async (item: ApplicationAction) => {
    setBusy(true);
    setError("");
    setNotice("");
    try {
      await updateNextAction(jobId, item.id, {
        title: item.title,
        dueDate: item.dueDate,
        completed: !item.completed,
      });
      await finishSave(item.completed ? "Next action reopened." : "Next action completed.");
    } catch (err) {
      setError(err instanceof Error ? err.message : "Unable to update next-action status.");
    } finally {
      setBusy(false);
    }
  };

  const editInterview = (item: ApplicationInterview) => {
    setEditingActionId(null);
    setEditingInterviewId(item.id);
    setInterviewTitle(item.title);
    setStartsAt(item.startsAt);
    setOpenEditor("interview");
  };

  const editAction = (item: ApplicationAction) => {
    setEditingInterviewId(null);
    setEditingActionId(item.id);
    setActionTitle(item.title);
    setDueDate(item.dueDate);
    setOpenEditor("action");
  };

  const addInterview = () => {
    setEditingActionId(null);
    setEditingInterviewId(null);
    setInterviewTitle("Interview");
    setStartsAt("");
    setOpenEditor("interview");
  };

  const addAction = () => {
    setEditingInterviewId(null);
    setEditingActionId(null);
    setActionTitle("");
    setDueDate("");
    setOpenEditor("action");
  };

  const cancelEditor = () => {
    setEditingInterviewId(null);
    setEditingActionId(null);
    setInterviewTitle("Interview");
    setStartsAt("");
    setActionTitle(selectedAction?.title ?? "");
    setDueDate(selectedAction?.dueDate ?? "");
    setOpenEditor(null);
  };

  const applicationContext = (id: number): string => {
    const submission = data?.submissions.find((item) => item.id === id);
    return submission ? `Application · ${formatSubmission(submission.submittedAt, submission.resumeName)}` : "Application record unavailable";
  };

  return (
    <section className="panel application-follow-ups" aria-labelledby="application-follow-ups-title">
        <div className="section-heading">
        <div>
          <h2 id="application-follow-ups-title">Interview and next action</h2>
            <p className="small-muted">Interviews and next steps stay attached to the application you recorded.</p>
        </div>
      </div>
      {loading && <p role="status">Loading application follow-ups…</p>}
      {!loading && data && data.submissions.length === 0 && (
        <p className="application-follow-ups-empty">
          Record an application first to attach interviews and next actions to the correct application.
        </p>
      )}
      {!loading && data && data.submissions.length > 0 && (
        <div className="application-follow-ups-body">
          <div className="follow-up-context-row">
            {data.submissions.length > 1 ? (
              <label className="field application-record-choice">
                Application record
                <select value={submissionId} disabled={busy} onChange={(event) => setSubmissionId(Number(event.target.value))}>
                  {data.submissions.map((submission) => (
                    <option key={submission.id} value={submission.id}>
                      {formatSubmission(submission.submittedAt, submission.resumeName)}
                    </option>
                  ))}
                </select>
              </label>
            ) : (
              <p className="follow-up-current-application">{applicationContext(submissionId)}</p>
            )}
          </div>

          {openEditor === "interview" && (
            <form ref={editorRef} className="follow-up-form follow-up-editor" onSubmit={(event) => void submitInterview(event)}>
              <div className="follow-up-editor-heading">
                <h3>{editingInterviewId === null ? "Add interview" : "Edit interview"}</h3>
                <button className="text-link" type="button" onClick={cancelEditor}>Cancel</button>
              </div>
              <label className="field">
                Name
                <input maxLength={120} required value={interviewTitle} onChange={(event) => setInterviewTitle(event.target.value)} />
              </label>
              <label className="field">
                Date and time <span className="small-muted">(local)</span>
                {editingInterviewId === null ? (
                  <input
                    required
                    type="text"
                    inputMode="text"
                    pattern="[0-9]{4}-[0-9]{2}-[0-9]{2} [0-9]{2}:[0-9]{2}"
                    placeholder="2026-12-29 10:00"
                    value={startsAt}
                    onChange={(event) => setStartsAt(event.target.value)}
                  />
                ) : (
                  <input type="datetime-local" value={startsAt} onChange={(event) => setStartsAt(event.target.value)} />
                )}
                <span className="field-hint">For a new interview, enter YYYY-MM-DD HH:MM in 24-hour local time.</span>
              </label>
              <div className="follow-up-form-actions">
                <button className="button button-primary" type="submit" disabled={busy}>
                  {editingInterviewId === null ? "Save interview" : "Save interview changes"}
                </button>
              </div>
            </form>
          )}

          {openEditor === "action" && (
            <form ref={editorRef} className="follow-up-form follow-up-editor" onSubmit={(event) => void submitAction(event)}>
              <div className="follow-up-editor-heading">
                <h3>{editingActionId === null ? "Add next action" : "Edit next action"}</h3>
                <button className="text-link" type="button" onClick={cancelEditor}>Cancel</button>
              </div>
              <label className="field">
                What will you do?
                <input maxLength={240} required value={actionTitle} onChange={(event) => setActionTitle(event.target.value)} />
              </label>
              <label className="field">
                Due date <span className="field-optional">Optional</span>
                <input className={dueDate === "" ? "follow-up-date-empty" : undefined} type="date" value={dueDate} onChange={(event) => setDueDate(event.target.value)} />
                <span className="field-hint">Leave blank if you have not set a date.</span>
              </label>
              <div className="follow-up-form-actions">
                <button className="button button-primary" type="submit" disabled={busy}>
                  {editingActionId === null ? "Save next action" : "Save action changes"}
                </button>
              </div>
            </form>
          )}

          <div className="follow-up-records">
            <section className="follow-up-record-section" aria-labelledby="interviews-heading">
              <div className="follow-up-record-heading">
                <h3 id="interviews-heading">Interviews</h3>
                <button className="button button-secondary" type="button" disabled={busy} onClick={addInterview}>Add interview</button>
              </div>
              {data.interviews.length === 0 ? (
                <p className="small-muted follow-up-empty">No interviews recorded.</p>
              ) : (
                <ul className="follow-up-list">
                  {data.interviews.map((item) => (
                    <li key={item.id}>
                      <div className="follow-up-record-content">
                        <strong>{item.title}</strong>
                        <span>{formatInterviewTime(item.startsAt)}{item.completed ? " · Complete" : ""}</span>
                        <small>{applicationContext(item.submissionId)}</small>
                        {item.submissionCorrected && <small>Its submission record was corrected. This interview remains with the application.</small>}
                      </div>
                      <div className="follow-up-record-actions">
                        <button type="button" className="text-link" disabled={busy} onClick={() => editInterview(item)}>Edit</button>
                        <button type="button" className="text-link" disabled={busy} onClick={() => void changeInterviewStatus(item)}>
                          {item.completed ? "Reopen" : "Complete"}
                        </button>
                      </div>
                    </li>
                  ))}
                </ul>
              )}
            </section>

            <section className="follow-up-record-section" aria-labelledby="next-actions-heading">
              <div className="follow-up-record-heading">
                <h3 id="next-actions-heading">Next actions</h3>
                <button className="button button-secondary" type="button" disabled={busy} onClick={() => selectedAction ? editAction(selectedAction) : addAction()}>{selectedAction ? "Edit next action" : "Add next action"}</button>
              </div>
              {data.actions.length === 0 ? (
                <p className="small-muted follow-up-empty">No next action recorded.</p>
              ) : (
                <ul className="follow-up-list">
                  {data.actions.map((item) => (
                    <li key={item.id} className={item.completed ? "is-complete" : undefined}>
                      <div className="follow-up-record-content">
                        <strong>{item.title}</strong>
                        <span>{item.completed ? "Complete" : item.dueDate ? `Due ${new Date(`${item.dueDate}T12:00:00`).toLocaleDateString()}` : "No due date"}</span>
                        <small>{applicationContext(item.submissionId)}</small>
                        {item.submissionCorrected && <small>Its submission record was corrected. This action remains with the application.</small>}
                      </div>
                      <div className="follow-up-record-actions">
                        <button type="button" className="text-link" disabled={busy} onClick={() => editAction(item)}>Edit</button>
                        <button type="button" className="text-link" disabled={busy} onClick={() => void changeActionStatus(item)}>
                          {item.completed ? "Reopen" : "Complete"}
                        </button>
                      </div>
                    </li>
                  ))}
                </ul>
              )}
            </section>
          </div>
        </div>
      )}
      {error !== "" && <p className="follow-up-message" role="alert">{error} <button type="button" className="text-link" onClick={() => void reload()}>Retry</button></p>}
      {notice !== "" && <p className="follow-up-message" role="status">{notice}</p>}
    </section>
  );
}
