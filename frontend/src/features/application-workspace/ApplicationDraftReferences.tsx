import type { ApplicationDraftReference } from "./writingApi";

export function ApplicationDraftReferences({ drafts, firstOpen = false }: {
  drafts: ApplicationDraftReference[];
  firstOpen?: boolean;
}): React.JSX.Element {
  return (
    <div className="prior-application-drafts">
      <h4>Drafts from other applications</h4>
      <p className="small-muted">Same writing task. Review the draft for details specific to its original role.</p>
      {drafts.map((draft, index) => (
        <details key={draft.id} className="question-source" open={firstOpen && index === 0 ? true : undefined}>
          <summary>
            <strong>{draft.question}</strong>
            <span>{[draft.employer, draft.jobTitle].filter(Boolean).join(" / ") || "Previous opportunity"}</span>
          </summary>
          <p className="question-source-body">{draft.body}</p>
        </details>
      ))}
    </div>
  );
}
