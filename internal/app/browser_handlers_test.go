package app

import (
	"context"
	"errors"
	"github.com/jenksed/yourmove-go/internal/application/browser/chromium"
	"net/http"
	"net/http/httptest"
	"net/url"
	"os"
	"path/filepath"
	"strconv"
	"strings"
	"sync"
	"testing"
	"time"

	browser "github.com/jenksed/yourmove-go/internal/application/browser"
)

const testAshbyPosting = "https://jobs.ashbyhq.com/render/e1f2d6a2-b9e2-4f16-b863-3ca228c83e75"

type fakeBrowser struct {
	mu       sync.Mutex
	url      string
	closed   int
	observes int
}

func (f *fakeBrowser) Observe(context.Context) (browser.Observation, error) {
	f.mu.Lock()
	f.observes++
	observedURL := f.url
	f.mu.Unlock()
	return browser.Observation{URL: observedURL, Heading: "Application", Forms: 1, Controls: []browser.Control{{ID: "candidate", Label: "Name", Kind: "text", Required: true}, {ID: "authorization", Label: "Work authorization", Kind: "select", Sensitive: true, Options: []string{"Yes", "No"}}}, Actions: []browser.Action{{Label: "Continue", Method: "POST"}}}, nil
}
func (f *fakeBrowser) Close() error       { f.mu.Lock(); defer f.mu.Unlock(); f.closed++; return nil }
func (f *fakeBrowser) changeURL(u string) { f.mu.Lock(); defer f.mu.Unlock(); f.url = u }
func (f *fakeBrowser) timesClosed() int   { f.mu.Lock(); defer f.mu.Unlock(); return f.closed }
func TestManagedInspectorBrowserAndWailsWorkflow(t *testing.T) {
	a, _ := testWorkspace(t)
	a.enrichmentFetch = kan16FixtureFetch("retrieved", "synthetic open posting")
	if err := a.saveJob(Job{URL: testAshbyPosting, Host: "jobs.ashbyhq.com", Title: "Role"}); err != nil {
		t.Fatal(err)
	}
	mock := &fakeBrowser{url: testAshbyPosting + "/application"}
	launched := 0
	a.browsers.factory = func(_ context.Context, raw string) (readOnlySession, error) {
		launched++
		if raw != testAshbyPosting {
			t.Fatal(raw)
		}
		return mock, nil
	}
	h := newDesktopMux(a)
	post := func(path string) int {
		r := postApp(h, path, url.Values{}, "wails://localhost", "1")
		if r.Code != http.StatusOK || !strings.Contains(r.Body.String(), `window.location.replace("/jobs/1/inspection")`) {
			t.Fatalf("bad desktop action %s: %d %s", path, r.Code, r.Body.String())
		}
		return r.Code
	}
	post("/jobs/1/browser/start")
	post("/jobs/1/browser/start")
	if launched != 1 {
		t.Fatal("browser restarted instead of reusing active session")
	}
	post("/jobs/1/browser/observe")
	item, err := a.latestInspectionBySource(1, "browser")
	if err != nil || len(item.Fields) != 2 || item.Source != "browser" || len(item.Steps) != 2 {
		t.Fatalf("browser snapshot %+v %v", item, err)
	}
	mock.changeURL(testAshbyPosting + "/application?step=2")
	post("/jobs/1/browser/observe")
	trail, err := a.inspectionSummaries(1, "browser", 12)
	if err != nil || len(trail) != 2 {
		t.Fatalf("missing step evidence %+v %v", trail, err)
	}
	post("/jobs/1/browser/stop")
	if mock.timesClosed() != 1 || a.browsers.has(1) {
		t.Fatal("browser not closed")
	}
	if _, err := a.latestInspectionBySource(1, "browser"); err != nil {
		t.Fatalf("lost persisted observation: %v", err)
	}
}
func TestManagedInspectorNeverPersistsForeignPage(t *testing.T) {
	a, _ := testWorkspace(t)
	a.enrichmentFetch = kan16FixtureFetch("retrieved", "synthetic open posting")
	if err := a.saveJob(Job{URL: testAshbyPosting, Host: "jobs.ashbyhq.com"}); err != nil {
		t.Fatal(err)
	}
	mock := &fakeBrowser{url: "https://example.com/private"}
	a.browsers.factory = func(context.Context, string) (readOnlySession, error) { return mock, nil }
	_ = postApp(newMux(a), "/jobs/1/browser/start", url.Values{}, "", "")
	w := postApp(newMux(a), "/jobs/1/browser/observe", url.Values{}, "", "")
	if w.Code != http.StatusSeeOther {
		t.Fatalf("foreign page: %d", w.Code)
	}
	if _, err := a.latestInspectionBySource(1, "browser"); err == nil {
		t.Fatal("foreign observation persisted")
	}
	if err := a.saveJob(Job{URL: "https://example.com/other", Host: "example.com"}); err != nil {
		t.Fatal(err)
	}
	unknown := postApp(newMux(a), "/jobs/2/browser/start", url.Values{}, "", "")
	if unknown.Code != 422 {
		t.Fatalf("unsupported provider browser started: %d", unknown.Code)
	}
	if _, err := a.deleteJobs([]int64{1}, false); err != nil {
		t.Fatal(err)
	}
	if mock.timesClosed() != 1 {
		t.Fatal("deletion left browser session alive")
	}
}

