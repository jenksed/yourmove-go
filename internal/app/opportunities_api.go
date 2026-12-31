package app

import (
	"database/sql"
	"encoding/json"
	"errors"
	"log"
	"net/http"
	"strconv"
	"strings"
	"time"

	"github.com/jenksed/yourmove-go/internal/platforms"
)

// Opportunities JSON transport: narrow, protected by the existing local-only
// mux. React owns presentation and disposable drafts; Go owns validation,
// identity, stages, and persistence.

type opportunityJobJSON struct {
	ID               int64  `json:"id"`
	URL              string `json:"url"`
	Host             string `json:"host"`
	Title            string `json:"title"`
	Company          string `json:"company"`
	Description      string `json:"description"`
	Stage            string `json:"stage"`
	StageLabel       string `json:"stageLabel"`
	Priority         string `json:"priority"`
	PriorityLabel    string `json:"priorityLabel"`
	ActionLabel      string `json:"actionLabel"`
	ActionHref       string `json:"actionHref"`
	ActionReason     string `json:"actionReason"`
	SelectedResumeID int64  `json:"selectedResumeId"`
	SubmissionCount  int64  `json:"submissionCount"`
	SourceStatus     string `json:"sourceStatus"`
	CompanyOrHost    string `json:"companyOrHost"`
	DisplayTitle     string `json:"displayTitle"`
	Attention        string `json:"attention"`
	ParkedAt         string `json:"parkedAt"`
	// Provider is the Go-owned ATS platform key ("" when unrecognized) with
	// its accessible label. React renders these verbatim.
	Provider      string `json:"provider"`
	ProviderLabel string `json:"providerLabel"`
}

func toOpportunityJSON(job Job) opportunityJobJSON {
	companyOrHost := job.Company
	if strings.TrimSpace(companyOrHost) == "" {
		companyOrHost = job.Host
	}
	displayTitle := job.DisplayTitle()
	return opportunityJobJSON{
		ID: job.ID, URL: job.URL, Host: job.Host, Title: job.Title,
		Company: job.Company, Description: job.Description, Stage: job.Stage,
		StageLabel: job.StageLabel(), Priority: job.Priority, PriorityLabel: job.PriorityLabel(),
		ActionLabel: job.ActionLabel(), ActionHref: job.ActionHref(), ActionReason: job.ActionReason(),
		SelectedResumeID: job.SelectedResumeID, SubmissionCount: job.SubmissionCount,
		SourceStatus: job.SourceStatus, CompanyOrHost: companyOrHost, DisplayTitle: displayTitle,
		Attention: job.Attention(), ParkedAt: job.ParkedAt,
		Provider: job.PostingProvider(), ProviderLabel: job.PostingProviderLabel(),
	}
}

func writeOpportunityError(w http.ResponseWriter, status int, message string) {
	w.Header().Set("Content-Type", "application/json; charset=utf-8")
	w.WriteHeader(status)
	_ = json.NewEncoder(w).Encode(map[string]string{"error": message})
}

func decodeOpportunityJSON(w http.ResponseWriter, r *http.Request, limit int64, dst any) bool {
	r.Body = http.MaxBytesReader(w, r.Body, limit)
	decoder := json.NewDecoder(r.Body)
	decoder.DisallowUnknownFields()
	if err := decoder.Decode(dst); err != nil {
		writeOpportunityError(w, http.StatusBadRequest, "Invalid request body")
		return false
	}
	return true
}

// GET /api/opportunities returns the same queue Go renders for /jobs.
// opportunityPostingContext uses the same duplicate check as intake so the
// browser companion never confuses two job keys on the same site.
func (a *App) opportunityPostingContext(w http.ResponseWriter, r *http.Request) {
	raw := r.URL.Query().Get("url")
	provider := platforms.PostingProvider(raw)
	marketplace, recognized := marketplaceContext(raw)
	key, _, err := normalizePostingURL(raw)
	var savedID int64
	if err == nil && (marketplace == "" || recognized) {
		index, err := loadURLIndex(a.db)
		if err != nil {
			writeOpportunityError(w, http.StatusInternalServerError, "Unable to check saved opportunities")
			return
		}
		savedID = index[postingURLIdentity(key)]
	}
	w.Header().Set("Content-Type", "application/json; charset=utf-8")
	w.Header().Set("Cache-Control", "no-store")
	_ = json.NewEncoder(w).Encode(map[string]any{
		"provider": provider, "marketplace": marketplace, "recognized": recognized, "savedId": savedID,
	})
}

