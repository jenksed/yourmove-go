import { useEffect, useState } from "react";
import "./alignment.css";

interface Reference {
  id: number;
  label: string;
  excerpt: string;
  phrase: string;
  mention?: boolean;
}

interface ComparisonRow {
  criterion: { text: string; kind: "requirement" | "preferred" | "eligibility"; verify: boolean };
  document?: Reference;
  evidence?: Reference;
  evidenceAdds?: string[];
}

interface ComparisonDocument {
  id: number;
  name: string;
  state: "readable" | "unreadable";
  documented: number;
  rows: ComparisonRow[];
}

interface Comparison {
  documents: ComparisonDocument[];
  rows: ComparisonRow[];
  recommendedId?: number;
  omittedDocuments: number;
  location?: string;
  arrangement?: string;
}

function rowLabel(row: ComparisonRow): string {
  if (row.criterion.kind === "eligibility") return "Confirm eligibility";
  if (row.evidenceAdds?.length) return "Reviewed evidence adds context";
  if (row.document) return row.document.mention ? "Résumé mentions a term" : "Related résumé excerpt";
  if (row.evidence) return row.evidence.mention ? "Reviewed evidence mentions a term" : "Reviewed evidence to consider";
  return "No related excerpt found";
}

function Citation({ reference, evidence }: { reference: Reference; evidence?: boolean }) {
  return <figure className="alignment-citation">
    <figcaption>{evidence ? <a href={`/career-evidence/${reference.id}`}>{reference.label}</a> : reference.label}
      <span>Shared wording: {reference.phrase}</span>
    </figcaption>
    <blockquote>{reference.excerpt}</blockquote>
  </figure>;
}

