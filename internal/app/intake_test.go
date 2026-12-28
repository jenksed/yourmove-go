package app

import (
	"net/http"
	"net/http/httptest"
	"net/url"
	"path/filepath"
	"strings"
	"sync"
	"testing"

	"github.com/jenksed/yourmove-go/internal/storage"
)

func TestNormalizePostingURL(t *testing.T) {
	for _, test := range []struct{ input, want string }{
		{" HTTPS://JOBS.ASHBYHQ.COM/board/123/#overview ", "https://jobs.ashbyhq.com/board/123"},
		{"https://example.com/jobs?a=1&posting=abc#details", "https://example.com/jobs?a=1&posting=abc"},
		{"https://example.com/", "https://example.com/"},
		{"https://example.com/job%2Fone/", "https://example.com/job%2Fone/"},
	} {
		got, _, err := normalizePostingURL(test.input)
		if err != nil || got != test.want {
			t.Errorf("normalize(%q)=%q, %v; want %q", test.input, got, err, test.want)
		}
	}
	for _, invalid := range []string{"", "file:///tmp/test", "https://user:pass@host.example/path", "javascript:alert(1)", "https://", "https://example.com/a b", "https://example.com/line\nmore"} {
		if _, _, err := normalizePostingURL(invalid); err == nil {
			t.Errorf("accepted invalid URL %q", invalid)
		}
	}
}

func TestBatchIntakeKeepsExistingDataAndDoesNotFetch(t *testing.T) {
	a, _ := testWorkspace(t)
	if err := a.saveJob(Job{URL: "https://jobs.example.org/role/1/", Host: "jobs.example.org", Title: "Manual title", Company: "Original Company"}); err != nil {
		t.Fatal(err)
	}
	one, err := a.jobByID(1)
	if err != nil {
		t.Fatal(err)
	}
	one.Title = "Protected edit"
	one.Priority = PriorityHigh
	one.Stage = StageReady
	if err := a.updateJob(one); err != nil {
		t.Fatal(err)
	}

	raw := strings.Join([]string{
		"https://jobs.example.org/role/1#posting",  // existing normalized duplicate
		"https://jobs.example.org/new?posting=123", // new, query must survive
		"not-a-url", // invalid isolated to this line
		"https://jobs.example.org/new?posting=123#details", // duplicate within pasted batch
	}, "\n")
	result, err := a.importJobBatch(raw)
	if err != nil {
		t.Fatal(err)
	}
	if result.Added != 1 || result.Duplicates != 2 || result.Invalid != 1 {
		t.Fatalf("bad summary: %+v", result)
	}
	jobs, err := a.allJobs()
	if err != nil {
		t.Fatal(err)
	}
	if len(jobs) != 2 || jobs[0].Title != "Protected edit" || jobs[0].Priority != PriorityHigh || jobs[0].Stage != StageReady {
		t.Fatalf("altered existing job: %+v", jobs)
	}
	if jobs[1].URL != "https://jobs.example.org/new?posting=123" || jobs[1].SourceStatus != "not_checked" || jobs[1].SourceCheckedAt != "" {
		t.Fatalf("unexpected stored batch job: %+v", jobs[1])
	}
	again, err := a.importJobBatch(raw)
	if err != nil {
		t.Fatal(err)
	}
	if again.Added != 0 || again.Duplicates != 3 || again.Invalid != 1 {
		t.Fatalf("retry added duplicates: %+v", again)
	}
}

func TestIndeedIntakeDeduplicatesEquivalentLinksAndLegacyAliases(t *testing.T) {
	a, _ := testWorkspace(t)
	legacy := "https://www.indeed.com/viewjob?jk=1234abcd&from=old-share"
	if err := a.saveJob(Job{URL: legacy, Host: "www.indeed.com", Title: "Preserved title"}); err != nil {
		t.Fatal(err)
	}
	result, err := a.importJobBatch(strings.Join([]string{
		"https://uk.indeed.com/viewjob?from=search&jk=1234abcd",
		"https://indeed.com/viewjob?jk=1234abcd&from=shareddesktop",
		"https://www.indeed.com/jobs?q=engineer&jk=1234abcd",
	}, "\n"))
	if err != nil {
		t.Fatal(err)
	}
	if result.Added != 0 || result.Duplicates != 2 || result.Invalid != 1 {
		t.Fatalf("unexpected result: %+v", result)
	}
	if result.Items[0].Status != "duplicate" || result.Items[0].JobID != 1 || result.Items[1].Status != "duplicate" || result.Items[1].JobID != 1 {
		t.Fatalf("equivalent Indeed links did not resolve to legacy row: %+v", result.Items)
	}
	jobs, err := a.allJobs()
	if err != nil || len(jobs) != 1 || jobs[0].URL != legacy || jobs[0].Title != "Preserved title" {
		t.Fatalf("legacy posting was rewritten: %+v, %v", jobs, err)
	}
}

