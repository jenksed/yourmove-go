import { useEffect, useState } from "react";
import { yourmoveDesktop } from "../../shared/yourmoveDesktop";
import type { WorkspaceSuggestion, WorkspaceSnapshot } from "./api";

interface Excerpt {
  text: string;
  heading: string;
  evidence?: number[];
}

interface EvidenceHit {
  id: number;
  title: string;
  actions: string;
  terms: string[];
}

interface WritingHit {
  EntryID: number;
  OriginalQuestion: string;
  SourceJobTitle: string;
  SourceEmployer: string;
  Excerpt: string;
}

interface Review {
  title: string;
  source: "page" | "selection" | "saved" | "edited" | "";
  details: Excerpt[] | null;
  requirements: Excerpt[] | null;
  evidence: EvidenceHit[] | null;
  writing: WritingHit[] | null;
  resume: WorkspaceSuggestion;
}

const sourceLabels = {
  page: "Employer posting data",
  selection: "Text you selected on the employer page",
  saved: "Saved posting text",
  edited: "Your saved description",
  "": "No posting description available",
};

async function loadReview(jobId: number, selection: boolean, savedOnly = false): Promise<Review> {
  const posting = savedOnly ? null : await yourmoveDesktop?.readPosting(selection);
  if (selection && !posting) {
    throw new Error("Select posting text on the original employer page, then try again.");
  }
  const response = await fetch("/api/opportunities/review", {
    method: "POST",
    headers: { "Content-Type": "application/json", Accept: "application/json" },
    body: JSON.stringify({
      jobId,
      title: posting?.title ?? "",
      description: posting?.description ?? "",
      source: selection ? "selection" : "page",
    }),
  });
  if (!response.ok) throw new Error("Could not review this posting. Try again.");
  return (await response.json()) as Review;
}

