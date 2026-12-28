import { useEffect, useRef, useState } from "react";
import { setUnsaved } from "../../shared/unsaved";
import { editLibraryCopy, fetchLibraryExample, type LibraryFullExample } from "./writingApi";

export function ReusableWritingDialog({ entryId, onClose }: { entryId: number; onClose: () => void }) {
  const dialog = useRef<HTMLDialogElement>(null);
  const [entry, setEntry] = useState<LibraryFullExample | null>(null);
  const [draft, setDraft] = useState("");
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");
  const dirty = entry !== null && draft !== entry.answer;

  useEffect(() => {
    dialog.current?.showModal();
  }, []);

  useEffect(() => {
    let active = true;
    void fetchLibraryExample(entryId).then((saved) => {
      if (!active) return;
      setEntry(saved);
      setDraft(saved.answer);
    }).catch((reason: Error) => {
      if (active) setError(reason.message);
    });
    return () => { active = false; };
  }, [entryId]);

  useEffect(() => {
    if (!dirty) return;
    const guard = (event: BeforeUnloadEvent) => event.preventDefault();
    window.addEventListener("beforeunload", guard);
    return () => window.removeEventListener("beforeunload", guard);
  }, [dirty]);

  useEffect(() => () => setUnsaved("reusable-writing", false), []);

  async function save() {
    if (!entry || !dirty || saving) return;
    setSaving(true);
    setError("");
    setNotice("");
    try {
      const result = await editLibraryCopy(entryId, entry.revision, draft);
      setEntry({ ...entry, answer: draft, revision: result.revision });
      setUnsaved("reusable-writing", false);
      setNotice("Reusable copy saved.");
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : "Unable to save the reusable copy.");
    } finally {
      setSaving(false);
    }
  }

  return (
    <dialog ref={dialog} className="resume-chooser reusable-writing-dialog" aria-labelledby="reusable-writing-title"
      onClose={onClose} onCancel={(event) => { if (dirty || saving) event.preventDefault(); }}>
      <h3 id="reusable-writing-title">Reusable writing</h3>
      <p className="small-muted">This copy is in Previous writing. Edits here apply only to this copy.</p>
      {error && <p role="alert" className="job-form-error">{error}</p>}
      {!entry && !error && <p role="status">Loading the reusable copy…</p>}
      {entry && (
        <>
          <p><strong>{entry.original_question}</strong></p>
          <p className="small-muted">Saved from {[entry.source_job_title, entry.source_employer || entry.source_host].filter(Boolean).join(" · ")}</p>
          <label htmlFor="reusable-copy-answer">Reusable answer</label>
          <textarea id="reusable-copy-answer" rows={8} value={draft} readOnly={saving} onChange={(event) => {
            setUnsaved("reusable-writing", event.target.value !== entry.answer);
            setDraft(event.target.value);
            setNotice("");
          }} />
          {entry.evidence.length > 0 && (
            <div>
              <h4>Linked Career Evidence</h4>
              <ul>{entry.evidence.map((item) => (
                <li key={item.id}>
                  {dirty ? (item.title || "Untitled evidence") : <a href={`/career-evidence/${item.id}`}>{item.title || "Untitled evidence"}</a>}
                  {" · "}{item.status === "reviewed" ? "Reviewed" : "Draft"}
                </li>
              ))}</ul>
            </div>
          )}
        </>
      )}
      {notice && <p role="status">{notice}</p>}
      <div className="form-actions">
        {entry && <button type="button" className="button button-primary" disabled={saving || !dirty || !draft.trim()}
          onClick={() => void save()}>{saving ? "Saving…" : "Save reusable copy"}</button>}
        <button type="button" className="button button-secondary" disabled={saving} onClick={() => dialog.current?.close()}>
          {dirty ? "Discard copy edits" : "Done"}
        </button>
      </div>
    </dialog>
  );
}
