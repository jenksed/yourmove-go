// YM-004C Employer continuation JSON transport.
//
// Coherent internal/app implementation (no feature-package extraction): every
// contract below reuses the existing Go-owned browser, transfer, and
// submission decisions. This file adds transport only:
//
//   - GET  /api/jobs/{id}/continuation  read-only transfer scope, token-free
//   - POST /api/jobs/{id}/browser       JSON twin of browserOperation
//     (start/observe/restart/retry-resume/stop), same launch/read-only rules
//   - POST /api/jobs/{id}/continue      JSON twin of continueApplication,
//     composing the same independently guarded commands with the same
//     destination/identity/revision/hash checks
//   - POST /api/jobs/{id}/submission-review  explicit submission-review
//     token mint, bound to the current selection (legacy GET /jobs/{id}
//     issued this as a side effect; ordinary React reads never mint)
//   - POST /api/jobs/{id}/submit         JSON twin of submitJob
//   - GET  /api/jobs/{id}/submissions    durable submission history + next job
//   - POST /api/jobs/{id}/next           JSON twin of nextApplication
//
// React may present scope but never becomes its authority: every command
// revalidates the exact submitted material when it executes. No résumé
// bytes, credentials, paths, or browser internals enter these responses.

package app

import (
	"database/sql"
	"errors"
	"log"
	"net/http"
	"net/url"
	"strconv"
	"strings"

	browser "github.com/jenksed/yourmove-go/internal/application/browser"
	"github.com/jenksed/yourmove-go/internal/application/schema"
)

type continuationAnswerJSON struct {
	Key    string `json:"key"`
	Label  string `json:"label"`
	Value  string `json:"value"`
	Source string `json:"source"`
}

type continuationManualProfileFactJSON struct {
	Label  string `json:"label"`
	Detail string `json:"detail"`
}

type continuationEarlyAnswerCandidate struct {
	ID                   int64        `json:"id"`
	Destination          string       `json:"destination"`
	DiscoverySource      string       `json:"discoverySource"`
	DiscoveryFingerprint string       `json:"discoveryFingerprint"`
	SourceQuestionID     string       `json:"sourceQuestionId"`
	Field                schema.Field `json:"field"`
	Revision             int64        `json:"revision"`
	Value                string       `json:"value"`
}

type continuationProfileJSON struct {
	Approved  bool   `json:"approved"`
	Revision  int64  `json:"revision"`
	FullName  string `json:"fullName"`
	FirstName string `json:"firstName"`
	LastName  string `json:"lastName"`
	Email     string `json:"email"`
	Phone     string `json:"phone"`
}

type continuationLetterJSON struct {
	ID          int64  `json:"id"`
	Provider    string `json:"provider"`
	Model       string `json:"model"`
	ContentHash string `json:"contentHash"`
	EditedAt    string `json:"editedAt"`
	HasBody     bool   `json:"hasBody"`
}

type continuationOtherJSON struct {
	ID    int64  `json:"id"`
	Title string `json:"title"`
	URL   string `json:"url"`
	Stage string `json:"stage"`
}

type continuationSavedJSON struct {
	CheckedAt  string `json:"checkedAt"`
	FieldCount int    `json:"fieldCount"`
	URL        string `json:"url"`
}

type continuationSubmissionJSON struct {
	ID           int64  `json:"id"`
	ResumeID     int64  `json:"resumeId"`
	ResumeReady  bool   `json:"resumeReady"`
	SubmittedAt  string `json:"submittedAt"`
	ResumeName   string `json:"resumeName"`
	ResumeSHA256 string `json:"resumeSha256"`
	Notes        string `json:"notes"`
}

func (a *App) submissionResumeReady(submission Submission) bool {
	if submission.ResumeID <= 0 || submission.ResumeSHA256 == "" {
		return false
	}
	resume, err := a.resumeByID(submission.ResumeID)
	if err != nil || resume.SHA256 != submission.ResumeSHA256 {
		return false
	}
	_, err = a.readResumeBytes(resume)
	return err == nil
}

