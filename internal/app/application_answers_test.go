package app

import (
	"fmt"
	"net/http/httptest"
	"net/url"
	"strings"
	"testing"

	"github.com/jenksed/yourmove-go/internal/application/schema"
)

func TestApplicationAnswerPersistenceAndQuestionIdentity(t *testing.T) {
	for _, tc := range []struct{ posting, platform, suffix string }{
		{testAshbyPosting, "ashby", "/application"},
		{"https://job-boards.greenhouse.io/cordance/jobs/5423762008", "greenhouse", "#application"},
		{"https://jobs.lever.co/acme/aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa", "lever", "/apply"},
	} {
		t.Run(tc.platform, func(t *testing.T) {
			posting, platform := tc.posting, tc.platform
			application := posting + tc.suffix
			a, _ := testWorkspace(t)
			if err := a.saveJob(Job{URL: posting, Host: "jobs.ashbyhq.com"}); err != nil {
				t.Fatal(err)
			}
			field := schema.Field{ID: "browser:motivation-uuid", Label: "Why would you like to join this team?", Kind: "textarea", Required: true}
			observation := schema.Result{Platform: platform, Source: "browser", Completeness: "rendered_partial", ApplicationURL: application, Fields: []schema.Field{field}}
			if _, err := a.saveInspection(1, observation); err != nil {
				t.Fatal(err)
			}
			job, _ := a.jobByID(1)
			prepared, err := a.prepareQuestions(job, CandidateProfile{})
			if err != nil {
				t.Fatal(err)
			}
			q := prepared.Questions[0]
			answer := "I enjoy helping people resolve difficult technical problems."
			values := url.Values{"question_key": {q.Key}, "revision": {"0"}, "answer": {answer}, "destination": {job.URL}}
			mux := newMux(a)
			if rec := postApp(mux, "/jobs/1/answers/save", values, "", ""); rec.Code != 303 {
				t.Fatal(rec.Code, rec.Body.String())
			}
			// Leaving and returning reads SQLite; there is no in-memory answer cache.
			page := httptest.NewRecorder()
			mux.ServeHTTP(page, httptest.NewRequest("GET", "http://localhost/jobs/1", nil))
			if !strings.Contains(page.Body.String(), answer) {
				t.Fatal("saved answer missing on return")
			}
			if rec := postApp(mux, "/jobs/1/answers/save", values, "", ""); rec.Code != 409 {
				t.Fatal("stale editor overwrote saved work")
			}
			// An unrelated form change preserves the question and its answer.
			observation.Fields = append(observation.Fields, schema.Field{ID: "browser:site", Label: "Website", Kind: "url"})
			if _, err := a.saveInspection(1, observation); err != nil {
				t.Fatal(err)
			}
			prepared, err = a.prepareQuestions(job, CandidateProfile{})
			if err != nil {
				t.Fatal(err)
			}
			if prepared.Questions[0].Value != answer || prepared.Questions[0].Revision != 1 {
				t.Fatal("reinspection lost saved answer")
			}
			// Reusing an employer ID for a different question never inherits the answer.
			observation.Fields[0].Label = "Why did you leave your previous employer?"
			if _, err := a.saveInspection(1, observation); err != nil {
				t.Fatal(err)
			}
			prepared, err = a.prepareQuestions(job, CandidateProfile{})
			if err != nil {
				t.Fatal(err)
			}
			if prepared.Questions[0].Value != "" || len(prepared.Previous) != 1 || prepared.Previous[0].Value != answer {
				t.Fatal("answer silently moved or was destroyed")
			}
			if rec := postApp(mux, "/jobs/1/answers/save", values, "", ""); rec.Code != 409 {
				t.Fatal("old field still writable")
			}
			if _, err := a.deleteJobs([]int64{1}, false); err != nil {
				t.Fatal(err)
			}
			var count int
			if err := a.db.QueryRow("SELECT count(*) FROM application_answers").Scan(&count); err != nil || count != 0 {
				t.Fatal("job deletion retained answers", err)
			}
		})
	}
}

