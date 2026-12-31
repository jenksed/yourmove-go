package app

import (
	"context"
	"encoding/json"
	"fmt"
	"net/http"
	"net/http/httptest"
	"path/filepath"
	"strings"
	"sync"
	"testing"
	"time"

	"github.com/jenksed/yourmove-go/internal/platforms"
	"github.com/jenksed/yourmove-go/internal/storage"
)

func discoveryTestRequest(t *testing.T, a *App, method, path, body string, status int, dst any) {
	t.Helper()
	req := httptest.NewRequest(method, "http://localhost"+path, strings.NewReader(body))
	if method == http.MethodPost {
		req.Header.Set("Content-Type", "application/json")
	}
	rec := httptest.NewRecorder()
	a.Handler().ServeHTTP(rec, req)
	if rec.Code != status {
		t.Fatalf("%s %s = %d: %s", method, path, rec.Code, rec.Body.String())
	}
	if dst != nil {
		if err := json.Unmarshal(rec.Body.Bytes(), dst); err != nil {
			t.Fatal(err)
		}
	}
}

func TestDiscoveryRefreshImportAndRestart(t *testing.T) {
	a, dir := testWorkspace(t)
	if _, err := a.db.Exec("UPDATE discovery_sources SET enabled=0"); err != nil {
		t.Fatal(err)
	}
	for _, url := range []string{"https://job-boards.greenhouse.io/fixture", "https://jobs.lever.co/fixture"} {
		discoveryTestRequest(t, a, "POST", "/api/discovery/board", fmt.Sprintf(`{"url":%q,"enabled":true}`, url), 200, nil)
	}
	discoveryTestRequest(t, a, "POST", "/api/discovery/board", `{"url":"https://job-boards.greenhouse.io.invalid/fixture","enabled":true}`, 400, nil)
	for _, spec := range []string{
		`{"name":"Remote support","include":"title:support engineer","remote":"remote","freshness":"any","enabled":true}`,
		`{"name":"Operations","include":"title:operations","freshness":"any","enabled":true}`,
	} {
		discoveryTestRequest(t, a, "POST", "/api/discovery/search", spec, 200, nil)
	}

	url := "https://job-boards.greenhouse.io/fixture/jobs/42"
	id := platforms.PostingIdentity{Provider: "greenhouse", Board: "fixture", PostingID: "42"}
	description := "Handle incidents and keep services available."
	source, err := platforms.SealPostingSource(platforms.PostingSource{
		Version: platforms.PostingSourceFormatVersion, Identity: id, DescriptionPlain: description,
	}, description)
	if err != nil {
		t.Fatal(err)
	}
	posting := platforms.DiscoveredPosting{
		Identity: id, URL: url, Workplace: "remote", Location: "United States",
		Metadata:  platforms.Metadata{Title: "Support Engineer, Web Operations", Description: description, Source: platforms.AvailablePostingSource(source)},
		UpdatedAt: time.Now().UTC().Add(-time.Hour),
	}
	calls := make(map[string]int)
	var mu sync.Mutex
	a.discoveryBoardFetch = func(_ context.Context, board platforms.EmployerBoard) (platforms.DiscoveryBatch, error) {
		mu.Lock()
		calls[board.Provider]++
		mu.Unlock()
		if board.Provider == "lever" {
			return platforms.DiscoveryBatch{Requests: 1}, fmt.Errorf("source HTTP 503")
		}
		return platforms.DiscoveryBatch{Requests: 1, Postings: []platforms.DiscoveredPosting{posting}}, nil
	}
	a.enrichmentFetch = func(context.Context, string) (platforms.Metadata, string, string) {
		t.Error("valid fresh source should be reused, and duplicate must not fetch")
		return platforms.Metadata{}, "failed", "unexpected fetch"
	}

	var report discoveryRefreshReport
	discoveryTestRequest(t, a, "POST", "/api/discovery/refresh", `{}`, 200, &report)
	if calls["greenhouse"] != 1 || calls["lever"] != 1 || report.Requests != 2 || report.Failures != 1 || report.Matches != 2 {
		t.Fatalf("shared retrieval and partial report = %+v, calls=%v", report, calls)
	}

	type state struct {
		Results   []discoveryResult
		Searches  []discoverySearch
		Providers []discoveryProvider
		Boards    []discoverySource
	}
	var first state
	discoveryTestRequest(t, a, "GET", "/api/discovery", "", 200, &first)
	if len(first.Results) != 1 || len(first.Results[0].Matches) != 2 ||
		first.Results[0].PublishedAt != "" || first.Results[0].UpdatedAt == "" || first.Results[0].LastSourceCheck == "" {
		t.Fatalf("freshness or match projection = %+v", first.Results)
	}
	discovered := first.Results[0]
	discoveryTestRequest(t, a, "POST", "/api/discovery/review", fmt.Sprintf(`{"id":%d,"review":"shortlisted"}`, discovered.ID), 200, nil)
	importBody := fmt.Sprintf(`{"id":%d}`, discovered.ID)
	var imported struct {
		OpportunityID int64 `json:"opportunityId"`
		Duplicate     bool
	}
	discoveryTestRequest(t, a, "POST", "/api/discovery/import", importBody, 200, &imported)
	if imported.OpportunityID == 0 || imported.Duplicate {
		t.Fatalf("unexpected first import %+v", imported)
	}
	opportunityID := imported.OpportunityID
	if _, err := a.db.Exec("UPDATE jobs SET title=? WHERE id=?", "My renamed opportunity", opportunityID); err != nil {
		t.Fatal(err)
	}
	discoveryTestRequest(t, a, "POST", "/api/discovery/import", importBody, 200, &imported)
	if !imported.Duplicate || imported.OpportunityID != opportunityID {
		t.Fatalf("unexpected repeat import %+v", imported)
	}
	job, err := a.jobByID(opportunityID)
	if err != nil || job.Title != "My renamed opportunity" || job.Description != description {
		t.Fatalf("re-import changed the saved opportunity: %+v %v", job, err)
	}
	alias := "https://boards.greenhouse.io/fixture/jobs/42?utm_source=test"
	if got := postingURLIdentity(alias); got != postingURLIdentity(url) {
		t.Fatalf("recognized aliases did not resolve: %q", got)
	}

	discoveryTestRequest(t, a, "POST", "/api/discovery/refresh", `{"searchId":1}`, 200, &report)
	a.Close()
	if err := a.db.Close(); err != nil {
		t.Fatal(err)
	}
	db, err := storage.OpenDB(filepath.Join(dir, "jobs.db"))
	if err != nil {
		t.Fatal(err)
	}
	t.Cleanup(func() { db.Close() })
	reopened := newTestApp(t, db, a.resumeDir)
	var after state
	discoveryTestRequest(t, reopened, "GET", "/api/discovery", "", 200, &after)
	if len(after.Results) != 1 || len(after.Searches) != 2 || len(after.Boards) != len(first.Boards) {
		t.Fatalf("reopened projection: %+v", after)
	}
	retained := after.Results[0]
	if retained.FirstObserved != discovered.FirstObserved || retained.LastObserved == discovered.LastObserved ||
		len(retained.Matches) != 2 || retained.Matches[0].FirstMatched != discovered.Matches[0].FirstMatched ||
		retained.Review != "shortlisted" || retained.OpportunityID != opportunityID {
		t.Fatalf("observation, review or opportunity association changed: %+v", retained)
	}

	// A failed check of a previously successful board keeps the prior result
	// and last complete check, while reporting a newer failed attempt.
	reopened.discoveryBoardFetch = func(context.Context, platforms.EmployerBoard) (platforms.DiscoveryBatch, error) {
		return platforms.DiscoveryBatch{Requests: 1}, fmt.Errorf("source HTTP 503")
	}
	discoveryTestRequest(t, reopened, "POST", "/api/discovery/refresh", `{}`, 200, &report)
	discoveryTestRequest(t, reopened, "GET", "/api/discovery", "", 200, &after)
	if report.Failures != 2 || len(after.Results) != 1 || after.Results[0].LastSourceCheck != retained.LastSourceCheck ||
		after.Results[0].LastObserved != retained.LastObserved || after.Providers[0].Error == "" {
		t.Fatalf("failed refresh erased successful evidence: report=%+v results=%+v", report, after.Results)
	}
}

