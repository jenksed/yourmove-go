package app

import (
	"context"
	"errors"
	"fmt"
	"strings"
	"time"

	"github.com/jenksed/yourmove-go/internal/platforms"
)

var (
	errPostingInput       = errors.New("invalid posting input")
	errPostingLookup      = errors.New("check saved postings")
	errPostingNotes       = errors.New("invalid posting notes (max 12000 characters)")
	errMarketplacePosting = errors.New("open a specific job posting and use its link")
	errPostingCompany     = errors.New("invalid employer name")
)

// savePostingURL owns single-URL intake for both HTML and JSON transports.
// New postings land in Saved for Later by default; callers pass focus=true
// for the explicit Save & Focus choice. Existing URLs bypass metadata
// retrieval and retain all saved work including attention placement. The
// duplicate result describes this pre-fetch check; storeJobIfNew still guards
// against an intervening intake, preserving the existing response semantics.
func (a *App) savePostingURL(ctx context.Context, rawURL, rawTitle string) (id int64, duplicate bool, err error) {
	return a.savePostingURLWithFocus(ctx, rawURL, rawTitle, false)
}

func (a *App) savePostingURLWithFocus(ctx context.Context, rawURL, rawTitle string, focus bool) (int64, bool, error) {
	return a.savePostingWithIdentity(ctx, rawURL, rawTitle, "", "", focus)
}

func (a *App) savePostingWithIdentity(ctx context.Context, rawURL, rawTitle, rawCompany, rawDescription string, focus bool) (id int64, duplicate bool, err error) {
	return a.savePosting(ctx, rawURL, rawTitle, rawCompany, rawDescription, focus, nil)
}

type discoveryIntake struct {
	metadata platforms.Metadata
	observed string
}

func (a *App) savePosting(ctx context.Context, rawURL, rawTitle, rawCompany, rawDescription string, focus bool, discovery *discoveryIntake) (id int64, duplicate bool, err error) {
	jobURL, host, err := normalizePostingURL(rawURL)
	title := strings.TrimSpace(rawTitle)
	company := strings.TrimSpace(rawCompany)
	description := strings.TrimSpace(rawDescription)
	if err != nil || len(title) > 200 {
		return 0, false, errPostingInput
	}
	if len([]rune(description)) > 12000 || strings.ContainsRune(description, 0) {
		return 0, false, errPostingNotes
	}
	if len([]rune(company)) > 200 || strings.ContainsRune(company, 0) {
		return 0, false, errPostingCompany
	}
	if name, recognized := marketplaceContext(jobURL); name != "" && !recognized {
		return 0, false, errMarketplacePosting
	}
	index, err := loadURLIndex(a.db)
	if err != nil {
		return 0, false, fmt.Errorf("%w: %w", errPostingLookup, err)
	}
	if existing, ok := index[postingURLIdentity(jobURL)]; ok {
		return existing, true, nil
	}
	fetch := a.enrichmentFetch
	if fetch == nil {
		fetch = fetchPostingDetails
	}
	var metadata platforms.Metadata
	var status, note string
	now := time.Now().UTC()
	checkedAt := now.Format(time.RFC3339Nano)
	if discovery != nil {
		at, _ := time.Parse(time.RFC3339Nano, discovery.observed)
		age := now.Sub(at)
		source := platforms.NormalizePostingSourceResult(discovery.metadata.Source)
		if age >= 0 && age <= time.Hour && source.Availability == platforms.PostingSourceAvailable &&
			source.Validate(jobURL, discovery.metadata.Description) == nil {
			metadata = discovery.metadata
			checkedAt = discovery.observed
			status, note = "retrieved", "Posting details returned by the latest Discovery observation."
		}
	}
	if status == "" {
		metadata, status, note = fetch(ctx, jobURL)
		checkedAt = time.Now().UTC().Format(time.RFC3339Nano)
	}
	manualDescription := description != ""
	if !manualDescription {
		description = metadata.Description
	}
	manualTitle := title != ""
	if title == "" {
		title = metadata.Title
	}
	manualCompany := company != ""
	if company == "" {
		company = metadata.Company
	}
	salaryOrigin := metadata.SalaryOrigin
	if metadata.SalaryText != "" && salaryOrigin == "" {
		salaryOrigin = "employer"
	}
	parkedAt := time.Now().UTC().Format(time.RFC3339)
	if focus {
		parkedAt = ""
	}
	job := Job{
		URL: jobURL, Host: host, Title: title, Company: company,
		Description: description, DescriptionManual: manualDescription, SalaryText: metadata.SalaryText,
		SalaryOrigin: salaryOrigin, TitleManual: manualTitle, CompanyManual: manualCompany,
		SourceStatus: status, SourceNote: note,
		SourceCheckedAt: checkedAt,
		ParkedAt:        parkedAt,
	}
	if status != "retrieved" {
		id, added, err := a.storeJobIfNew(job)
		return id, err == nil && !added, err
	}
	id, added, err := a.storeJobIfNewWithPostingSource(job, metadata.Source, checkedAt, !manualDescription && metadata.Description != "", metadata.SalaryText != "")
	return id, err == nil && !added, err
}