export function AlignmentPanel({ kind, id, resumeId }: { kind: "discovery" | "jobs"; id: number; resumeId?: number }) {
  const [comparison, setComparison] = useState<Comparison | null>(null);
  const [selected, setSelected] = useState<number>(0);
  const [error, setError] = useState("");
  const [attempt, setAttempt] = useState(0);

  useEffect(() => {
    const controller = new AbortController();
    setComparison(null);
    setError("");
    fetch(`/api/alignment/${kind}/${id}`, { signal: controller.signal, headers: { Accept: "application/json" } })
      .then((response) => {
        if (!response.ok) throw new Error("The local comparison could not be loaded.");
        return response.json() as Promise<Comparison>;
      })
      .then((result) => {
        if (controller.signal.aborted) return;
        setComparison(result);
        setSelected(result.documents.some((doc) => doc.id === resumeId) ? resumeId! :
          result.recommendedId ?? result.documents[0]?.id ?? 0);
      })
      .catch(() => {
        if (!controller.signal.aborted) setError("The local comparison could not be loaded.");
      });
    return () => controller.abort();
  }, [kind, id, attempt, resumeId]);

  if (error) return <div className="alignment-state" role="alert">{error} <button type="button" className="text-link" onClick={() => setAttempt(attempt + 1)}>Retry</button></div>;
  if (!comparison) return <p className="alignment-state" role="status">Reading the posting and local documents…</p>;
  if (comparison.rows.length === 0) return <div className="alignment-state">
    <strong>No clear requirements in the available text</strong>
    <p>Read the full posting to check the role before choosing a résumé.</p>
  </div>;

  const document = comparison.documents.find((entry) => entry.id === selected);
  const strongest = comparison.documents.find((entry) => entry.id === comparison.recommendedId);
  const rows = document?.rows ?? comparison.rows;
  const ordered = [...rows].sort((left, right) =>
    Number(right.criterion.kind === "eligibility") - Number(left.criterion.kind === "eligibility") ||
    Number(Boolean(right.evidenceAdds?.length || (right.evidence && !right.document))) -
    Number(Boolean(left.evidenceAdds?.length || (left.evidence && !left.document))));

  const extraEvidence = ordered.find((row) => row.evidence && (!row.document || row.evidenceAdds?.length))?.evidence;
  const eligibility = ordered.find((row) => row.criterion.kind === "eligibility")?.criterion.text;
  return <section className="alignment-workbench" aria-label="Career alignment">
    <div className="alignment-decision">
      <div>
        <h4>{strongest ? "Résumé starting point" : comparison.documents.length ? "Compare your résumés" : "Review the requirements"}</h4>
        {strongest && <strong>{strongest.name}</strong>}
        <p>{strongest ? `${strongest.documented} requirements with related excerpts, the most of the compared documents.` :
          comparison.documents.length ? "The available excerpts don’t point to one clear starting document." :
          "Import a résumé to compare it. Reviewed evidence can still help you decide what to prepare."}</p>
      </div>
      {comparison.documents.length > 0 ?
        <label className="alignment-picker">Compare document
          <select value={selected} onChange={(event) => setSelected(Number(event.target.value))}>
            {comparison.documents.map((entry) => <option key={entry.id} value={entry.id}>
              {entry.name} · {entry.state === "unreadable" ? "unreadable" : `${entry.documented} requirements with excerpts`}
            </option>)}
          </select>
        </label> : <a href="/resumes">Open Résumés</a>}
    </div>
    {document?.state === "unreadable" && <p className="alignment-state">This document could not be read. Choose another to compare.</p>}
    {comparison.omittedDocuments > 0 && <p className="alignment-state">{comparison.omittedDocuments} older active documents were outside this comparison.</p>}
    {(extraEvidence || eligibility || comparison.location || comparison.arrangement) && <dl className="alignment-brief">
      {extraEvidence && <div><dt>Evidence to bring</dt><dd><a href={`/career-evidence/${extraEvidence.id}`}>{extraEvidence.label}</a></dd></div>}
      {(eligibility || comparison.location || comparison.arrangement) && <div><dt>Confirm eligibility</dt><dd>
        {eligibility ?? (comparison.location || comparison.arrangement)}
      </dd></div>}
    </dl>}
    <div className="alignment-review-heading">
      <h4>What to prepare</h4>
      <p>Shared wording helps find examples. Confirm experience, duration, qualifications, and eligibility yourself.</p>
    </div>
    <ol className="alignment-criteria">
      {ordered.map((row, index) => <li key={`${selected}/${index}`}>
        <details open={row.criterion.kind !== "eligibility" && index < 2 ? true : undefined}>
          <summary>
            <span className="alignment-claim-state" data-kind={row.criterion.kind} data-evidence={Boolean(row.document || row.evidence)}>
              {rowLabel(row)}{row.criterion.kind === "preferred" && " · Preferred"}
            </span>
            <span className="alignment-employer-text">{row.criterion.text}</span>
          </summary>
          <div className="alignment-claim-body">
            {row.document && <Citation reference={row.document} />}
            {row.evidence && <Citation reference={row.evidence} evidence />}
            {row.evidenceAdds?.length ? <p>Also in reviewed evidence: {row.evidenceAdds.join(", ")}.</p> : null}
            {row.criterion.kind === "eligibility" ?
              <p>Check the posting or ask the employer about this condition before pursuing.</p> :
              row.criterion.verify ? <p>Verify the stated threshold separately. Related excerpts do not establish it.</p> :
              !row.document && !row.evidence ? <p>Check your experience and the full posting for an example. Your retained documents may be incomplete.</p> :
              !row.document && row.evidence ? <p>Consider whether this reviewed example belongs in your preparation or a future résumé revision.</p> : null}
          </div>
        </details>
      </li>)}
    </ol>
  </section>;
}

export function PreparationAlignment({ id }: { id: number }) {
  const [open, setOpen] = useState(false);
  return <details className="alignment-preparation" onToggle={(event) => setOpen(event.currentTarget.open)}>
    <summary>Career alignment and evidence</summary>
    {open && <AlignmentPanel kind="jobs" id={id} />}
  </details>;
}