func TestDiscoverySearchFreshnessAndPay(t *testing.T) {
	now := time.Now()
	p := platforms.DiscoveredPosting{Metadata: platforms.Metadata{
		Title: "Site reliability", Description: "Maintain WordPress hosting for enterprise customers",
	}, Workplace: "remote"}
	s := discoverySearch{Include: "title:wordpress", Remote: "remote", Freshness: "any"}
	if s.matches(p, now, now) != nil {
		t.Fatal("title-only phrase matched description")
	}
	s.Include = "WordPress"
	if s.matches(p, now, now) != nil {
		t.Fatal("unprefixed role term matched description")
	}
	s.Include = "keyword:WordPress"
	s.Freshness, s.Days = "published", 7
	if s.matches(p, now, now) != nil {
		t.Fatal("unknown publication matched a publication window")
	}
	s.Freshness = "observed"
	s.MinAnnualUSD = 80000
	if s.matches(p, now, now) != nil {
		t.Fatal("unknown comparable salary matched when excluded")
	}
	s.IncludeUnknownPay = true
	if s.matches(p, now, now) == nil {
		t.Fatal("expected an observed match with unknown comparable salary allowed")
	}
	s.Exclude = "keyword:enterprise customers"
	if s.matches(p, now, now) != nil {
		t.Fatal("description exclusion failed")
	}
}
