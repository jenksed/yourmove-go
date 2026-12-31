package app

import (
	"context"
	"database/sql"
	"encoding/json"
	"errors"
	"fmt"
	"log"
	"net/http"
	"net/url"
	"strings"
	"time"

	"github.com/jenksed/yourmove-go/internal/platforms"
)

func (a *App) serveDiscovery(w http.ResponseWriter, _ *http.Request) {
	if a.resources == nil || len(a.resources.frontendIndex) == 0 {
		http.Error(w, "Discovery requires the React application build", http.StatusServiceUnavailable)
		return
	}
	w.Header().Set("Content-Type", "text/html; charset=utf-8")
	w.Header().Set("Cache-Control", "no-store")
	_, _ = w.Write(a.resources.frontendIndex)
}

type discoveryResult struct {
	ID              int64            `json:"id"`
	Title           string           `json:"title"`
	Company         string           `json:"company"`
	URL             string           `json:"url"`
	Location        string           `json:"location"`
	Workplace       string           `json:"workplace"`
	Salary          string           `json:"salary"`
	Description     string           `json:"description"`
	Provider        string           `json:"provider"`
	PublishedAt     string           `json:"publishedAt,omitempty"`
	UpdatedAt       string           `json:"updatedAt,omitempty"`
	FirstObserved   string           `json:"firstObserved"`
	LastObserved    string           `json:"lastObserved"`
	LastSourceCheck string           `json:"lastSourceCheck,omitempty"`
	Review          string           `json:"review"`
	OpportunityID   int64            `json:"opportunityId,omitempty"`
	Matches         []discoveryMatch `json:"matches"`
	External        bool             `json:"external"`
}

type discoveryMatch struct {
	SearchID     int64    `json:"searchId"`
	Reasons      []string `json:"reasons"`
	Relevance    int      `json:"relevance"`
	FirstMatched string   `json:"firstMatched"`
}

type discoveryLink struct {
	Label    string `json:"label"`
	URL      string `json:"url"`
	SearchID int64  `json:"searchId"`
}

func (a *App) discoveryAPI(w http.ResponseWriter, r *http.Request) {
	ctx := r.Context()
	tx, err := a.db.BeginTx(ctx, &sql.TxOptions{ReadOnly: true})
	if err != nil {
		discoveryInternalError(w, err)
		return
	}
	defer tx.Rollback()
	searches, err := discoverySearches(ctx, tx)
	if err != nil {
		discoveryInternalError(w, err)
		return
	}
	for _, search := range searches {
		if search.Enabled && !search.materialized {
			writeOpportunityError(w, http.StatusInternalServerError, "Discovery could not rebuild its saved matches. The rest of the workspace is still available.")
			return
		}
	}
	sources, err := discoverySources(ctx, tx)
	if err != nil {
		discoveryInternalError(w, err)
		return
	}
	suggestions, err := discoveryBoardSuggestions(ctx, tx, sources)
	if err != nil {
		discoveryInternalError(w, err)
		return
	}
	now := time.Now()
	results, err := discoveryResults(ctx, tx, searches, now)
	if err != nil {
		discoveryInternalError(w, err)
		return
	}

	if err := tx.Commit(); err != nil {
		discoveryInternalError(w, err)
		return
	}

	boards := []discoverySource{}
	providers := append([]discoveryProvider{}, discoveryProviders...)
	for _, source := range sources {
		if source.URL != "" {
			boards = append(boards, source)
		}
		if !source.Enabled {
			continue
		}
		for i := range providers {
			p := &providers[i]
			if p.ID != source.Provider {
				continue
			}
			p.LastAttempt = max(p.LastAttempt, source.LastAttempt)
			p.LastSuccess = max(p.LastSuccess, source.LastSuccess)
			if p.Error == "" && source.Error != "" {
				p.Error = source.Name + ": " + source.Error
			}
		}
	}
	links := []discoveryLink{}
	for i := range searches {
		search := &searches[i]
		if !search.Enabled {
			continue
		}
		for _, provider := range []string{"indeed", "linkedin"} {
			if search.accepts(provider) {
				links = append(links, discoverySearchLink(*search, provider))
			}
		}
	}
	today := now.Format("2006-01-02")
	counts := make(map[int64]int)
	for _, result := range results {
		if result.Review == "dismissed" {
			continue
		}
		for _, match := range result.Matches {
			at, _ := time.Parse(time.RFC3339Nano, match.FirstMatched)
			if at.Local().Format("2006-01-02") == today {
				counts[match.SearchID]++
			}
		}
	}
	for i := range searches {
		searches[i].NewToday = counts[searches[i].ID]
	}
	writeDiscoveryJSON(w, map[string]any{
		"searches": searches, "boards": boards, "suggestions": suggestions,
		"results": results, "providers": providers, "links": links,
	})
}