func (a *App) opportunitiesAPI(w http.ResponseWriter, r *http.Request) {
	if r.Method == http.MethodGet {
		jobs, err := a.allJobs()
		if err != nil {
			log.Printf("load opportunities api: %v", err)
			writeOpportunityError(w, http.StatusInternalServerError, "Unable to load jobs")
			return
		}
		if jobs == nil {
			jobs = []Job{}
		}
		page := summarizeJobs(jobs)
		recorded, err := a.applicationsRecordedToday(time.Now())
		if err != nil {
			log.Printf("load application progress api: %v", err)
			writeOpportunityError(w, http.StatusInternalServerError, "Unable to load application progress")
			return
		}
		interviews, actions, err := a.opportunityFollowUps()
		if err != nil {
			log.Printf("load opportunity follow-ups: %v", err)
			writeOpportunityError(w, http.StatusInternalServerError, "Unable to load upcoming interviews and next actions")
			return
		}
		out := make([]opportunityJobJSON, 0, len(jobs))
		for _, job := range jobs {
			out = append(out, toOpportunityJSON(job))
		}
		w.Header().Set("Content-Type", "application/json; charset=utf-8")
		w.Header().Set("Cache-Control", "no-store")
		_ = json.NewEncoder(w).Encode(map[string]any{
			"jobs": out, "total": page.Total, "remaining": page.Remaining,
			"focus": page.Focus, "saved": page.Saved, "history": page.History,
			"applied": page.Applied, "recordedToday": recorded,
			"queueTotal": page.QueueTotal(), "recordedPercent": page.RecordedPercent(),
			"next": page.Next, "desktop": a.openPosting != nil,
			"upcomingInterviews": interviews, "outstandingActions": actions,
		})
		return
	}

	if r.Method == http.MethodPost {
		var payload struct {
			URL         string `json:"url"`
			Title       string `json:"title"`
			Company     string `json:"company"`
			Description string `json:"description"`
			Focus       bool   `json:"focus"`
			Attention   string `json:"attention"`
		}
		if !decodeOpportunityJSON(w, r, 64<<10, &payload) {
			return
		}
		focus := payload.Focus || payload.Attention == "focus"
		id, duplicate, err := a.savePostingWithIdentity(r.Context(), payload.URL, payload.Title, payload.Company, payload.Description, focus)
		if err != nil {
			status, message := http.StatusInternalServerError, "Unable to save job"
			switch {
			case errors.Is(err, errPostingInput):
				status, message = http.StatusBadRequest, "Invalid job URL or title"
			case errors.Is(err, errMarketplacePosting), errors.Is(err, errPostingNotes):
				status, message = http.StatusBadRequest, err.Error()
			case errors.Is(err, errPostingCompany):
				status, message = http.StatusBadRequest, "Invalid employer name"
			case errors.Is(err, errPostingLookup):
				message = "Unable to check saved jobs"
			}
			log.Printf("single posting intake api: %v", err)
			writeOpportunityError(w, status, message)
			return
		}
		if duplicate {
			w.Header().Set("Content-Type", "application/json; charset=utf-8")
			_ = json.NewEncoder(w).Encode(map[string]any{"id": id, "added": false, "duplicate": true})
			return
		}
		w.Header().Set("Content-Type", "application/json; charset=utf-8")
		w.WriteHeader(http.StatusCreated)
		result := map[string]any{"id": id, "added": true, "duplicate": false}
		if offer := a.discoveryBoardOffer(r.Context(), payload.URL, payload.Company); offer != nil {
			result["watchBoard"] = offer
		}
		_ = json.NewEncoder(w).Encode(result)
		return
	}

	http.Error(w, "Method not allowed", http.StatusMethodNotAllowed)
}