func TestBatchRejectsOverLimitWithoutAnyWrites(t *testing.T) {
	a, _ := testWorkspace(t)
	var lines []string
	for i := 0; i < maxBatchJobs+1; i++ {
		lines = append(lines, "https://example.com/job/"+strings.Repeat("x", i+1))
	}
	if _, err := a.importJobBatch(strings.Join(lines, "\n")); err == nil {
		t.Fatal("accepted batch > limit")
	}
	jobs, err := a.allJobs()
	if err != nil || len(jobs) != 0 {
		t.Fatalf("large batch partially imported: %+v, %v", jobs, err)
	}
}

func TestBatchWebViewResultsAndCrossSiteProtection(t *testing.T) {
	a, _ := testWorkspace(t)
	send := func(handler http.Handler, origin string) *httptest.ResponseRecorder {
		values := url.Values{"job_urls": {"https://example.org/new\n<script>bad</script>"}}
		req := httptest.NewRequest(http.MethodPost, "http://localhost/jobs/import", strings.NewReader(values.Encode()))
		req.Header.Set("Content-Type", "application/x-www-form-urlencoded")
		if origin != "" {
			req.Header.Set("Origin", origin)
		}
		if origin == "wails://localhost" {
			req.Header.Set("X-Wails-Window-Id", "1")
		}
		rec := httptest.NewRecorder()
		handler.ServeHTTP(rec, req)
		return rec
	}
	deny := send(newMux(a), "https://evil.test")
	if deny.Code != http.StatusForbidden {
		t.Fatalf("cross-origin import was accepted: %d", deny.Code)
	}
	browser := send(newMux(a), "")
	if browser.Code != http.StatusOK || !strings.Contains(browser.Body.String(), "1</strong>") || strings.Contains(browser.Body.String(), "<script>bad</script>") || !strings.Contains(browser.Body.String(), "&lt;script&gt;") {
		t.Fatalf("unexpected browser import results: status=%d, body=%s", browser.Code, browser.Body.String())
	}
	desktop := send(newDesktopMux(a), "wails://localhost")
	if desktop.Code != http.StatusOK || !strings.Contains(desktop.Body.String(), "Already in your workspace") {
		t.Fatalf("desktop import results: %d", desktop.Code)
	}
	jobs, err := a.allJobs()
	if err != nil || len(jobs) != 1 {
		t.Fatalf("replayed batch inserted duplicate: %+v err=%v", jobs, err)
	}
}

func TestSingleAddDedupesWithExistingAndKeepsWailsRedirect(t *testing.T) {
	a, _ := testWorkspace(t)
	if err := a.saveJob(Job{URL: "https://example.com/role/", Host: "example.com", Title: "Hand edited"}); err != nil {
		t.Fatal(err)
	}
	makeReq := func() *http.Request {
		values := url.Values{"job_url": {"https://EXAMPLE.com/role/#detail"}, "job_title": {"Would overwrite"}}
		req := httptest.NewRequest(http.MethodPost, "http://localhost/jobs", strings.NewReader(values.Encode()))
		req.Header.Set("Content-Type", "application/x-www-form-urlencoded")
		return req
	}
	browser := httptest.NewRecorder()
	newMux(a).ServeHTTP(browser, makeReq())
	if browser.Code != http.StatusSeeOther || browser.Header().Get("Location") != "/jobs" {
		t.Fatalf("browser redirect: %d", browser.Code)
	}
	native := makeReq()
	native.Header.Set("Origin", "wails://localhost")
	native.Header.Set("X-Wails-Window-Id", "1")
	desktop := httptest.NewRecorder()
	newDesktopMux(a).ServeHTTP(desktop, native)
	if desktop.Code != http.StatusOK || !strings.Contains(desktop.Body.String(), `window.location.replace("/jobs")`) {
		t.Fatalf("Wails redirect: %d", desktop.Code)
	}
	jobs, err := a.allJobs()
	if err != nil || len(jobs) != 1 || jobs[0].Title != "Hand edited" {
		t.Fatalf("single add mutated duplicate: %+v err=%v", jobs, err)
	}
}

func TestDeterministicTriageExcludesCompletedAndClosed(t *testing.T) {
	jobs := []Job{
		{ID: 1, Title: "Old", Priority: PriorityNormal, Stage: StageReady, SelectedResumeID: 4},
		{ID: 2, Title: "Important", Priority: PriorityHigh, Stage: StageReview},
		{ID: 3, Title: "Applied", Priority: PriorityHigh, Stage: StageApplied, SubmissionCount: 1},
		{ID: 4, Title: "Closed", Priority: PriorityHigh, Stage: StageClosed},
	}
	best := recommendNext(jobs)
	if best == nil || best.JobID != 2 || best.Label != "Choose a resume" || best.Href != "/jobs/2#prepare" {
		t.Fatalf("unexpected next job: %+v", best)
	}
	jobs[1].Stage = StageClosed
	best = recommendNext(jobs)
	if best == nil || best.JobID != 1 || best.Label != "Open application workspace" {
		t.Fatalf("failed to choose ready job: %+v", best)
	}
	jobs[0].Stage = StageClosed
	if best = recommendNext(jobs); best != nil {
		t.Fatalf("completed/closed recommended: %+v", best)
	}
}