// buildContinuation assembles the read-only transfer scope. It never mints a
// submission-review token and never writes durable state.
func (a *App) buildContinuation(jobID int64) (map[string]any, error) {
	job, err := a.jobByID(jobID)
	if err != nil {
		return nil, err
	}
	resumes, err := a.allResumes()
	if err != nil {
		return nil, err
	}
	var selected *Resume
	for i := range resumes {
		if resumes[i].ID == job.SelectedResumeID {
			selected = &resumes[i]
			break
		}
	}
	resumeValid := false
	resumeReason := ""
	if selected != nil && selected.ArchivedAt == "" {
		if _, fileErr := a.readResumeBytes(*selected); fileErr == nil {
			resumeValid = true
		} else {
			resumeReason = "The selected resume file is missing or changed. Select and save an available resume, or import it again in Documents."
		}
	} else if selected != nil {
		resumeReason = "This archived version remains for history. Select its current version for transfer."
	}
	handoff := assessResumeHandoff(job, selected)
	if resumeReason != "" && !handoff.Allowed {
		handoff.Reason = resumeReason
	}
	profile, err := a.candidateProfile()
	if err != nil {
		return nil, err
	}
	// Contact Fill authorizes the displayed snapshot independently of saved
	// approval. Reading preparation must not manufacture approved provenance.
	live, err := a.prepareQuestions(job, profile)
	if err != nil {
		return nil, err
	}
	early, err := a.prepareEarlyQuestions(job, nil)
	if err != nil {
		return nil, err
	}
	candidates := make([]continuationEarlyAnswerCandidate, 0)
	for _, q := range early.Questions {
		if q.Editable && q.EarlyAnswerID > 0 && q.Revision > 0 && strings.TrimSpace(q.Value) != "" {
			candidates = append(candidates, continuationEarlyAnswerCandidate{ID: q.EarlyAnswerID, Destination: q.Destination, DiscoverySource: q.DiscoverySource, DiscoveryFingerprint: q.DiscoveryFingerprint, SourceQuestionID: q.SourceQuestionID, Field: q.Field, Revision: q.Revision, Value: q.Value})
		}
	}
	letter, err := a.selectedCoverLetter(jobID)
	if err != nil && !errors.Is(err, sql.ErrNoRows) {
		return nil, err
	}
	state := a.browsers.state(jobID)
	prepWorkspace := jobWorkspace{
		Job: job, BrowserState: state, Handoff: handoff,
		Questions: live, EarlyQuestions: early, Letter: letter, Profile: profile,
	}
	// A failed launch with no transfer can be retried by the React fill action.
	// Retain interrupted status for display; never re-arm an attempted upload.
	if !state.Active && state.Phase == "interrupted" && state.ResumeStatus == "" {
		prepWorkspace.BrowserState.Phase = ""
	}
	preparation := summarizePreparation(prepWorkspace)
	// Completed, closed, or submission-recorded jobs expose no transfer
	// scope: the read-only summary above already returns early with no
	// includes, and no early answer or profile fact may reintroduce one.
	// The server-side continue path rejects such jobs before any browser
	// launch; React's disabled Fill button is presentation only.
	completed := job.Stage == StageApplied || job.Stage == StageClosed || job.SubmissionCount > 0
	if !completed {
		for _, q := range early.Questions {
			if !q.Editable || q.EarlyAnswerID == 0 || q.Revision == 0 || strings.TrimSpace(q.Value) == "" {
				continue
			}
			if q.Reconciliation.LiveQuestionKey != "" {
				_, liveErr := a.savedLiveAnswer(job, q.Reconciliation.LiveQuestionKey)
				if liveErr == nil {
					continue
				}
				if !errors.Is(liveErr, sql.ErrNoRows) {
					return nil, liveErr
				}
			}
			preparation.PendingAnswers = append(preparation.PendingAnswers, preparedQuestion{JobID: job.ID, Destination: q.Destination, Field: q.Field, Key: q.Key, Value: q.Value, Source: "Saved early answer — fills when the same question is found", Revision: q.Revision, Editable: true, IsEarly: true, EarlyAnswerID: q.EarlyAnswerID, DiscoverySource: q.DiscoverySource, DiscoveryFingerprint: q.DiscoveryFingerprint, SourceQuestionID: q.SourceQuestionID})
		}
		// Eligible additional profile facts (LinkedIn, location, pronouns, etc.)
		// enter the same authorized answer scope through the existing guarded
		// filler. Contact facts stay with the dedicated contact operation.
		// Unsupported or ambiguous controls have empty values and never appear.
		for _, f := range live.readyAdditionalProfileFacts() {
			preparation.PendingAnswers = append(preparation.PendingAnswers, f)
		}
	}
	preparation.PendingAnswers = pendingAnswers(preparation.PendingAnswers, state.AnswerAttempted, false)
	preparation.PendingAnswers = excludePendingAuthorizations(preparation.PendingAnswers, state.AnswerPending)
	preparation.IncludeAnswers = len(preparation.PendingAnswers) > 0
	snapshot := chooseApplicationQuestionSnapshot(job, state, live, early)
	submissions, err := a.jobSubmissions(jobID)
	if err != nil {
		return nil, err
	}
	pending := make([]continuationAnswerJSON, 0, len(preparation.PendingAnswers))
	for _, q := range preparation.PendingAnswers {
		pending = append(pending, continuationAnswerJSON{Key: q.Key, Label: q.Field.Label, Value: q.Value, Source: q.Source})
	}
	manualProfileFacts := make([]continuationManualProfileFactJSON, 0)
	if !completed {
		for _, q := range live.ProfileQuestions() {
			if q.Field.Required && strings.TrimSpace(q.Value) == "" {
				manualProfileFacts = append(manualProfileFacts, continuationManualProfileFactJSON{
					Label: q.Field.Label, Detail: "Required; no eligible Candidate Profile value is available. Complete this field manually in the employer form.",
				})
			}
		}
	}
	var otherJSON *continuationOtherJSON
	if otherID := a.browsers.otherApplication(jobID); otherID > 0 {
		if other, loadErr := a.jobByID(otherID); loadErr == nil {
			title := other.Title
			if title == "" {
				title = other.Host
			}
			otherJSON = &continuationOtherJSON{ID: other.ID, Title: title, URL: other.URL, Stage: other.Stage}
		}
	}
	var savedJSON *continuationSavedJSON
	if !state.Active {
		if saved, loadErr := a.latestInspectionBySource(jobID, "browser"); loadErr == nil && browser.OwnsPostingURL(job.URL, saved.ApplicationURL) {
			savedJSON = &continuationSavedJSON{CheckedAt: saved.CheckedAt, FieldCount: len(saved.Fields), URL: saved.ApplicationURL}
		}
	}
	submissionJSON := make([]continuationSubmissionJSON, 0, len(submissions))
	for _, s := range submissions {
		submissionJSON = append(submissionJSON, continuationSubmissionJSON{ID: s.ID, ResumeID: s.ResumeID, ResumeReady: a.submissionResumeReady(s), SubmittedAt: s.SubmittedAt, ResumeName: s.ResumeName, ResumeSHA256: s.ResumeSHA256, Notes: s.Notes})
	}
	fullName := strings.TrimSpace(profile.FirstName + " " + profile.LastName)
	editingAllowed := job.Stage != StageApplied && job.Stage != StageClosed && job.SubmissionCount == 0
	var letterJSON *continuationLetterJSON
	if letter.ID > 0 {
		letterJSON = &continuationLetterJSON{ID: letter.ID, Provider: letter.Provider, Model: letter.Model, ContentHash: letter.ContentHash(), EditedAt: letter.EditedAt, HasBody: true}
	}
	var resumeJSON *map[string]any
	if selected != nil {
		resumeJSON = &map[string]any{
			"id": selected.ID, "name": selected.Name, "kind": selected.Kind,
			"version": selected.Version, "sha256": selected.SHA256, "valid": resumeValid,
		}
	}
	return map[string]any{
		"destination":    job.URL,
		"ownsPosting":    browser.OwnsPostingURL(job.URL, job.URL),
		"desktop":        a.openPosting != nil,
		"applied":        job.Stage == StageApplied || job.SubmissionCount > 0,
		"closed":         job.Stage == StageClosed,
		"postingClosed":  closureNoticeFor(job) != "",
		"closureNotice":  closureNoticeFor(job),
		"editingAllowed": editingAllowed,
		"preparation": map[string]any{
			"title": preparation.Title, "detail": preparation.Detail,
			"recovery": preparation.Recovery, "action": preparation.Action,
			"external":      preparation.OpenExternally,
			"includeResume": preparation.IncludeResume, "includeLetter": preparation.IncludeLetter,
			"includeAnswers":   preparation.IncludeAnswers,
			"answerSummary":    preparation.AnswerSummary,
			"answerReviewHash": reactAnswerScopeHash(preparation.PendingAnswers),
		},
		"handoff":      map[string]any{"allowed": handoff.Allowed, "reason": handoff.Reason},
		"browser":      state,
		"otherBrowser": otherJSON,
		"savedBrowser": savedJSON,
		"resume":       resumeJSON,
		"profile": continuationProfileJSON{
			Approved: profile.Approved, Revision: profile.Revision,
			FullName: fullName, FirstName: profile.FirstName, LastName: profile.LastName, Email: profile.Email, Phone: profile.Phone,
		},
		"letter":                 letterJSON,
		"pendingAnswers":         pending,
		"manualProfileFacts":     manualProfileFacts,
		"answerScopeInternal":    preparation.PendingAnswers,
		"earlyAnswerCandidates":  candidates,
		"previousCount":          len(live.Previous),
		"awaitingReconciliation": len(early.AwaitingReconciliation()),
		"questionsAvailable":     snapshot.Available,
		"submissions":            submissionJSON,
		"submissionCount":        len(submissions),
		"legacyHref":             workspaceLegacyHref(jobID),
	}, nil
}

