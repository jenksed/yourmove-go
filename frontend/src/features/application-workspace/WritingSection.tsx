import { ApplicationDraftReferences } from "./ApplicationDraftReferences";
// S2 question desk: one working question, a comfortable editor, and visible
// previous writing at the point of need. Go stays authoritative for
// validation, durable saves, and reuse eligibility.

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { Select } from "@base-ui/react/select";
import {
  aiAdoptCheck,
  aiCancel,
  aiGenerate,
  aiReview,
  createManualQuestion,
  deleteManualQuestion,
  fetchAssistance,
  fetchBrief,
  fetchQuestions,
  captureQuestions,
  promoteToLibrary,
  saveAnswer,
  saveManualAnswer,
  type AssistanceSnapshot,
  type AiTicket,
  type QuestionsSnapshot,
  type WritingQuestion,
} from "./writingApi";
import { browserAction } from "./continuationApi";
import { ReusableWritingDialog } from "./ReusableWritingDialog";
import { PreviousWriting, type PendingSource } from "./PreviousWriting";
import { setUnsaved } from "../../shared/unsaved";
import { fetchStudioEvidence, fetchStudioEvidenceRecord, type StudioEvidenceRecord } from "../career/studioApi";

export function questionId(q: WritingQuestion): string {
  return `${q.isEarly ? "early" : "live"}:${q.key}`;
}

export function triageOf(q: WritingQuestion): string {
  if (q.triageCategory !== "") return q.triageCategory;
  return q.editable ? "answer" : "review";
}

function EvidenceSource({ record }: { record: StudioEvidenceRecord }) {
  const origin = [record.source_employer || record.source_host, record.source_job_title].filter(Boolean).join(" · ");
  if (!record.source_document_name && !record.source_question && !record.source_writing && !record.source_notes) return null;
  return (
    <details>
      <summary>Inspect source</summary>
      {record.source_document_name && <p>{record.source_document_name}</p>}
      {record.source_library_entry_id > 0 && <p>Saved writing{origin && ` · ${origin}`}</p>}
      {record.source_question && <p>{record.source_question}</p>}
      {record.source_writing && <p className="writing-answer-preview">{record.source_writing}</p>}
      {record.source_notes && <p className="writing-answer-preview">{record.source_notes}</p>}
    </details>
  );
}

// Observed choices are read-only reference for manual completion on the
// employer site. They never authorize or populate an employer control.
function formatObservedChoices(options: string[] | null): string | null {
  const choices = (options ?? []).filter((option) => option.trim() !== "");
  if (choices.length === 0) return null;
  const shown = choices.slice(0, 8);
  const suffix = choices.length > shown.length ? `, and ${choices.length - shown.length} more` : "";
  return `Observed choices: ${shown.join(" · ")}${suffix}`;
}

function QuestionEditor({
  question,
  value,
  onChange,
  disabled,
}: {
  question: WritingQuestion;
  value: string;
  onChange: (next: string) => void;
  disabled: boolean;
}): React.JSX.Element {
  const kind = question.kind.toLowerCase();
  if ((kind === "select" || kind === "radio" || kind === "multi_value_single_select") && question.options && question.options.length > 0) {
    return (
      <div className="field">
        <label htmlFor="writing-answer">Your answer — choose an employer option</label>
        <select id="writing-answer" disabled={disabled} value={value} onChange={(event) => onChange(event.target.value)}>
          <option value="">No answer yet</option>
          {question.options.map((option) => (
            <option key={option} value={option}>
              {option}
            </option>
          ))}
        </select>
      </div>
    );
  }
  if (kind === "checkbox") {
    return (
      <div className="field">
        <label htmlFor="writing-answer">Your answer</label>
        <select id="writing-answer" disabled={disabled} value={value} onChange={(event) => onChange(event.target.value)}>
          <option value="">No answer yet</option>
          <option value="true">Yes</option>
          <option value="false">No</option>
        </select>
      </div>
    );
  }
  const rows = kind === "textarea" ? 8 : 4;
  return (
    <div className="field field-full">
      <label htmlFor="writing-answer">Your answer</label>
      <textarea id="writing-answer" rows={rows} readOnly={disabled} value={value} onChange={(event) => onChange(event.target.value)} />
    </div>
  );
}

export interface PreparationRequest {
  questionId: string;
  showReferences: boolean;
}