func TestRecommendationUsesOpportunityDisplayTitle(t *testing.T) {
	job := Job{ID: 1, URL: "https://example.invalid/jobs/screenshot", Host: "example.invalid", Stage: StageReview}
	next := recommendNext([]Job{job})
	row := toOpportunityJSON(job)
	if next == nil || next.JobID != row.ID || next.Title != "Screenshot" || next.Title != row.DisplayTitle || row.Title != "" {
		t.Fatalf("recommendation and row should share the display fallback without a stored title: next=%+v row=%+v", next, row)
	}
}

func TestTriageRouteAndTemplate(t *testing.T) {
	db, err := storage.OpenDB(filepath.Join(t.TempDir(), "jobs.db"))
	if err != nil {
		t.Fatal(err)
	}
	defer db.Close()
	a := newTestApp(t, db, "")
	if err := a.saveJob(Job{URL: "https://example.org/role", Host: "example.org", Title: "Opportunity"}); err != nil {
		t.Fatal(err)
	}
	rec := httptest.NewRecorder()
	newMux(a).ServeHTTP(rec, httptest.NewRequest(http.MethodGet, "http://localhost/jobs", nil))
	if rec.Code != 200 || !strings.Contains(rec.Body.String(), "Suggested next opportunity") || !strings.Contains(rec.Body.String(), "Import multiple job URLs") || !strings.Contains(rec.Body.String(), "Choose a resume") {
		t.Fatalf("missing triage or import: %d %s", rec.Code, rec.Body.String())
	}
}

func TestBatchInsertIsAtomicOnSQLiteFailure(t *testing.T) {
	a, _ := testWorkspace(t)
	// An unexpected SQLite failure on the second row must not commit row one.
	_, err := a.db.Exec(`CREATE TRIGGER reject_bad_job BEFORE INSERT ON jobs
        WHEN NEW.url = 'https://example.com/bad'
        BEGIN SELECT RAISE(ABORT, 'synthetic database failure'); END`)
	if err != nil {
		t.Fatal(err)
	}
	_, err = a.importJobBatch("https://example.com/good\nhttps://example.com/bad")
	if err == nil {
		t.Fatal("expected SQLite insert failure")
	}
	saved, err := a.allJobs()
	if err != nil || len(saved) != 0 {
		t.Fatalf("partial batch saved: %+v, %v", saved, err)
	}
}

func TestConcurrentIntakeDoesNotDuplicate(t *testing.T) {
	a, _ := testWorkspace(t)
	const workers = 8
	var wg sync.WaitGroup
	results := make(chan error, workers)
	for i := 0; i < workers; i++ {
		wg.Add(1)
		go func() {
			defer wg.Done()
			_, _, err := a.storeJobIfNew(Job{URL: "https://example.com/one", Host: "example.com"})
			results <- err
		}()
	}
	wg.Wait()
	close(results)
	for err := range results {
		if err != nil {
			t.Fatal(err)
		}
	}
	saved, err := a.allJobs()
	if err != nil || len(saved) != 1 {
		t.Fatalf("duplicate after concurrent intake: %+v, %v", saved, err)
	}
}

func TestDisplayTitleDoesNotPresentPostingIDsAsRoles(t *testing.T) {
	for _, raw := range []string{
		"https://jobs.ashbyhq.com/example/43dc2099-3169-447b-995f-7b5c6439730e",
		"https://jobs.lever.co/example/5ed6a6c4-b1a3-41f9-838e-33b64ac67a66",
		"https://job-boards.greenhouse.io/example/jobs/8933245002",
		"https://apply.workable.com/example/j/A5A034D991",
		"https://www.indeed.com/viewjob?jk=1234abcd",
	} {
		job := Job{URL: raw}
		if got := job.DisplayTitle(); got != "Title unavailable" {
			t.Errorf("%s displayed as %q", raw, got)
		}
		job.Title = "Employer title"
		if got := job.DisplayTitle(); got != job.Title {
			t.Errorf("%s displayed as %q with an employer title", raw, got)
		}
	}
	job := Job{URL: "https://example.wd1.myworkdayjobs.com/en-US/jobs/job/Ohio/Manager-Digital-Experience-Web-Operations_20189040"}
	if got := job.DisplayTitle(); got != "Manager Digital Experience Web Operations" {
		t.Errorf("Workday title = %q", got)
	}
}
