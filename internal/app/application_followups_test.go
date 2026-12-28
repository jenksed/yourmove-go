package app

import (
	"encoding/json"
	"fmt"
	"net/http"
	"net/http/httptest"
	"os"
	"path/filepath"
	"strings"
	"testing"
	"time"

	"github.com/jenksed/yourmove-go/internal/storage"
)

func TestApplicationFollowUpsPersistAndStayWithCorrectedApplication(t *testing.T) {
	dir := t.TempDir()
	dbPath := filepath.Join(dir, "jobs.db")
	db, err := storage.OpenDB(dbPath)
	if err != nil {
		t.Fatal(err)
	}
	resumeDir := filepath.Join(dir, "resumes")
	a := newTestApp(t, db, resumeDir)
	if err := a.saveJob(Job{URL: "https://example.com/support", Host: "example.com", Title: "Support Engineer"}); err != nil {
		t.Fatal(err)
	}
	if _, err := db.Exec(`INSERT INTO submissions(job_id,submitted_at,resume_name,token) VALUES(1,?,?,?)`, time.Now().UTC().Format(time.RFC3339), "No resume assigned", "synthetic-follow-up-submission"); err != nil {
		t.Fatal(err)
	}
	// Model a supported pre-v0.4 database: the existing job and submission
	// rows remain while the new additive tables are absent at the next open.
	if _, err := db.Exec(`DROP TABLE application_interviews; DROP TABLE application_actions;`); err != nil {
		t.Fatal(err)
	}
	a.Close()
	if err := db.Close(); err != nil {
		t.Fatal(err)
	}
	db, err = storage.OpenDB(dbPath)
	if err != nil {
		t.Fatal(err)
	}
	a = newTestApp(t, db, resumeDir)
	var retained int
	if err := db.QueryRow(`SELECT COUNT(*) FROM submissions WHERE job_id=1`).Scan(&retained); err != nil || retained != 1 {
		t.Fatalf("schema upgrade lost existing submission: count=%d err=%v", retained, err)
	}

	startsAt := time.Now().Add(48 * time.Hour).In(time.Local).Format("2006-01-02T15:04")
	wrongSubmission := postWritingJSON(t, a, http.MethodPost, "/api/jobs/1/interviews", fmt.Sprintf(`{"submissionId":99,"title":"Phone screen","startsAt":%q}`, startsAt))
	if wrongSubmission.Code != http.StatusConflict {
		t.Fatalf("unknown submission accepted: %d %s", wrongSubmission.Code, wrongSubmission.Body.String())
	}
	interviewResponse := postWritingJSON(t, a, http.MethodPost, "/api/jobs/1/interviews", fmt.Sprintf(`{"submissionId":1,"title":"Phone screen","startsAt":%q}`, startsAt))
	if interviewResponse.Code != http.StatusCreated {
		t.Fatalf("interview save=%d %s", interviewResponse.Code, interviewResponse.Body.String())
	}
	var interview ApplicationInterview
	if err := json.Unmarshal(interviewResponse.Body.Bytes(), &interview); err != nil || interview.ID == 0 || interview.SubmissionID != 1 {
		t.Fatalf("interview response=%+v err=%v", interview, err)
	}

	dueDate := time.Now().AddDate(0, 0, 3).Format(time.DateOnly)
	actionResponse := postWritingJSON(t, a, http.MethodPost, "/api/jobs/1/next-actions", fmt.Sprintf(`{"submissionId":1,"title":"Send a follow-up note","dueDate":%q}`, dueDate))
	if actionResponse.Code != http.StatusOK {
		t.Fatalf("action save=%d %s", actionResponse.Code, actionResponse.Body.String())
	}
	var action ApplicationAction
	if err := json.Unmarshal(actionResponse.Body.Bytes(), &action); err != nil || action.ID == 0 || action.SubmissionID != 1 {
		t.Fatalf("action response=%+v err=%v", action, err)
	}
	updatedAction := postWritingJSON(t, a, http.MethodPost, "/api/jobs/1/next-actions", fmt.Sprintf(`{"submissionId":1,"title":"Email the recruiter","dueDate":%q}`, dueDate))
	var replacement ApplicationAction
	if updatedAction.Code != http.StatusOK || json.Unmarshal(updatedAction.Body.Bytes(), &replacement) != nil || replacement.ID != action.ID {
		t.Fatalf("next action was not corrected in place: %d %s", updatedAction.Code, updatedAction.Body.String())
	}

	completed := postWritingJSON(t, a, http.MethodPost, fmt.Sprintf("/api/jobs/1/next-actions/%d", action.ID), `{"title":"Email the recruiter","dueDate":"","completed":true}`)
	if completed.Code != http.StatusOK {
		t.Fatalf("complete action=%d %s", completed.Code, completed.Body.String())
	}
	interviewEdit := postWritingJSON(t, a, http.MethodPost, fmt.Sprintf("/api/jobs/1/interviews/%d", interview.ID), fmt.Sprintf(`{"title":"Hiring manager conversation","startsAt":%q,"completed":true}`, startsAt))
	if interviewEdit.Code != http.StatusOK {
		t.Fatalf("correct and complete interview=%d %s", interviewEdit.Code, interviewEdit.Body.String())
	}

	var outstanding struct {
		Actions []OpportunityFollowUp `json:"outstandingActions"`
	}
	opportunities := httptest.NewRecorder()
	newMux(a).ServeHTTP(opportunities, httptest.NewRequest(http.MethodGet, "http://localhost/api/opportunities", nil))
	if opportunities.Code != http.StatusOK || json.Unmarshal(opportunities.Body.Bytes(), &outstanding) != nil || len(outstanding.Actions) != 0 {
		t.Fatalf("completed action stayed outstanding: %d %s", opportunities.Code, opportunities.Body.String())
	}

	if _, err := a.correctSubmission(1); err != nil {
		t.Fatalf("correct submission: %v", err)
	}
	followUps, err := a.applicationFollowUps(1)
	if err != nil || len(followUps.Interviews) != 1 || len(followUps.Actions) != 1 ||
		!followUps.Interviews[0].SubmissionCorrected || !followUps.Actions[0].SubmissionCorrected ||
		!followUps.Interviews[0].Completed || !followUps.Actions[0].Completed {
		t.Fatalf("correction lost or misrepresented follow-ups: %+v err=%v", followUps, err)
	}

	a.Close()
	if err := db.Close(); err != nil {
		t.Fatal(err)
	}
	reopened, err := storage.OpenDB(dbPath)
	if err != nil {
		t.Fatal(err)
	}
	b := newTestApp(t, reopened, resumeDir)
	afterRestart, err := b.applicationFollowUps(1)
	if err != nil || len(afterRestart.Interviews) != 1 || len(afterRestart.Actions) != 1 ||
		afterRestart.Interviews[0].Title != "Hiring manager conversation" || afterRestart.Actions[0].Title != "Email the recruiter" ||
		!afterRestart.Interviews[0].SubmissionCorrected || !afterRestart.Actions[0].SubmissionCorrected {
		t.Fatalf("follow-ups did not survive restart: %+v err=%v", afterRestart, err)
	}
}

