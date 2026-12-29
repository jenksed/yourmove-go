package app

import (
	"net/http/httptest"
	"net/url"
	"strings"
	"testing"

	"github.com/jenksed/yourmove-go/internal/application/schema"
)

func TestProfileQuestionsLeaveNavigatorWithoutChangingTransferScope(t *testing.T) {
	for _, namespaced := range []bool{false, true} {
		name := "simple"
		if namespaced {
			name = "observed-ashby"
		}
		t.Run(name, func(t *testing.T) { testProfileQuestionPresentation(t, namespaced) })
	}
}

func testProfileQuestionPresentation(t *testing.T, namespaced bool) {
	a, _ := testWorkspace(t)
	if err := a.saveJob(Job{URL: testAshbyPosting, Host: "jobs.ashbyhq.com"}); err != nil {
		t.Fatal(err)
	}
	profile := CandidateProfile{Approved: true, FirstName: "Alex", LastName: "Example", Email: "alex@example.test", Phone: "5551231234", LinkedIn: "https://linkedin.example.test"}
	if err := a.saveCandidateProfile(profile); err != nil {
		t.Fatal(err)
	}
	fields := []schema.Field{
		{ID: "browser:name", Label: "Name", Kind: "text"},
		{ID: "browser:email", Label: "Email", Kind: "email"},
		{ID: "browser:phone", Label: "Phone", Kind: "tel"},
		{ID: "browser:linkedin", Label: "LinkedIn", Kind: "url"},
		{ID: "browser:motivation", Label: "Why this team?", Kind: "textarea"},
	}
	if namespaced {
		const prefix = "browser:ff5bb721-1230-4753-bb72-2f8324c0bf26_"
		fields[0].ID = prefix + "_systemfield_name"
		fields[1].ID = prefix + "_systemfield_email"
		fields[2].ID = prefix + "106ba651-5f51-4048-af0a-ef3195a66c55"
		fields[3].ID = prefix + "d06b8fc6-34c2-4815-bb88-e4d9fd035a61"
		fields[3].Label, fields[3].Kind = "LinkedIn Profile Link", "text"
	}
	if _, err := a.saveInspection(1, schema.Result{Platform: "ashby", Source: "browser", ApplicationURL: testAshbyPosting + "/application", Fields: fields}); err != nil {
		t.Fatal(err)
	}
	job, _ := a.jobByID(1)
	p, err := a.prepareQuestions(job, profile)
	if err != nil {
		t.Fatal(err)
	}
	hash := p.ReviewHash()
	if len(p.ProfileQuestions()) != 4 || len(p.EmployerQuestions()) != 1 {
		t.Fatalf("profile=%d employer=%d", len(p.ProfileQuestions()), len(p.EmployerQuestions()))
	}
	p.selectQuestion(httptest.NewRequest("GET", "http://localhost/jobs/1", nil))
	if p.SelectedKey != p.Questions[4].Key || hash != p.ReviewHash() || len(p.Questions) != 5 {
		t.Fatal("presentation changed authority or selected a profile fact")
	}
	mux := newMux(a)
	page := httptest.NewRecorder()
	mux.ServeHTTP(page, httptest.NewRequest("GET", "http://localhost/jobs/1", nil))
	body := page.Body.String()
	if page.Code != 200 || !strings.Contains(body, "From your candidate profile") || strings.Count(body, "data-question-panel ") != 1 {
		t.Fatal("profile fields remain in question navigator", page.Code)
	}
	// A profile-only form still exposes review and overrides without question panels.
	if _, err := a.saveInspection(1, schema.Result{Platform: "ashby", Source: "browser", ApplicationURL: testAshbyPosting + "/application", Fields: fields[:4]}); err != nil {
		t.Fatal(err)
	}
	only := httptest.NewRecorder()
	mux.ServeHTTP(only, httptest.NewRequest("GET", "http://localhost/jobs/1", nil))
	if only.Code != 200 || strings.Contains(only.Body.String(), "data-question-panel ") || !strings.Contains(only.Body.String(), "No additional answers to prepare here") || !strings.Contains(only.Body.String(), "From your candidate profile") {
		t.Fatal("profile-only form lost review or retained question panels")
	}
	if _, err := a.saveInspection(1, schema.Result{Platform: "ashby", Source: "browser", ApplicationURL: testAshbyPosting + "/application", Fields: fields}); err != nil {
		t.Fatal(err)
	}
	// The disclosure retains the real POST override; saving moves that answer
	// back into the navigator and does not alter the candidate profile.
	q := p.Questions[1]
	r := postApp(mux, "/jobs/1/answers/save", url.Values{"question_key": {q.Key}, "revision": {"0"}, "destination": {job.URL}, "answer": {"other@example.test"}}, "", "")
	if r.Code != 409 {
		t.Fatal(r.Code, r.Body.String())
	}
	if _, err := a.db.Exec(`INSERT INTO application_answers(job_id,destination,provider,question_key,label,answer,revision) VALUES(?,?,?,?,?,?,1)`, job.ID, job.URL, "ashby", q.Key, q.Field.Label, "other@example.test"); err != nil {
		t.Fatal(err)
	}
	p, _ = a.prepareQuestions(job, profile)
	if len(p.ProfileQuestions()) != 4 || len(p.EmployerQuestions()) != 1 || len(p.ReadyAnswers()) != 0 || len(p.Previous) != 1 || p.Questions[1].Value != "other@example.test" {
		t.Fatal("override lost")
	}
	saved, _ := a.candidateProfile()
	if saved.Email != profile.Email {
		t.Fatal("override changed profile")
	}
	// Missing/unapproved details and manual controls must remain visible.
	for _, draft := range []CandidateProfile{{}, {Approved: true}} {
		pending, _ := a.prepareQuestions(job, draft)
		if len(pending.ProfileQuestions()) != 4 || len(pending.EmployerQuestions()) != 1 {
			t.Fatal("missing or unapproved profile facts concealed")
		}
	}
	manual := questionPreparation{Questions: []preparedQuestion{{Key: "manual", Value: "value", Source: "Approved candidate information"}}}
	if len(manual.ProfileQuestions()) != 0 || len(manual.EmployerQuestions()) != 0 || len(manual.ManualReviewQuestions()) != 1 {
		t.Fatal("manual control concealed")
	}
}