func TestMarketplacePostingCannotAuthorizeExternalATSFromVisibleDestination(t *testing.T) {
	a, _ := testWorkspace(t)
	a.enrichmentFetch = kan16FixtureFetch("retrieved", "synthetic open posting")
	marketplace := "https://www.indeed.com/viewjob?jk=fixture1234"
	atsPosting := "https://jobs.ashbyhq.com/render/aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa"
	if err := a.saveJob(Job{URL: marketplace, Host: "www.indeed.com", Title: "Fixture role"}); err != nil {
		t.Fatal(err)
	}
	launches := 0
	a.browsers.factory = func(context.Context, string) (readOnlySession, error) {
		launches++
		return &fakeBrowser{url: atsPosting + "/application"}, nil
	}

	// A visible ATS URL, whether reached by redirect or supplied as a proposed
	// destination, cannot establish that this external posting belongs to the
	// saved marketplace opportunity.
	if browser.OwnsPostingURL(marketplace, atsPosting+"/application") {
		t.Fatal("marketplace posting claimed ownership of an unrelated ATS form")
	}
	start := postApp(newMux(a), "/jobs/1/browser/start", url.Values{}, "", "")
	if start.Code != http.StatusUnprocessableEntity || a.browsers.has(1) || launches != 0 {
		t.Fatalf("marketplace posting acquired capture session: status=%d active=%v launches=%d body=%s", start.Code, a.browsers.has(1), launches, start.Body.String())
	}

	continueValues := url.Values{
		"destination":     {atsPosting},
		"include_answers": {"yes"},
	}
	continued := postApp(newMux(a), "/jobs/1/continue", continueValues, "", "")
	if continued.Code != http.StatusConflict || a.browsers.has(1) || launches != 0 {
		t.Fatalf("external ATS destination authorized continuation: status=%d active=%v launches=%d body=%s", continued.Code, a.browsers.has(1), launches, continued.Body.String())
	}
}

func TestSessionHostBusyAndLaunchFailure(t *testing.T) {
	var h sessionHost
	bad := errors.New("missing browser")
	h.factory = func(context.Context, string) (readOnlySession, error) { return nil, bad }
	if err := h.start(context.Background(), 1, testAshbyPosting); !errors.Is(err, bad) {
		t.Fatal(err)
	}
	mock := &fakeBrowser{}
	h.factory = func(context.Context, string) (readOnlySession, error) { return mock, nil }
	if err := h.start(context.Background(), 1, testAshbyPosting); err != nil {
		t.Fatal(err)
	}
	if err := h.start(context.Background(), 2, testAshbyPosting); err == nil {
		t.Fatal("multiple inspectors allowed")
	}
	h.closeAll()
	if mock.timesClosed() != 1 {
		t.Fatal("cleanup did not run")
	}
}