func TestAshbyRotatedBrowserIdentityRestoresOnlyExactSavedQuestion(t *testing.T) {
	for _, tc := range []struct {
		name       string
		current    schema.Field
		provider   string
		otherJob   bool
		duplicate  bool
		wantActive bool
	}{
		{
			name:     "same job and schema",
			current:  schema.Field{ID: "browser:83b5b010-d204-4aa7-a6b4-76f3de4d8d5e_a3579e9a-7db4-432c-9717-e5c9c5001292", Label: "Why this team?", Kind: "textarea", Required: true},
			provider: "ashby", wantActive: true,
		},
		{
			name:     "different stable suffix",
			current:  schema.Field{ID: "browser:83b5b010-d204-4aa7-a6b4-76f3de4d8d5e_b3579e9a-7db4-432c-9717-e5c9c5001292", Label: "Why this team?", Kind: "textarea", Required: true},
			provider: "ashby",
		},
		{
			name:     "changed schema",
			current:  schema.Field{ID: "browser:83b5b010-d204-4aa7-a6b4-76f3de4d8d5e_a3579e9a-7db4-432c-9717-e5c9c5001292", Label: "Why do you want to leave?", Kind: "textarea", Required: true},
			provider: "ashby",
		},
		{
			name:     "other provider",
			current:  schema.Field{ID: "browser:83b5b010-d204-4aa7-a6b4-76f3de4d8d5e_a3579e9a-7db4-432c-9717-e5c9c5001292", Label: "Why this team?", Kind: "textarea", Required: true},
			provider: "greenhouse",
		},
		{
			name:     "other opportunity",
			current:  schema.Field{ID: "browser:83b5b010-d204-4aa7-a6b4-76f3de4d8d5e_a3579e9a-7db4-432c-9717-e5c9c5001292", Label: "Why this team?", Kind: "textarea", Required: true},
			provider: "ashby", otherJob: true,
		},
		{
			name:     "duplicate stable ID is ambiguous",
			current:  schema.Field{ID: "browser:83b5b010-d204-4aa7-a6b4-76f3de4d8d5e_a3579e9a-7db4-432c-9717-e5c9c5001292", Label: "Why this team?", Kind: "textarea", Required: true},
			provider: "ashby", duplicate: true,
		},
	} {
		t.Run(tc.name, func(t *testing.T) {
			a, _ := testWorkspace(t)
			if err := a.saveJob(Job{URL: testAshbyPosting, Host: "jobs.ashbyhq.com"}); err != nil {
				t.Fatal(err)
			}
			old := schema.Field{ID: "browser:c3804f91-8b6e-4ade-ace9-3b39cd296196_a3579e9a-7db4-432c-9717-e5c9c5001292", Label: "Why this team?", Kind: "textarea", Required: true}
			application := testAshbyPosting + "/application"
			if _, err := a.saveInspection(1, schema.Result{Platform: "ashby", Source: "browser", ApplicationURL: application, Fields: []schema.Field{old}}); err != nil {
				t.Fatal(err)
			}
			job, _ := a.jobByID(1)
			key := questionKey(job.URL, "ashby", old)
			answer := "I like building useful software with this team."
			if rec := postApp(newMux(a), "/jobs/1/answers/save", url.Values{"question_key": {key}, "revision": {"0"}, "answer": {answer}, "destination": {job.URL}}, "", ""); rec.Code != 303 {
				t.Fatalf("save initial answer: %d %s", rec.Code, rec.Body.String())
			}
			currentJob := job
			if tc.otherJob {
				otherURL := "https://jobs.ashbyhq.com/other-role/apply"
				if err := a.saveJob(Job{URL: otherURL, Host: "jobs.ashbyhq.com"}); err != nil {
					t.Fatal(err)
				}
				currentJob, _ = a.jobByID(2)
				application = otherURL + "/application"
			}
			fields := []schema.Field{tc.current}
			if tc.duplicate {
				fields = append(fields, schema.Field{ID: "browser:aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa_a3579e9a-7db4-432c-9717-e5c9c5001292", Label: "Another question", Kind: "textarea"})
			}
			if _, err := a.saveInspection(currentJob.ID, schema.Result{Platform: tc.provider, Source: "browser", ApplicationURL: application, Fields: fields}); err != nil {
				t.Fatal(err)
			}
			prepared, err := a.prepareQuestions(currentJob, CandidateProfile{})
			if err != nil {
				t.Fatal(err)
			}
			active := false
			for _, q := range prepared.Questions {
				if q.Field.ID == tc.current.ID {
					active = q.Key == key && q.Value == answer && q.Revision == 1
				}
			}
			if active != tc.wantActive {
				t.Fatalf("active recovered answer=%t, want %t; questions=%+v previous=%+v", active, tc.wantActive, prepared.Questions, prepared.Previous)
			}
			if tc.wantActive {
				q := prepared.Questions[0]
				ready := prepared.ReadyAnswers()
				if q.Key != key || q.Field.ID != tc.current.ID || len(ready) != 1 || ready[0].Key != key || ready[0].Field.ID != tc.current.ID || ready[0].Revision != 1 {
					t.Fatalf("recovered draft lost its persisted key/revision or current field identity: question=%+v ready=%+v", q, ready)
				}
				updated := "I reviewed the current form and refined this answer."
				if rec := postApp(newMux(a), "/jobs/1/answers/save", url.Values{"question_key": {key}, "revision": {"1"}, "answer": {updated}, "destination": {job.URL}}, "", ""); rec.Code != 303 {
					t.Fatalf("save recovered answer: %d %s", rec.Code, rec.Body.String())
				}
				var savedCount int
				var savedValue string
				var savedRevision int64
				if err := a.db.QueryRow(`SELECT COUNT(*),MAX(answer),MAX(revision) FROM application_answers WHERE job_id=1 AND destination=? AND provider='ashby'`, job.URL).Scan(&savedCount, &savedValue, &savedRevision); err != nil || savedCount != 1 || savedValue != updated || savedRevision != 2 {
					t.Fatalf("recovered save did not reuse original row: count=%d value=%q revision=%d err=%v", savedCount, savedValue, savedRevision, err)
				}
				writingAnswer := "I refined the answer once more in Writing."
				writing := postWritingJSON(t, a, "POST", "/api/jobs/1/answers", `{"question_key":"`+key+`","revision":2,"destination":"`+job.URL+`","answer":"`+writingAnswer+`"}`)
				if writing.Code != 200 {
					t.Fatalf("save recovered answer through Writing: %d %s", writing.Code, writing.Body.String())
				}
				if err := a.db.QueryRow(`SELECT COUNT(*),MAX(answer),MAX(revision) FROM application_answers WHERE job_id=1 AND destination=? AND provider='ashby'`, job.URL).Scan(&savedCount, &savedValue, &savedRevision); err != nil || savedCount != 1 || savedValue != writingAnswer || savedRevision != 3 {
					t.Fatalf("Writing did not reuse original row: count=%d value=%q revision=%d err=%v", savedCount, savedValue, savedRevision, err)
				}
			}
			if !tc.wantActive && !tc.otherJob && tc.provider == "ashby" && (len(prepared.Previous) != 1 || prepared.Previous[0].Key != key || prepared.Previous[0].Value != answer) {
				t.Fatalf("nonmatching answer was not preserved as Previous: %+v", prepared.Previous)
			}
		})
	}
}