func discoverySearchLink(search discoverySearch, provider string) discoveryLink {
	query := url.Values{}
	terms := discoveryTerms(search.Include)
	keyword := search.Include
	if len(terms) > 0 {
		keyword, _ = discoveryTerm(terms[0], true)
	}
	base := "https://www.indeed.com/jobs"
	if provider == "indeed" {
		query.Set("q", keyword)
		query.Set("l", search.Location)
		if search.Remote == "remote" {
			query.Set("sc", "0kf:attr(DSQF7);")
		}
	} else {
		base = "https://www.linkedin.com/jobs/search/"
		query.Set("keywords", keyword)
		query.Set("location", search.Location)
		if search.Remote == "remote" {
			query.Set("f_WT", "2")
		}
	}
	return discoveryLink{Label: platforms.PostingProviderLabel(provider), URL: base + "?" + query.Encode(), SearchID: search.ID}
}

func discoveryResults(ctx context.Context, tx *sql.Tx, searches []discoverySearch, now time.Time) ([]discoveryResult, error) {
	index, err := loadURLIndex(tx)
	if err != nil {
		return nil, err
	}
	bySearch := make(map[int64]discoverySearch, len(searches))
	for _, search := range searches {
		bySearch[search.ID] = search
	}
	rows, err := tx.QueryContext(ctx, `SELECT p.id,p.identity,p.posting,p.first_observed,p.last_observed,p.review,
		src.last_success,src.id,src.provider,src.enabled,m.search_id,m.first_matched,m.reasons
		FROM discovery_postings p JOIN discovery_sources src ON src.id=p.source_id
		LEFT JOIN discovery_matches m ON m.posting_id=p.id
		WHERE m.posting_id IS NOT NULL OR p.review <> 'unreviewed'
		ORDER BY p.first_observed DESC,p.id DESC,m.search_id`)
	if err != nil {
		return nil, err
	}
	defer rows.Close()

	out := []discoveryResult{}
	for rows.Next() {
		var result discoveryResult
		var key, sourceID string
		var raw, storedReasons []byte
		var enabled bool
		var searchID sql.NullInt64
		var firstMatched sql.NullString
		if err := rows.Scan(&result.ID, &key, &raw, &result.FirstObserved, &result.LastObserved, &result.Review,
			&result.LastSourceCheck, &sourceID, &result.Provider, &enabled, &searchID, &firstMatched, &storedReasons); err != nil {
			return nil, err
		}
		search := bySearch[searchID.Int64]
		eligible := enabled && search.Enabled && search.usesSource(discoverySource{ID: sourceID, Provider: result.Provider})
		if !eligible && result.Review == "unreviewed" {
			continue
		}
		var posting platforms.DiscoveredPosting
		if err := json.Unmarshal(raw, &posting); err != nil {
			return nil, err
		}
		if !posting.ExpiresAt.IsZero() && !posting.ExpiresAt.After(now) {
			continue
		}
		first, _ := time.Parse(time.RFC3339Nano, result.FirstObserved)
		var reasons []string
		if eligible && search.timeRejection(posting, first, now) == "" {
			if err := json.Unmarshal(storedReasons, &reasons); err != nil {
				return nil, err
			}
		}
		if len(reasons) == 0 && result.Review == "unreviewed" {
			continue
		}
		if len(out) == 0 || out[len(out)-1].ID != result.ID {
			result.URL, result.Title, result.Company = posting.URL, posting.Metadata.Title, posting.Metadata.Company
			result.Location, result.Workplace = posting.Location, posting.Workplace
			if posting.Metadata.SalaryOrigin != "description" {
				result.Salary = posting.Metadata.SalaryText
			}
			result.Description = posting.Metadata.Description
			result.External = posting.ExternalID != ""
			result.OpportunityID = index[key]
			result.Matches = []discoveryMatch{}
			if !posting.PublishedAt.IsZero() {
				result.PublishedAt = posting.PublishedAt.Format(time.RFC3339Nano)
			}
			if !posting.UpdatedAt.IsZero() {
				result.UpdatedAt = posting.UpdatedAt.Format(time.RFC3339Nano)
			}
			out = append(out, result)
		}
		if len(reasons) > 0 {
			last := &out[len(out)-1]
			last.Matches = append(last.Matches, discoveryMatch{SearchID: searchID.Int64, Reasons: reasons, Relevance: discoveryRoleRelevance(posting.Metadata.Title, reasons), FirstMatched: firstMatched.String})
		}
	}
	return out, rows.Err()
}

