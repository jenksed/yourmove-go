package app

import (
	"context"
	"errors"
	"fmt"
	"log"
	"os"
	"sync"
	"time"

	browser "github.com/jenksed/yourmove-go/internal/application/browser"
	"github.com/jenksed/yourmove-go/internal/application/browser/chromium"
	"github.com/jenksed/yourmove-go/internal/application/browser/playwright"
)

// Read-only inspection does not confer transfer authority. The handoff alone
// pins approved contact values and resume bytes; final submission stays manual.
type readOnlySession interface {
	Observe(context.Context) (browser.Observation, error)
	Close() error
}

type browserEngineSession interface{ Engine() string }

type resumeAttachmentSession interface {
	AttachResume(context.Context, string) (chromium.AttachmentResult, error)
}

type contactFillSession interface {
	FillContacts(context.Context, browser.ContactValues) (browser.ContactResult, error)
}

type resumeHandoffInfo struct {
	resumeID       int64
	resumeHash     string
	contactCurrent func() bool
}

type resumeHandoff struct {
	resumeID          int64
	resumeHash        string
	preflightFailures int
	retryable         bool
	dir               string
	path              string
	name              string
	status            string // waiting, selected, attention
	message           string
	contacts          *browser.ContactValues
	contactStatus     string
	contactResult     browser.ContactResult
	contactCurrent    func() bool
}

type browserRunState struct {
	AnswerPending    []preparedQuestion       `json:"-"`
	AnswerAttempted  []preparedQuestion       `json:"-"`
	AnswerReviewHash string                   `json:"-"`
	AnswerStatus     string                   `json:"answer_status"`
	AnswerOutcomes   []browser.AnswerOutcome  `json:"answer_outcomes,omitempty"`
	Destination      string                   `json:"-"`
	Engine           string                   `json:"engine"`
	LetterStatus     string                   `json:"letter_status"`
	LetterMessage    string                   `json:"letter_message"`
	Contacts         *browser.ContactValues   `json:"-"`
	ContactStatus    string                   `json:"contact_status"`
	ContactSummary   string                   `json:"contact_summary"`
	ContactOutcomes  []browser.ContactOutcome `json:"contact_outcomes,omitempty"`
	ResumeStatus     string                   `json:"resume_status"`
	ResumeRetryable  bool                     `json:"resume_retryable"`
	ResumeMessage    string                   `json:"resume_message"`
	ResumeName       string                   `json:"resume_name"`
	Active           bool                     `json:"active"`
	Phase            string                   `json:"phase"` // opening, watching, detected, attention, idle
	Message          string                   `json:"message"`
	LatestID         int64                    `json:"latest_id"`
	Captured         int                      `json:"captured"`
	HandoffTitle     string                   `json:"handoff_title"`
	HandoffDetail    string                   `json:"handoff_detail"`
	HandoffRecovery  bool                     `json:"handoff_recovery"`
}

type sessionHost struct {
	embedded chromium.EmbeddedCall
	answers  map[int64]*applicationAnswerTransfer
	letters  map[int64]*coverLetterTransfer
	mu       sync.Mutex
	sessions map[int64]readOnlySession
	starting bool
	factory  func(context.Context, string) (readOnlySession, error)
	// engine resolves the employer-application browser. Nil keeps the
	// historical environment-only default for direct sessionHost users.
	engine    func() (string, error)
	cancels   map[int64]context.CancelFunc
	states    map[int64]browserRunState
	handoffs  map[int64]*resumeHandoff
	pollEvery time.Duration
}

