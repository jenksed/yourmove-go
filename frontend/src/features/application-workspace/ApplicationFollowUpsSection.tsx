import { useCallback, useEffect, useMemo, useState } from "react";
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
      if (editingInterviewId === null) {
        await saveInterview(jobId, { submissionId, title: interviewTitle, startsAt });
      } else {
        const current = data?.interviews.find((item) => item.id === editingInterviewId);
        await updateInterview(jobId, editingInterviewId, {
          title: interviewTitle,
          startsAt,
          completed: current?.completed ?? false,
        });
      }
      setEditingInterviewId(null);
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
    setEditingInterviewId(item.id);
    setInterviewTitle(item.title);
    setStartsAt(item.startsAt);
  };

  const editAction = (item: ApplicationAction) => {
    setEditingActionId(item.id);
    setActionTitle(item.title);
    setDueDate(item.dueDate);
  };

  return (
    <section className="panel application-follow-ups" aria-labelledby="application-follow-ups-title">
      <div className="section-heading">
        <div>
          <h2 id="application-follow-ups-title">Interview and next action</h2>
          <p className="small-muted">Keep the conversation and your next step with this application.</p>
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
          <label className="field application-record-choice">
            Application record
            <select value={submissionId} onChange={(event) => setSubmissionId(Number(event.target.value))}>
              {data.submissions.map((submission) => (
                <option key={submission.id} value={submission.id}>
                  {formatSubmission(submission.submittedAt, submission.resumeName)}
                </option>
              ))}
            </select>
          </label>

          <div className="application-follow-up-grid">
            <form className="follow-up-form" onSubmit={(event) => void submitInterview(event)}>
              <h3>Interview</h3>
              <label className="field">
                Name
                <input maxLength={120} required value={interviewTitle} onChange={(event) => setInterviewTitle(event.target.value)} />
              </label>
              <label className="field">
                Date and time
                <input className={startsAt === "" ? "follow-up-date-empty" : undefined} required type="datetime-local" value={startsAt} onChange={(event) => setStartsAt(event.target.value)} />
                <span className="field-hint">Choose the scheduled time.</span>
              </label>
              <div className="follow-up-form-actions">
                <button className="button button-primary" type="submit" disabled={busy}>
                  {editingInterviewId === null ? "Save interview" : "Save interview changes"}
                </button>
                {editingInterviewId !== null && (
                  <button className="button button-secondary" type="button" onClick={() => { setEditingInterviewId(null); setInterviewTitle("Interview"); setStartsAt(""); }}>
                    Cancel
                  </button>
                )}
              </div>
            </form>

            <form className="follow-up-form" onSubmit={(event) => void submitAction(event)}>
              <h3>Next action</h3>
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
                  {editingActionId === null ? (selectedAction ? "Update next action" : "Save next action") : "Save action changes"}
                </button>
                {editingActionId !== null && (
                  <button className="button button-secondary" type="button" onClick={() => setEditingActionId(null)}>
                    Cancel
                  </button>
                )}
              </div>
            </form>
          </div>

          <div className="follow-up-records">
            <h3>Interviews</h3>
            {data.interviews.length === 0 ? (
              <p className="small-muted">No interviews recorded.</p>
            ) : (
              <ul className="follow-up-list">
                {data.interviews.map((item) => (
                  <li key={item.id}>
                    <div className="follow-up-record-content">
                      <strong>{item.title}</strong>
                      <span>{formatInterviewTime(item.startsAt)}{item.completed ? " · Complete" : ""}</span>
                      {item.submissionCorrected && <small>Its submission record was corrected. This interview remains with the application.</small>}
                    </div>
                    <div className="follow-up-record-actions">
                      <button type="button" className="text-link" onClick={() => editInterview(item)}>Edit</button>
                      <button type="button" className="text-link" disabled={busy} onClick={() => void changeInterviewStatus(item)}>
                        {item.completed ? "Reopen" : "Complete"}
                      </button>
                    </div>
                  </li>
                ))}
              </ul>
            )}

            <h3>Next actions</h3>
            {data.actions.length === 0 ? (
              <p className="small-muted">No next action recorded.</p>
            ) : (
              <ul className="follow-up-list">
                {data.actions.map((item) => (
                  <li key={item.id} className={item.completed ? "is-complete" : undefined}>
                    <div className="follow-up-record-content">
                      <strong>{item.title}</strong>
                      <span>{item.completed ? "Complete" : item.dueDate ? `Due ${new Date(`${item.dueDate}T12:00:00`).toLocaleDateString()}` : "No due date"}</span>
                      {item.submissionCorrected && <small>Its submission record was corrected. This action remains with the application.</small>}
                    </div>
                    <div className="follow-up-record-actions">
                      <button type="button" className="text-link" onClick={() => editAction(item)}>Edit</button>
                      <button type="button" className="text-link" disabled={busy} onClick={() => void changeActionStatus(item)}>
                        {item.completed ? "Reopen" : "Complete"}
                      </button>
                    </div>
                  </li>
                ))}
              </ul>
            )}
          </div>
        </div>
      )}
      {error !== "" && <p className="follow-up-message" role="alert">{error} <button type="button" className="text-link" onClick={() => void reload()}>Retry</button></p>}
      {notice !== "" && <p className="follow-up-message" role="status">{notice}</p>}
    </section>
  );
}
