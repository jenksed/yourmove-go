package app

import (
	"context"
	"encoding/json"
	"io"
	"net/http"
	"net/http/httptest"
	"slices"
	"strings"
	"testing"
	"time"

	"github.com/jenksed/yourmove-go/internal/application/browser"
	"github.com/jenksed/yourmove-go/internal/application/discovery"
	"github.com/jenksed/yourmove-go/internal/application/providers/greenhouse"
	"github.com/jenksed/yourmove-go/internal/application/schema"
)

type discoveryTransport func(*http.Request) (*http.Response, error)

func (f discoveryTransport) RoundTrip(r *http.Request) (*http.Response, error) { return f(r) }

func TestWorkspacePublicQuestionDiscovery(t *testing.T) {
	a, _ := testWorkspace(t)
	posting := "https://job-boards.greenhouse.io/acme/jobs/1234"
	if err := a.saveJob(Job{URL: posting, Host: "job-boards.greenhouse.io", Title: "Synthetic"}); err != nil {
		t.Fatal(err)
	}
	calls := 0
	registry := discovery.Registry{Greenhouse: greenhouse.New(&http.Client{Transport: discoveryTransport(func(r *http.Request) (*http.Response, error) {
		calls++
		if r.Method != http.MethodGet || r.URL.String() != "https://boards-api.greenhouse.io/v1/boards/acme/jobs/1234?questions=true" {
			t.Fatalf("unexpected request: %s %s", r.Method, r.URL)
		}
		return &http.Response{StatusCode: 200, Header: make(http.Header), Body: io.NopCloser(strings.NewReader(`{"questions":[{"label":"Why this role?","fields":[{"name":"question_12","type":"textarea"}]}]}`))}, nil
	})})}
	a.inspectApplication = func(ctx context.Context, raw string) (result schema.Result, err error) {
		return registry.Inspect(ctx, raw)
	}
	start := time.Now()
	for i := 0; i < 2; i++ {
		response := httptest.NewRecorder()
		request := httptest.NewRequest(http.MethodPost, "http://localhost/api/jobs/1/questions/discover", nil)
		newMux(a).ServeHTTP(response, request)
		if response.Code != 200 || !strings.Contains(response.Body.String(), `"available"`) {
			t.Fatalf("discovery: %d %s", response.Code, response.Body.String())
		}
	}
	if calls != 1 {
		t.Fatalf("public requests: %d", calls)
	}
	item, err := a.latestValidInspectionForPosting(1, "public_api", posting)
	if err != nil || len(item.Fields) != 1 || item.Fields[0].Label != "Why this role?" {
		t.Fatalf("inventory: %+v %v", item, err)
	}
	t.Logf("Controlled Greenhouse public discovery completed in %s; no repeated request", time.Since(start))
}

func TestWorkspaceDiscoveryUnsupportedDoesNotBlockContinuation(t *testing.T) {
	a, _ := testWorkspace(t)
	if err := a.saveJob(Job{URL: "https://example.com/synthetic-job", Host: "example.com", Title: "Synthetic"}); err != nil {
		t.Fatal(err)
	}
	response := httptest.NewRecorder()
	newMux(a).ServeHTTP(response, httptest.NewRequest(http.MethodPost, "http://localhost/api/jobs/1/questions/discover", nil))
	if response.Code != 200 || !strings.Contains(response.Body.String(), `"unsupported"`) {
		t.Fatalf("unsupported discovery: %d %s", response.Code, response.Body.String())
	}
	continuation := httptest.NewRecorder()
	newMux(a).ServeHTTP(continuation, httptest.NewRequest(http.MethodGet, "http://localhost/api/jobs/1/continuation", nil))
	if continuation.Code != 200 {
		t.Fatalf("continuation blocked: %d %s", continuation.Code, continuation.Body.String())
	}
}