export function WritingSection({
  jobId,
  destination,
  onMaterialSaved,
  readOnly,
  active,
  discoveryStatus = "",
  onRetryDiscovery,
  onDraftChange,
  embeddedDesk = false,
  preparationRequest,
  capturedSnapshot,
}: {
  jobId: number;
  destination: string;
  onMaterialSaved: () => void;
  readOnly: boolean;
  active: boolean;
  discoveryStatus?: string;
  onRetryDiscovery?: () => void;
  onDraftChange?: (dirty: boolean) => void;
  embeddedDesk?: boolean;
  preparationRequest?: PreparationRequest | null;
  capturedSnapshot?: QuestionsSnapshot | null;
}): React.JSX.Element {
  const [snapshot, setSnapshot] = useState<QuestionsSnapshot | null>(null);
  const [captureBusy, setCaptureBusy] = useState(false);
  const [captureNotice, setCaptureNotice] = useState("");
  const [viewBusy, setViewBusy] = useState(false);
  const [viewNotice, setViewNotice] = useState("");
  const [loading, setLoading] = useState<boolean>(true);
  const [loadError, setLoadError] = useState<string>("");
  const [selectedId, setSelectedId] = useState<string>("");
  const selectedIdRef = useRef("");
  const referencesRef = useRef<HTMLDetailsElement>(null);
  const [referencesOpen, setReferencesOpen] = useState(true);
  const handledPreparation = useRef<PreparationRequest | null>(null);
  selectedIdRef.current = selectedId;
  const [draft, setDraft] = useState<string>("");
  const [dirty, setDirty] = useState<boolean>(false);
  const [baselineRevision, setBaselineRevision] = useState<number>(0);
  const [pendingOrigin, setPendingOrigin] = useState<PendingSource | null>(null);
  const [pendingSourceLabel, setPendingSourceLabel] = useState<string>("");
  const [pendingEvidenceLabel, setPendingEvidenceLabel] = useState("");
  const [replaceCandidate, setReplaceCandidate] = useState<{ answer: string; origin: PendingSource | null; label: string } | null>(null);
  const requestRef = useRef(0);
  const dirtyRef = useRef(false);
  dirtyRef.current = dirty;
  const [saveError, setSaveError] = useState<string>("");
  const [retaining, setRetaining] = useState(false);
  const [retainedEntryId, setRetainedEntryId] = useState(0);
  const [saveNotice, setSaveNotice] = useState<string>("");
  const [navNotice, setNavNotice] = useState<string>("");
  const [saving, setSaving] = useState<boolean>(false);
  const [reusable, setReusable] = useState<boolean>(false);
  const [manualFormOpen, setManualFormOpen] = useState<boolean>(false);
  const [manualQuestionText, setManualQuestionText] = useState<string>("");
  const [manualBusy, setManualBusy] = useState<boolean>(false);
  const [manualError, setManualError] = useState<string>("");
  const [editingQuestionText, setEditingQuestionText] = useState<boolean>(false);
  const [questionDraft, setQuestionDraft] = useState<string>("");
  const [confirmingRemove, setConfirmingRemove] = useState<boolean>(false);
  const [copyNotice, setCopyNotice] = useState<string>("");
  const [copyFallback, setCopyFallback] = useState<string>("");
  const [assistance, setAssistance] = useState<AssistanceSnapshot | null>(null);
  const [evidenceRecords, setEvidenceRecords] = useState<StudioEvidenceRecord[] | null>(null);
  const [evidenceOpen, setEvidenceOpen] = useState(false);
  const [evidenceBusy, setEvidenceBusy] = useState(false);
  const [evidenceError, setEvidenceError] = useState("");
  const [evidenceQuery, setEvidenceQuery] = useState("");
  const [evidencePreview, setEvidencePreview] = useState<StudioEvidenceRecord | null>(null);
  const [evidencePreviewBusy, setEvidencePreviewBusy] = useState(false);
  const [evidencePreviewError, setEvidencePreviewError] = useState("");
  const [evidenceUseBusyID, setEvidenceUseBusyID] = useState(0);
  const [assistBusy, setAssistBusy] = useState<boolean>(false);
  const [assistError, setAssistError] = useState<string>("");
  const [assistOpen, setAssistOpen] = useState<boolean>(false);
  const [aiEvidence, setAiEvidence] = useState<string[]>([]);
  const [aiWriting, setAiWriting] = useState<string>("");
  const [aiAppResume, setAiAppResume] = useState<boolean>(false);
  const [aiMasterResume, setAiMasterResume] = useState<boolean>(false);
  const [aiJobContext, setAiJobContext] = useState<boolean>(false);
  const [aiProvider, setAiProvider] = useState<string>("");
  const [aiModel, setAiModel] = useState<string>("");
  const [confirmExternal, setConfirmExternal] = useState<boolean>(false);
  const [ticket, setTicket] = useState<AiTicket | null>(null);
  const [aiBusy, setAiBusy] = useState<boolean>(false);
  const [aiError, setAiError] = useState<string>("");
  const [briefScope, setBriefScope] = useState<string>("unanswered");
  const [briefBusy, setBriefBusy] = useState<boolean>(false);
  const [briefError, setBriefError] = useState<string>("");
  const [briefNotice, setBriefNotice] = useState<string>("");
  const [briefFallback, setBriefFallback] = useState<string>("");

  const reload = useCallback(async () => {
    const request = ++requestRef.current;
    setLoading(true);
    setLoadError("");
    try {
      const next = await fetchQuestions(jobId);
      if (request !== requestRef.current) return;
      setSnapshot(next);
      // Select the first question needing an answer so the desk never opens
      // on a blank selector. Mirrors the legacy workbench's first-unanswered
      // default; an explicit selection is never overridden here.
      if (selectedIdRef.current === "") {
        const tasks = (next.questions ?? []).filter((q) => (q.triageCategory !== "" ? q.triageCategory : q.editable ? "answer" : "review") === "answer");
        const firstOpen = tasks.find((q) => q.value === "" || q.libraryAutoPrepared) ?? tasks[0];
        if (firstOpen) setSelectedId(`${firstOpen.isEarly ? "early" : "live"}:${firstOpen.key}`);
      }
      setAssistance(null);
      setAssistOpen(false);
      setTicket(null);
    } catch (error) {
      setLoadError(error instanceof Error ? error.message : "Unable to load questions");
    } finally {
      setLoading(false);
    }
  }, [jobId]);

  useEffect(() => {
    void reload();
  }, [reload]);

  useEffect(() => {
    if (!capturedSnapshot) return;
    ++requestRef.current;
    setSnapshot(capturedSnapshot);
    setLoadError("");
    setLoading(false);
  }, [capturedSnapshot]);

  useEffect(() => {
    if (!active) return;
    let cancelled = false;
    let inFlight = false;
    const refreshObserved = async () => {
      if (inFlight) return;
      inFlight = true;
      const request = ++requestRef.current;
      try {
        const next = await fetchQuestions(jobId);
        if (!cancelled && request === requestRef.current) setSnapshot((previous) => {
          // Retain a vanished selection only while unsaved edits need protection.
          // A clean disappearance (retired triage, context flip) is left to the
          // repair effect below so Next/Previous keep working on a live identity.
          const selected = previous && previous.questions.find((q) => questionId(q) === selectedIdRef.current);
          if (selected && dirtyRef.current && !next.questions.some((q) => questionId(q) === selectedIdRef.current)) {
            next.questions = [...next.questions, selected];
          }
          return next;
        });
      } catch {
        // Keep the last successful inventory; manual refresh reports errors.
      } finally { inFlight = false; }
    };
    void refreshObserved();
    window.addEventListener("focus", refreshObserved);
    const timer = window.setInterval(() => void refreshObserved(), snapshot?.browserActive ? 1000 : 4000);
    return () => { cancelled = true; window.removeEventListener("focus", refreshObserved); window.clearInterval(timer); };
  }, [active, jobId, snapshot?.browserActive, discoveryStatus]);

  const allQuestions = useMemo(() => {
    if (!snapshot) return [];
    if (snapshot.questions) return snapshot.questions;
    return [...snapshot.live, ...snapshot.early];
  }, [snapshot]);

  const selected: WritingQuestion | null = useMemo(() => {
    return allQuestions.find((q) => questionId(q) === selectedId) ?? null;
  }, [allQuestions, selectedId]);

  useEffect(() => {
    if (selected) {
      setDraft(selected.value);
      setDirty(false);
      setBaselineRevision(selected.revision);
      setPendingOrigin(null);
      setPendingSourceLabel("");
      setPendingEvidenceLabel("");
      setEvidencePreview(null);
      setEvidencePreviewError("");
      setReplaceCandidate(null);
      setSaveError("");
      setSaveNotice("");
      setNavNotice("");
      setReusable(false);
      setEditingQuestionText(false);
      setQuestionDraft(selected.label);
      setConfirmingRemove(false);
      setCopyNotice("");
      setCopyFallback("");
      setAssistance(null);
      setAssistOpen(false);
      setTicket(null);
      setAiError("");
      setAiEvidence([]);
      setAiWriting("");
      setAiAppResume(false);
      setAiMasterResume(false);
      setAiJobContext(false);
    }
  }, [selectedId]); // eslint-disable-line react-hooks/exhaustive-deps

  useEffect(() => {
    if (selected && !dirtyRef.current) {
      setDraft(selected.value);
      setBaselineRevision((previous) => (selected.revision !== previous && selected.value !== draft ? selected.revision : previous));
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [selected?.value, selected?.revision]);

  // Single selection rule, evaluated after every inventory change: without
  // unsaved edits there is always a valid answer-task selection. This covers
  // initial mount (alongside the fast path in reload), raced initial fetches,
  // and inventories that retire the selected question (profile approval,
  // live/early context flip). Drafts under the dirty guard are never touched.
  useEffect(() => {
    if (loading || dirtyRef.current) return;
    const resolved = selectedId === "" ? undefined : allQuestions.find((q) => questionId(q) === selectedId);
    if (resolved && triageOf(resolved) === "answer") return;
    const tasks = allQuestions.filter((q) => triageOf(q) === "answer");
    const firstOpen = tasks.find((q) => q.value === "" || q.libraryAutoPrepared) ?? tasks[0];
    if (firstOpen && questionId(firstOpen) !== selectedId) setSelectedId(questionId(firstOpen));
  }, [loading, selectedId, allQuestions]);

  useEffect(() => {
    // Report answer drafts to the desktop close guard; the in-app
    // question switcher already blocks on the same dirty flag.
    setUnsaved("answers", dirty);
    onDraftChange?.(dirty);
    if (!dirty) return;
    const guard = (event: BeforeUnloadEvent) => {
      event.preventDefault();
    };
    window.addEventListener("beforeunload", guard);
    return () => window.removeEventListener("beforeunload", guard);
  }, [dirty, onDraftChange]);

  const discardEdits = useCallback(() => {
    if (!selected) return;
    setDraft(selected.value);
    dirtyRef.current = false;
    setDirty(false);
    setSaveError("");
    setNavNotice("");
    setPendingOrigin(null);
    setPendingSourceLabel("");
    setPendingEvidenceLabel("");
    setReplaceCandidate(null);
    setQuestionDraft(selected.label);
    setEditingQuestionText(false);
  }, [selected]);

  // One dirty guard for every navigator: Previous, Next, and the question
  // selector all keep the current question, draft, and saved revision until
  // the applicant explicitly saves or discards. The blocked attempt is
  // announced next to the navigator, where the Save/Discard actions live.
  // Clean navigation is unchanged.
  const pickQuestion = useCallback(
    (next: WritingQuestion) => {
      const id = questionId(next);
      if (id === selectedId) return;
      if (dirty) {
        setNavNotice("Unsaved edits on this question. Save or discard them to move to another question.");
        return;
      }
      setNavNotice("");
      setSelectedId(id);
    },
    [dirty, selectedId],
  );

  useEffect(() => {
    if (!active || !preparationRequest || handledPreparation.current === preparationRequest || !snapshot || dirty) return;
    const target = allQuestions.find((q) => questionId(q) === preparationRequest.questionId && triageOf(q) === "answer");
    if (!target) return;
    if (questionId(target) !== selectedId) {
      pickQuestion(target);
      return;
    }
    handledPreparation.current = preparationRequest;
    if (preparationRequest.showReferences && referencesRef.current) {
      referencesRef.current.open = true;
    }
    document.getElementById("writing-answer")?.focus();
  }, [active, allQuestions, dirty, pickQuestion, preparationRequest, selectedId, snapshot]);

  const handleUseAsDraft = useCallback(
    (answer: string, origin: PendingSource | null, label: string) => {
      if (!selected) return;
      if (draft !== answer && (dirty || draft.trim() !== "")) {
        setReplaceCandidate({ answer, origin, label });
        return;
      }
      setDraft(answer);
      dirtyRef.current = answer !== selected.value;
      setDirty(dirtyRef.current);
      setPendingOrigin(origin);
      setPendingSourceLabel(label);
      setPendingEvidenceLabel("");
      setSaveNotice("");
      setSaveError("");
    },
    [selected, dirty, draft],
  );

  const confirmReplace = useCallback(() => {
    if (!selected || !replaceCandidate) return;
    setDraft(replaceCandidate.answer);
    dirtyRef.current = replaceCandidate.answer !== selected.value;
    setDirty(dirtyRef.current);
    setPendingOrigin(replaceCandidate.origin);
    setPendingSourceLabel(replaceCandidate.label);
    setPendingEvidenceLabel("");
    setSaveNotice("");
    setSaveError("");
    setReplaceCandidate(null);
  }, [selected, replaceCandidate]);

  const handleSave = useCallback(async () => {
    if (!selected || !snapshot?.editingAllowed || readOnly || evidenceUseBusyID !== 0) return;
    setSaveError("");
    setSaveNotice("");
    setSaving(true);
    try {
      // Automatic preparation carries provenance when the applicant saves the
      // suggested text without choosing another source. An explicit starting
      // draft takes precedence over the automatic suggestion.
      const autoEntryId = pendingOrigin?.entryId ?? (selected.libraryAutoPrepared ? selected.libraryAutoEntryId : 0);
      const autoRevision = pendingOrigin?.revision ?? (selected.libraryAutoPrepared ? selected.libraryAutoRevision : 0);
      if (selected.isManual) {
        const questionChanged = editingQuestionText && questionDraft.trim() !== "" && questionDraft !== selected.label;
        const result = await saveManualAnswer(jobId, selected.key, {
          question: questionChanged ? questionDraft.trim() : undefined,
          answer: draft,
          revision: baselineRevision,
          origin_entry_id: autoEntryId || undefined,
          origin_revision: autoRevision || undefined,
        });
        setDirty(false);
        setNavNotice("");
        dirtyRef.current = false;
        setPendingOrigin(null);
        setPendingSourceLabel("");
        setPendingEvidenceLabel("");
        setReplaceCandidate(null);
        setEditingQuestionText(false);
        setBaselineRevision(result.question.revision);
        setSaveNotice("Saved for this application only.");
        onMaterialSaved();
        await reload();
        return;
      }
      const result = await saveAnswer(jobId, {
        question_key: selected.key,
        revision: baselineRevision,
        destination,
        answer: draft,
        reusable,
        reusable_revision: selected.reusableRevision,
        early: selected.isEarly,
        discovery_source: selected.discoverySource,
        discovery_fingerprint: selected.discoveryFingerprint,
        source_question_id: selected.sourceQuestionId,
        origin_entry_id: autoEntryId,
        origin_revision: autoRevision,
      });
      setDirty(false);
      setNavNotice("");
      setPendingOrigin(null);
      setPendingSourceLabel("");
      setPendingEvidenceLabel("");
      setReplaceCandidate(null);
      setBaselineRevision(result.revision);
      setSaveNotice("Saved for this application only.");
      onMaterialSaved();
      await reload();
      void result;
    } catch (error) {
      setSaveError(error instanceof Error ? error.message : "Unable to save the answer");
    } finally {
      setSaving(false);
    }
  }, [selected, snapshot, jobId, destination, draft, reusable, baselineRevision, pendingOrigin, reload, onMaterialSaved, readOnly, editingQuestionText, questionDraft, evidenceUseBusyID]);

  async function retainSavedAnswer() {
    if (!selected || dirtyRef.current || saving || retaining) return;
    setRetaining(true);
    setSaveError("");
    try {
      const retained = await promoteToLibrary(jobId, {
        question_key: selected.key, revision: selected.revision, early: selected.isEarly, manual: selected.isManual,
      });
      setRetainedEntryId(retained.entryId);
    } catch (reason) {
      setSaveError(reason instanceof Error ? reason.message : "Unable to keep reusable writing.");
    } finally {
      setRetaining(false);
    }
  }

  const handleAddManualQuestion = useCallback(async () => {
    if (!snapshot?.editingAllowed || readOnly || manualQuestionText.trim() === "") return;
    setManualBusy(true);
    setManualError("");
    try {
      const result = await createManualQuestion(jobId, manualQuestionText.trim());
      setManualQuestionText("");
      setManualFormOpen(false);
      await reload();
      setSelectedId(`live:${result.question.key}`);
    } catch (error) {
      setManualError(error instanceof Error ? error.message : "Unable to add the question");
    } finally {
      setManualBusy(false);
    }
  }, [snapshot, jobId, manualQuestionText, readOnly, reload]);

  const handleRemoveManualQuestion = useCallback(async () => {
    if (!selected?.isManual || !snapshot?.editingAllowed || readOnly) return;
    setSaving(true);
    setSaveError("");
    try {
      await deleteManualQuestion(jobId, selected.key, baselineRevision);
      setConfirmingRemove(false);
      setSelectedId("");
      await reload();
    } catch (error) {
      setSaveError(error instanceof Error ? error.message : "Unable to remove the question");
    } finally {
      setSaving(false);
    }
  }, [selected, snapshot, jobId, baselineRevision, readOnly, reload]);

  // Copies the current prepared answer for manual completion on the employer
  // website. The clipboard is a user convenience; nothing is transferred.
  const handleCopyManualAnswer = useCallback(async () => {
    if (!selected?.isManual) return;
    setCopyNotice("");
    setCopyFallback("");
    const text = dirty ? draft : selected.value;
    if (text.trim() === "") {
      setCopyNotice("Nothing to copy yet. Save an answer first.");
      return;
    }
    if (dirty) {
      setCopyNotice("Copied your unsaved edits. Save them to keep this copy.");
    }
    try {
      if (typeof navigator === "undefined" || !navigator.clipboard?.writeText) {
        setCopyFallback(text);
        setCopyNotice("Clipboard access is unavailable here. Copy the text below manually.");
        return;
      }
      await navigator.clipboard.writeText(text);
      if (!dirty) setCopyNotice("Copied. Paste it into the employer form.");
    } catch {
      setCopyFallback(text);
      setCopyNotice("Clipboard access was denied. Copy the text below manually.");
    }
  }, [selected, dirty, draft]);

  const markAnswerDirty = useCallback((answerNext: string, questionNext: string) => {
    const changed = answerNext !== (selected?.value ?? "") || (editingQuestionText && questionNext !== (selected?.label ?? ""));
    dirtyRef.current = changed;
    setDirty(changed);
  }, [selected, editingQuestionText]);

  const openAssistance = useCallback(async () => {
    if (!selected) return;
    setAssistBusy(true);
    setAssistError("");
    try {
      const next = await fetchAssistance(jobId, {
        question_key: selected.key,
        revision: selected.revision,
        destination,
        early: selected.isEarly,
        discovery_source: selected.discoverySource,
        discovery_fingerprint: selected.discoveryFingerprint,
        source_question_id: selected.sourceQuestionId,
      });
      setAssistance(next);
      setAssistOpen(true);
      setAiProvider(next.defaultProvider);
      setAiModel(next.defaultModel);
    } catch (error) {
      setAssistError(error instanceof Error ? error.message : "Unable to load suggestions");
    } finally {
      setAssistBusy(false);
    }
  }, [selected, jobId, destination]);

  const browseReviewedEvidence = useCallback(async () => {
    if (evidenceOpen) {
      setEvidenceOpen(false);
      return;
    }
    setEvidenceOpen(true);
    if (evidenceRecords !== null) return;
    setEvidenceBusy(true);
    setEvidenceError("");
    try {
      const records = await fetchStudioEvidence();
      setEvidenceRecords(records.filter((record) => record.status === "reviewed"));
    } catch (error) {
      setEvidenceError(error instanceof Error ? error.message : "Unable to load reviewed Career Evidence.");
    } finally {
      setEvidenceBusy(false);
    }
  }, [evidenceOpen, evidenceRecords]);

  const inspectEvidence = useCallback(async (evidenceId: number) => {
    const selection = selectedIdRef.current;
    setEvidencePreview(null);
    setEvidencePreviewError("");
    setEvidencePreviewBusy(true);
    try {
      const record = await fetchStudioEvidenceRecord(evidenceId);
      if (selection !== selectedIdRef.current) return;
      if (record.status !== "reviewed") throw new Error("This record is no longer reviewed. Refresh the evidence list before using it.");
      setEvidencePreview(record);
    } catch (error) {
      if (selection === selectedIdRef.current) {
        setEvidencePreviewError(error instanceof Error ? error.message : "Unable to inspect this evidence record.");
      }
    } finally {
      setEvidencePreviewBusy(false);
    }
  }, []);

  const canAppendEvidence = Boolean(selected?.editable && selected.libraryEligible && snapshot?.editingAllowed && !readOnly && !saving);
  const appendEvidence = useCallback(async (record: StudioEvidenceRecord, matchedExcerpt?: string) => {
    if (!canAppendEvidence || record.status !== "reviewed" || record.actions.trim() === "") return;
    const selection = selectedIdRef.current;
    setEvidenceUseBusyID(record.id);
    setEvidencePreviewError("");
    try {
      const currentRecord = await fetchStudioEvidenceRecord(record.id);
      if (currentRecord.status !== "reviewed" || currentRecord.revision !== record.revision || currentRecord.created_at !== record.created_at) {
        throw new Error("This reviewed record changed. Reopen it before adding an excerpt.");
      }
      if (selection !== selectedIdRef.current) return;
      const excerpt = Array.from(currentRecord.actions.trim().replace(/\s+/g, " "));
      const actionExcerpt = matchedExcerpt ?? (excerpt.length > 260 ? `${excerpt.slice(0, 260).join("").trimEnd()}…` : excerpt.join(""));
      if (actionExcerpt === "") return;
      setDraft((current) => current.trim() === "" ? actionExcerpt : `${current}\n\n${actionExcerpt}`);
      dirtyRef.current = true;
      setDirty(true);
      setUnsaved("answers", true);
      setPendingEvidenceLabel(currentRecord.title || "Untitled reviewed experience");
      setSaveNotice("");
      setSaveError("");
    } catch (error) {
      if (selection === selectedIdRef.current) {
        setEvidencePreviewError(error instanceof Error ? error.message : "Unable to use this evidence record.");
      }
    } finally {
      setEvidenceUseBusyID(0);
    }
  }, [canAppendEvidence]);

  const handleReview = useCallback(async () => {
    if (!selected) return;
    setAiBusy(true);
    setAiError("");
    try {
      const reviewed = await aiReview(jobId, {
        question_key: selected.key,
        revision: String(selected.revision),
        destination,
        provider: aiProvider,
        model: aiModel,
        career_evidence: aiEvidence,
        library_entry: aiWriting,
        application_resume: aiAppResume && assistance?.sources.ApplicationResume ? assistance.sources.ApplicationResume.Identity : "",
        master_resume: aiMasterResume && assistance?.sources.MasterResume ? assistance.sources.MasterResume.Identity : "",
        include_job_context: aiJobContext ? "yes" : "",
        early: selected.isEarly ? "yes" : "",
        discovery_source: selected.discoverySource,
        discovery_fingerprint: selected.discoveryFingerprint,
        source_question_id: selected.sourceQuestionId,
      });
      setTicket(reviewed);
    } catch (error) {
      setAiError(error instanceof Error ? error.message : "Unable to prepare generation");
    } finally {
      setAiBusy(false);
    }
  }, [selected, jobId, destination, aiProvider, aiModel, aiEvidence, aiWriting, aiAppResume, aiMasterResume, aiJobContext, assistance]);

  const handleGenerate = useCallback(async () => {
    if (!ticket) return;
    setAiBusy(true);
    setAiError("");
    try {
      const result = await aiGenerate(jobId, ticket.ticket);
      setTicket(result);
    } catch (error) {
      setAiError(error instanceof Error ? error.message : "Generation failed. Your existing writing is unchanged.");
    } finally {
      setAiBusy(false);
    }
  }, [ticket, jobId]);

  const handleCancelTicket = useCallback(async () => {
    if (!ticket) return;
    try {
      await aiCancel(jobId, ticket.ticket);
    } catch {
      // Cancellation is best-effort; the ticket expires server-side.
    }
    setTicket(null);
  }, [ticket, jobId]);

  const handleCopyBrief = useCallback(async () => {
    setBriefError("");
    setBriefNotice("");
    setBriefFallback("");
    setBriefBusy(true);
    try {
      const text = await fetchBrief(jobId, briefScope);
      if (typeof navigator === "undefined" || !navigator.clipboard?.writeText) {
        setBriefFallback(text);
        setBriefNotice("Clipboard access is unavailable here. Copy the text below manually.");
        return;
      }
      try {
        await navigator.clipboard.writeText(text);
        setBriefNotice("Copied. Paste it into any text editor.");
      } catch {
        setBriefFallback(text);
        setBriefNotice("Clipboard access was denied. Copy the text below manually.");
      }
    } catch (error) {
      setBriefError(error instanceof Error ? error.message : "Unable to copy the application brief");
    } finally {
      setBriefBusy(false);
    }
  }, [jobId, briefScope]);

  const handleUseSuggestion = useCallback(async () => {
    if (!ticket?.answer || !selected) return;
    setAiError("");
    try {
      await aiAdoptCheck(jobId, ticket.ticket, selected.key, String(selected.revision));
      setDraft(ticket.answer);
      dirtyRef.current = true;
      setDirty(true);
      setSaveNotice("Suggestion placed in your editor. Review it, then save to keep it.");
    } catch (error) {
      setAiError(
        error instanceof Error
          ? `${error.message} The question or sources changed; review the current material before copying text manually.`
          : "The preview is stale; review the current material before copying text manually.",
      );
    }
  }, [ticket, selected, jobId]);

  if (loading) return <p role="status">Loading application questions…</p>;
  if (loadError !== "") {
    return (
      <section className="panel" aria-label="Questions loading error">
        <p>{loadError}</p>
        <button className="button button-secondary" type="button" onClick={() => void reload()}>
          Retry
        </button>
      </section>
    );
  }
  if (!snapshot) return <></>;

  const answerTasks = allQuestions.filter((q) => triageOf(q) === "answer");
  const employerItems = allQuestions.filter((q) => triageOf(q) === "employer");
  const reviewItems = allQuestions.filter((q) => triageOf(q) === "review");
  const profileGroups = [
    { label: "Observed on the form", items: snapshot.live.filter((q) => q.triageCategory === "profile") },
    { label: "Preview — check the employer form", items: snapshot.early.filter((q) => q.triageCategory === "profile") },
  ].filter((group) => group.items.length > 0);

  const selectedIndex = selected ? answerTasks.findIndex((q) => questionId(q) === selectedId) : -1;
  const staleBaseline = selected !== null && selected.revision !== baselineRevision && dirty;
  const canSave = selected !== null && (dirty || selected.libraryAutoPrepared || (reusable && selected.reusableEligible)) && selected.editable && snapshot.editingAllowed && !readOnly;
  const evidenceMatches = (evidenceRecords ?? []).filter((record) => {
    const needle = evidenceQuery.trim().toLocaleLowerCase();
    return needle === "" || `${record.title} ${record.situation} ${record.actions} ${record.employer_context} ${record.role_context} ${record.technologies}`.toLocaleLowerCase().includes(needle);
  });

  // Capture, refresh, and manual entry stay fully available but visually
  // secondary beside the primary View Application action while a question is
  // being answered. With no writing tasks they render inline and prominent
  // so discovery and manual entry are the obvious next step.
  const supportActions = (
    <>
      {!embeddedDesk && <button className="button button-secondary" type="button" disabled={captureBusy || readOnly || !snapshot.editingAllowed || !snapshot.ownsPosting} onClick={async () => {            setCaptureBusy(true);
        setCaptureNotice("");
        try {
          await captureQuestions(jobId);
          setCaptureNotice("Capture observes questions only; it does not authorize any transfer.");
        } catch (error) {
          setCaptureNotice(error instanceof Error ? error.message : "Unable to start question capture.");
        } finally { setCaptureBusy(false); }
      }}>
        {captureBusy ? "Opening capture browser…" : "Capture application questions"}
      </button>}
      <button className="button button-secondary" type="button" disabled={dirty} onClick={() => void reload()}>
        Refresh questions
      </button>
      {snapshot.editingAllowed && !readOnly && (
        <button className="button button-secondary" type="button" disabled={dirty || manualFormOpen} onClick={() => { setManualFormOpen(true); setManualError(""); }}>
          Add question manually
        </button>
      )}
    </>
  );

  return (
    <section className="panel fielddesk-question-desk" aria-labelledby="writing-title" id="writing">
      {retainedEntryId > 0 && <ReusableWritingDialog entryId={retainedEntryId} onClose={() => {
        setRetainedEntryId(0);
        void reload();
      }} />}
      <div className="section-heading">
        <div>
          <h2 id="writing-title">Questions</h2>
          {!embeddedDesk && <p className="section-subtitle">
            {snapshot.available
              ? snapshot.activeContext === "live"
                ? `${snapshot.source}. Answers save locally. Nothing is filled on the employer site.`
                : `${snapshot.source}. Preview only — not yet verified on your live form.`
              : "Saved writing below is preserved."}
            {snapshot.partial ? " Partial inspection." : ""}
          </p>}
          {embeddedDesk && (
            <>
              {snapshot.partial && <p className="section-subtitle">Only some questions were observed.</p>}
              <details className="question-provenance">
                <summary>Question sources and capture status</summary>
                <p>{snapshot.source || "No employer form has been observed for this question list."}</p>
                {snapshot.captureState?.message && <p>{snapshot.captureState.message}</p>}
                {snapshot.activeContext === "early" && <p>Published preview. Check these questions on the employer form.</p>}
              </details>
            </>
          )}
        </div>
        <div className="heading-actions">
          {!embeddedDesk && <button className="button" type="button" disabled={viewBusy || readOnly || !snapshot.editingAllowed || !snapshot.ownsPosting} onClick={async () => {
            setViewBusy(true);
            setViewNotice("");
            try {
              const result = await browserAction(jobId, snapshot.browserActive ? "focus" : "start");
              if (!result.ok) {
                setViewNotice(result.message ?? "The employer browser could not be opened.");
              } else if (!snapshot.browserActive) {
                setViewNotice("Browser opening. Navigate the employer form yourself; questions appear here automatically.");
              }
            } catch (error) {
              setViewNotice(error instanceof Error ? error.message : "The employer browser could not be opened.");
            } finally { setViewBusy(false); }
          }}>
            {viewBusy ? "Opening…" : snapshot.browserActive ? "Return to Application" : "View Application"}
          </button>}
          {answerTasks.length > 0 ? (
            <details className="capture-tools">
              <summary>{embeddedDesk ? "Question tools" : "Capture and refresh"}</summary>
              <div className="capture-tools-actions">
                {supportActions}
              </div>
            </details>
          ) : (
            supportActions
          )}
        </div>
      </div>

      {manualFormOpen && (
        <div className="panel detail-editor" aria-label="Add a question manually">
          <h3>Add question manually</h3>
          <p className="small-muted">Enter the employer&apos;s question exactly as displayed. It stays saved for this application only and never fills the employer site automatically.</p>
          <div className="field field-full">
            <label htmlFor="manual-question-text">Employer question</label>
            <input
              id="manual-question-text"
              value={manualQuestionText}
              onChange={(event) => setManualQuestionText(event.target.value)}
              placeholder="Why do you want this role?"
              maxLength={500}
            />
          </div>
          {manualError !== "" && <p className="job-form-error" role="alert">{manualError}</p>}
          <div className="form-actions">
            <button className="button button-primary" type="button" disabled={manualBusy || manualQuestionText.trim() === ""} onClick={() => void handleAddManualQuestion()}>
              {manualBusy ? "Adding…" : "Add question"}
            </button>
            <button className="button button-secondary" type="button" onClick={() => { setManualFormOpen(false); setManualQuestionText(""); setManualError(""); }}>
              Cancel
            </button>
          </div>
        </div>
      )}

      {captureNotice && <p role="status">{captureNotice}</p>}
      {viewNotice && <p role="status">{viewNotice}</p>}
      {!embeddedDesk && <p role="status" aria-label="Question capture status" className="fielddesk-question-status">
        {snapshot.captureState?.phase
          ? `Capture — ${snapshot.captureState.phase}: ${snapshot.captureState.message}`
          : snapshot.browserActive
            ? "Browser open. New questions appear as you navigate."
            : snapshot.ownsPosting
              ? "Employer form has not been observed. Manually retained questions stay application-only."
              : "Employer form cannot be observed here. Retained questions stay application-only; complete answers on the employer site yourself."}
      </p>}
      {!embeddedDesk && dirty && <p className="small-muted">Save your answer before refreshing the question list.</p>}

      {discoveryStatus === "checking" && <p role="status">Checking for application questions…</p>}
      {discoveryStatus === "unsupported" && snapshot.ownsPosting && answerTasks.length > 0 && <p className="writing-notice">This employer offers no early question preview. Open View Application and navigate the employer form; observed questions appear here automatically.</p>}
      {discoveryStatus === "failed" && onRetryDiscovery && <p className="writing-notice">We could not check questions right now. Your saved work is safe. <button className="button button-secondary" type="button" onClick={onRetryDiscovery}>Retry question check</button>{snapshot.ownsPosting && snapshot.editingAllowed && !readOnly && " You can also select Capture application questions."}</p>}

      {(snapshot.returnNotice !== "" || snapshot.earlyNotice !== "") && (
        <p className="writing-notice" role="note">
          {[snapshot.returnNotice, snapshot.earlyNotice].filter((part) => part !== "").join(" ")}
        </p>
      )}

      {(!snapshot.editingAllowed || readOnly) && (
        <p className="writing-notice" role="note">
          This application is no longer active. Answers are read-only; history below is preserved.
        </p>
      )}

      {!snapshot.available && allQuestions.length === 0 && snapshot.previous.length === 0 && (
        <div className="empty-state">
          <h3>No questions discovered yet</h3>
          <p>
            {!snapshot.ownsPosting ? "Add a question manually to get started." : discoveryStatus === "checking" ? "Checking this posting for questions." : embeddedDesk ? "Open the application form beside this desk, then choose Capture questions." : "Questions require live observation for this employer. Open View Application and navigate the employer form; questions appear here automatically."}
          </p>
        </div>
      )}

      {embeddedDesk && profileGroups.length > 0 && (
        <section className="preparation-profile" aria-label="Reusable profile information">
          <div>
            <h3>Reusable profile information</h3>
            <p>Review these details in your profile. Transfer requires your authorization.</p>
          </div>
          {profileGroups.map((group) => (
            <div key={group.label}>
              <small>{group.label}</small>
              <ul>{group.items.map((q) => <li key={questionId(q)}>{q.label}</li>)}</ul>
            </div>
          ))}
          <a href="/candidate">Open profile</a>
        </section>
      )}

      {answerTasks.length > 0 && (
        <>
          <div className={embeddedDesk ? "preparation-workbench" : undefined}>
          {embeddedDesk && answerTasks.length > 1 && (
            <details className="preparation-question-list" open>
              <summary>Questions to prepare</summary>
              <ul>
                {answerTasks.map((question) => (
                  <li key={questionId(question)}>
                    <button type="button" aria-current={selectedId === questionId(question) ? "true" : undefined}
                      onClick={() => pickQuestion(question)}>
                      <span>{question.label}</span>
                      <small>{question.libraryAutoPrepared ? "Suggested" : question.value.trim() ? "Saved locally" : question.required ? "Required · Unanswered" : "Unanswered"}</small>
                    </button>
                  </li>
                ))}
              </ul>
            </details>
          )}
          <div className={embeddedDesk ? "preparation-workbench-main" : undefined}>
          <div className="question-navigator" aria-label="Question navigation">
            <button
              className="button button-secondary"
              type="button"
              disabled={selectedIndex <= 0}
              onClick={() => { if (selectedIndex > 0) pickQuestion(answerTasks[selectedIndex - 1]); }}
            >
              ← Previous
            </button>
            <div className="question-selector">
              <span className="small-muted" id="question-position">Question {selectedIndex + 1} of {answerTasks.length}</span>
              <Select.Root
                value={selectedId}
                items={answerTasks.map((q) => ({ value: questionId(q), label: q.label }))}
                onValueChange={(next) => {
                  if (typeof next !== "string") return;
                  const target = answerTasks.find((q) => questionId(q) === next);
                  if (target) pickQuestion(target);
                }}
              >
                <Select.Trigger
                  className="question-select-trigger"
                  aria-labelledby="question-position question-select-value question-select-status"
                >
                  <Select.Value id="question-select-value" className="question-select-value">
                    {(value: string | null) => {
                      const current = answerTasks.find((q) => questionId(q) === value) ?? selected;
                      return current ? current.label : "Select a question";
                    }}
                  </Select.Value>
                  <span
                    id="question-select-status"
                    className={`question-select-status${selected && selected.value !== "" && !selected.libraryAutoPrepared ? " is-prepared" : " is-open"}`}
                  >
                    {selected?.libraryAutoPrepared ? "Suggested" : selected && selected.value !== "" ? "Saved" : "Needs answer"}
                  </span>
                  <Select.Icon className="question-select-icon" aria-hidden="true">
                    <svg width="14" height="14" viewBox="0 0 14 14" fill="none" aria-hidden="true">
                      <path d="M3.5 5.25 7 8.75l3.5-3.5" stroke="currentColor" strokeWidth="1.75" strokeLinecap="round" strokeLinejoin="round" />
                    </svg>
                  </Select.Icon>
                </Select.Trigger>
                <Select.Portal>
                  <Select.Positioner
                    className="question-select-positioner"
                    sideOffset={4}
                    alignItemWithTrigger={false}
                  >
                    <Select.Popup className="question-select-popup">
                      <Select.List className="question-select-list">
                        {answerTasks.map((q) => (
                          <Select.Item
                            key={questionId(q)}
                            value={questionId(q)}
                            label={q.label}
                            className="question-select-item"
                          >
                            <Select.ItemIndicator className="question-select-check" aria-hidden="true">
                              <svg width="14" height="14" viewBox="0 0 14 14" fill="none" aria-hidden="true">
                                <path d="m2.5 7.25 3 3 6-6.5" stroke="currentColor" strokeWidth="1.75" strokeLinecap="round" strokeLinejoin="round" />
                              </svg>
                            </Select.ItemIndicator>
                            <Select.ItemText className="question-select-label">{q.label}</Select.ItemText>
                            <span className="small-muted">
                              {q.libraryAutoPrepared ? "Suggested" : q.value !== "" ? "Saved" : "Needs answer"}
                            </span>
                          </Select.Item>
                        ))}
                      </Select.List>
                    </Select.Popup>
                  </Select.Positioner>
                </Select.Portal>
              </Select.Root>
            </div>
          <button
            className="button button-secondary"
            type="button"
            disabled={selectedIndex < 0 || selectedIndex >= answerTasks.length - 1}
            onClick={() => { if (selectedIndex >= 0 && selectedIndex < answerTasks.length - 1) pickQuestion(answerTasks[selectedIndex + 1]); }}
          >
            Next →
          </button>
          {dirty && selected && (!embeddedDesk || navNotice) && (
            <div className="question-dirty-note">
              <p className="small-muted" role="alert">
                {navNotice !== "" ? navNotice : "Unsaved answer. Save it or discard your edits."}
              </p>
              <div className="form-actions">
                <button className="button button-secondary" type="button" onClick={discardEdits}>
                  Discard edits
                </button>
              </div>
            </div>
          )}
          </div>

          <div className="writing-desk">
            <div className="writing-editor">
              {selected ? (
                <>
                  <h3>{selected.label}</h3>
                  <p className="small-muted answer-save-state" aria-live="polite">
                    {embeddedDesk
                      ? [dirty ? "Unsaved edits" : selected.libraryAutoPrepared ? "Suggested answer · Review before saving" : selected.value !== "" ? selected.isManual || selected.manualReason ? "Draft saved locally" : "Saved locally · Review before transfer" : "Needs answer",
                        selected.required ? "Required by employer" : "", selected.isManual ? "Manual entry on employer site" : ""].filter(Boolean).join(" · ")
                      : `${selected.isManual && !selected.libraryAutoPrepared
                        ? selected.value !== "" ? "Answer saved" : "Needs answer"
                        : selected.isEarly ? `Published definition (${selected.discoverySource})` : selected.localStatus}${selected.revision > 0
                          ? ` · Saved revision ${selected.revision}` : " · Not saved yet"}${selected.required ? " · Required by employer" : " · Optional"}`}
                  </p>
                  {selected.originRecorded && (
                    <p className="small-muted">
                      Started from {selected.originQuestion !== "" ? `“${selected.originQuestion}”` : "a saved example"}
                      {selected.originEmployer !== "" ? ` (${selected.originEmployer})` : ""}. Edits since then are yours.
                    </p>
                  )}
                  {pendingSourceLabel !== "" && (
                    <p className="small-muted" role="status">
                      Starting from {pendingSourceLabel}. Review and adapt before saving.
                    </p>
                  )}
                  {pendingEvidenceLabel !== "" && <p className="small-muted" role="status">Added an excerpt from {pendingEvidenceLabel}. Review and adapt before saving.</p>}
                  {selected.libraryAutoPrepared && !pendingOrigin && (
                    <p className="small-muted" role="status">
                      Suggested from previous writing{selected.libraryAutoQuestion !== "" && selected.libraryAutoQuestion !== selected.label ? ` (“${selected.libraryAutoQuestion}”)` : ""}. Review and save for this application.
                    </p>
                  )}
                  {staleBaseline && (
                    <p className="writing-notice" role="note">
                      The saved answer changed in another window (now revision {selected.revision}). Your edits are kept; saving uses your original revision {baselineRevision} and will ask you to review first.
                    </p>
                  )}
                  {selected.source !== "" && !selected.isEarly && !selected.isManual && !selected.libraryAutoPrepared && (
                    <p className="small-muted">Source: {selected.source}</p>
                  )}
                  {selected.isEarly && selected.reconciliationStatus !== "" && (
                    <p className="small-muted">
                      Reconciliation: {selected.reconciliationStatus}
                      {selected.reconciliationDetail !== "" ? ` — ${selected.reconciliationDetail}` : ""}
                    </p>
                  )}
                  {(!selected.editable || selected.manualReason !== "") && (
                    <p className="writing-notice" role="note">
                      {selected.manualReason || "This question requires manual completion in Chromium."}
                    </p>
                  )}
                  {selected.isManual && snapshot.ownsPosting && (
                    <p className="writing-notice" role="note">
                      Manually added question. It is saved for this application only and never fills the employer site automatically — complete it on the employer website yourself.
                    </p>
                  )}
                  {selected.isManual && snapshot.editingAllowed && !readOnly && editingQuestionText && (
                    <div className="field field-full">
                      <label htmlFor="manual-question-edit">Employer question (exact wording)</label>
                      <input
                        id="manual-question-edit"
                        value={questionDraft}
                        onChange={(event) => { setUnsaved("answers", true); setQuestionDraft(event.target.value); markAnswerDirty(draft, event.target.value); }}
                        maxLength={500}
                      />
                      <div className="form-actions">
                        <button className="button button-secondary" type="button" onClick={() => { setEditingQuestionText(false); setQuestionDraft(selected.label); markAnswerDirty(draft, selected.label); }}>
                          Keep current wording
                        </button>
                      </div>
                    </div>
                  )}
                  {embeddedDesk && (
                    <button className="text-link writing-reference-link" type="button" aria-controls="question-references" onClick={() => {
                      const references = referencesRef.current;
                      if (!references) return;
                      references.open = true;
                      references.querySelector("summary")?.focus();
                    }}>Find writing and evidence</button>
                  )}
                  <QuestionEditor
                    question={selected}
                    value={draft}
                    disabled={!selected.editable || !snapshot.editingAllowed || readOnly}
                    onChange={(next) => {
                      // Report the keystroke to the host immediately: the
                      // reconciling effect below can lag an instant quit.
                      setUnsaved("answers", true);
                      setDraft(next);
                      markAnswerDirty(next, questionDraft);
                    }}
                  />
                  <div className="fielddesk-answer-actions">
                    <button
                      className="button button-primary"
                      type="button"
                      disabled={saving || !canSave || evidenceUseBusyID !== 0}
                      onClick={() => void handleSave()}
                    >
                      {saving ? "Saving…" : "Save for this application only"}
                    </button>
                    {selected.libraryEligible && !selected.libraryAutoPrepared && selected.revision > 0 &&
                      selected.value.trim() !== "" && selected.editable && snapshot.editingAllowed && !readOnly && (
                        <button className="button button-secondary" type="button" disabled={dirty || saving || retaining}
                          onClick={() => void retainSavedAnswer()}>{retaining ? "Keeping…" : "Keep for future applications"}</button>
                      )}
                    <details className="fielddesk-answer-more">
                      <summary>More</summary>
                      <div className="fielddesk-answer-more-menu">
                        {selected.isManual && snapshot.editingAllowed && !readOnly && !editingQuestionText && <button className="button button-secondary" type="button" disabled={dirty} onClick={() => { setEditingQuestionText(true); setQuestionDraft(selected.label); }}>Edit question wording</button>}
                        {dirty && <button className="button button-secondary" type="button" onClick={discardEdits}>Discard edits</button>}
                        {selected.isManual && <button className="button button-secondary" type="button" disabled={dirty && draft.trim() === "" && selected.value === ""} onClick={() => void handleCopyManualAnswer()}>Copy answer</button>}
                        {selected.isManual && snapshot.editingAllowed && !readOnly && (confirmingRemove ? (
                          <>
                            <button className="button button-danger" type="button" disabled={saving || dirty} onClick={() => void handleRemoveManualQuestion()}>{saving ? "Removing…" : "Confirm remove"}</button>
                            <button className="button button-secondary" type="button" onClick={() => setConfirmingRemove(false)}>Keep question</button>
                          </>
                        ) : <button className="button button-danger" type="button" disabled={dirty} onClick={() => setConfirmingRemove(true)}>Remove question</button>)}
                      </div>
                    </details>
                  </div>
                  {selected.reusableAvailable && (
                    <div className="exact-reuse" aria-label="Exact reusable answer">
                      <h4>Exact answer available</h4>
                      <p className="small-muted">Go approved this exact wording for this employer (memory revision {selected.reusableRevision}). Editing below saves an application-only override.</p>
                      <p className="writing-answer-preview">{selected.reusableAnswer}</p>
                    </div>
                  )}
                  {selected.reusableEligible && snapshot.editingAllowed && !readOnly && (
                    <label className="confirm-row">
                      <input type="checkbox" checked={reusable} onChange={(event) => setReusable(event.target.checked)} />
                      <span>Approve exact reuse for this employer when saved</span>
                    </label>
                  )}
                  {saveError !== "" && (
                    <p className="job-form-error" role="alert">
                      {saveError}
                    </p>
                  )}
                  {saveNotice !== "" && (
                    <p className="form-notice" role="status">
                      {saveNotice}
                    </p>
                  )}
                  {selected.isManual && copyNotice !== "" && (
                    <p className="form-notice" role="status">
                      {copyNotice}
                    </p>
                  )}
                  {selected.isManual && copyFallback !== "" && (
                    <textarea rows={6} readOnly value={copyFallback} onFocus={(event) => event.target.select()} aria-label="Prepared answer to copy" />
                  )}
                  {confirmingRemove && selected.isManual && (
                    <p className="small-muted" role="note">Removing deletes this prepared answer. Saved Answer Library examples stay unchanged.</p>
                  )}
                  {replaceCandidate && (
                    <div className="writing-replace" role="alert">
                      <p><strong>Replace the text in the editor?</strong> “{replaceCandidate.label}” will replace the editor text. Your saved answer stays as it is until you save.</p>
                      <div className="form-actions">
                        <button className="button button-primary" type="button" onClick={confirmReplace}>Replace editor text</button>
                        <button className="button button-secondary" type="button" onClick={() => setReplaceCandidate(null)}>Keep my draft</button>
                      </div>
                    </div>
                  )}
                  {!embeddedDesk && dirty && <p className="small-muted">Unsaved edits stay on this screen until you save.</p>}
                  {assistError !== "" && (
                    <p className="job-form-error" role="alert">
                      {assistError}
                    </p>
                  )}
                </>
              ) : (
                <p className="small-muted">Select a question to review and answer it.</p>
              )}
            </div>

            {selected && (
              <details ref={referencesRef} id="question-references"
                className={embeddedDesk ? "desk-references" : "desk-references desk-references-inline"}
                open={referencesOpen} onToggle={(event) => setReferencesOpen(event.currentTarget.open)}>
                <summary>Previous writing and evidence</summary>
                <aside className="previous-column" aria-label="Writing and evidence">
                {Boolean(selected.applicationDrafts?.length) && (
                  <ApplicationDraftReferences key={selectedId} drafts={selected.applicationDrafts ?? []}
                    firstOpen={Boolean(preparationRequest?.showReferences && preparationRequest.questionId === selectedId)} />
                )}
                <PreviousWriting
                  jobId={jobId}
                  destination={destination}
                  question={selected}
                  baselineRevision={baselineRevision}
                  disabled={!selected.editable || !snapshot.editingAllowed || readOnly}
                  onUseAsDraft={handleUseAsDraft}
                />
                <section className="fielddesk-question-evidence" aria-label="Career evidence for this question">
                  <div className="fielddesk-context-heading">
                    <h4>Reviewed Career Evidence</h4>
                    <button className="text-link" type="button" disabled={evidenceBusy} onClick={() => void browseReviewedEvidence()} aria-expanded={evidenceOpen}>
                      {evidenceBusy ? "Loading…" : evidenceOpen ? "Hide evidence" : "Browse evidence"}
                    </button>
                  </div>
                  {(selected.evidenceSuggestions ?? []).slice(0, 2).map((item) => (
                    <article className="fielddesk-evidence-item" key={item.identity}>
                      <strong>{item.title}</strong>
                      <small>{item.outcomeState === "recorded" && item.outcome !== "" ? `Recorded outcome: ${item.outcome}` : "Outcome not recorded as a result"}</small>
                      {item.actionsExcerpt !== "" && <p>{item.actionsExcerpt}</p>}
                      {(item.matchedPhrases.length > 0 || item.matchedTerms.length > 0) && <small>
                        Matched {[
                          ...item.matchedPhrases.map((phrase) => `“${phrase}”`),
                          ...item.matchedTerms.map((term) => `“${term}”`),
                        ].slice(0, 3).join(" · ")}
                      </small>}
                      {item.sourceDocument && <small>Source: {item.sourceDocument}</small>}
                      <button className="text-link" type="button" disabled={evidencePreviewBusy} onClick={() => void inspectEvidence(item.evidenceId)}>
                        Inspect evidence
                      </button>
                    </article>
                  ))}
                  {(selected.evidenceSuggestions ?? []).length === 0 && <p className="small-muted">No reviewed evidence matched this question. Browse evidence to choose a record yourself.</p>}
                  {evidencePreviewBusy && <p role="status">Loading the full reviewed record…</p>}
                  {evidencePreviewError !== "" && <p className="job-form-error" role="alert">{evidencePreviewError}</p>}
                  {evidencePreview && (() => {
                    const matched = (selected.evidenceSuggestions ?? []).find((item) => item.evidenceId === evidencePreview.id);
                    const currentRevision = matched?.identity === `${evidencePreview.id}:${evidencePreview.revision}:${evidencePreview.created_at}`;
                    return <div className="fielddesk-evidence-record" aria-label="Full reviewed Career Evidence preview">
                      <strong>{evidencePreview.title || "Untitled reviewed experience"}</strong>
                      <small>Career Evidence #{evidencePreview.id} · revision {evidencePreview.revision} · reviewed by you</small>
                      <p><strong>Situation</strong>{evidencePreview.situation}</p>
                      <p><strong>Actions</strong>{evidencePreview.actions}</p>
                      <p><strong>Outcome</strong>{evidencePreview.outcome_state === "recorded" && evidencePreview.outcome !== "" ? evidencePreview.outcome : evidencePreview.outcome_state === "unknown" ? "Unknown" : "Not recorded"}</p>
                      <EvidenceSource record={evidencePreview} />
                      {!currentRevision && <p className="small-muted">This record changed since it was matched. Refresh the question before using it.</p>}
                      <div className="form-actions">
                        <button className="button button-secondary" type="button" disabled={!currentRevision || !canAppendEvidence || evidenceUseBusyID !== 0 || !matched?.actionsExcerpt} onClick={() => void appendEvidence(evidencePreview, matched?.actionsExcerpt)}>
                          {evidenceUseBusyID === evidencePreview.id ? "Checking revision…" : "Add action excerpt to draft"}
                        </button>
                      </div>
                    </div>;
                  })()}
                  {evidenceError !== "" && <p className="job-form-error" role="alert">{evidenceError}</p>}
                  {evidenceOpen && evidenceRecords !== null && (
                    <div className="fielddesk-evidence-browser" aria-label="Browse reviewed Career Evidence">
                      <label htmlFor="question-evidence-search">Search reviewed records</label>
                      <input id="question-evidence-search" type="search" value={evidenceQuery} onChange={(event) => setEvidenceQuery(event.target.value)} placeholder="Title, role, situation, or action" />
                      {evidenceMatches.length === 0 ? <p className="small-muted">No reviewed records match that search.</p> : evidenceMatches.map((record) => (
                        <details className="fielddesk-evidence-record" key={`${record.id}-${record.revision}`}>
                          <summary>{record.title || "Untitled reviewed experience"}<small>{[record.role_context, record.employer_context].filter(Boolean).join(" · ")}</small></summary>
                          <p><strong>Situation</strong>{record.situation}</p>
                          <p><strong>Actions</strong>{record.actions}</p>
                          <p><strong>Outcome</strong>{record.outcome_state === "recorded" && record.outcome !== "" ? record.outcome : record.outcome_state === "unknown" ? "Unknown" : "Not recorded"}</p>
                          <small>Reviewed by you</small>
                          <EvidenceSource record={record} />
                          <button className="text-link" type="button" disabled={!canAppendEvidence || evidenceUseBusyID !== 0 || record.actions.trim() === ""} onClick={() => void appendEvidence(record)}>
                            {evidenceUseBusyID === record.id ? "Checking revision…" : "Add action excerpt to draft"}
                          </button>
                        </details>
                      ))}
                    </div>
                  )}
                  <a className="fielddesk-context-link" href="/career-evidence">Browse all career evidence</a>
                </section>
                </aside>
              </details>
            )}
          </div>
          </div>
          </div>

          <details className="panel detail-editor">
          <summary><strong>Optional AI writing help</strong></summary>
            <div className="editor-content">
              {selected && selected.helpEligible && snapshot.editingAllowed && !readOnly && (
                <button className="button button-secondary" type="button" disabled={assistBusy} onClick={() => void openAssistance()}>
                  {assistBusy ? "Loading…" : "Load experience and generation"}
                </button>
              )}
              {assistOpen && assistance && (
                <div className="writing-assist" aria-label="Experience and generation">
                  <h4>Your relevant experience</h4>
                  {assistance.libraryEmpty && assistance.evidenceEmpty ? (
                    <p className="small-muted">No reviewed Career Evidence or saved writing is available yet.</p>
                  ) : (
                    <>
                      {assistance.question.evidenceSuggestions.length > 0 && (
                        <div>
                          <h5>Reviewed Career Evidence</h5>
                          <ul className="writing-suggestions">
                            {assistance.question.evidenceSuggestions.map((s) => (
                              <li key={s.identity}>
                                <strong>{s.title}</strong>
                                <small>{s.outcomeState === "recorded" && s.outcome !== "" ? `Recorded outcome: ${s.outcome}` : "Outcome not established as a result."} Reviewed revision {s.revision}.</small>
                                {s.actionsExcerpt !== "" && <p>{s.actionsExcerpt}</p>}
                              </li>
                            ))}
                          </ul>
                        </div>
                      )}
                    </>
                  )}
                  <h4>Grounded generation</h4>
                  <p className="small-muted">Generation uses only the sources you select below. The result is a suggestion until you save it.</p>
                  <fieldset className="writing-sources">
                    <legend>Applicant-reviewed Career Evidence (up to 2)</legend>
                    {(assistance.sources.Evidence ?? []).map((choice) => (
                      <label key={choice.Identity} className="confirm-row">
                        <input type="checkbox" checked={aiEvidence.includes(choice.Identity)} disabled={aiEvidence.length >= 2 && !aiEvidence.includes(choice.Identity)} onChange={(event) => setAiEvidence((prev) => event.target.checked ? [...prev, choice.Identity] : prev.filter((id) => id !== choice.Identity))} />
                        <span>{choice.Label}</span>
                      </label>
                    ))}
                    {(assistance.sources.Evidence ?? []).length === 0 && <p className="small-muted">No reviewed evidence available for selection.</p>}
                  </fieldset>
                  <fieldset className="writing-sources">
                    <legend>Previous writing (structure reference only)</legend>
                    {(assistance.sources.Writing ?? []).map((choice) => (
                      <label key={choice.Identity} className="confirm-row">
                        <input type="radio" name="ai-writing" checked={aiWriting === choice.Identity} onChange={() => setAiWriting(choice.Identity)} />
                        <span>{choice.Label}</span>
                      </label>
                    ))}
                    {(assistance.sources.Writing ?? []).length === 0 && <p className="small-muted">No saved writing available for selection.</p>}
                    {aiWriting !== "" && <button className="button button-secondary" type="button" onClick={() => setAiWriting("")}>Clear writing selection</button>}
                  </fieldset>
                  <div className="field">
                    <label htmlFor="ai-provider">Provider</label>
                    <select id="ai-provider" value={aiProvider} onChange={(event) => setAiProvider(event.target.value)}>
                      {assistance.providers.map((option) => (
                        <option key={option.ID} value={option.ID}>{option.Label}</option>
                      ))}
                    </select>
                  </div>
                  <div className="field">
                    <label htmlFor="ai-model">Model</label>
                    <input id="ai-model" value={aiModel} onChange={(event) => setAiModel(event.target.value)} />
                  </div>
                  <label className="confirm-row">
                    <input type="checkbox" checked={confirmExternal} onChange={(event) => setConfirmExternal(event.target.checked)} />
                    <span>I authorize transmitting the selected text to the provider for this specific review</span>
                  </label>
                  <div className="form-actions">
                    <button className="button button-secondary" type="button" disabled={aiBusy} onClick={() => void handleReview()}>Review sources</button>
                  </div>
                  {ticket && (
                    <div className="writing-ticket" aria-label="Generation review">
                      <p className="small-muted">{ticket.execution ?? "Review the selected sources, then authorize generation."}</p>
                      {ticket.state === "reviewed" && <button className="button button-primary" type="button" disabled={aiBusy} onClick={() => void handleGenerate()}>Authorize and generate</button>}
                      {(ticket.state === "complete" || ticket.state === "insufficient") && ticket.answer && (
                        <>
                          <h5>Suggested answer</h5>
                          <p className="writing-answer-preview">{ticket.answer}</p>
                          <div className="form-actions">
                            <button className="button button-primary" type="button" disabled={!ticket.adoptable} onClick={() => void handleUseSuggestion()}>Use suggestion in editor</button>
                            <button className="button button-secondary" type="button" onClick={() => void handleCancelTicket()}>Discard</button>
                          </div>
                        </>
                      )}
                    </div>
                  )}
                  {aiError !== "" && <p className="job-form-error" role="alert">{aiError}</p>}
                </div>
              )}
            </div>
          </details>

          <details className="panel detail-editor">
            <summary><strong>Application brief</strong></summary>
            <div className="editor-content">
              <div className="field">
                <label htmlFor="brief-scope">Questions to include</label>
                <select id="brief-scope" value={briefScope} onChange={(event) => setBriefScope(event.target.value)}>
                  <option value="unanswered">Unanswered actionable questions only</option>
                  <option value="all">All actionable questions · wording only</option>
                </select>
              </div>
              <button className="button button-secondary" type="button" disabled={briefBusy} onClick={() => void handleCopyBrief()}>{briefBusy ? "Copying…" : "Copy application brief"}</button>
              {briefError !== "" && <p className="job-form-error" role="alert">{briefError}</p>}
              {briefNotice !== "" && <p className="form-notice" role="status">{briefNotice}</p>}
              {briefFallback !== "" && <textarea rows={12} readOnly value={briefFallback} onFocus={(event) => event.target.select()} aria-label="Application brief" />}
            </div>
          </details>
        </>
      )}

      {(snapshot.unidentifiedCount > 0) && (
        <p className="writing-notice" role="note">
          {snapshot.unidentifiedCount === 1 ? "One employer control could not be stably identified; inspect it directly in the employer browser." : `${snapshot.unidentifiedCount} employer controls could not be stably identified; inspect them directly in the employer browser.`}
        </p>
      )}

      {(snapshot.profileCount > 0 || employerItems.length > 0 || reviewItems.length > 0) && (
        <div className="writing-previous" aria-label="Fields outside the writing tasks">
          {!embeddedDesk && snapshot.profileCount > 0 && <p className="small-muted">Review reusable details in Candidate Profile before authorizing transfer.</p>}
          {employerItems.length > 0 && (
            <div>
              <h3>Complete on the employer site</h3>
              <ul className="writing-suggestions">
                {employerItems.map((q) => (
                  <li key={questionId(q)}><strong>{q.label}</strong><small>{q.required ? "Required by employer" : "Optional"}</small></li>
                ))}
              </ul>
            </div>
          )}
          {reviewItems.length > 0 && (
            <div>
              <h3>Needs manual completion</h3>
              <ul className="writing-suggestions">
                {reviewItems.map((q) => (
                  <li key={questionId(q)}><strong>{q.label}</strong><small>{q.required ? "Required by employer · " : ""}{q.manualReason !== "" ? q.manualReason : "This question requires manual completion in Chromium."}</small>{formatObservedChoices(q.options) !== null && <small>{formatObservedChoices(q.options)}</small>}</li>
                ))}
              </ul>
            </div>
          )}
        </div>
      )}

      {snapshot.previous.length > 0 && (
        <div className="writing-previous">
          <h3>Preserved writing for changed questions</h3>
          <ul className="writing-suggestions">
            {snapshot.previous.map((item) => (
              <li key={`${item.early ? "early" : "live"}:${item.key}`}>
                <strong>{item.label}</strong>
                <small>{item.early ? "Early answer" : "Previous live answer"} · revision {item.revision} · preserved</small>
                <p>{item.value}</p>
              </li>
            ))}
          </ul>
        </div>
      )}
    </section>
  );
}