func TestInspectionWatchesSettledStepsAndStops(t *testing.T) {
	f := &fakeBrowser{url: testAshbyPosting + "/application"}
	host := sessionHost{pollEvery: 12 * time.Millisecond}
	host.factory = func(context.Context, string) (readOnlySession, error) { return f, nil }
	if err := host.start(context.Background(), 8, testAshbyPosting); err != nil {
		t.Fatal(err)
	}
	var capturesMu sync.Mutex
	captures := 0
	host.watch(8, testAshbyPosting, func(o browser.Observation) (int64, error) {
		capturesMu.Lock()
		defer capturesMu.Unlock()
		captures++
		return int64(captures), nil
	})
	deadline := time.Now().Add(700 * time.Millisecond)
	for time.Now().Before(deadline) {
		if host.state(8).Captured >= 1 {
			break
		}
		time.Sleep(5 * time.Millisecond)
	}
	if host.state(8).Captured != 1 {
		t.Fatalf("initial stable form not captured: %+v", host.state(8))
	}
	time.Sleep(55 * time.Millisecond)
	if host.state(8).Captured != 1 {
		t.Fatal("same fields captured repeatedly")
	}
	f.changeURL(testAshbyPosting + "/application?step=2")
	deadline = time.Now().Add(700 * time.Millisecond)
	for time.Now().Before(deadline) {
		if host.state(8).Captured == 2 {
			break
		}
		time.Sleep(5 * time.Millisecond)
	}
	if host.state(8).Captured != 2 {
		t.Fatalf("changed step not saved: %+v", host.state(8))
	}
	f.changeURL("https://elsewhere.example/other")
	deadline = time.Now().Add(700 * time.Millisecond)
	for time.Now().Before(deadline) {
		if host.state(8).Phase == "attention" {
			break
		}
		time.Sleep(5 * time.Millisecond)
	}
	if host.state(8).Captured != 2 {
		t.Fatal("foreign page captured")
	}
	if err := host.close(8); err != nil {
		t.Fatal(err)
	}
	if host.state(8).Active || f.timesClosed() != 1 {
		t.Fatal("session not stopped")
	}
	capturesMu.Lock()
	count := captures
	capturesMu.Unlock()
	time.Sleep(35 * time.Millisecond)
	capturesMu.Lock()
	defer capturesMu.Unlock()
	if captures != count {
		t.Fatal("watcher saved after close")
	}
}

func TestBrowserStatusDoesNotExposeCandidateData(t *testing.T) {
	a, _ := testWorkspace(t)
	if err := a.saveJob(Job{URL: testAshbyPosting, Host: "jobs.ashbyhq.com"}); err != nil {
		t.Fatal(err)
	}
	w := httptest.NewRecorder()
	newMux(a).ServeHTTP(w, httptest.NewRequest("GET", "http://localhost/jobs/1/browser-status", nil))
	if w.Code != http.StatusOK || !strings.Contains(w.Body.String(), `"active":false`) {
		t.Fatalf("bad browser status: %d %s", w.Code, w.Body.String())
	}
}

// A handoff uses the job's selected document, never a recommended-but-unselected
// resume or an arbitrary path from an HTTP form.
type attachmentFake struct {
	fakeBrowser
	attachMu sync.Mutex
	paths    []string
	attempts int
	ready    bool
}