// POST /api/opportunities/import accepts {urls: "<one per line>"} and reuses
// the batch writer so duplicates never overwrite existing work.
func (a *App) opportunitiesImportAPI(w http.ResponseWriter, r *http.Request) {
	if r.Method != http.MethodPost {
		http.Error(w, "Method not allowed", http.StatusMethodNotAllowed)
		return
	}
	var payload struct {
		URLs any `json:"urls"`
	}
	if !decodeOpportunityJSON(w, r, 128<<10, &payload) {
		return
	}
	var raw string
	switch value := payload.URLs.(type) {
	case string:
		raw = value
	case []any:
		lines := make([]string, 0, len(value))
		for _, entry := range value {
			text, ok := entry.(string)
			if !ok {
				writeOpportunityError(w, http.StatusBadRequest, "Invalid batch input: URLs must be strings")
				return
			}
			lines = append(lines, text)
		}
		raw = strings.Join(lines, "\n")
	default:
		writeOpportunityError(w, http.StatusBadRequest, "Invalid batch input: provide URLs text")
		return
	}
	if len(raw) > 125<<10 {
		writeOpportunityError(w, http.StatusRequestEntityTooLarge, "Too much input")
		return
	}
	results, err := a.importJobBatch(raw)
	if err != nil {
		if errors.Is(err, errBatchInput) {
			writeOpportunityError(w, http.StatusBadRequest, err.Error())
			return
		}
		log.Printf("batch intake api: %v", err)
		writeOpportunityError(w, http.StatusInternalServerError, "Unable to import jobs; no changes from this batch were saved")
		return
	}
	// Begin automatic initial metadata checks for the newly added jobs only.
	// This never delays the import response: workers run in the background,
	// duplicates and unrelated jobs are untouched, and a busy engine leaves
	// the new jobs unchecked for the manual pending path.
	var added []int64
	for _, item := range results.Items {
		if item.Status == "added" {
			added = append(added, item.JobID)
		}
	}
	if len(added) > 0 {
		_, started := a.queueAutoEnrichment(added)
		results.Enrichment = &BatchEnrichment{Started: started, Total: len(added)}
	}
	w.Header().Set("Content-Type", "application/json; charset=utf-8")
	w.Header().Set("Cache-Control", "no-store")
	_ = json.NewEncoder(w).Encode(results)
}

// POST /api/opportunities/delete accepts {ids: [...], confirm: true}.
// History-bearing jobs are refused, mirroring the Go form behavior.
func (a *App) opportunitiesDeleteAPI(w http.ResponseWriter, r *http.Request) {
	if r.Method != http.MethodPost {
		http.Error(w, "Method not allowed", http.StatusMethodNotAllowed)
		return
	}
	var payload struct {
		IDs     []int64 `json:"ids"`
		Confirm bool    `json:"confirm"`
	}
	if !decodeOpportunityJSON(w, r, 8<<10, &payload) {
		return
	}
	if !payload.Confirm {
		writeOpportunityError(w, http.StatusBadRequest, "Check confirmation and type DELETE")
		return
	}
	if len(payload.IDs) == 0 || len(payload.IDs) > maxDeleteBatch {
		writeOpportunityError(w, http.StatusBadRequest, "Select up to 50 jobs to delete")
		return
	}
	deleted, err := a.deleteJobs(payload.IDs, false)
	switch {
	case errors.Is(err, sql.ErrNoRows):
		writeOpportunityError(w, http.StatusConflict, "A selected job no longer exists. Refresh the list.")
	case errors.Is(err, ErrJobHasHistory):
		writeOpportunityError(w, http.StatusConflict, "Selection includes a job with confirmed submissions. Uncheck that job; remove it individually if intended.")
	case err != nil:
		log.Printf("bulk deletion api: %v", err)
		writeOpportunityError(w, http.StatusBadRequest, "Unable to delete selected jobs; none were removed")
	default:
		w.Header().Set("Content-Type", "application/json; charset=utf-8")
		_ = json.NewEncoder(w).Encode(map[string]any{"deleted": deleted})
	}
}