func TestAnswerResolutionUsesQualifiedFactsAndExplicitOverrides(t *testing.T) {
	p := CandidateProfile{Approved: true, Email: "candidate@example.test"}
	for _, tc := range []struct {
		name     string
		f        schema.Field
		explicit string
		has      bool
		want     string
	}{
		{"qualified fact", schema.Field{ID: "browser:email", Kind: "email", Label: "Email"}, "", false, p.Email},
		{"different meaning", schema.Field{ID: "browser:email", Kind: "email", Label: "Manager email"}, "", false, ""},
		{"label alone", schema.Field{ID: "browser:other", Kind: "email", Label: "Email"}, "", false, ""},
		{"sensitive", schema.Field{ID: "browser:email", Kind: "email", Label: "Email", Sensitive: true}, "", false, ""},
		{"explicit override", schema.Field{ID: "browser:email", Kind: "email", Label: "Email"}, "application@example.test", true, "application@example.test"},
		{"explicit blank", schema.Field{ID: "browser:email", Kind: "email", Label: "Email"}, "", true, ""},
	} {
		t.Run(tc.name, func(t *testing.T) {
			got, _ := resolveApplicationAnswer(tc.f, tc.explicit, tc.has, p, "", false)
			if got != tc.want {
				t.Fatal("incorrect resolution")
			}
		})
	}
}
func TestUnstableSensitiveAndAmbiguousQuestionsStayManual(t *testing.T) {
	for _, f := range []schema.Field{
		{ID: "browser:unidentified-1", Kind: "text", Label: "Narrative"},
		{ID: "browser:legal", Kind: "text", Label: "Work authorization", Sensitive: true},
		{ID: "browser:cover", Kind: "textarea", Label: "Cover letter"},
		{ID: "browser:custom", Kind: "combobox", Label: "Preference"},
		{ID: "browser:checkbox-group", Kind: "checkbox_group", Label: "Tools used", Options: []string{"A", "B"}},
		{ID: "browser:aria-radio-group", Kind: "custom_radio_group", Label: "Support experience", Options: []string{"One year", "Two years"}},
		{ID: "browser:ambiguous", Kind: "unsupported_ambiguous", Label: "Preference"},
	} {
		if editableQuestion(f, true) {
			t.Fatal("unsafe question editor", f)
		}
	}
	if editableQuestion(schema.Field{ID: "browser:shared", Kind: "text"}, false) {
		t.Fatal("ambiguous identity accepted")
	}
	if !editableQuestion(schema.Field{ID: "browser:one-checkbox", Kind: "checkbox", Label: "Keep me informed"}, true) {
		t.Fatal("existing standalone checkbox eligibility changed")
	}
	if !editableQuestion(schema.Field{ID: "browser:native-radio", Kind: "radio", Label: "Support experience", Options: []string{"One year", "Two years"}}, true) {
		t.Fatal("existing native radio eligibility changed")
	}
	// Options, sensitivity, and required semantics are part of question identity.
	f := schema.Field{ID: "browser:question", Kind: "select", Label: "Preference", Options: []string{"One", "Two"}}
	original := questionKey(testAshbyPosting, "ashby", f)
	for _, change := range []int{0, 1, 2} {
		copy := f
		switch change {
		case 0:
			copy.Options = []string{"One", "Other"}
		case 1:
			copy.Sensitive = true
		case 2:
			copy.Required = true
		}
		if questionKey(testAshbyPosting, "ashby", copy) == original {
			t.Fatal(fmt.Sprint("identity omitted semantics ", change))
		}
	}
}