// GET /api/jobs/{id}/continuation is strictly read-only.
func (a *App) continuationAPI(w http.ResponseWriter, r *http.Request) {
	if r.Method != http.MethodGet {
		http.Error(w, "Method not allowed", http.StatusMethodNotAllowed)
		return
	}
	jobID, err := parseJobID(r)
	if err != nil {
		writeResumeError(w, http.StatusNotFound, "Unknown job")
		return
	}
	payload, err := a.buildContinuation(jobID)
	if errors.Is(err, sql.ErrNoRows) {
		writeResumeError(w, http.StatusNotFound, "Unknown job")
		return
	}
	if err != nil {
		log.Printf("load continuation %d: %v", jobID, err)
		writeResumeError(w, http.StatusInternalServerError, "Unable to load employer continuation")
		return
	}
	delete(payload, "answerScopeInternal")
	writeResumeJSON(w, http.StatusOK, payload)
}

type browserActionInput struct {
	Action         string `json:"action"`
	ConfirmRestart string `json:"confirm_restart"`
}

// POST /api/jobs/{id}/browser runs one read-only or lifecycle operation.
// Opening a browser sends no saved material; transfers stay separately
// authorized. The fresh state is always returned so React can render it.
func (a *App) continuationBrowserAPI(w http.ResponseWriter, r *http.Request) {
	if r.Method != http.MethodPost {
		http.Error(w, "Method not allowed", http.StatusMethodNotAllowed)
		return
	}
	jobID, err := parseJobID(r)
	if err != nil {
		writeResumeError(w, http.StatusNotFound, "Unknown job")
		return
	}
	var input browserActionInput
	if !decodeResumeJSON(w, r, 2<<10, &input) {
		return
	}
	job, err := a.jobByID(jobID)
	if errors.Is(err, sql.ErrNoRows) {
		writeResumeError(w, http.StatusNotFound, "Unknown job")
		return
	}
	if err != nil {
		writeResumeError(w, http.StatusInternalServerError, "Unable to load opportunity")
		return
	}
	if (job.Stage == StageApplied || job.Stage == StageClosed || job.SubmissionCount > 0) && input.Action != "focus" && input.Action != "stop" {
		writeResumeError(w, http.StatusConflict, closedBlockMessage(job, "Inspection is limited to active jobs"))
		return
	}
	// KAN-16 availability preflight: a provider-confirmed closure blocks
	// launches and transfer-armed actions before any browser effect. Focus
	// and stop stay available; inconclusive outcomes never block.
	if input.Action == "start" || input.Action == "restart" || input.Action == "retry-resume" {
		if _, block := a.ensurePostingOpen(r.Context(), jobID); block != "" {
			writeResumeError(w, http.StatusConflict, block)
			return
		}
		job, err = a.jobByID(jobID)
		if err != nil {
			writeResumeError(w, http.StatusInternalServerError, "Unable to load opportunity")
			return
		}
	}
	if !browser.OwnsPostingURL(job.URL, job.URL) {
		writeResumeError(w, http.StatusUnprocessableEntity, "Managed inspection supports saved Ashby, Greenhouse, and Lever postings")
		return
	}
	fail := func(message string) {
		writeResumeJSON(w, http.StatusOK, map[string]any{"ok": false, "message": message, "browser": a.browsers.state(jobID)})
	}
	var captureResult map[string]any
	switch input.Action {
	case "start":
		err = a.browsers.start(r.Context(), jobID, job.URL)
		if err == nil {
			a.browsers.watch(jobID, job.URL, func(o browser.Observation) (int64, error) {
				result, e := browser.AsResult(job.URL, o)
				if e != nil {
					return 0, e
				}
				return a.saveInspection(jobID, result)
			})
		}
		if err != nil {
			log.Printf("browser start: %v", err)
			a.browsers.reportLaunchFailure(jobID, err)
			fail("The employer browser could not be opened. " + a.browsers.state(jobID).Message)
			return
		}
	case "focus":
		if err := a.browsers.focus(r.Context(), jobID); err != nil {
			fail("Could not return to the employer application. " + err.Error())
			return
		}
	case "observe":
		obs, err := a.browsers.inspect(r.Context(), jobID)
		if err == nil {
			res, e := browser.AsResult(job.URL, obs)
			if e != nil {
				err = e
			} else {
				if len(res.Fields) == 0 {
					message := "No application fields are visible on this page yet. It may still be loading or may not expose supported controls. Wait and capture again, or continue with manual preparation."
					if samePostingPage(job.URL, obs.URL) {
						message = "No application fields are visible on the saved posting. Open the employer's visible Apply control, then capture again."
					}
					a.browsers.setState(jobID, "watching", message, 0, false)
					captureResult = map[string]any{"outcome": "no_fields", "fieldCount": 0, "pageUrl": obs.URL, "onSavedPosting": samePostingPage(job.URL, obs.URL), "message": message}
				} else {
					var savedID int64
					savedID, err = a.saveInspection(jobID, res)
					if err == nil {
						a.browsers.setState(jobID, "detected", "Application fields captured. Review them in Preparation.", savedID, false)
						captureResult = map[string]any{"outcome": "captured", "fieldCount": len(res.Fields), "inspectionId": savedID}
					}
				}
			}
		}
		if err != nil {
			log.Printf("inspection for job %d: %v", jobID, err)
			a.browsers.interrupt(jobID, "The application browser or its tab was closed. Reopen the application; the selected resume remains in YourMove, but unsaved form data may be lost.")
			fail("Could not inspect this page. Return to the employer posting in Chromium, or use Reopen application. No data was uploaded.")
			return
		}
	case "restart":
		if input.ConfirmRestart != "yes" {
			writeResumeError(w, http.StatusBadRequest, "Confirm that reopening may lose unsaved employer form changes")
			return
		}
		// Never carry a previous file authorization into a restarted browser.
		_ = a.browsers.close(jobID)
		if err := a.browsers.start(r.Context(), jobID, job.URL); err != nil {
			a.browsers.reportLaunchFailure(jobID, err)
			fail("The employer browser could not be reopened. " + a.browsers.state(jobID).Message)
			return
		}
		a.browsers.watch(jobID, job.URL, func(o browser.Observation) (int64, error) {
			result, e := browser.AsResult(job.URL, o)
			if e != nil {
				return 0, e
			}
			return a.saveInspection(jobID, result)
		})
	case "retry-resume":
		if err := a.browsers.retryResumePreflight(jobID); err != nil {
			a.browsers.setState(jobID, "attention", "The resume could not be safely retried. Review the live employer form or start a new authorized handoff.", 0, false)
			fail("The resume could not be safely retried. Review the live employer form or start a new authorized handoff.")
			return
		}
		a.browsers.setState(jobID, "watching", "Rechecking the current employer form without sending another file.", 0, false)
	case "stop":
		if err := a.browsers.close(jobID); err != nil {
			writeResumeError(w, http.StatusInternalServerError, "Could not close inspection browser")
			return
		}
	default:
		writeResumeError(w, http.StatusNotFound, "Unknown browser action")
		return
	}
	response := map[string]any{"ok": true, "browser": a.browsers.state(jobID)}
	if captureResult != nil {
		response["capture"] = captureResult
	}
	writeResumeJSON(w, http.StatusOK, response)
}