func writeDiscoveryJSON(w http.ResponseWriter, value any) {
	w.Header().Set("Cache-Control", "no-store")
	w.Header().Set("Content-Type", "application/json; charset=utf-8")
	_ = json.NewEncoder(w).Encode(value)
}

func discoveryInternalError(w http.ResponseWriter, err error) {
	log.Printf("discovery: %v", err)
	writeOpportunityError(w, http.StatusInternalServerError, "Unable to update or load Discovery")
}

func (a *App) lockDiscovery(w http.ResponseWriter) bool {
	if a.discoveryMu.TryLock() {
		return true
	}
	writeOpportunityError(w, http.StatusConflict, "A Discovery refresh or edit is in progress. Try again shortly.")
	return false
}

func (a *App) discoverySearchAPI(w http.ResponseWriter, r *http.Request) {
	var search discoverySearch
	if !decodeOpportunityJSON(w, r, 16<<10, &search) {
		return
	}
	if err := search.validate(); err != nil {
		writeOpportunityError(w, http.StatusBadRequest, err.Error())
		return
	}
	if !a.lockDiscovery(w) {
		return
	}
	defer a.discoveryMu.Unlock()
	id, err := a.saveDiscoverySearch(r.Context(), search)
	if handleDiscoveryStoreError(w, err) {
		return
	}
	writeDiscoveryJSON(w, map[string]int64{"id": id})
}

func (a *App) discoveryBoardAPI(w http.ResponseWriter, r *http.Request) {
	var input struct {
		URL     string `json:"url"`
		Name    string `json:"name"`
		Enabled bool   `json:"enabled"`
	}
	if !decodeOpportunityJSON(w, r, 8<<10, &input) {
		return
	}
	board, err := platforms.ParseEmployerBoard(input.URL)
	name := strings.TrimSpace(input.Name)
	if err != nil || len(name) > 160 || strings.ContainsRune(name, 0) {
		writeOpportunityError(w, http.StatusBadRequest, "Enter a board or posting URL for a provider listed under employer boards")
		return
	}
	if !a.lockDiscovery(w) {
		return
	}
	defer a.discoveryMu.Unlock()
	if name == "" {
		name = board.Board
	}
	_, err = a.db.ExecContext(r.Context(), `INSERT INTO discovery_sources(id,provider,url,name,enabled) VALUES(?,?,?,?,?)
		ON CONFLICT(id) DO UPDATE SET enabled=excluded.enabled,name=CASE WHEN ? THEN excluded.name ELSE discovery_sources.name END`,
		board.Key(), board.Provider, board.URL(), name, input.Enabled, strings.TrimSpace(input.Name) != "")
	if handleDiscoveryStoreError(w, err) {
		return
	}
	writeDiscoveryJSON(w, map[string]string{"id": board.Key()})
}

