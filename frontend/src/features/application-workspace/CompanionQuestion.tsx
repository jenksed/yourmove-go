import { ApplicationDraftReferences } from "./ApplicationDraftReferences";
import { questionId } from "./WritingSection";
import type { WritingQuestion } from "./writingApi";

export function hasQuestionReferences(question: WritingQuestion): boolean {
  return Boolean(question.librarySuggestions?.length || question.evidenceSuggestions?.length || question.applicationDrafts?.length);
}

function draftStatus(question: WritingQuestion): string {
  if (question.value.trim() && !question.libraryAutoPrepared) return "Draft saved";
  return hasQuestionReferences(question) ? "Sources available" : "Needs your input";
}

export function CompanionQuestion({ questions, active, onSelect, onPrepare }: {
  questions: WritingQuestion[];
  active: WritingQuestion;
  onSelect: (id: string) => void;
  onPrepare: () => void;
}): React.JSX.Element {
  const writing = active.librarySuggestions?.[0];
  const evidence = active.evidenceSuggestions?.[0];
  const saved = active.value.trim() !== "" && !active.libraryAutoPrepared;
  return (
    <div className="companion-question">
      {questions.length > 1 && (
        <>
          <label className="small-muted" htmlFor="companion-question">Jump to question</label>
          <select id="companion-question" value={questionId(active)} onChange={(event) => onSelect(event.target.value)}>
            {questions.map((question) => (
              <option key={questionId(question)} value={questionId(question)}>{draftStatus(question)} · {question.label}</option>
            ))}
          </select>
        </>
      )}
      <div key={questionId(active)} className="companion-question-context">
        <h3>{active.label}</h3>
        <p className="small-muted">
          {active.isManual ? "Kept for manual entry" : active.isEarly ? "From posting preview" : "From an observed form"}
          {active.required && " · Required"}
        </p>
        {saved && (
          <details className="question-source">
            <summary><strong>Draft for this application</strong></summary>
            <p className="question-source-body">{active.value}</p>
          </details>
        )}
        {writing && (
          <details className="question-source">
            <summary>
              <strong>Previous writing</strong>
              <span>{[writing.employer, writing.jobTitle].filter(Boolean).join(" / ") || writing.question}</span>
            </summary>
            <p className="small-muted">{writing.matchKind || "Related wording. Review for this question."}</p>
            <p><strong>{writing.question}</strong></p>
            <p className="question-source-body">{writing.excerpt}</p>
          </details>
        )}
        {evidence && (
          <details className="question-source">
            <summary><strong>Reviewed Career Evidence</strong><span>{evidence.title}</span></summary>
            <p className="question-source-body">{evidence.actionsExcerpt}</p>
            {evidence.outcomeState === "recorded" && evidence.outcome && <p>{evidence.outcome}</p>}
          </details>
        )}
        {Boolean(active.applicationDrafts?.length) && <ApplicationDraftReferences drafts={active.applicationDrafts ?? []} />}
        {!saved && !hasQuestionReferences(active) && <p className="small-muted">No related source found. This question needs your input.</p>}
        <button type="button" className="button button-primary" onClick={onPrepare}>
          {saved ? "Edit draft in Preparation" : "Prepare this question"}
        </button>
      </div>
    </div>
  );
}