func samePostingPage(saved, observed string) bool {
	s, savedErr := url.Parse(saved)
	o, observedErr := url.Parse(observed)
	return savedErr == nil && observedErr == nil && s.Scheme == o.Scheme && s.Host == o.Host && strings.TrimRight(s.Path, "/") == strings.TrimRight(o.Path, "/")
}

type continueInput struct {
	Destination      string `json:"destination"`
	IncludeResume    bool   `json:"include_resume"`
	ResumeID         string `json:"resume_id"`
	ResumeHash       string `json:"resume_hash"`
	TransferContacts bool   `json:"transfer_contacts"`
	ProfileRevision  string `json:"profile_revision"`
	IncludeLetter    bool   `json:"include_letter"`
	DraftID          string `json:"draft_id"`
	BodyHash         string `json:"body_hash"`
	Mode             string `json:"mode"`
	IncludeAnswers   bool   `json:"include_answers"`
	ReviewHash       string `json:"review_hash"`
}

type continueItemResult struct {
	Item   string `json:"item"`
	OK     bool   `json:"ok"`
	Status int    `json:"status"`
	Detail string `json:"detail"`
}

func continueForm(input continueInput) url.Values {
	form := url.Values{}
	form.Set("destination", input.Destination)
	if input.IncludeResume {
		form.Set("include_resume", "yes")
	}
	form.Set("resume_id", input.ResumeID)
	form.Set("resume_hash", input.ResumeHash)
	if input.TransferContacts {
		form.Set("transfer_contacts", "yes")
	}
	form.Set("profile_revision", input.ProfileRevision)
	if input.IncludeLetter {
		form.Set("include_letter", "yes")
	}
	form.Set("draft_id", input.DraftID)
	form.Set("require_selected_letter", "yes")
	form.Set("body_hash", input.BodyHash)
	form.Set("mode", input.Mode)
	if input.IncludeAnswers {
		form.Set("include_answers", "yes")
	}
	form.Set("review_hash", input.ReviewHash)
	return form
}

