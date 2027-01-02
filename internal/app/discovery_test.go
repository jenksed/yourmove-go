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
		OpportunityID int64  `json:"opportunityId"`
		Attention     string `json:"attention"`
		Duplicate     bool
	}
	discoveryTestRequest(t, a, "POST", "/api/discovery/import", importBody, 200, &imported)
	if imported.OpportunityID == 0 || imported.Duplicate || imported.Attention != "saved" {
		t.Fatalf("unexpected first import %+v", imported)
	}
	opportunityID := imported.OpportunityID
	if _, err := a.db.Exec("UPDATE jobs SET title=? WHERE id=?", "My renamed opportunity", opportunityID); err != nil {
		t.Fatal(err)
	}
	discoveryTestRequest(t, a, "POST", "/api/discovery/import", fmt.Sprintf(`{"id":%d,"focus":true}`, discovered.ID), 200, &imported)
	if !imported.Duplicate || imported.OpportunityID != opportunityID || imported.Attention != "saved" {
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
	if reasons, _ := s.matches(p, now, now); reasons != nil {
		t.Fatal("title-only phrase matched description")
	}
	s.Include = "WordPress"
	if reasons, _ := s.matches(p, now, now); reasons != nil {
		t.Fatal("unprefixed role term matched description")
	}
	s.Include = "keyword:WordPress"
	s.Freshness, s.Days = "published", 7
	if reasons, _ := s.matches(p, now, now); reasons != nil {
		t.Fatal("unknown publication matched a publication window")
	}
	s.Freshness = "observed"
	s.MinAnnualUSD = 80000
	if reasons, _ := s.matches(p, now, now); reasons != nil {
		t.Fatal("unknown comparable salary matched when excluded")
	}
	s.IncludeUnknownPay = true
	if reasons, _ := s.matches(p, now, now); reasons == nil {
		t.Fatal("expected an observed match with unknown comparable salary allowed")
	}
	s.Exclude = "keyword:enterprise customers"
	if reasons, _ := s.matches(p, now, now); reasons != nil {
		t.Fatal("description exclusion failed")
	}
}

func TestDiscoveryIncludeWordsMatchAcrossTitleVariants(t *testing.T) {
	now := time.Now()
	s := discoverySearch{Include: "technical support engineer", Freshness: "any"}
	variant := platforms.DiscoveredPosting{Metadata: platforms.Metadata{Title: "Support Engineer"}}
	if reasons, rejected := s.matches(variant, now, now); rejected != "" || len(reasons) == 0 {
		t.Fatalf("expected two shared words to match a variant title: reasons=%v rejected=%q", reasons, rejected)
	}
	reordered := platforms.DiscoveredPosting{Metadata: platforms.Metadata{Title: "Engineer, Technical Support"}}
	if _, rejected := s.matches(reordered, now, now); rejected != "" {
		t.Fatalf("expected word-order independence, rejected=%q", rejected)
	}
	unrelated := platforms.DiscoveredPosting{Metadata: platforms.Metadata{Title: "Integration Engineer"}}
	if _, rejected := s.matches(unrelated, now, now); rejected != discoveryRoleMismatch {
		t.Fatalf("expected one shared word to stay unmatched, got %q", rejected)
	}
	quoted := s
	quoted.Include = `"technical support engineer"`
	if _, rejected := quoted.matches(variant, now, now); rejected != discoveryRoleMismatch {
		t.Fatalf("quoted term kept phrase semantics, rejected=%q", rejected)
	}
	exact := platforms.DiscoveredPosting{Metadata: platforms.Metadata{Title: "Senior Technical Support Engineer"}}
	if reasons, rejected := quoted.matches(exact, now, now); rejected != "" || len(reasons) == 0 {
		t.Fatalf("quoted term should match its phrase: reasons=%v rejected=%q", reasons, rejected)
	}
}

func TestDiscoveryRoleRelevanceScoresWordMatches(t *testing.T) {
	if score := discoveryRoleRelevance("Support Engineer", []string{"Title: technical support engineer"}); score != 2 {
		t.Fatalf("expected two shared words to score 2, got %d", score)
	}
	if score := discoveryRoleRelevance("Technical Support Specialist", []string{"Title: technical support engineer"}); score != 2 {
		t.Fatalf("expected two shared words to score 2, got %d", score)
	}
}