func (h *sessionHost) state(jobID int64) browserRunState {
	h.mu.Lock()
	defer h.mu.Unlock()
	state := h.states[jobID]
	if answers := h.answers[jobID]; answers != nil {
		state.AnswerAttempted = append([]preparedQuestion(nil), answers.attempted...)
		state.AnswerPending = append([]preparedQuestion(nil), answers.approved...)
		state.AnswerReviewHash = answers.hash
		state.AnswerStatus = answers.status
		state.AnswerOutcomes = answers.outcomes
	}
	state.Active = h.sessions[jobID] != nil
	if letter := h.letters[jobID]; letter != nil {
		state.LetterStatus = letter.status
		state.LetterMessage = fmt.Sprintf("Draft %d · %s", letter.draftID, letter.message)
	}
	if up := h.handoffs[jobID]; up != nil {
		state.ResumeStatus = up.status
		state.ResumeMessage = up.message
		state.ResumeName = up.name
		state.ResumeRetryable = up.retryable
		state.Contacts = up.contacts
		state.ContactStatus = up.contactStatus
		state.ContactOutcomes = up.contactResult.Fields
		switch up.contactStatus {
		case "waiting":
			if len(up.contactResult.Fields) == 0 {
				state.ContactSummary = "Waiting for the application form to load."
			} else {
				state.ContactSummary = up.contactResult.Summary() + " Fields not found on this page can be completed manually; YourMove keeps watching."
			}
		case "checking":
			state.ContactSummary = "Filling the contact information you approved…"
		case "complete":
			state.ContactSummary = up.contactResult.Summary()
		case "attention":
			state.ContactSummary = "Contact transfer could not be fully verified. Review the remaining fields in the employer browser; nothing will be replayed."
		}
	}
	if h.starting && !state.Active {
		state.Phase = "opening"
		state.Message = "Opening the employer application…"
	}
	summary := summarizeHandoff(state)
	state.HandoffTitle = summary.Title
	state.HandoffDetail = summary.Detail
	state.HandoffRecovery = summary.Recovery
	return state
}
func (h *sessionHost) setState(jobID int64, phase, message string, latestID int64, captured bool) {
	h.mu.Lock()
	defer h.mu.Unlock()
	if h.sessions[jobID] == nil {
		return
	}
	s := h.states[jobID]
	s.Active = true
	s.Phase = phase
	s.Message = message
	if latestID > 0 {
		s.LatestID = latestID
	}
	if captured {
		s.Captured++
	}
	if h.states == nil {
		h.states = map[int64]browserRunState{}
	}
	h.states[jobID] = s
}
func (h *sessionHost) start(ctx context.Context, jobID int64, jobURL string) error {
	h.mu.Lock()
	if h.sessions[jobID] != nil {
		h.mu.Unlock()
		return nil
	}
	if h.starting || len(h.sessions) != 0 {
		h.mu.Unlock()
		return errors.New("close the existing managed browser before opening another job")
	}
	h.starting = true
	factory := h.factory
	h.mu.Unlock()
	if h.embedded != nil {
		factory = func(c context.Context, u string) (readOnlySession, error) {
			return chromium.ConnectEmbedded(c, jobID, u, h.embedded)
		}
	}
	if factory == nil {
		resolve := h.engine
		if resolve == nil {
			resolve = defaultApplicationBrowserFromEnv
		}
		engine, resolveErr := resolve()
		if resolveErr != nil {
			h.mu.Lock()
			h.starting = false
			h.mu.Unlock()
			return resolveErr
		}
		factory = func(c context.Context, u string) (readOnlySession, error) {
			switch engine {
			case "", "chromium":
				return chromium.Launch(c, u)
			case "firefox":
				return playwright.Launch(c, playwright.EngineFirefox, u)
			default:
				return nil, errors.New("unsupported application browser; choose chromium or firefox")
			}
		}
	}
	session, err := factory(ctx, jobURL)
	h.mu.Lock()
	h.starting = false
	if err == nil {
		if h.sessions == nil {
			h.sessions = map[int64]readOnlySession{}
		}
		h.sessions[jobID] = session
		if h.states == nil {
			h.states = map[int64]browserRunState{}
		}
		engine := "chromium"
		if named, ok := session.(browserEngineSession); ok {
			engine = named.Engine()
		}
		h.states[jobID] = browserRunState{Destination: jobURL, Engine: engine, Active: true, Phase: "watching", Message: "The " + engine + " employer browser is opening the application's URL directly. Waiting for application questions; continue manually if the employer requires another step."}
	}
	h.mu.Unlock()
	return err
}
func (h *sessionHost) focus(ctx context.Context, jobID int64) error {
	h.mu.Lock()
	session := h.sessions[jobID]
	h.mu.Unlock()
	if session == nil {
		return errors.New("Open the application first")
	}
	focuser, ok := session.(interface{ Focus(context.Context) error })
	if !ok {
		return errors.New("Return to the existing employer browser window")
	}
	return focuser.Focus(ctx)
}