// POST /api/jobs/{id}/continue composes the same independently guarded
// commands as the legacy form. Unselected material is never transferred; a
// failed item does not roll back or prevent another eligible item.
func (a *App) continuationContinueAPI(w http.ResponseWriter, r *http.Request) {
	if r.Method != http.MethodPost {
		http.Error(w, "Method not allowed", http.StatusMethodNotAllowed)
		return
	}
	jobID, err := parseJobID(r)
	if err != nil {
		writeResumeError(w, http.StatusNotFound, "Unknown job")
		return
	}
	var input continueInput
	if !decodeResumeJSON(w, r, 8<<10, &input) {
		return
	}
	job, err := a.jobByID(jobID)
	if errors.Is(err, sql.ErrNoRows) {
		writeResumeError(w, http.StatusNotFound, "Unknown job")
		return
	}
	if err != nil {
		writeResumeError(w, http.StatusInternalServerError, "Unable to load opportunity")
		return
	}
	if input.Destination != job.URL {
		writeResumeError(w, http.StatusConflict, "The employer destination changed. Review Prepare again.")
		return
	}
	// Completed, closed, or submission-recorded jobs accept no transfer.
	// React disables Fill, but the server must enforce the boundary before
	// any browser launch: resolvers alone would only downgrade items to
	// manual after a session starts.
	if job.Stage == StageApplied || job.Stage == StageClosed || job.SubmissionCount > 0 {
		writeResumeError(w, http.StatusConflict, closedBlockMessage(job, "This application is no longer active"))
		return
	}
	// KAN-16 availability preflight: a provider-confirmed closure blocks all
	// transfers before any browser launch or armed operation. The retirement
	// is persisted prep-preserving above; later per-item guards then see the
	// closed stage without re-fetching.
	if _, block := a.ensurePostingOpen(r.Context(), jobID); block != "" {
		writeResumeError(w, http.StatusConflict, block)
		return
	}
	if refreshed, err := a.jobByID(jobID); err == nil {
		job = refreshed
	}
	r = r.WithContext(withPreflightChecked(r.Context()))
	// React's Fill action carries the displayed profile revision and résumé
	// identity for material that depends on them. Revalidate both before any
	// résumé or contact effect. Letter and answer work keeps its own
	// per-item identity checks so a missing résumé never blocks them.
	if (input.IncludeResume || input.TransferContacts) && input.ProfileRevision != "" {
		profile, profileErr := a.candidateProfile()
		if profileErr != nil || input.ProfileRevision != strconv.FormatInt(profile.Revision, 10) {
			writeResumeError(w, http.StatusConflict, "Candidate Profile changed. Review it before filling.")
			return
		}
		resume, resumeErr := a.resumeByID(job.SelectedResumeID)
		if resumeErr != nil || input.ResumeID != strconv.FormatInt(resume.ID, 10) || input.ResumeHash != resume.SHA256 || resume.ArchivedAt != "" {
			writeResumeError(w, http.StatusConflict, "Select an available résumé before filling.")
			return
		}
		if _, err := a.readResumeBytes(resume); err != nil {
			writeResumeError(w, http.StatusConflict, "The selected résumé is missing or changed. Select it again before filling.")
			return
		}
	}
	if !input.IncludeResume && !input.IncludeLetter && !input.IncludeAnswers && !input.TransferContacts {
		writeResumeError(w, http.StatusUnprocessableEntity, "No transfer material was selected. Review Prepare again.")
		return
	}
	var authorizedAnswers *applicationAnswerTransfer
	answersRefused := ""
	if input.IncludeAnswers {
		payload, scopeErr := a.buildContinuation(jobID)
		if scopeErr != nil {
			writeResumeError(w, http.StatusInternalServerError, "Unable to read saved answers")
			return
		}
		scope := payload["answerScopeInternal"].([]preparedQuestion)
		if len(scope) == 0 || input.ReviewHash != reactAnswerScopeHash(scope) {
			if !input.IncludeResume && !input.IncludeLetter && !input.TransferContacts {
				writeResumeError(w, http.StatusConflict, "Saved answers changed. Review them before filling.")
				return
			}
			answersRefused = "Saved answers changed. Review them before filling."
		} else {
			// Additional Candidate Profile facts carry no answer revision;
			// their authority is the displayed approved snapshot (approval +
			// revision). An omitted or stale revision cannot authorize them.
			// Ordinary answer-only scope keeps its existing behavior.
			hasProfileFacts := false
			for _, q := range scope {
				if additionalProfileAttribute(q.Field) != "" && !q.IsEarly {
					hasProfileFacts = true
					break
				}
			}
			if hasProfileFacts {
				profile, profileErr := a.candidateProfile()
				if profileErr != nil || input.ProfileRevision == "" || input.ProfileRevision != strconv.FormatInt(profile.Revision, 10) {
					if !input.IncludeResume && !input.IncludeLetter && !input.TransferContacts {
						writeResumeError(w, http.StatusConflict, "Candidate Profile changed. Review it before filling.")
						return
					}
					answersRefused = "Candidate Profile changed. Review it before filling."
				} else {
					authorizedAnswers = a.reactAnswerTransfer(job, scope, input.ProfileRevision)
				}
			} else {
				authorizedAnswers = a.reactAnswerTransfer(job, scope, input.ProfileRevision)
			}
		}
	}
	form := continueForm(input)
	cmd := &http.Request{Method: http.MethodPost, PostForm: form}
	cmd = cmd.WithContext(r.Context())
	// A stale or otherwise ineligible letter is rejectable without
	// launching Chromium. Other explicitly authorized material still
	// proceeds: the browser starts whenever any included item may need
	// it, and each item still reports its own result.
	letterStatus := 0
	if input.IncludeLetter {
		letterStatus, _ = a.validateCoverLetterRequest(cmd, jobID)
	}
	// Letter and answer work may start its own authorized session. Viewing,
	// saving, or loading scope never starts a browser.
	if ((input.IncludeLetter && letterStatus == 0) || (input.IncludeAnswers && authorizedAnswers != nil)) && !a.browsers.state(jobID).Active {
		if err := a.browsers.start(r.Context(), jobID, job.URL); err != nil {
			writeResumeError(w, http.StatusServiceUnavailable, "Unable to open the employer browser: "+err.Error())
			return
		}
		a.browsers.watch(jobID, job.URL, func(o browser.Observation) (int64, error) {
			result, e := browser.AsResult(job.URL, o)
			if e != nil {
				return 0, e
			}
			return a.saveInspection(jobID, result)
		})
	}
	results := make([]continueItemResult, 0, 3)
	run := func(item string, included bool, fn func(*http.Request, int64) (int, string)) {
		if !included {
			return
		}
		status, detail := fn(cmd, jobID)
		results = append(results, continueItemResult{Item: item, OK: status == http.StatusSeeOther, Status: status, Detail: detail})
	}
	run("resume", input.IncludeResume, func(r *http.Request, id int64) (int, string) { return a.resumeHandoffForAction(r, id, true) })
	if input.TransferContacts && !input.IncludeResume {
		status, detail := http.StatusConflict, "The selected résumé or Candidate Profile changed. Review them before filling."
		resume, resumeErr := a.resumeByID(job.SelectedResumeID)
		profile, profileErr := a.candidateProfile()
		if resumeErr == nil && profileErr == nil && input.ResumeID == strconv.FormatInt(resume.ID, 10) && input.ResumeHash == resume.SHA256 && input.ProfileRevision == strconv.FormatInt(profile.Revision, 10) {
			if _, readErr := a.readResumeBytes(resume); readErr == nil {
				contacts := &browser.ContactValues{Revision: profile.Revision, FirstName: profile.FirstName, LastName: profile.LastName, Email: profile.Email, Phone: profile.Phone}
				current := func() bool { p, e := a.candidateProfile(); return e == nil && p.Revision == profile.Revision }
				if armErr := a.browsers.armExistingContacts(jobID, job.URL, resume.ID, resume.SHA256, contacts, current); armErr == nil {
					status, detail = http.StatusSeeOther, "Contact filling started"
				} else {
					detail = armErr.Error()
				}
			}
		}
		results = append(results, continueItemResult{Item: "contacts", OK: status == http.StatusSeeOther, Status: status, Detail: detail})
	}
	run("letter", input.IncludeLetter, a.coverLetterCommand)
	if answersRefused != "" {
		results = append(results, continueItemResult{Item: "answers", OK: false, Status: http.StatusConflict, Detail: answersRefused})
	} else {
		run("answers", input.IncludeAnswers && authorizedAnswers != nil, func(r *http.Request, id int64) (int, string) {
			if err := a.browsers.armAnswers(id, job.URL, authorizedAnswers); err != nil {
				return http.StatusConflict, err.Error()
			}
			return http.StatusSeeOther, "Answer filling started"
		})
	}
	writeResumeJSON(w, http.StatusOK, map[string]any{
		"items": results, "browser": a.browsers.state(jobID),
	})
}