export function OpportunityReview({ jobId, workspace, onReadTitle, savedOnly = false }: {
  jobId: number;
  workspace: WorkspaceSnapshot | null;
  savedOnly?: boolean;
  onReadTitle?: (title: string) => void;
}) {
  const [review, setReview] = useState<Review | null>(null);
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(Boolean(jobId));

  useEffect(() => {
    if (!jobId) return;
    let active = true;
    void loadReview(jobId, false, savedOnly).then((result) => {
      if (active) setReview(result);
    }).catch((reason: Error) => {
      if (active) setError(reason.message);
    }).finally(() => {
      if (active) setBusy(false);
    });
    return () => { active = false; };
  }, [jobId, savedOnly]);

  async function refresh(selection: boolean) {
    setBusy(true);
    setError("");
    try {
      const next = await loadReview(jobId, selection, savedOnly);
      setReview(next);
      if (next.source === "page") onReadTitle?.(next.title);
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : "Could not review this posting.");
    } finally {
      setBusy(false);
    }
  }

  const evidence = review?.evidence ?? [];
  const requirements = review?.requirements ?? [];
  const openRequirements = requirements.filter((item) => !item.evidence?.some((id) => evidence.some((hit) => hit.id === id)));
  const selectedResume = workspace?.resumeOptions.find((option) => option.selected);

  function renderExcerpt(item: Excerpt) {
    const related = evidence.filter((hit) => item.evidence?.includes(hit.id));
    return (
      <li key={item.heading + item.text}>
        {item.heading && <span className="small-muted">{item.heading}</span>}
        <blockquote>{item.text}</blockquote>
        {related.length > 0 && <p className="small-muted">Related evidence{" "}
          {related.map((hit) => <a key={hit.id} href={`#posting-evidence-${hit.id}`}>{hit.title}</a>)}
        </p>}
      </li>
    );
  }

  return (
    <section className="posting-review" aria-label="Posting review" aria-busy={busy}>
      <div className="posting-review-actions">
        <button type="button" className="button button-secondary" disabled={busy} onClick={() => void refresh(false)}>
          {savedOnly ? "Review saved notes" : review ? "Read posting again" : "Read posting"}
        </button>
        {yourmoveDesktop && !savedOnly && <button type="button" className="button button-secondary" disabled={busy} onClick={() => void refresh(true)}>
          Review selected text
        </button>}
      </div>
      {busy && <p role="status">Reading posting and local career material…</p>}
      {error && <p role="alert" className="companion-error">{error}</p>}
      {review && (
        <>
          {review.title && !jobId && <h2 className="posting-review-role">{review.title}</h2>}
          {review.source && <p className="posting-source">{sourceLabels[review.source]}</p>}
          <div className="posting-review-section posting-checks">
            <h2>What to check</h2>
            {requirements.length === 0 ? <p>Check the employer’s requirements. None were identified in the available text.</p> :
              openRequirements.length > 0 ? <details open>
                <summary>{openRequirements.length} {openRequirements.length === 1 ? "excerpt" : "excerpts"} to investigate</summary>
                <p className="small-muted">No reviewed evidence surfaced for these excerpts. Check your records and whether each item is mandatory.</p>
                <ul>{openRequirements.map((item) => <li key={item.heading + item.text}>{item.text}</li>)}</ul>
              </details> : <p>Related evidence surfaced for each extracted requirement. Check scope and proficiency against the full posting before deciding.</p>}
          </div>
          {(review.source || evidence.length > 0 || review.writing?.length || selectedResume || review.resume.resumeId > 0) ? <div className="posting-review-section">
            <h2>From your career records</h2>
            <p className="small-muted">Shared wording suggests where to look. Open a record to judge relevance.</p>
            {evidence.length ? <ul>
              {evidence.map((hit) => <li key={hit.id} id={`posting-evidence-${hit.id}`}>
                <details>
                  <summary>{hit.title}</summary>
                  <p className="small-muted">Reviewed career evidence · Shared wording {hit.terms.join(", ")}</p>
                  <p>{hit.actions}</p>
                  <a href={`/career-evidence/${hit.id}`}>Open full evidence record</a>
                </details>
              </li>)}
            </ul> : <p>No related reviewed evidence surfaced.</p>}
            {review.writing?.length ? <details>
              <summary>Previous writing ({review.writing.length})</summary>
              <ul>{review.writing.map((item) => <li key={item.EntryID}>
                <a href={`/answer-library/${item.EntryID}`}>{item.OriginalQuestion}</a>
                <p className="small-muted">{[item.SourceJobTitle, item.SourceEmployer].filter(Boolean).join(" · ")}</p>
                <p>{item.Excerpt}</p>
              </li>)}</ul>
            </details> : <p className="small-muted">No related previous writing surfaced.</p>}
          </div> : null}
          {(review.source || selectedResume || review.resume.resumeId > 0) ? <div className="posting-review-section">
            <h2>Application materials</h2>
            {selectedResume && <p>{selectedResume.transferReady ? "Selected résumé" : "Selected résumé needs review"} · {selectedResume.name}</p>}
            {workspace?.readiness.coverLetterSaved && <p>A cover letter is saved for this opportunity.</p>}
            {review.resume.resumeId > 0 && (
              <p>Suggested by résumé routing · <a href={`/resumes/${review.resume.resumeId}/download`}>{review.resume.resumeName}</a>
                <span className="small-muted"> · {review.resume.familyName}, title phrase “{review.resume.titleEvidence}”</span>
              </p>
            )}
            {!selectedResume && review.resume.resumeId === 0 && <p className="small-muted">No résumé suggestion from your routing rules.</p>}
          </div> : null}
          <div className="posting-review-section">
            <h2>Posting excerpts</h2>
            {!review.source && <p className="small-muted">{sourceLabels[review.source]}</p>}
            {!review.source ? (
              <p>Highlight responsibilities or requirements in the employer page, then choose Review selected text.</p>
            ) : (
              <>
                {review.details?.length ? <details>
                  <summary>Role and posting details</summary>
                  <ul>{review.details.map(renderExcerpt)}</ul>
                </details> : <p>No role details surfaced in this text.</p>}
                {requirements.length > 0 && <details>
                  <summary>Requirements and preferences</summary>
                  <ul>{requirements.map(renderExcerpt)}</ul>
                </details>}
                <p className="small-muted">These are excerpts. Check the full posting for context.</p>
              </>
            )}
          </div>
        </>
      )}
    </section>
  );
}