func TestNamespacedProfileMatchingRejectsUnrelatedFields(t *testing.T) {
	p := CandidateProfile{Approved: true, FirstName: "Alex", Email: "alex@example.test", Phone: "5551231234", LinkedIn: "https://linkedin.example.test"}
	for _, f := range []schema.Field{
		{ID: "browser:ff5bb721-1230-4753-bb72-2f8324c0bf26__systemfield_name", Label: "Manager name", Kind: "text"},
		{ID: "browser:ff5bb721-1230-4753-bb72-2f8324c0bf26_106ba651-5f51-4048-af0a-ef3195a66c55", Label: "Reference phone", Kind: "tel"},
		{ID: "browser:ff5bb721-1230-4753-bb72-2f8324c0bf26_d06b8fc6-34c2-4815-bb88-e4d9fd035a61", Label: "Manager LinkedIn Profile Link", Kind: "text"},
		{ID: "browser:ff5bb721-1230-4753-bb72-2f8324c0bf26_d06b8fc6-34c2-4815-bb88-e4d9fd035a61", Label: "LinkedIn Profile Link", Kind: "text", Sensitive: true},
		{ID: "browser:unidentified-0", Label: "LinkedIn Profile Link", Kind: "text"},
	} {
		if value, _ := resolveApplicationAnswer(f, "", false, p, "", false); value != "" {
			t.Fatalf("unrelated field populated: %+v", f)
		}
	}
}