// POST /api/opportunities/attention accepts {ids, attention} and moves
// unfinished jobs between Focus and Saved without touching stage,
// preparation, or history. The move is atomic: an unknown ID, invalid ID,
// terminal (History) job, or DB error moves nothing. Unknown IDs 409 so the
// client refreshes; terminal selection 409 so History stays put; invalid
// attention or selection 400.
func (a *App) opportunitiesAttentionAPI(w http.ResponseWriter, r *http.Request) {
	if r.Method != http.MethodPost {
		http.Error(w, "Method not allowed", http.StatusMethodNotAllowed)
		return
	}
	var payload struct {
		IDs       []int64 `json:"ids"`
		Attention string  `json:"attention"`
	}
	if !decodeOpportunityJSON(w, r, 8<<10, &payload) {
		return
	}
	if payload.Attention != "focus" && payload.Attention != "saved" {
		writeOpportunityError(w, http.StatusBadRequest, "Choose Focus or Saved for Later")
		return
	}
	if len(payload.IDs) == 0 || len(payload.IDs) > maxDeleteBatch {
		writeOpportunityError(w, http.StatusBadRequest, "Select up to 50 jobs to move")
		return
	}
	for _, id := range payload.IDs {
		if id <= 0 {
			writeOpportunityError(w, http.StatusBadRequest, "Invalid job selection; none were moved")
			return
		}
	}
	now := time.Now().UTC().Format(time.RFC3339)
	moved, err := a.moveJobsAttention(payload.IDs, payload.Attention, now)
	switch {
	case errors.Is(err, sql.ErrNoRows):
		writeOpportunityError(w, http.StatusConflict, "A selected job no longer exists. Refresh the list; none were moved.")
		return
	case errors.Is(err, ErrAttentionTerminal):
		writeOpportunityError(w, http.StatusConflict, "Selection includes a History job (applied, closed, or with recorded submissions). It stays in History; uncheck it to move the rest. None were moved.")
		return
	case err != nil:
		log.Printf("move attention api: %v", err)
		writeOpportunityError(w, http.StatusBadRequest, "Unable to move selected jobs; none were moved")
		return
	}
	w.Header().Set("Content-Type", "application/json; charset=utf-8")
	_ = json.NewEncoder(w).Encode(map[string]any{"moved": moved, "attention": payload.Attention})
}

// POST /api/opportunities/{id}/open is desktop-only and opens the saved URL
// in the system browser without trusting client-provided URLs.
func (a *App) opportunityOpenAPI(w http.ResponseWriter, r *http.Request) {
	if r.Method != http.MethodPost {
		http.Error(w, "Method not allowed", http.StatusMethodNotAllowed)
		return
	}
	if a.openPosting == nil {
		http.NotFound(w, r)
		return
	}
	id, err := strconv.ParseInt(r.PathValue("id"), 10, 64)
	if err != nil || id <= 0 {
		http.NotFound(w, r)
		return
	}
	job, err := a.jobByID(id)
	if errors.Is(err, sql.ErrNoRows) {
		http.NotFound(w, r)
		return
	}
	if err != nil {
		log.Printf("load posting api %d: %v", id, err)
		writeOpportunityError(w, http.StatusInternalServerError, "Unable to load saved posting")
		return
	}
	// KAN-16 availability preflight: a provider-confirmed closure blocks the
	// manual external open before any system-browser effect. Inconclusive
	// outcomes never block the applicant's manual access path.
	refreshed, block := a.ensurePostingOpen(r.Context(), id)
	if block != "" {
		writeOpportunityError(w, http.StatusConflict, block)
		return
	}
	job = refreshed
	if _, _, err := normalizePostingURL(job.URL); err != nil {
		writeOpportunityError(w, http.StatusUnprocessableEntity, "Saved job URL is invalid; edit your job data before opening")
		return
	}
	if err := a.openPosting(job.URL); err != nil {
		log.Printf("open posting api in default browser: %v", err)
		writeOpportunityError(w, http.StatusBadGateway, "Could not launch default browser; copy the saved posting URL to open it manually")
		return
	}
	w.Header().Set("Content-Type", "application/json; charset=utf-8")
	_ = json.NewEncoder(w).Encode(map[string]any{"opened": true, "id": id})
}