func (f *attachmentFake) AttachResume(_ context.Context, path string) (chromium.AttachmentResult, error) {
	f.attachMu.Lock()
	defer f.attachMu.Unlock()
	f.attempts++
	if !f.ready {
		return chromium.AttachmentResult{}, chromium.ErrNoResumeInput
	}
	f.paths = append(f.paths, path)
	body, err := os.ReadFile(path)
	if err != nil {
		return chromium.AttachmentResult{}, err
	}
	if !strings.Contains(string(body), "role-doc") {
		return chromium.AttachmentResult{}, errors.New("incorrect bytes")
	}
	return chromium.AttachmentResult{Selected: true, Verified: true, Detail: "File selected, employer acceptance unknown"}, nil
}
func (f *attachmentFake) count() int {
	f.attachMu.Lock()
	defer f.attachMu.Unlock()
	return len(f.paths)
}
func (f *attachmentFake) attemptCount() int {
	f.attachMu.Lock()
	defer f.attachMu.Unlock()
	return f.attempts
}
func TestResumeHandoffPinsSelectedFileAcrossSteps(t *testing.T) {
	a, _ := testWorkspace(t)
	a.enrichmentFetch = kan16FixtureFetch("retrieved", "synthetic open posting")
	if err := a.saveJob(Job{URL: testAshbyPosting, Host: "jobs.ashbyhq.com", Title: "Support Engineer"}); err != nil {
		t.Fatal(err)
	}
	other, err := a.importResume("wrong.pdf", strings.NewReader("%PDF-1.4\nwrong-file"))
	if err != nil {
		t.Fatal(err)
	}
	correct, err := a.importResume("Support Resume.pdf", strings.NewReader("%PDF-1.4\nrole-doc"))
	if err != nil {
		t.Fatal(err)
	}
	if err := a.assignResume(1, correct.ID); err != nil {
		t.Fatal(err)
	}
	f := &attachmentFake{fakeBrowser: fakeBrowser{url: testAshbyPosting + "/application"}}
	a.browsers.factory = func(context.Context, string) (readOnlySession, error) { return f, nil }
	a.browsers.pollEvery = 15 * time.Millisecond
	mux := newDesktopMux(a)
	invalid := postApp(mux, "/jobs/1/handoff", url.Values{"confirm": {"yes"}, "resume_id": {strconv.FormatInt(other.ID, 10)}, "destination": {testAshbyPosting}, "resume_hash": {other.SHA256}}, "wails://localhost", "1")
	if invalid.Code != 409 || a.browsers.has(1) {
		t.Fatalf("wrong resume accepted: %d", invalid.Code)
	}
	good := postApp(mux, "/jobs/1/handoff", url.Values{"confirm": {"yes"}, "resume_id": {strconv.FormatInt(correct.ID, 10)}, "destination": {testAshbyPosting}, "resume_hash": {correct.SHA256}}, "wails://localhost", "1")
	if good.Code != 200 || !strings.Contains(good.Body.String(), `window.location.replace("/jobs/1/inspection")`) {
		t.Fatalf("bad Wails handoff %d %s", good.Code, good.Body.String())
	}
	t.Cleanup(a.browsers.closeAll)
	deadline := time.Now().Add(time.Second)
	for time.Now().Before(deadline) && (f.attemptCount() == 0 || a.browsers.state(1).ResumeStatus != "waiting") {
		time.Sleep(5 * time.Millisecond)
	}
	if f.attemptCount() == 0 || a.browsers.state(1).ResumeStatus != "waiting" {
		t.Fatalf("missing field should wait %+v", a.browsers.state(1))
	}
	f.attachMu.Lock()
	f.ready = true
	f.attachMu.Unlock()
	deadline = time.Now().Add(time.Second)
	for time.Now().Before(deadline) && a.browsers.state(1).ResumeStatus != "selected" {
		time.Sleep(10 * time.Millisecond)
	}
	if a.browsers.state(1).ResumeStatus != "selected" || f.count() != 1 {
		t.Fatalf("resume not attached exactly once: %+v attempts %d", a.browsers.state(1), f.count())
	}
	f.mu.Lock()
	observesBeforeStep := f.observes
	f.mu.Unlock()
	f.changeURL(testAshbyPosting + "/application?step=2")
	deadline = time.Now().Add(time.Second)
	for time.Now().Before(deadline) {
		f.mu.Lock()
		observes := f.observes
		f.mu.Unlock()
		if observes > observesBeforeStep {
			break
		}
		time.Sleep(5 * time.Millisecond)
	}
	f.mu.Lock()
	observedChangedStep := f.observes > observesBeforeStep
	f.mu.Unlock()
	if !observedChangedStep {
		t.Fatal("watcher did not inspect the changed employer step")
	}
	if f.count() != 1 {
		t.Fatal("reuploaded after step change")
	}
	jobs, err := a.jobByID(1)
	if err != nil || jobs.Stage == StageApplied || jobs.SelectedResumeID != correct.ID {
		t.Fatalf("handoff altered job %+v %v", jobs, err)
	}
	if err := a.browsers.close(1); err != nil {
		t.Fatal(err)
	}
	if !f.timesClosedIsOne() {
		t.Fatal("managed browser not closed")
	}
	f.attachMu.Lock()
	attachedPath := f.paths[0]
	f.attachMu.Unlock()
	if filepath.Base(attachedPath) != "Resume_Support_Engineer.pdf" {
		t.Fatalf("unexpected employer filename: %q", attachedPath)
	}
	if _, err := os.Stat(attachedPath); !os.IsNotExist(err) {
		t.Fatalf("temporary approved resume still on disk: %v", err)
	}
}
func (f *attachmentFake) timesClosedIsOne() bool { return f.timesClosed() == 1 }