func (a *App) discoveryRefreshAPI(w http.ResponseWriter, r *http.Request) {
	var input struct {
		SearchID int64 `json:"searchId"`
		Force    bool  `json:"force"`
	}
	if !decodeOpportunityJSON(w, r, 4<<10, &input) || !a.lockDiscovery(w) {
		return
	}
	defer a.discoveryMu.Unlock()
	report, err := a.refreshDiscovery(r.Context(), input.SearchID, input.Force, time.Now())
	if errors.Is(err, errNoDiscoverySearch) || errors.Is(err, errNoDiscoverySource) || errors.Is(err, errDiscoveryRemoteFeedOnly) {
		writeOpportunityError(w, http.StatusBadRequest, err.Error())
		return
	}
	if handleDiscoveryStoreError(w, err) {
		return
	}
	writeDiscoveryJSON(w, report)
}

func (a *App) discoveryReviewAPI(w http.ResponseWriter, r *http.Request) {
	var input struct {
		ID     int64  `json:"id"`
		Review string `json:"review"`
	}
	if !decodeOpportunityJSON(w, r, 4<<10, &input) {
		return
	}
	switch input.Review {
	case "unreviewed", "shortlisted", "dismissed":
	default:
		writeOpportunityError(w, http.StatusBadRequest, "Choose a review state")
		return
	}
	result, err := a.db.ExecContext(r.Context(), `UPDATE discovery_postings SET review=? WHERE id=?`, input.Review, input.ID)
	if err == nil {
		var count int64
		count, err = result.RowsAffected()
		if count == 0 && err == nil {
			err = sql.ErrNoRows
		}
	}
	if handleDiscoveryStoreError(w, err) {
		return
	}
	writeDiscoveryJSON(w, map[string]string{"review": input.Review})
}

func (a *App) discoveryImportAPI(w http.ResponseWriter, r *http.Request) {
	var input struct {
		ID    int64 `json:"id"`
		Focus bool  `json:"focus"`
	}
	if !decodeOpportunityJSON(w, r, 4<<10, &input) {
		return
	}
	posting, observed, err := a.discoveryPosting(r.Context(), input.ID)
	if handleDiscoveryStoreError(w, err) {
		return
	}
	if posting.ExternalID != "" {
		writeOpportunityError(w, http.StatusBadRequest, "Open the listing on its source to find the employer posting")
		return
	}
	if err := posting.Identity.ValidateURL(posting.URL); err != nil {
		discoveryInternalError(w, fmt.Errorf("invalid saved Discovery posting: %w", err))
		return
	}
	id, duplicate, err := a.savePosting(r.Context(), posting.URL, "", "", "", input.Focus, &discoveryIntake{
		metadata: posting.Metadata, observed: observed,
	})
	if handleDiscoveryStoreError(w, err) {
		return
	}
	job, err := a.jobByID(id)
	if handleDiscoveryStoreError(w, err) {
		return
	}
	writeDiscoveryJSON(w, map[string]any{"opportunityId": id, "duplicate": duplicate, "attention": job.Attention()})
}

func handleDiscoveryStoreError(w http.ResponseWriter, err error) bool {
	if err == nil {
		return false
	}
	if errors.Is(err, sql.ErrNoRows) {
		writeOpportunityError(w, http.StatusNotFound, "Discovery item no longer exists")
	} else {
		discoveryInternalError(w, err)
	}
	return true
}