func (h *sessionHost) inspect(ctx context.Context, jobID int64) (browser.Observation, error) {
	h.mu.Lock()
	s := h.sessions[jobID]
	h.mu.Unlock()
	if s == nil {
		return browser.Observation{}, errors.New("open the inspection browser first")
	}
	return s.Observe(ctx)
}
func (h *sessionHost) armResume(jobID int64, dir, path, name string, contacts *browser.ContactValues, details ...resumeHandoffInfo) error {
	h.mu.Lock()
	defer h.mu.Unlock()
	if h.sessions[jobID] == nil {
		return errors.New("browser is not open")
	}
	if _, ok := h.sessions[jobID].(resumeAttachmentSession); !ok {
		return errors.New("managed browser cannot attach files")
	}
	if h.handoffs == nil {
		h.handoffs = make(map[int64]*resumeHandoff)
	}
	if h.handoffs[jobID] != nil {
		return errors.New("resume preparation already authorized for this browser; close it to start a different document")
	}
	h.handoffs[jobID] = &resumeHandoff{dir: dir, path: path, name: name, status: "waiting", message: "Opening the application directly and looking for its resume field. The browser remains yours for any later pages."}
	if len(details) > 0 {
		h.handoffs[jobID].resumeID = details[0].resumeID
		h.handoffs[jobID].resumeHash = details[0].resumeHash
		h.handoffs[jobID].contactCurrent = details[0].contactCurrent
	}
	if contacts != nil {
		snapshot := *contacts
		h.handoffs[jobID].contacts = &snapshot
		h.handoffs[jobID].contactStatus = "waiting"
	}
	return nil
}

func (h *sessionHost) armExistingContacts(jobID int64, destination string, resumeID int64, resumeHash string, contacts *browser.ContactValues, current func() bool) error {
	h.mu.Lock()
	defer h.mu.Unlock()
	up := h.handoffs[jobID]
	if h.sessions[jobID] == nil || h.states[jobID].Destination != destination || up == nil || (up.status != "selected" && up.status != "present") || up.resumeID != resumeID || up.resumeHash != resumeHash || up.contactStatus != "" {
		return errors.New("Contact filling is unavailable or has already been attempted in this session")
	}
	up.contacts, up.contactStatus, up.contactCurrent = contacts, "waiting", current
	return nil
}