func TestPrepareQuestionsLocationComboboxEligibility(t *testing.T) {
	approved := CandidateProfile{Approved: true, City: "Detroit", Region: "Michigan", Country: "United States"}
	field := schema.Field{ID: "browser:location-field", Label: "Current location", Kind: "combobox"}
	greenhouse := "https://job-boards.greenhouse.io/cordance/jobs/5423762008"
	for _, tc := range []struct {
		name             string
		posting          string
		observedPlatform string
		profile          CandidateProfile
		fields           []schema.Field
		wantEditable     []bool
		wantValues       []string
	}{
		{"approved Ashby location", testAshbyPosting, "ashby", approved, []schema.Field{field}, []bool{true}, []string{"Detroit, Michigan, United States"}},
		{"approved partial location", testAshbyPosting, "ashby", CandidateProfile{Approved: true, City: "Detroit"}, []schema.Field{field}, []bool{true}, []string{"Detroit"}},
		{"recognized location labels", testAshbyPosting, "ashby", approved, []schema.Field{
			{ID: "browser:location", Label: "Location", Kind: "combobox"},
			{ID: "browser:current-location", Label: "Current location (optional)*", Kind: "combobox"},
			{ID: "browser:your-location", Label: "Your location (required)", Kind: "combobox"},
		}, []bool{true, true, true}, []string{"Detroit, Michigan, United States", "Detroit, Michigan, United States", "Detroit, Michigan, United States"}},
		{"unapproved profile location", testAshbyPosting, "ashby", CandidateProfile{City: approved.City, Region: approved.Region, Country: approved.Country}, []schema.Field{field}, []bool{false}, []string{""}},
		{"approved profile without location", testAshbyPosting, "ashby", CandidateProfile{Approved: true}, []schema.Field{field}, []bool{false}, []string{""}},
		{"unrelated combobox labels", testAshbyPosting, "ashby", approved, []schema.Field{
			{ID: "browser:preferred-work", Label: "Preferred work location", Kind: "combobox"},
			{ID: "browser:relocation", Label: "Relocation preference", Kind: "combobox"},
			{ID: "browser:reference-location", Label: "Location of a reference", Kind: "combobox"},
		}, []bool{false, false, false}, []string{"", "", ""}},
		{"duplicate field identity", testAshbyPosting, "ashby", approved, []schema.Field{field, field}, []bool{false, false}, []string{"", ""}},
		{"unstable field identity", testAshbyPosting, "ashby", approved, []schema.Field{{ID: "browser:question-1", Label: "Location", Kind: "combobox"}}, []bool{false}, []string{""}},
		{"unsupported platform", greenhouse, "greenhouse", approved, []schema.Field{field}, []bool{false}, []string{""}},
		{"platform does not match saved posting", testAshbyPosting, "greenhouse", approved, []schema.Field{field}, []bool{false}, []string{""}},
	} {
		t.Run(tc.name, func(t *testing.T) {
			a, _ := testWorkspace(t)
			postingURL, err := url.Parse(tc.posting)
			if err != nil {
				t.Fatal(err)
			}
			if err := a.saveJob(Job{URL: tc.posting, Host: postingURL.Hostname()}); err != nil {
				t.Fatal(err)
			}
			application := tc.posting + "/application"
			if tc.observedPlatform == "greenhouse" {
				application = tc.posting + "#application"
			}
			if _, err := a.saveInspection(1, schema.Result{Platform: tc.observedPlatform, Source: "browser", ApplicationURL: application, Fields: tc.fields}); err != nil {
				t.Fatal(err)
			}
			job, err := a.jobByID(1)
			if err != nil {
				t.Fatal(err)
			}
			prepared, err := a.prepareQuestions(job, tc.profile)
			if err != nil {
				t.Fatal(err)
			}
			if len(prepared.Questions) != len(tc.fields) {
				t.Fatalf("prepared %d questions for %d fields", len(prepared.Questions), len(tc.fields))
			}
			for i, q := range prepared.Questions {
				if q.Editable != false || q.Value != tc.wantValues[i] {
					t.Errorf("field %d: editable=%t value=%q, want editable=%t value=%q", i, q.Editable, q.Value, tc.wantEditable[i], tc.wantValues[i])
				}
			}
		})
	}
}