func TestObservedAshbyContactLabelsStayProfileQuestions(t *testing.T) {
	a, _ := testWorkspace(t)
	if err := a.saveJob(Job{URL: testAshbyPosting, Host: "jobs.ashbyhq.com"}); err != nil {
		t.Fatal(err)
	}
	const namespace = "browser:681d7a98-990e-4dfa-b730-815a7e9716ed_"
	fields := []schema.Field{
		{ID: namespace + "_systemfield_name", Label: "Full Name:", Kind: "text"},
		{ID: namespace + "_systemfield_email", Label: "Email:", Kind: "email"},
		{ID: namespace + "d86472a7-d10f-442e-a05e-b1cb694082a2", Label: "Phone Number:", Kind: "tel"},
		{ID: namespace + "0d7ce09c-c6a6-4bb3-be49-c83017d2c425", Label: "Were you referred?", Kind: "textarea"},
	}
	if _, err := a.saveInspection(1, schema.Result{Platform: "ashby", Source: "browser", ApplicationURL: testAshbyPosting + "/application", Fields: fields}); err != nil {
		t.Fatal(err)
	}
	job, _ := a.jobByID(1)
	if _, err := a.db.Exec(`INSERT INTO application_answers(job_id,destination,provider,question_key,label,answer,revision) VALUES(?,?,?,?,?,?,1)`, job.ID, job.URL, "ashby", questionKey(job.URL, "ashby", fields[0]), fields[0].Label, "Previously saved name"); err != nil {
		t.Fatal(err)
	}
	for _, profile := range []CandidateProfile{{}, {FirstName: "Alex", LastName: "Example", Email: "alex@example.test", Phone: "5551231234", Approved: true}} {
		prep, err := a.prepareQuestions(job, profile)
		if err != nil {
			t.Fatal(err)
		}
		rows, _ := unifyQuestionInventories(prep.Questions, nil, true)
		if len(prep.ProfileQuestions()) != 3 || len(prep.ActionableQuestions()) != 1 || len(rows) != 1 || rows[0].Label != "Were you referred?" || len(prep.Previous) != 1 || prep.Previous[0].Value != "Previously saved name" {
			t.Fatalf("contact fields leaked into writing tasks: profile=%d actionable=%d rows=%+v", len(prep.ProfileQuestions()), len(prep.ActionableQuestions()), rows)
		}
		for _, q := range prep.ProfileQuestions() {
			q.Editable, q.Value = true, "historical answer"
			forced := questionPreparation{Questions: []preparedQuestion{q}}
			if len(forced.ReadyAnswers()) != 0 || len(pendingAnswers(forced.Questions, nil, false)) != 0 {
				t.Fatalf("profile field gained answer transfer authority: %+v", q.Field)
			}
		}
	}
	for _, field := range []schema.Field{
		{ID: namespace + "_systemfield_name", Label: "Manager Name:", Kind: "text"},
		{ID: namespace + "_systemfield_email", Label: "Reference Email:", Kind: "email"},
		{ID: namespace + "d86472a7-d10f-442e-a05e-b1cb694082a2", Label: "Reference Phone Number:", Kind: "tel"},
		{ID: namespace + "_systemfield_email", Label: "Email:", Kind: "email", Sensitive: true},
	} {
		if isProfileField(field) {
			t.Fatalf("unrelated or sensitive control classified as profile: %+v", field)
		}
	}
}

func TestObservedLeverLinksStayProfileQuestions(t *testing.T) {
	a, _ := testWorkspace(t)
	const posting = "https://jobs.lever.co/example/12345678-1234-1234-1234-123456789abc"
	if err := a.saveJob(Job{URL: posting, Host: "jobs.lever.co"}); err != nil {
		t.Fatal(err)
	}
	fields := []schema.Field{
		{ID: "browser:urls[GitHub]", Label: "GitHub URL", Kind: "text"},
		{ID: "browser:urls[Portfolio]", Label: "Portfolio URL", Kind: "text"},
		{ID: "browser:motivation", Label: "Why this team?", Kind: "textarea"},
	}
	if _, err := a.saveInspection(1, schema.Result{Platform: "lever", Source: "browser", ApplicationURL: posting + "/apply", Fields: fields}); err != nil {
		t.Fatal(err)
	}
	job, _ := a.jobByID(1)
	for _, profile := range []CandidateProfile{{}, {Approved: true, GitHub: "https://github.example.test", Portfolio: "https://portfolio.example.test"}} {
		prep, err := a.prepareQuestions(job, profile)
		if err != nil {
			t.Fatal(err)
		}
		rows, _ := unifyQuestionInventories(prep.Questions, nil, true)
		if len(prep.ProfileQuestions()) != 2 || len(prep.ActionableQuestions()) != 1 || len(rows) != 1 || rows[0].Label != "Why this team?" {
			t.Fatalf("profile links leaked into writing tasks: profile=%d actionable=%d rows=%+v", len(prep.ProfileQuestions()), len(prep.ActionableQuestions()), rows)
		}
		facts := prep.readyAdditionalProfileFacts()
		if !profile.Approved && len(facts) != 0 || profile.Approved && len(facts) != 2 {
			t.Fatalf("incorrect approved profile fact scope: %+v", facts)
		}
		for _, fact := range facts {
			want := profile.GitHub
			if fact.Field.Label == "Portfolio URL" {
				want = profile.Portfolio
			}
			if fact.Value != want {
				t.Fatalf("profile link crossed identities: %+v", fact)
			}
		}
	}
	for _, field := range []schema.Field{
		{ID: "browser:urls[GitHub]", Label: "Portfolio URL", Kind: "text"},
		{ID: "browser:urls[Portfolio]", Label: "Portfolio URL for this application", Kind: "text"},
		{ID: "browser:urls[GitHub]", Label: "GitHub URL", Kind: "text", Sensitive: true},
	} {
		if isProfileField(field) {
			t.Fatalf("unrelated or sensitive control classified as profile: %+v", field)
		}
	}
}