func TestResumeHandoffHTTPRespectsEligibility(t *testing.T) {
	const ashby = testAshbyPosting

	tests := []struct {
		name     string
		url      string
		selected bool
		closed   bool
		applied  bool
		status   int
	}{
		{"closed", ashby, true, true, false, 409},
		{"applied", ashby, true, false, true, 409},
		{"missing resume", ashby, false, false, false, 409},
		{"unsupported provider", "https://example.com/job", true, false, false, 422},
	}

	for _, tt := range tests {
		t.Run(tt.name, func(t *testing.T) {
			a, _ := testWorkspace(t)
			a.enrichmentFetch = kan16FixtureFetch("retrieved", "synthetic open posting")

			if err := a.saveJob(Job{URL: tt.url, Host: "example.com"}); err != nil {
				t.Fatal(err)
			}

			resume, err := a.importResume(
				"test.pdf",
				strings.NewReader("%PDF-1.4\nrole-doc"),
			)
			if err != nil {
				t.Fatal(err)
			}

			if tt.selected {
				if err := a.assignResume(1, resume.ID); err != nil {
					t.Fatal(err)
				}
			}

			if tt.closed {
				job, err := a.jobByID(1)
				if err != nil {
					t.Fatal(err)
				}
				job.Stage = StageClosed
				if err := a.updateJob(job); err != nil {
					t.Fatal(err)
				}
			}

			if tt.applied {
				if err := a.recordSubmission(1, "confirmed", reviewedSubmissionToken(t, a, 1)); err != nil {
					t.Fatal(err)
				}
			}

			a.browsers.factory = func(context.Context, string) (readOnlySession, error) {
				t.Error("rejected handoff launched the browser")
				return nil, errors.New("unexpected browser launch")
			}

			form := url.Values{
				"confirm":     {"yes"},
				"resume_id":   {strconv.FormatInt(resume.ID, 10)},
				"destination": {testAshbyPosting}, "resume_hash": {resume.SHA256},
			}

			got := postApp(newMux(a), "/jobs/1/handoff", form, "", "")
			if got.Code != tt.status {
				t.Fatalf("status = %d, want %d: %s",
					got.Code, tt.status, got.Body.String())
			}
		})
	}
}