// POST /api/jobs/{id}/submission-review mints one review token bound to the
// current selection. This explicit operation replaces the legacy page-load
// side effect; ordinary reads never mint tokens.
func (a *App) continuationReviewAPI(w http.ResponseWriter, r *http.Request) {
	if r.Method != http.MethodPost {
		http.Error(w, "Method not allowed", http.StatusMethodNotAllowed)
		return
	}
	jobID, err := parseJobID(r)
	if err != nil {
		writeResumeError(w, http.StatusNotFound, "Unknown job")
		return
	}
	job, err := a.jobByID(jobID)
	if errors.Is(err, sql.ErrNoRows) {
		writeResumeError(w, http.StatusNotFound, "Unknown job")
		return
	}
	if err != nil {
		writeResumeError(w, http.StatusInternalServerError, "Unable to load opportunity")
		return
	}
	token, err := newSubmissionToken()
	if err != nil {
		writeResumeError(w, http.StatusInternalServerError, "Unable to prepare submission confirmation")
		return
	}
	resumeHash := ""
	if job.SelectedResumeID > 0 {
		if resume, resumeErr := a.resumeByID(job.SelectedResumeID); resumeErr == nil {
			resumeHash = resume.SHA256
		} else if !errors.Is(resumeErr, sql.ErrNoRows) {
			writeResumeError(w, http.StatusInternalServerError, "Unable to prepare submission confirmation")
			return
		}
	}
	if err := a.recordSubmissionReview(jobID, token, job.SelectedResumeID, resumeHash); err != nil {
		if errors.Is(err, ErrSubmissionReviewStale) {
			writeResumeError(w, http.StatusConflict, "The selected resume changed while preparing. Review it again.")
			return
		}
		log.Printf("record submission review: %v", err)
		writeResumeError(w, http.StatusInternalServerError, "Unable to prepare submission confirmation")
		return
	}
	var resumeName string
	if job.SelectedResumeID > 0 {
		if resume, resumeErr := a.resumeByID(job.SelectedResumeID); resumeErr == nil {
			resumeName = resume.Name
		}
	}
	writeResumeJSON(w, http.StatusOK, map[string]any{
		"token": token, "jobId": jobID,
		"resumeId": job.SelectedResumeID, "resumeName": resumeName, "resumeHash": resumeHash,
	})
}