func (h *sessionHost) tryContacts(ctx context.Context, jobID int64) {
	if ctx.Err() != nil {
		return
	}
	h.mu.Lock()
	up, session := h.handoffs[jobID], h.sessions[jobID]
	if up == nil || session == nil || up.contacts == nil || up.contactStatus != "waiting" {
		h.mu.Unlock()
		return
	}
	up.contactStatus = "checking"
	approved := *up.contacts
	current := up.contactCurrent
	approved.Attempted = map[string]bool{}
	for _, outcome := range up.contactResult.Fields {
		if outcome.Status != "missing" {
			approved.Attempted[outcome.Key] = true
		}
	}
	h.mu.Unlock()
	filler, ok := session.(contactFillSession)
	if current != nil && !current() {
		h.mu.Lock()
		if h.handoffs[jobID] == up {
			up.contactStatus = "attention"
			up.contactResult.Fields = append(up.contactResult.Fields, browser.ContactOutcome{Key: "profile", Status: "manual", Detail: "Candidate Profile changed. Review it before filling."})
		}
		h.mu.Unlock()
		return
	}
	var result browser.ContactResult
	var err error
	if ok {
		result, err = filler.FillContacts(ctx, approved)
	} else {
		err = errors.New("contact transfer unavailable")
	}
	h.mu.Lock()
	defer h.mu.Unlock()
	if h.handoffs[jobID] != up {
		return // A closed/replaced browser never inherits the old approval.
	}
	if result.Ready {
		previous := up.contactResult.Fields
		up.contactResult = result
		for _, outcome := range previous {
			if outcome.Status != "missing" {
				up.contactResult.Fields = append(up.contactResult.Fields, outcome)
			}
		}
	}
	waiting := !result.Ready
	for _, outcome := range up.contactResult.Fields {
		if outcome.Status == "missing" {
			waiting = true
		}
	}
	switch {
	case err != nil:
		up.contactStatus = "attention"
	case waiting:
		up.contactStatus = "waiting"
	default:
		up.contactStatus = "complete"
	}
}
func (h *sessionHost) tryResume(ctx context.Context, jobID int64) {
	if ctx.Err() != nil {
		return
	}
	h.mu.Lock()
	up := h.handoffs[jobID]
	s := h.sessions[jobID]
	if up == nil || up.status != "waiting" || s == nil {
		h.mu.Unlock()
		return
	}
	// Prevent concurrent upload from manual rechecks; only one watcher owns it.
	up.status = "checking"
	h.mu.Unlock()
	uploader, ok := s.(resumeAttachmentSession)
	if !ok {
		h.resumeResult(jobID, up, "attention", "This browser cannot attach files")
		return
	}
	result, err := uploader.AttachResume(ctx, up.path)
	if errors.Is(err, chromium.ErrNoResumeInput) {
		h.resumeResult(jobID, up, "waiting", "No resume field is available on this step yet. Continue in the employer browser; YourMove will check subsequent pages.")
		return
	}
	if errors.Is(err, chromium.ErrExistingDocument) {
		h.resumeResult(jobID, up, "present", "An attachment is already present and was left unchanged. Check it in the employer form.")
		return
	}
	if err != nil {
		var preflight *chromium.PreflightError
		if errors.As(err, &preflight) {
			h.resumePreflightFailure(jobID, up)
			return
		}
		h.resumeResult(jobID, up, "attention", "Unable to confirm whether the employer received the resume. Inspect the attachment in the employer browser; do not resend automatically. ("+err.Error()+")")
		return
	}
	if result.Selected {
		if !result.Verified {
			h.resumeResult(jobID, up, "attention", "Uncertain: file selection was attempted but could not be verified. Review the attachment; it will not be retried automatically.")
			return
		}
		h.resumeResult(jobID, up, "selected", result.Detail)
		return
	}
	h.resumeResult(jobID, up, "attention", "Resume selection could not be confirmed; attach manually")
}
func (h *sessionHost) resumeResult(jobID int64, expected *resumeHandoff, status, message string) {
	h.mu.Lock()
	defer h.mu.Unlock()
	if up := h.handoffs[jobID]; up != nil && up == expected {
		up.status = status
		up.message = message
		up.retryable = false
		if status == "waiting" || status == "selected" {
			up.preflightFailures = 0
		}
	}
}

// Only transport/form-rerender errors raised before the file selection
// command are safe to retry. Stop after three failures and offer a deliberate
// recheck; do not tell users they must attach manually for a read error.
func (h *sessionHost) resumePreflightFailure(jobID int64, expected *resumeHandoff) {
	h.mu.Lock()
	defer h.mu.Unlock()
	up := h.handoffs[jobID]
	if up == nil || up != expected {
		return
	}
	up.preflightFailures++
	if up.preflightFailures < 3 {
		up.status = "waiting"
		up.retryable = false
		up.message = fmt.Sprintf("Employer form changed or could not be read. Retrying before file selection (%d/3). No file sent.", up.preflightFailures)
		return
	}
	up.status = "attention"
	up.retryable = true
	up.message = "Could not identify a stable resume input after three checks. Nothing was selected or uploaded. Use Retry resume check after the page finishes loading."
}

func (h *sessionHost) retryResumePreflight(jobID int64) error {
	h.mu.Lock()
	defer h.mu.Unlock()
	up := h.handoffs[jobID]
	if h.sessions[jobID] == nil || up == nil || up.status != "attention" || !up.retryable {
		return errors.New("no safe pre-attachment retry available; review the current employer file field manually")
	}
	up.preflightFailures = 0
	up.retryable = false
	up.status = "waiting"
	up.message = "Rechecking the resume control without changing your application."
	return nil
}