// Contact approval uses the existing handoff; read-only sessions grant no writes.
type contactFakeBrowser struct {
	preflightFakeBrowser
	contactCalls int
	approved     browser.ContactValues
}

func (f *contactFakeBrowser) FillContacts(_ context.Context, values browser.ContactValues) (browser.ContactResult, error) {
	f.contactCalls++
	f.approved = values
	return browser.ContactResult{Ready: true, Fields: []browser.ContactOutcome{{Key: "email", Status: "filled", Detail: "Filled and verified in the live form."}}}, nil
}
func TestContactHandoffApprovalAndNoReplay(t *testing.T) {
	a, _ := testWorkspace(t)
	a.enrichmentFetch = kan16FixtureFetch("retrieved", "synthetic open posting")
	if err := a.saveJob(Job{URL: testAshbyPosting, Host: "jobs.ashbyhq.com", Title: "Contact fixture"}); err != nil {
		t.Fatal(err)
	}
	resume, err := a.importResume("contact.pdf", strings.NewReader("%PDF-1.4\ncontact fixture"))
	if err != nil {
		t.Fatal(err)
	}
	if err := a.assignResume(1, resume.ID); err != nil {
		t.Fatal(err)
	}
	p := CandidateProfile{FirstName: "Casey", LastName: "Fixture", Email: "casey@example.test", Phone: "202-555-0104", Approved: true}
	if err := a.saveCandidateProfile(p); err != nil {
		t.Fatal(err)
	}
	profile, _ := a.candidateProfile()
	fake := &contactFakeBrowser{}
	launches := 0
	a.browsers.factory = func(context.Context, string) (readOnlySession, error) { launches++; return fake, nil }
	defer a.browsers.closeAll()
	form := url.Values{"confirm": {"yes"}, "resume_id": {strconv.FormatInt(resume.ID, 10)}, "destination": {testAshbyPosting}, "resume_hash": {resume.SHA256}, "transfer_contacts": {"yes"}, "profile_revision": {strconv.FormatInt(profile.Revision, 10)}, "return_to": {"prepare"}}
	if err := a.saveCandidateProfile(p); err != nil {
		t.Fatal(err)
	}
	stale := postApp(newMux(a), "/jobs/1/handoff", form, "", "")
	if stale.Code != http.StatusConflict || launches != 0 {
		t.Fatalf("stale approval=%d launches=%d", stale.Code, launches)
	}

	p.Approved = false
	if err := a.saveCandidateProfile(p); err != nil {
		t.Fatal(err)
	}
	unapprovedProfile, _ := a.candidateProfile()
	form.Set("profile_revision", strconv.FormatInt(unapprovedProfile.Revision, 10))
	rejected := postApp(newMux(a), "/jobs/1/handoff", form, "", "")
	if rejected.Code != http.StatusConflict || launches != 0 {
		t.Fatalf("unapproved contacts allowed=%d launches=%d", rejected.Code, launches)
	}
	p.Approved = true
	if err := a.saveCandidateProfile(p); err != nil {
		t.Fatal(err)
	}
	profile, _ = a.candidateProfile()
	form.Set("profile_revision", strconv.FormatInt(profile.Revision, 10))
	response := postApp(newDesktopMux(a), "/jobs/1/handoff", form, "wails://localhost", "1")
	if response.Code != http.StatusOK || !strings.Contains(response.Body.String(), `window.location.replace("/jobs/1#prepare")`) {
		t.Fatalf("desktop handoff=%d %s", response.Code, response.Body.String())
	}
	p.Email = "changed@example.test"
	if err := a.saveCandidateProfile(p); err != nil {
		t.Fatal(err)
	}
	a.browsers.tryContacts(context.Background(), 1)
	a.browsers.tryContacts(context.Background(), 1)
	if fake.contactCalls != 1 || fake.approved.Email != "casey@example.test" || fake.approved.Revision != profile.Revision {
		t.Fatalf("approval changed or replayed: calls=%d approved=%+v", fake.contactCalls, fake.approved)
	}
	status := httptest.NewRecorder()
	newMux(a).ServeHTTP(status, httptest.NewRequest("GET", "http://localhost/jobs/1/browser-status", nil))
	if strings.Contains(status.Body.String(), "casey@example.test") || strings.Contains(status.Body.String(), "202-555") {
		t.Fatal("browser status exposed candidate facts")
	}
	if !strings.Contains(status.Body.String(), `"contact_status":"complete"`) {
		t.Fatalf("status=%s", status.Body.String())
	}
}
func TestReadOnlyBrowserNeverFillsContacts(t *testing.T) {
	fake := &contactFakeBrowser{}
	h := sessionHost{factory: func(context.Context, string) (readOnlySession, error) { return fake, nil }}
	if err := h.start(context.Background(), 1, testAshbyPosting); err != nil {
		t.Fatal(err)
	}
	defer h.closeAll()
	h.tryContacts(context.Background(), 1)
	if fake.contactCalls != 0 {
		t.Fatal("read-only browser received contact information")
	}
}