type submitInput struct {
	Confirm         string `json:"confirm"`
	Notes           string `json:"notes"`
	SubmissionToken string `json:"submission_token"`
}

// POST /api/jobs/{id}/submit records the applicant's manual submission
// declaration locally. It never submits to an employer. Browser opening,
// form population, or transfer success never mark the job Applied.
func (a *App) continuationSubmitAPI(w http.ResponseWriter, r *http.Request) {
	if r.Method != http.MethodPost {
		http.Error(w, "Method not allowed", http.StatusMethodNotAllowed)
		return
	}
	jobID, err := parseJobID(r)
	if err != nil {
		writeResumeError(w, http.StatusNotFound, "Unknown job")
		return
	}
	var input submitInput
	if !decodeResumeJSON(w, r, 4<<10, &input) {
		return
	}
	if input.Confirm != "yes" {
		writeResumeError(w, http.StatusBadRequest, "Confirm submission completed on employer website")
		return
	}
	if len(strings.TrimSpace(input.Notes)) > 1000 {
		writeResumeError(w, http.StatusBadRequest, "Notes too long")
		return
	}
	if err := a.recordSubmission(jobID, strings.TrimSpace(input.Notes), input.SubmissionToken); err != nil {
		if errors.Is(err, ErrSubmissionReviewStale) {
			writeResumeJSON(w, http.StatusConflict, map[string]string{
				"code":    "stale",
				"message": "Your confirmation was not recorded. This review expired, or the selected resume changed or is unavailable. Review the current resume, then confirm again.",
			})
			return
		}
		if errors.Is(err, sql.ErrNoRows) {
			writeResumeError(w, http.StatusNotFound, "Unknown job")
			return
		}
		log.Printf("record application: %v", err)
		writeResumeJSON(w, http.StatusInternalServerError, map[string]string{
			"code":    "failed",
			"message": "YourMove could not confirm whether this recording completed. Check submission history before retrying. If no record appears, return to Prepare and try again.",
		})
		return
	}
	writeResumeJSON(w, http.StatusOK, map[string]any{"recorded": true, "jobId": jobID})
}