func TestApplicationFollowUpRejectsInvalidDatesAndDeletionRemovesRecords(t *testing.T) {
	a, _ := testWorkspace(t)
	if err := a.saveJob(Job{URL: "https://example.com/design", Host: "example.com", Title: "Product Designer"}); err != nil {
		t.Fatal(err)
	}
	if _, err := a.db.Exec(`INSERT INTO submissions(job_id,submitted_at,resume_name,token) VALUES(1,'2026-12-20T10:00:00Z','No resume assigned','synthetic-follow-up-deletion')`); err != nil {
		t.Fatal(err)
	}
	badDate := postWritingJSON(t, a, http.MethodPost, "/api/jobs/1/next-actions", `{"submissionId":1,"title":"Follow up","dueDate":"not-a-date"}`)
	if badDate.Code != http.StatusBadRequest {
		t.Fatalf("invalid date accepted: %d %s", badDate.Code, badDate.Body.String())
	}
	startsAt := time.Now().Add(24 * time.Hour).In(time.Local).Format("2006-01-02T15:04")
	if response := postWritingJSON(t, a, http.MethodPost, "/api/jobs/1/interviews", fmt.Sprintf(`{"submissionId":1,"title":"Screen","startsAt":%q}`, startsAt)); response.Code != http.StatusCreated {
		t.Fatalf("interview save=%d %s", response.Code, response.Body.String())
	}
	if response := postWritingJSON(t, a, http.MethodPost, "/api/jobs/1/next-actions", `{"submissionId":1,"title":"Follow up","dueDate":""}`); response.Code != http.StatusOK {
		t.Fatalf("undated action save=%d %s", response.Code, response.Body.String())
	}
	if _, err := a.deleteJobs([]int64{1}, true); err != nil {
		t.Fatal(err)
	}
	for _, table := range []string{"application_interviews", "application_actions"} {
		var count int
		if err := a.db.QueryRow(`SELECT COUNT(*) FROM ` + table).Scan(&count); err != nil || count != 0 {
			t.Fatalf("job deletion left %s rows=%d err=%v", table, count, err)
		}
	}
}