func TestQuestionsCaptureJSONUsesManagedObserver(t *testing.T) {
	a, _ := testWorkspace(t)
	a.enrichmentFetch = kan16FixtureFetch("retrieved", "synthetic open posting")
	if err := a.saveJob(Job{URL: testAshbyPosting, Host: "jobs.ashbyhq.com", Title: "Synthetic"}); err != nil {
		t.Fatal(err)
	}
	launched := 0
	a.browsers.factory = func(_ context.Context, raw string) (readOnlySession, error) {
		launched++
		return &fakeBrowser{url: raw + "/application"}, nil
	}
	defer a.browsers.close(1)
	h := newMux(a)
	for _, action := range []string{"start", "observe"} {
		r := httptest.NewRequest(http.MethodPost, "http://localhost/jobs/1/browser/"+action, strings.NewReader(""))
		r.Header.Set("Content-Type", "application/x-www-form-urlencoded")
		r.Header.Set("Accept", "application/json")
		w := httptest.NewRecorder()
		h.ServeHTTP(w, r)
		if w.Code != 200 || w.Header().Get("Location") != "" || !strings.Contains(w.Header().Get("Content-Type"), "application/json") {
			t.Fatalf("capture %s: %d %s", action, w.Code, w.Body.String())
		}
	}
	if launched != 1 {
		t.Fatalf("managed launches: %d", launched)
	}
	w := httptest.NewRecorder()
	h.ServeHTTP(w, httptest.NewRequest(http.MethodGet, "http://localhost/api/jobs/1/questions", nil))
	if w.Code != 200 || !strings.Contains(w.Body.String(), "Work authorization") {
		t.Fatalf("captured inventory: %d %s", w.Code, w.Body.String())
	}
}

func TestQuestionsCaptureUnsupportedExplicitResult(t *testing.T) {
	a, _ := testWorkspace(t)
	if err := a.saveJob(Job{URL: "https://example.com/job", Host: "example.com", Title: "Synthetic"}); err != nil {
		t.Fatal(err)
	}
	a.browsers.factory = func(context.Context, string) (readOnlySession, error) {
		t.Fatal("unsupported posting launched browser")
		return nil, nil
	}
	r := httptest.NewRequest(http.MethodPost, "http://localhost/jobs/1/browser/start", strings.NewReader(""))
	r.Header.Set("Content-Type", "application/x-www-form-urlencoded")
	r.Header.Set("Accept", "application/json")
	w := httptest.NewRecorder()
	newMux(a).ServeHTTP(w, r)
	if w.Code != 422 || !strings.Contains(w.Header().Get("Content-Type"), "application/json") || !strings.Contains(w.Body.String(), "prepare answers manually") {
		t.Fatalf("unsupported result: %d %s", w.Code, w.Body.String())
	}
}