// POST /api/jobs/{id}/unsubmit removes the most recent local submission
// record for an accidentally recorded application. It never submits to an
// employer and never touches saved answers, letters, résumé associations,
// or unrelated history. Older records stay; when none remain, the
// opportunity returns to review so editing resumes.
func (a *App) continuationUnsubmitAPI(w http.ResponseWriter, r *http.Request) {
	if r.Method != http.MethodPost {
		http.Error(w, "Method not allowed", http.StatusMethodNotAllowed)
		return
	}
	jobID, err := parseJobID(r)
	if err != nil {
		writeResumeError(w, http.StatusNotFound, "Unknown job")
		return
	}
	var input struct {
		Confirm string `json:"confirm"`
	}
	if !decodeResumeJSON(w, r, 4<<10, &input) {
		return
	}
	if input.Confirm != "yes" {
		writeResumeError(w, http.StatusBadRequest, "Confirm correction of the recorded submission")
		return
	}
	remaining, err := a.correctSubmission(jobID)
	if errors.Is(err, ErrNoSubmissionToCorrect) {
		writeResumeJSON(w, http.StatusConflict, map[string]string{
			"code":    "nothing-to-correct",
			"message": "There is no submission record to correct for this opportunity.",
		})
		return
	}
	if errors.Is(err, sql.ErrNoRows) {
		writeResumeError(w, http.StatusNotFound, "Unknown job")
		return
	}
	if err != nil {
		log.Printf("correct submission: %v", err)
		writeResumeJSON(w, http.StatusInternalServerError, map[string]string{
			"code":    "failed",
			"message": "YourMove could not correct this record. Check submission history before trying again.",
		})
		return
	}
	writeResumeJSON(w, http.StatusOK, map[string]any{"corrected": true, "jobId": jobID, "remaining": remaining})
}

// GET /api/jobs/{id}/submissions returns the durable per-job history.
func (a *App) continuationSubmissionsAPI(w http.ResponseWriter, r *http.Request) {
	if r.Method != http.MethodGet {
		http.Error(w, "Method not allowed", http.StatusMethodNotAllowed)
		return
	}
	jobID, err := parseJobID(r)
	if err != nil {
		writeResumeError(w, http.StatusNotFound, "Unknown job")
		return
	}
	if _, err := a.jobByID(jobID); errors.Is(err, sql.ErrNoRows) {
		writeResumeError(w, http.StatusNotFound, "Unknown job")
		return
	} else if err != nil {
		writeResumeError(w, http.StatusInternalServerError, "Unable to load opportunity")
		return
	}
	submissions, err := a.jobSubmissions(jobID)
	if err != nil {
		writeResumeError(w, http.StatusInternalServerError, "Unable to load applications")
		return
	}
	out := make([]continuationSubmissionJSON, 0, len(submissions))
	for _, s := range submissions {
		out = append(out, continuationSubmissionJSON{ID: s.ID, ResumeID: s.ResumeID, ResumeReady: a.submissionResumeReady(s), SubmittedAt: s.SubmittedAt, ResumeName: s.ResumeName, ResumeSHA256: s.ResumeSHA256, Notes: s.Notes})
	}
	var next *NextAction
	if jobs, loadErr := a.allJobs(); loadErr == nil {
		remaining := make([]Job, 0, len(jobs))
		for _, job := range jobs {
			if job.ID != jobID {
				remaining = append(remaining, job)
			}
		}
		next = recommendNext(remaining)
	}
	writeResumeJSON(w, http.StatusOK, map[string]any{"submissions": out, "count": len(out), "next": next})
}

// POST /api/jobs/{id}/next closes an authorized managed browser and recommends another opportunity.
func (a *App) continuationNextAPI(w http.ResponseWriter, r *http.Request) {
	if r.Method != http.MethodPost {
		http.Error(w, "Method not allowed", http.StatusMethodNotAllowed)
		return
	}
	jobID, err := parseJobID(r)
	if err != nil {
		writeResumeError(w, http.StatusNotFound, "Unknown job")
		return
	}
	if _, err := a.jobByID(jobID); errors.Is(err, sql.ErrNoRows) {
		writeResumeError(w, http.StatusNotFound, "Unknown job")
		return
	} else if err != nil {
		writeResumeError(w, http.StatusInternalServerError, "Unable to load opportunity")
		return
	}
	jobs, err := a.allJobs()
	if err != nil {
		writeResumeError(w, http.StatusInternalServerError, "Unable to load the next opportunity")
		return
	}
	if err := a.browsers.close(jobID, r.URL.Query().Get("close_browser") == "yes"); err != nil {
		if errors.Is(err, errBrowserCloseNeedsConsent) {
			writeResumeError(w, http.StatusConflict, "The employer browser is open or opening. Closing it may lose unsaved form work.")
			return
		}
		writeResumeError(w, http.StatusInternalServerError, "Could not close the employer browser. Return to the application before moving on.")
		return
	}
	remaining := make([]Job, 0, len(jobs))
	for _, job := range jobs {
		if job.ID != jobID {
			remaining = append(remaining, job)
		}
	}
	target := "/jobs"
	if next := recommendNext(remaining); next != nil {
		target = "/jobs/" + strconv.FormatInt(next.JobID, 10) + "#prepare"
	}
	writeResumeJSON(w, http.StatusOK, map[string]any{"target": target, "next": recommendNext(remaining)})
}