func TestDiscoverySaveAndTargetedRefreshMaterializeSharedMatches(t *testing.T) {
	a, _ := testWorkspace(t)
	discoveryTestRequest(t, a, "POST", "/api/discovery/search",
		`{"name":"Initial","include":"platform engineer","providers":["jobicy"],"enabled":true}`, 200, nil)
	discoveryTestRequest(t, a, "POST", "/api/discovery/search",
		`{"name":"Other","include":"designer","providers":["jobicy"],"enabled":true}`, 200, nil)

	title := "Platform Engineer"
	a.discoveryFeedFetch = func(context.Context) (platforms.DiscoveryBatch, error) {
		return platforms.DiscoveryBatch{Requests: 1, Postings: []platforms.DiscoveredPosting{
			{Source: "jobicy", ExternalID: "1", URL: "https://jobicy.com/jobs/1-fixture", Metadata: platforms.Metadata{Title: title}},
		}}, nil
	}
	var report discoveryRefreshReport
	discoveryTestRequest(t, a, "POST", "/api/discovery/refresh", `{"searchId":1}`, 200, &report)
	if report.Matches != 1 || len(report.Checks[0].Searches) != 1 {
		t.Fatalf("targeted report included an unrelated search: %+v", report)
	}
	title = "Product Designer"
	discoveryTestRequest(t, a, "POST", "/api/discovery/refresh", `{"searchId":1,"force":true}`, 200, &report)
	if count := report.Checks[0].Searches[0]; count.Matched != 0 || count.Evaluated != 1 || count.Rejected[discoveryRoleMismatch] != 1 {
		t.Fatalf("targeted search diagnostics = %+v", count)
	}

	getMatches := func() []discoveryMatch {
		t.Helper()
		var state struct{ Results []discoveryResult }
		discoveryTestRequest(t, a, "GET", "/api/discovery", "", 200, &state)
		if len(state.Results) != 1 {
			t.Fatalf("expected one shared result, got %+v", state)
		}
		return state.Results[0].Matches
	}
	if matches := getMatches(); len(matches) != 1 || matches[0].SearchID != 2 {
		t.Fatalf("targeted refresh did not update other searches: %+v", matches)
	}
	discoveryTestRequest(t, a, "POST", "/api/discovery/search",
		`{"id":1,"name":"Revised","include":"designer","providers":["jobicy"],"enabled":true}`, 200, nil)
	matches := getMatches()
	if len(matches) != 2 {
		t.Fatalf("save did not materialize matches against cached postings: %+v", matches)
	}

	// Simulate an older build saving an edit without updating its match rows.
	if _, err := a.db.Exec(`UPDATE discovery_searches SET spec=? WHERE id=2`, []byte(`{"name":"Legacy edit","include":"accountant","providers":["jobicy"],"enabled":true}`)); err != nil {
		t.Fatal(err)
	}
	if err := a.reconcileLegacyDiscoveryMatches(context.Background()); err != nil {
		t.Fatal(err)
	}
	if repaired := getMatches(); len(repaired) != 1 || repaired[0].SearchID != 1 || repaired[0].FirstMatched != matches[0].FirstMatched {
		t.Fatalf("legacy reconciliation affected unrelated match history: %+v", repaired)
	}
}

func TestDiscoveryJobicyCacheRetriesFailureAndReportsReuse(t *testing.T) {
	a, _ := testWorkspace(t)
	discoveryTestRequest(t, a, "POST", "/api/discovery/search",
		`{"name":"Remote","providers":["jobicy"],"enabled":true}`, 200, nil)
	var calls int
	var fail = true
	a.discoveryFeedFetch = func(context.Context) (platforms.DiscoveryBatch, error) {
		calls++
		if fail {
			return platforms.DiscoveryBatch{Requests: 1}, context.DeadlineExceeded
		}
		return platforms.DiscoveryBatch{Requests: 1, Postings: []platforms.DiscoveredPosting{
			{Source: "jobicy", ExternalID: "1", URL: "https://jobicy.com/jobs/1-fixture", Metadata: platforms.Metadata{Title: "Engineer"}},
		}}, nil
	}
	run := func(force bool, state string, wantCalls int) discoverySourceReport {
		t.Helper()
		var report discoveryRefreshReport
		discoveryTestRequest(t, a, "POST", "/api/discovery/refresh", fmt.Sprintf(`{"force":%t}`, force), 200, &report)
		if len(report.Checks) != 1 || report.Checks[0].State != state || calls != wantCalls {
			t.Fatalf("refresh got %d calls and %+v, want %d calls and %s", calls, report, wantCalls, state)
		}
		return report.Checks[0]
	}
	run(false, "failed", 1)
	fail = false
	success := run(false, "live", 2)
	cached := run(false, "cached", 2)
	if cached.CachedUntil == "" || cached.LastSuccess != success.LastSuccess || cached.Searches[0].Matched != 1 {
		t.Fatalf("cache evidence missing: %+v", cached)
	}
	fail = true
	failed := run(true, "failed", 3)
	if failed.LastSuccess != success.LastSuccess || failed.Error == "" || failed.Searches[0].Matched != 1 {
		t.Fatalf("failed live check lost previous evidence: %+v", failed)
	}
	fail = false
	run(false, "live", 4)
}

func TestDiscoveryRoleRelevanceUsesStrongestTitleEvidence(t *testing.T) {
	for _, tc := range []struct {
		title   string
		reasons []string
		want    int
	}{
		{"Software Engineer", []string{"Title: software engineer"}, 4},
		{"Sr. Software Engineer, Privacy", []string{"Title: software engineer"}, 3},
		{"Executive Assistant to Software Engineer", []string{"Title: software engineer"}, 2},
		{"Engineering Team Coordinator", []string{"Description: engineering"}, 1},
		{"Software Engineer", []string{"Location: New York"}, 0},
		{"Senior Platform Engineer, Developer Tools", []string{"Title: developer", "Title: platform engineer"}, 3},
	} {
		if got := discoveryRoleRelevance(tc.title, tc.reasons); got != tc.want {
			t.Errorf("%q / %v ranked %d, want %d", tc.title, tc.reasons, got, tc.want)
		}
	}
}