func TestQuestionsCaptureLaunchFailureReturnsError(t *testing.T) {
	a, _ := testWorkspace(t)
	a.enrichmentFetch = kan16FixtureFetch("retrieved", "synthetic open posting")
	if err := a.saveJob(Job{URL: testAshbyPosting, Host: "jobs.ashbyhq.com", Title: "Synthetic"}); err != nil {
		t.Fatal(err)
	}
	a.browsers.factory = func(context.Context, string) (readOnlySession, error) {
		return nil, errors.New("synthetic launch failure")
	}
	r := httptest.NewRequest(http.MethodPost, "http://localhost/jobs/1/browser/start", strings.NewReader(""))
	r.Header.Set("Content-Type", "application/x-www-form-urlencoded")
	r.Header.Set("Accept", "application/json")
	w := httptest.NewRecorder()
	newMux(a).ServeHTTP(w, r)
	if w.Code != http.StatusConflict || !strings.Contains(w.Body.String(), "retry") {
		t.Fatalf("launch failure: %d %s", w.Code, w.Body.String())
	}
}

func TestQuestionsCaptureStartOnlyAndStatus(t *testing.T) {
	a, _ := testWorkspace(t)
	a.enrichmentFetch = kan16FixtureFetch("retrieved", "synthetic open posting")
	for _, u := range []string{testAshbyPosting, "https://jobs.ashbyhq.com/render/00000000-0000-0000-0000-000000000001"} {
		if err := a.saveJob(Job{URL: u, Host: "jobs.ashbyhq.com", Title: "Synthetic"}); err != nil {
			t.Fatal(err)
		}
	}
	a.browsers.pollEvery = 10 * time.Millisecond
	a.browsers.factory = func(_ context.Context, raw string) (readOnlySession, error) {
		return &fakeBrowser{url: raw + "/application"}, nil
	}
	defer a.browsers.close(1)
	h := newMux(a)
	start := func(id string) *httptest.ResponseRecorder {
		r := httptest.NewRequest("POST", "http://localhost/jobs/"+id+"/browser/start", strings.NewReader(""))
		r.Header.Set("Accept", "application/json")
		r.Header.Set("Content-Type", "application/x-www-form-urlencoded")
		w := httptest.NewRecorder()
		h.ServeHTTP(w, r)
		return w
	}
	if w := start("1"); w.Code != 200 {
		t.Fatal(w.Body.String())
	}
	deadline := time.Now().Add(2 * time.Second)
	for a.browsers.state(1).LatestID == 0 && time.Now().Before(deadline) {
		time.Sleep(10 * time.Millisecond)
	}
	state := a.browsers.state(1)
	if state.LatestID == 0 || state.Contacts != nil || len(state.AnswerPending) > 0 || state.ResumeStatus != "" || state.LetterStatus != "" {
		t.Fatalf("start-only observation or authority: %+v", state)
	}
	w := httptest.NewRecorder()
	h.ServeHTTP(w, httptest.NewRequest("GET", "http://localhost/api/jobs/1/questions", nil))
	if !strings.Contains(w.Body.String(), "Work authorization") || !strings.Contains(w.Body.String(), "\"captureState\":") {
		t.Fatal(w.Body.String())
	}
	if w = start("2"); w.Code != 409 || !strings.Contains(w.Body.String(), "close the existing managed browser") || strings.Contains(w.Body.String(), "installed") || !strings.Contains(w.Header().Get("Content-Type"), "application/json") {
		t.Fatalf("busy: %d %s", w.Code, w.Body.String())
	}
	a.browsers.interrupt(1, "Browser disconnected. Retry Capture application questions.")
	w = httptest.NewRecorder()
	h.ServeHTTP(w, httptest.NewRequest("GET", "http://localhost/api/jobs/1/questions", nil))
	if !strings.Contains(w.Body.String(), "\"phase\":\"interrupted\"") || !strings.Contains(w.Body.String(), "Retry Capture") {
		t.Fatal(w.Body.String())
	}
}