// interrupt releases a lost Chrome process, cancels the watcher and deletes
// staged resume bytes. It retains only explanatory status, never authority to
// replay an earlier attachment. Existing SQLite inspection history is untouched.
func (h *sessionHost) interrupt(jobID int64, reason string) {
	before := h.state(jobID)
	_ = h.close(jobID)
	h.mu.Lock()
	defer h.mu.Unlock()
	if h.states == nil {
		h.states = make(map[int64]browserRunState)
	}
	h.states[jobID] = browserRunState{
		Phase: "interrupted", Message: reason,
		ResumeName: before.ResumeName, ResumeStatus: before.ResumeStatus,
		ResumeMessage: before.ResumeMessage,
		LatestID:      before.LatestID, Captured: before.Captured,
	}
}

// reportLaunchFailure is shown on the normal inspection screen rather than
// leaving the user stuck on a raw HTTP error document.
func (h *sessionHost) reportLaunchFailure(jobID int64, err error) {
	h.mu.Lock()
	defer h.mu.Unlock()
	if h.states == nil {
		h.states = make(map[int64]browserRunState)
	}
	h.states[jobID] = browserRunState{Phase: "interrupted", Message: "Could not open the managed browser: " + err.Error() + ". Close any existing managed session before retrying Capture application questions."}
}

func (h *sessionHost) has(jobID int64) bool { return h.state(jobID).Active }
func (h *sessionHost) watch(jobID int64, jobURL string, save func(browser.Observation) (int64, error)) {
	h.mu.Lock()
	if h.sessions[jobID] == nil || h.cancels[jobID] != nil {
		h.mu.Unlock()
		return
	}
	ctx, cancel := context.WithCancel(context.Background())
	if h.cancels == nil {
		h.cancels = map[int64]context.CancelFunc{}
	}
	h.cancels[jobID] = cancel
	session := h.sessions[jobID]
	interval := h.pollEvery
	if interval <= 0 {
		interval = 750 * time.Millisecond
	}
	h.mu.Unlock()
	go func() {
		defer func() {
			h.mu.Lock()
			if h.sessions[jobID] == session {
				delete(h.cancels, jobID)
			}
			h.mu.Unlock()
		}()
		tick := time.NewTicker(interval)
		defer tick.Stop()
		var previous, pending string
		pendingCount := 0
		unavailable := 0
		missingPages := 0
		for {
			if ctx.Err() != nil {
				return
			}
			scanCtx, cancelScan := context.WithTimeout(ctx, 9*time.Second)
			observation, err := h.inspect(scanCtx, jobID)
			cancelScan()
			if ctx.Err() != nil {
				return
			}
			if err != nil {
				if errors.Is(err, browser.ErrNoPageTargets) {
					missingPages++
					if missingPages >= 2 {
						h.interrupt(jobID, "The application tab was closed. Reopen the application to continue. Any unsaved employer form values and attachment state may have been lost; no file will be uploaded automatically.")
						return
					}
				} else {
					missingPages = 0
				}
				if errors.Is(err, browser.ErrBrowserUnavailable) {
					unavailable++
					if unavailable >= 2 {
						h.interrupt(jobID, "the employer browser was closed or disconnected. Reopen the application to continue. Unsaved employer changes may have been lost; YourMove will not replay the resume upload.")
						return
					}
				} else {
					unavailable = 0
				}
				if errors.Is(err, browser.ErrNoMatchingTab) {
					h.setState(jobID, "attention", "This browser is on another page (possibly sign-in). Return to this employer application, or use Reopen application to start over. No document was resent.", 0, false)
				} else {
					h.setState(jobID, "attention", "This page cannot be inspected right now. Return to the employer application, or use Reopen application to restart from its posting.", 0, false)
				}
				pending = ""
				pendingCount = 0
			} else {
				unavailable = 0
				missingPages = 0
				// Avoid duplicate database writes: require a stable observed form
				// across two successive reads. Posting pages without controls are skipped.
				if !browser.OwnsPostingURL(jobURL, observation.URL) {
					h.setState(jobID, "attention", "The managed browser is not showing this saved job. Return to the application; nothing was saved.", 0, false)
					pending = ""
					pendingCount = 0
				} else if len(observation.Controls) == 0 && observation.Forms == 0 && len(observation.Actions) == 0 && len(observation.Frames) == 0 {
					h.setState(jobID, "watching", "Waiting for the application form to finish loading. If this job requires another step, continue in the employer browser.", 0, false)
					pending = ""
					pendingCount = 0
				} else {
					// Deterministic non-sensitive snapshot identity; no values read.
					result, conversionErr := browser.AsResult(jobURL, observation)
					if conversionErr != nil {
						h.setState(jobID, "attention", "The browser is no longer showing this saved job. Return to the correct application.", 0, false)
						pending = ""
						pendingCount = 0
						select {
						case <-ctx.Done():
							return
						case <-tick.C:
							continue
						}
					}
					fp := result.Fingerprint()
					if fp != previous {
						if fp == pending {
							pendingCount++
						} else {
							pending = fp
							pendingCount = 1
						}
						if pendingCount >= 2 {
							id, saveErr := save(observation)
							if errors.Is(saveErr, errBrowserInspectionHasNoFields) {
								// The observer can remain on a posting or an intermediate
								// application step. Do not persist an empty inventory or
								// downgrade prior captured requirements.
								previous = fp
								message := "No application fields are visible on this page yet. It may still be loading or may not expose supported controls. New fields will be captured after they settle."
								if samePostingPage(jobURL, observation.URL) {
									message = "No application fields are visible on the saved posting. Open the employer's visible Apply control; new fields will be captured after they settle."
								}
								h.setState(jobID, "watching", message, 0, false)
							} else if saveErr != nil {
								h.setState(jobID, "attention", "This browser view could not be saved. Use Capture now for details.", 0, false)
							} else {
								previous = fp
								h.setState(jobID, "detected", "New application fields captured. Continue on the employer page; further changes are watched.", id, true)
							}
						}
					} else {
						pending = ""
						pendingCount = 0
						h.setState(jobID, "watching", "Monitoring this application. New steps are captured after they settle.", 0, false)
					}
				}
			}
			if ctx.Err() == nil && err == nil && browser.OwnsPostingURL(jobURL, observation.URL) {
				upCtx, upCancel := context.WithTimeout(ctx, 12*time.Second)
				h.tryResume(upCtx, jobID)
				upCancel()
				contactCtx, contactCancel := context.WithTimeout(ctx, 12*time.Second)
				h.tryContacts(contactCtx, jobID)
				contactCancel()
				letterCtx, letterCancel := context.WithTimeout(ctx, 12*time.Second)
				h.tryCoverLetter(letterCtx, jobID)
				letterCancel()
				answerCtx, answerCancel := context.WithTimeout(ctx, 30*time.Second)
				h.tryAnswers(answerCtx, jobID)
				answerCancel()
			}
			select {
			case <-ctx.Done():
				return
			case <-tick.C:
			}
		}
	}()
}