func TestApplicationFollowUpsJSONIncludesLinkedSubmissionAndWork(t *testing.T) {
	a, _ := testWorkspace(t)
	if err := a.saveJob(Job{URL: "https://example.com/analyst", Host: "example.com", Title: "Research Analyst"}); err != nil {
		t.Fatal(err)
	}
	if _, err := a.db.Exec(`INSERT INTO submissions(job_id,submitted_at,resume_name,token) VALUES(1,'2026-12-21T10:00:00Z','Analyst Resume','synthetic-follow-up-json')`); err != nil {
		t.Fatal(err)
	}
	startsAt := time.Now().Add(72 * time.Hour).In(time.Local).Format("2006-01-02T15:04")
	if response := postWritingJSON(t, a, http.MethodPost, "/api/jobs/1/interviews", fmt.Sprintf(`{"submissionId":1,"title":"Panel interview","startsAt":%q}`, startsAt)); response.Code != http.StatusCreated {
		t.Fatal(response.Code, response.Body.String())
	}
	if response := postWritingJSON(t, a, http.MethodPost, "/api/jobs/1/next-actions", `{"submissionId":1,"title":"Prepare project examples","dueDate":""}`); response.Code != http.StatusOK {
		t.Fatal(response.Code, response.Body.String())
	}
	response := httptest.NewRecorder()
	newMux(a).ServeHTTP(response, httptest.NewRequest(http.MethodGet, "http://localhost/api/jobs/1/follow-ups", nil))
	var payload ApplicationFollowUps
	decodeErr := json.Unmarshal(response.Body.Bytes(), &payload)
	if response.Code != http.StatusOK || decodeErr != nil ||
		len(payload.Submissions) != 1 || payload.Submissions[0].ResumeName != "Analyst Resume" ||
		len(payload.Interviews) != 1 || len(payload.Actions) != 1 || payload.Actions[0].DueDate != "" {
		t.Fatalf("follow-up projection=%s err=%v", strings.TrimSpace(response.Body.String()), decodeErr)
	}
	var count int
	if err := a.db.QueryRow(`SELECT COUNT(*) FROM submissions`).Scan(&count); err != nil || count != 1 {
		t.Fatalf("follow-up capture changed submission records: count=%d err=%v", count, err)
	}
	if err := a.db.QueryRow(`SELECT COUNT(*) FROM application_interviews WHERE submission_id=1`).Scan(&count); err != nil || count != 1 {
		t.Fatalf("interview association missing: count=%d err=%v", count, err)
	}
	if err := a.db.QueryRow(`SELECT COUNT(*) FROM application_actions WHERE submission_id=1`).Scan(&count); err != nil || count != 1 {
		t.Fatalf("action association missing: count=%d err=%v", count, err)
	}
	if !strings.Contains(response.Body.String(), `"submissions"`) {
		t.Fatal("follow-up response omitted submission choices")
	}
}

func TestSubmissionHistoryOffersOnlyVerifiedExactResume(t *testing.T) {
	a, _ := testWorkspace(t)
	if err := a.saveJob(Job{URL: "https://example.com/research", Host: "example.com", Title: "Research Associate"}); err != nil {
		t.Fatal(err)
	}
	originalBytes := "%PDF-1.4\nexact submitted version"
	resume, err := a.importResume("research-resume.pdf", strings.NewReader(originalBytes))
	if err != nil {
		t.Fatal(err)
	}
	if err := a.assignResume(1, resume.ID); err != nil {
		t.Fatal(err)
	}
	token := reviewedSubmissionToken(t, a, 1)
	if err := a.recordSubmission(1, "Synthetic local declaration", token); err != nil {
		t.Fatal(err)
	}
	if _, err := a.reviseResume(resume.ID, "research-resume.pdf", strings.NewReader("%PDF-1.4\nnewer version")); err != nil {
		t.Fatal(err)
	}

	readSubmission := func() continuationSubmissionJSON {
		t.Helper()
		response := httptest.NewRecorder()
		newMux(a).ServeHTTP(response, httptest.NewRequest(http.MethodGet, "http://localhost/api/jobs/1/submissions", nil))
		var payload struct {
			Submissions []continuationSubmissionJSON `json:"submissions"`
		}
		decodeErr := json.Unmarshal(response.Body.Bytes(), &payload)
		if response.Code != http.StatusOK || decodeErr != nil || len(payload.Submissions) != 1 {
			t.Fatalf("submission payload=%d %s err=%v", response.Code, response.Body.String(), decodeErr)
		}
		return payload.Submissions[0]
	}

	submission := readSubmission()
	if submission.ResumeID != resume.ID || !submission.ResumeReady || submission.ResumeSHA256 != resume.SHA256 {
		t.Fatalf("archived exact résumé not offered: %+v", submission)
	}
	download := httptest.NewRecorder()
	newMux(a).ServeHTTP(download, httptest.NewRequest(http.MethodGet, fmt.Sprintf("http://localhost/resumes/%d/download", resume.ID), nil))
	if download.Code != http.StatusOK || download.Body.String() != originalBytes {
		t.Fatalf("historical download=%d bytes=%q", download.Code, download.Body.String())
	}

	if err := os.WriteFile(filepath.Join(a.resumeDir, resume.StoredName), []byte("%PDF-1.4\nchanged bytes"), 0600); err != nil {
		t.Fatal(err)
	}
	submission = readSubmission()
	if submission.ResumeReady {
		t.Fatal("modified résumé bytes were offered as the exact submitted file")
	}
}