func TestGreenhousePreparationAfterLiveCapture(t *testing.T) {
	a, _ := testWorkspace(t)
	posting := "https://job-boards.greenhouse.io/acme/jobs/2345"
	if err := a.saveJob(Job{URL: posting, Host: "job-boards.greenhouse.io"}); err != nil {
		t.Fatal(err)
	}
	controls := []browser.Control{
		{ID: "preferred_name", Label: "Preferred First Name", Kind: "text"},
		{ID: "question_271828", Label: "Share a public work sample *", Kind: "text", Required: true},
		{ID: "question_314159", Label: "How did you hear about us?*", Kind: "combobox", Required: true},
		{ID: "question_161803", Label: "Will you require sponsorship?*", Kind: "combobox", Required: true, Sensitive: true},
	}
	capture := func() int64 {
		t.Helper()
		result, err := browser.AsResult(posting, browser.Observation{URL: posting, Forms: 1, Controls: controls})
		if err != nil {
			t.Fatal(err)
		}
		id, err := a.saveInspection(1, result)
		if err != nil {
			t.Fatal(err)
		}
		a.browsers.states = map[int64]browserRunState{1: {Active: true, Destination: posting, LatestID: id}}
		return id
	}
	beforeID := capture()
	calls := 0
	a.inspectApplication = func(_ context.Context, raw string) (schema.Result, error) {
		calls++
		return schema.Result{Platform: "greenhouse", Source: "public_api", Completeness: "public_schema",
			ApplicationURL: raw, Fields: []schema.Field{
				{ID: "application:question_271828", Label: "Share a public work sample", Kind: "input_text", Group: "application", Required: true},
				{ID: "application:question_314159", Label: "How did you hear about us?", Kind: "multi_value_single_select", Options: []string{"Friend", "Search"}, Group: "application", Required: true},
				{ID: "application:question_161803", Label: "Will you require sponsorship?", Kind: "multi_value_single_select", Options: []string{"Yes", "No"}, Group: "application", Required: true, Sensitive: true},
			}}, nil
	}
	for range 2 {
		rec := httptest.NewRecorder()
		newMux(a).ServeHTTP(rec, httptest.NewRequest(http.MethodPost, "http://localhost/api/jobs/1/questions/discover", nil))
		if rec.Code != http.StatusOK || !strings.Contains(rec.Body.String(), "available") {
			t.Fatal(rec.Code, rec.Body.String())
		}
	}
	if calls != 1 {
		t.Fatalf("public discovery calls after capture = %d, want 1", calls)
	}
	find := func(prefix string, expected int) writingQuestionJSON {
		t.Helper()
		data, err := a.buildWritingQuestions(1)
		if err != nil {
			t.Fatal(err)
		}
		var matches []writingQuestionJSON
		for _, question := range data["questions"].([]writingQuestionJSON) {
			if strings.HasPrefix(question.Label, prefix) {
				matches = append(matches, question)
			}
		}
		if len(matches) != expected {
			t.Fatalf("%s has %d rows, want %d", prefix, len(matches), expected)
		}
		return matches[0]
	}
	save := func(question writingQuestionJSON, answer string, status int) {
		t.Helper()
		body, err := json.Marshal(map[string]any{
			"question_key": question.Key, "revision": question.Revision, "destination": posting, "answer": answer,
			"early": question.IsEarly, "discovery_source": question.DiscoverySource,
			"discovery_fingerprint": question.DiscoveryPrint, "source_question_id": question.SourceQuestionID,
		})
		if err != nil {
			t.Fatal(err)
		}
		rec := postWritingJSON(t, a, "POST", "/api/jobs/1/answers", string(body))
		if rec.Code != status {
			t.Fatal(rec.Code, rec.Body.String())
		}
	}
	link := find("Share a public work sample", 1)
	choice := find("How did you hear", 1)
	if !link.Editable || !link.IsEarly || link.ManualReason == "" ||
		!choice.Editable || !choice.IsEarly || choice.ManualReason == "" || !slices.Equal(choice.Options, []string{"Friend", "Search"}) {
		t.Fatal("missing published editor, manual completion notice or choices")
	}
	save(link, "https://example.test/work", http.StatusOK)
	save(choice, "Invented choice", http.StatusUnprocessableEntity)
	save(choice, "Friend", http.StatusOK)
	save(find("Preferred First Name", 1), "Fixture", http.StatusOK)

	// Repeat capture, preserve the answer identity and keep local-only drafts
	// outside both direct transfer and early reconciliation.
	if capture() != beforeID {
		t.Fatal("the same capture minted a new observation")
	}
	if got := find("How did you hear", 1); got.Key != choice.Key || got.Value != "Friend" || got.ReconciliationAccept {
		t.Fatalf("unexpected saved choice: %+v", got)
	}
	if got := find("Share a public work sample", 1); got.Value != "https://example.test/work" || got.ReconciliationAccept {
		t.Fatalf("unexpected saved link: %+v", got)
	}
	job, err := a.jobByID(1)
	if err != nil {
		t.Fatal(err)
	}
	prep, err := a.prepareQuestions(job, CandidateProfile{})
	if err != nil {
		t.Fatal(err)
	}
	if ready := prep.ReadyAnswers(); len(ready) != 1 || ready[0].Field.ID != "browser:preferred_name" {
		t.Fatalf("transfer scope changed: %+v", ready)
	}

	continuation, err := a.buildContinuation(1)
	if err != nil {
		t.Fatal(err)
	}
	if scope := continuation["answerScopeInternal"].([]preparedQuestion); len(scope) != 1 || scope[0].Field.ID != "browser:preferred_name" {
		t.Fatalf("review and authorization scope contains local-only answers: %+v", scope)
	}

	// Different observed choices no longer qualify for a single combined
	// presentation row, but the locally saved published answer is preserved.
	controls[2].Options = []string{"Other"}
	capture()
	find("How did you hear", 2)
	if sponsor := find("Will you require sponsorship?", 1); sponsor.Editable || sponsor.TriageCategory != "employer" {
		t.Fatal("sponsorship must stay in employer completion")
	}
}