func TestLocationComboboxKeepsApplicationOverridePrecedence(t *testing.T) {
	a, _ := testWorkspace(t)
	if err := a.saveJob(Job{URL: testAshbyPosting, Host: "jobs.ashbyhq.com"}); err != nil {
		t.Fatal(err)
	}
	profile := CandidateProfile{FirstName: "Casey", LastName: "Fixture", Email: "casey@example.test", City: "Detroit", Region: "Michigan", Country: "United States", Approved: true}
	if err := a.saveCandidateProfile(profile); err != nil {
		t.Fatal(err)
	}
	field := schema.Field{ID: "browser:location", Label: "Location", Kind: "combobox"}
	if _, err := a.saveInspection(1, schema.Result{Platform: "ashby", Source: "browser", ApplicationURL: testAshbyPosting + "/application", Fields: []schema.Field{field}}); err != nil {
		t.Fatal(err)
	}
	job, err := a.jobByID(1)
	if err != nil {
		t.Fatal(err)
	}
	prepared, err := a.prepareQuestions(job, profile)
	if err != nil || len(prepared.Questions) != 1 {
		t.Fatalf("location not prepared: %+v %v", prepared.Questions, err)
	}
	key := prepared.Questions[0].Key
	if _, err := a.db.Exec(`INSERT INTO application_answers(job_id,destination,provider,question_key,label,answer,revision) VALUES(?,?,?,?,?,?,1)`, job.ID, job.URL, "ashby", key, field.Label, "Ann Arbor, Michigan, United States"); err != nil {
		t.Fatal(err)
	}
	prepared, err = a.prepareQuestions(job, profile)
	if err != nil || len(prepared.ReadyAnswers()) != 0 || len(prepared.ActionableQuestions()) != 0 || len(prepared.Previous) != 1 {
		t.Fatalf("historical profile answer entered scope: %+v %v", prepared, err)
	}
}