var errBrowserCloseNeedsConsent = errors.New("the employer browser is open; closing it may lose unsaved form work")

func (h *sessionHost) close(jobID int64, approved ...bool) error {
	h.mu.Lock()
	if len(approved) > 0 && (h.starting || (!approved[0] && h.sessions[jobID] != nil)) {
		h.mu.Unlock()
		return errBrowserCloseNeedsConsent
	}
	s := h.sessions[jobID]
	delete(h.sessions, jobID)
	if c := h.cancels[jobID]; c != nil {
		c()
		delete(h.cancels, jobID)
	}
	delete(h.states, jobID)
	up := h.handoffs[jobID]
	delete(h.handoffs, jobID)
	letter := h.letters[jobID]
	delete(h.letters, jobID)
	delete(h.answers, jobID)
	h.mu.Unlock()
	if letter != nil {
		defer os.RemoveAll(letter.dir)
	}
	if up != nil {
		defer os.RemoveAll(up.dir)
	}
	if s == nil {
		return nil
	}
	return s.Close()
}
func (h *sessionHost) closeAll() {
	h.mu.Lock()
	var ids []int64
	for id := range h.sessions {
		ids = append(ids, id)
	}
	h.mu.Unlock()
	for _, id := range ids {
		if err := h.close(id); err != nil {
			log.Printf("close browser for job %d: %v", id, err)
		}
	}
}

// otherApplication identifies the live owner without inspecting or altering its
// browser. A session on another job must never be silently replaced.
func (h *sessionHost) otherApplication(jobID int64) int64 {
	h.mu.Lock()
	defer h.mu.Unlock()
	for id := range h.sessions {
		if id != jobID {
			return id
		}
	}
	return 0
}
