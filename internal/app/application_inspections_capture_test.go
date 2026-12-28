package app

import (
	"context"
	"encoding/json"
	"errors"
	"net/http"
	"net/http/httptest"
	"strings"
	"testing"

	"github.com/jenksed/yourmove-go/internal/application/browser"
	"github.com/jenksed/yourmove-go/internal/application/schema"
)

type fieldlessCaptureBrowser struct{ url string }

func (b fieldlessCaptureBrowser) Observe(context.Context) (browser.Observation, error) {
	return browser.Observation{URL: b.url, Heading: "Role", Forms: 1, Actions: []browser.Action{{Label: "Apply", Method: "GET"}}}, nil
}
func (fieldlessCaptureBrowser) Close() error { return nil }

func TestFieldlessBrowserCaptureDoesNotReplaceValidQuestionsOrAnswers(t *testing.T) {
	a, _ := testWorkspace(t)
	if err := a.saveJob(Job{URL: testAshbyPosting, Host: "jobs.ashbyhq.com", Title: "Role"}); err != nil {
		t.Fatal(err)
	}
	field := schema.Field{ID: "browser:why", Label: "Why this role?", Kind: "textarea"}
	valid := schema.Result{Platform: "ashby", Source: "browser", ApplicationURL: testAshbyPosting + "/application", Fields: []schema.Field{field}}
	validID, err := a.saveInspection(1, valid)
	if err != nil {
		t.Fatal(err)
	}
	answer := "Saved answer stays attached"
	key := questionKey(testAshbyPosting, "ashby", field)
	if _, err := a.db.Exec(`INSERT INTO application_answers(job_id,destination,provider,question_key,label,answer,revision) VALUES(1,?,?,?,?,?,1)`, testAshbyPosting, "ashby", key, field.Label, answer); err != nil {
		t.Fatal(err)
	}

	empty := schema.Result{Platform: "ashby", Source: "browser", ApplicationURL: testAshbyPosting, Steps: []schema.Step{{Label: "Apply", Action: "inspect"}}}
	if _, err := a.saveInspection(1, empty); !errors.Is(err, errBrowserInspectionHasNoFields) {
		t.Fatalf("fieldless posting observation error=%v", err)
	}
	selected, err := a.latestValidInspectionForPosting(1, "browser", testAshbyPosting)
	if err != nil || selected.ID != validID || len(selected.Fields) != 1 {
		t.Fatalf("valid inspection was shadowed: id=%d fields=%d err=%v", selected.ID, len(selected.Fields), err)
	}
	job, _ := a.jobByID(1)
	profile, _ := a.candidateProfile()
	prepared, err := a.prepareQuestions(job, profile)
	if err != nil || len(prepared.Questions) != 1 || prepared.Questions[0].Value != answer {
		t.Fatalf("saved answer was lost after empty observation: questions=%+v err=%v", prepared.Questions, err)
	}
}

func TestLatestValidInspectionSkipsLegacyFieldlessBrowserRows(t *testing.T) {
	a, _ := testWorkspace(t)
	if err := a.saveJob(Job{URL: testAshbyPosting, Host: "jobs.ashbyhq.com", Title: "Role"}); err != nil {
		t.Fatal(err)
	}
	validID, err := a.saveInspection(1, schema.Result{Platform: "ashby", Source: "browser", ApplicationURL: testAshbyPosting + "/application", Fields: []schema.Field{{ID: "browser:why", Label: "Why this role?", Kind: "textarea"}}})
	if err != nil {
		t.Fatal(err)
	}
	if _, err := a.db.Exec(`INSERT INTO application_inspections(job_id,platform,source,completeness,application_url,note,fingerprint,checked_at) VALUES(1,'ashby','browser','partial',?,'','legacy-empty','9999-12-31T23:59:59.999999999Z')`, testAshbyPosting); err != nil {
		t.Fatal(err)
	}
	selected, err := a.latestValidInspectionForPosting(1, "browser", testAshbyPosting)
	if err != nil || selected.ID != validID || len(selected.Fields) != 1 {
		t.Fatalf("legacy fieldless row shadowed valid inspection: id=%d fields=%d err=%v", selected.ID, len(selected.Fields), err)
	}
	previewID, err := a.saveInspection(1, schema.Result{Platform: "ashby", Source: "preview", ApplicationURL: testAshbyPosting + "/application", Fields: []schema.Field{{ID: "preview:why", Label: "Why this role?", Kind: "textarea"}}})
	if err != nil {
		t.Fatal(err)
	}
	if _, err := a.db.Exec(`INSERT INTO application_inspections(job_id,platform,source,completeness,application_url,note,fingerprint,checked_at) VALUES(1,'ashby','preview','partial',?,'','legacy-preview-empty','9999-12-31T23:59:59.999999999Z')`, testAshbyPosting); err != nil {
		t.Fatal(err)
	}
	preview, err := a.latestValidInspectionForPosting(1, "preview", testAshbyPosting)
	if err != nil || preview.ID == previewID || len(preview.Fields) != 0 {
		t.Fatalf("non-browser source selection semantics changed: id=%d fields=%d err=%v", preview.ID, len(preview.Fields), err)
	}
}

func TestContinuationCaptureReportsPostingWithoutFormFields(t *testing.T) {
	a, _ := testWorkspace(t)
	a.enrichmentFetch = kan16FixtureFetch("retrieved", "synthetic open posting")
	seedContinuationJob(t, a)
	a.browsers.factory = func(context.Context, string) (readOnlySession, error) {
		return fieldlessCaptureBrowser{url: testAshbyPosting}, nil
	}
	defer a.browsers.closeAll()
	call := func(action string) map[string]any {
		req := httptest.NewRequest(http.MethodPost, "http://localhost/api/jobs/1/browser", strings.NewReader(`{"action":"`+action+`"}`))
		req.Header.Set("Content-Type", "application/json")
		rec := httptest.NewRecorder()
		newMux(a).ServeHTTP(rec, req)
		if rec.Code != http.StatusOK {
			t.Fatalf("%s: %d %s", action, rec.Code, rec.Body.String())
		}
		var response map[string]any
		if err := json.Unmarshal(rec.Body.Bytes(), &response); err != nil {
			t.Fatal(err)
		}
		return response
	}
	call("start")
	response := call("observe")
	capture, ok := response["capture"].(map[string]any)
	if !ok || capture["outcome"] != "no_fields" || capture["fieldCount"] != float64(0) || capture["onSavedPosting"] != true {
		t.Fatalf("posting-only observation was not reported accurately: %v", response)
	}
	scope := continuationScope(t, a, 1)
	pending, ok := scope["pendingAnswers"].([]any)
	if !ok || len(pending) != 2 {
		t.Fatalf("prior saved question inventory disappeared: %v", scope)
	}
}

func TestSamePostingPageSeparatesPostingFromApplicationRoute(t *testing.T) {
	if !samePostingPage(testAshbyPosting, testAshbyPosting+"?source=synthetic") {
		t.Fatal("query on the saved posting was treated as a different page")
	}
	if samePostingPage(testAshbyPosting, testAshbyPosting+"/application") {
		t.Fatal("application route was described as the saved posting")
	}
}
