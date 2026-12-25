package app

import (
	"database/sql"
	"encoding/json"
	"errors"
	"log"
	"net/http"
	"strconv"
	"strings"
	"time"
)

type ApplicationInterview struct {
	ID                  int64  `json:"id"`
	SubmissionID        int64  `json:"submissionId"`
	Title               string `json:"title"`
	StartsAt            string `json:"startsAt"`
	Completed           bool   `json:"completed"`
	SubmissionCorrected bool   `json:"submissionCorrected"`
}

type ApplicationAction struct {
	ID                  int64  `json:"id"`
	SubmissionID        int64  `json:"submissionId"`
	Title               string `json:"title"`
	DueDate             string `json:"dueDate"`
	Completed           bool   `json:"completed"`
	SubmissionCorrected bool   `json:"submissionCorrected"`
}

type FollowUpSubmission struct {
	ID          int64  `json:"id"`
	SubmittedAt string `json:"submittedAt"`
	ResumeName  string `json:"resumeName"`
}

type ApplicationFollowUps struct {
	Interviews  []ApplicationInterview `json:"interviews"`
	Actions     []ApplicationAction    `json:"actions"`
	Submissions []FollowUpSubmission   `json:"submissions"`
}

type OpportunityFollowUp struct {
	ID      int64  `json:"id"`
	JobID   int64  `json:"jobId"`
	Title   string `json:"title"`
	Company string `json:"company"`
	Detail  string `json:"detail"`
	When    string `json:"when"`
	Href    string `json:"href"`
}

func followUpJobID(r *http.Request) (int64, error) {
	id, err := strconv.ParseInt(r.PathValue("id"), 10, 64)
	if err != nil || id <= 0 {
		return 0, sql.ErrNoRows
	}
	return id, nil
}

func validFollowUpTitle(value string, max int) (string, bool) {
	value = strings.TrimSpace(value)
	return value, value != "" && len(value) <= max
}

func validInterviewTime(value string) (string, bool) {
	parsed, err := time.ParseInLocation("2006-01-02T15:04", value, time.Local)
	if err != nil || parsed.Format("2006-01-02T15:04") != value {
		return "", false
	}
	return value, true
}

func validActionDate(value string) bool {
	if value == "" {
		return true
	}
	parsed, err := time.Parse(time.DateOnly, value)
	return err == nil && parsed.Format(time.DateOnly) == value
}

func (a *App) applicationFollowUps(jobID int64) (ApplicationFollowUps, error) {
	if _, err := a.jobByID(jobID); err != nil {
		return ApplicationFollowUps{}, err
	}

	interviews := []ApplicationInterview{}
	rows, err := a.db.Query(`SELECT id,submission_id,title,starts_at,completed,submission_corrected
		FROM application_interviews WHERE job_id=? ORDER BY starts_at,id`, jobID)
	if err != nil {
		return ApplicationFollowUps{}, err
	}
	for rows.Next() {
		var item ApplicationInterview
		var completed, corrected int
		if err := rows.Scan(&item.ID, &item.SubmissionID, &item.Title, &item.StartsAt, &completed, &corrected); err != nil {
			rows.Close()
			return ApplicationFollowUps{}, err
		}
		item.Completed = completed != 0
		item.SubmissionCorrected = corrected != 0
		interviews = append(interviews, item)
	}
	if err := rows.Err(); err != nil {
		rows.Close()
		return ApplicationFollowUps{}, err
	}
	if err := rows.Close(); err != nil {
		return ApplicationFollowUps{}, err
	}

	actions := []ApplicationAction{}
	rows, err = a.db.Query(`SELECT id,submission_id,title,due_date,completed,submission_corrected
		FROM application_actions WHERE job_id=? ORDER BY CASE WHEN completed=0 THEN 0 ELSE 1 END,due_date,id`, jobID)
	if err != nil {
		return ApplicationFollowUps{}, err
	}
	for rows.Next() {
		var item ApplicationAction
		var completed, corrected int
		if err := rows.Scan(&item.ID, &item.SubmissionID, &item.Title, &item.DueDate, &completed, &corrected); err != nil {
			rows.Close()
			return ApplicationFollowUps{}, err
		}
		item.Completed = completed != 0
		item.SubmissionCorrected = corrected != 0
		actions = append(actions, item)
	}
	if err := rows.Err(); err != nil {
		rows.Close()
		return ApplicationFollowUps{}, err
	}
	if err := rows.Close(); err != nil {
		return ApplicationFollowUps{}, err
	}

	submissions, err := a.jobSubmissions(jobID)
	if err != nil {
		return ApplicationFollowUps{}, err
	}
	choices := make([]FollowUpSubmission, 0, len(submissions))
	for _, submission := range submissions {
		choices = append(choices, FollowUpSubmission{
			ID: submission.ID, SubmittedAt: submission.SubmittedAt, ResumeName: submission.ResumeName,
		})
	}
	return ApplicationFollowUps{Interviews: interviews, Actions: actions, Submissions: choices}, nil
}

func (a *App) applicationFollowUpsAPI(w http.ResponseWriter, r *http.Request) {
	if r.Method != http.MethodGet {
		writeOpportunityError(w, http.StatusMethodNotAllowed, "Method not allowed")
		return
	}
	jobID, err := followUpJobID(r)
	if err != nil {
		writeOpportunityError(w, http.StatusNotFound, "Application not found")
		return
	}
	result, err := a.applicationFollowUps(jobID)
	if err != nil {
		if errors.Is(err, sql.ErrNoRows) {
			writeOpportunityError(w, http.StatusNotFound, "Application not found")
			return
		}
		log.Printf("load application follow-ups: %v", err)
		writeOpportunityError(w, http.StatusInternalServerError, "Unable to load application follow-ups")
		return
	}
	w.Header().Set("Content-Type", "application/json; charset=utf-8")
	w.Header().Set("Cache-Control", "no-store")
	_ = json.NewEncoder(w).Encode(result)
}

func (a *App) createApplicationInterviewAPI(w http.ResponseWriter, r *http.Request) {
	jobID, err := followUpJobID(r)
	if err != nil {
		writeOpportunityError(w, http.StatusNotFound, "Application not found")
		return
	}
	var input struct {
		SubmissionID int64  `json:"submissionId"`
		Title        string `json:"title"`
		StartsAt     string `json:"startsAt"`
	}
	if !decodeOpportunityJSON(w, r, 8<<10, &input) {
		return
	}
	title, titleOK := validFollowUpTitle(input.Title, 120)
	startsAt, timeOK := validInterviewTime(input.StartsAt)
	if !titleOK || !timeOK || input.SubmissionID <= 0 {
		writeOpportunityError(w, http.StatusBadRequest, "Enter an interview name, date and time, and choose an application record")
		return
	}

	a.intakeMu.Lock()
	defer a.intakeMu.Unlock()
	tx, err := a.db.Begin()
	if err != nil {
		writeOpportunityError(w, http.StatusInternalServerError, "Unable to save interview")
		return
	}
	defer tx.Rollback()
	var exists bool
	if err := tx.QueryRow(`SELECT EXISTS(SELECT 1 FROM submissions WHERE id=? AND job_id=?)`, input.SubmissionID, jobID).Scan(&exists); err != nil || !exists {
		writeOpportunityError(w, http.StatusConflict, "Choose a current application record before saving an interview")
		return
	}
	now := time.Now().UTC().Format(time.RFC3339)
	result, err := tx.Exec(`INSERT INTO application_interviews(job_id,submission_id,title,starts_at,created_at,updated_at)
		VALUES(?,?,?,?,?,?)`, jobID, input.SubmissionID, title, startsAt, now, now)
	if err != nil {
		log.Printf("save application interview: %v", err)
		writeOpportunityError(w, http.StatusInternalServerError, "Unable to save interview")
		return
	}
	id, err := result.LastInsertId()
	if err != nil {
		writeOpportunityError(w, http.StatusInternalServerError, "Unable to confirm saved interview")
		return
	}
	if err := tx.Commit(); err != nil {
		writeOpportunityError(w, http.StatusInternalServerError, "Unable to confirm saved interview")
		return
	}
	writeFollowUpResult(w, http.StatusCreated, ApplicationInterview{ID: id, SubmissionID: input.SubmissionID, Title: title, StartsAt: startsAt})
}

func (a *App) updateApplicationInterviewAPI(w http.ResponseWriter, r *http.Request) {
	jobID, interviewID, err := followUpRecordIDs(r, "interviewID")
	if err != nil {
		writeOpportunityError(w, http.StatusNotFound, "Interview not found")
		return
	}
	var input struct {
		Title     string `json:"title"`
		StartsAt  string `json:"startsAt"`
		Completed bool   `json:"completed"`
	}
	if !decodeOpportunityJSON(w, r, 8<<10, &input) {
		return
	}
	title, titleOK := validFollowUpTitle(input.Title, 120)
	startsAt, timeOK := validInterviewTime(input.StartsAt)
	if !titleOK || !timeOK {
		writeOpportunityError(w, http.StatusBadRequest, "Enter an interview name, date and time")
		return
	}
	completed := 0
	if input.Completed {
		completed = 1
	}
	result, err := a.db.Exec(`UPDATE application_interviews SET title=?,starts_at=?,completed=?,updated_at=? WHERE id=? AND job_id=?`,
		title, startsAt, completed, time.Now().UTC().Format(time.RFC3339), interviewID, jobID)
	if err != nil {
		log.Printf("update application interview: %v", err)
		writeOpportunityError(w, http.StatusInternalServerError, "Unable to save interview changes")
		return
	}
	changed, err := result.RowsAffected()
	if err != nil || changed == 0 {
		writeOpportunityError(w, http.StatusNotFound, "Interview not found")
		return
	}
	writeFollowUpResult(w, http.StatusOK, ApplicationInterview{ID: interviewID, Title: title, StartsAt: startsAt, Completed: input.Completed})
}

func (a *App) createApplicationActionAPI(w http.ResponseWriter, r *http.Request) {
	jobID, err := followUpJobID(r)
	if err != nil {
		writeOpportunityError(w, http.StatusNotFound, "Application not found")
		return
	}
	var input struct {
		SubmissionID int64  `json:"submissionId"`
		Title        string `json:"title"`
		DueDate      string `json:"dueDate"`
	}
	if !decodeOpportunityJSON(w, r, 8<<10, &input) {
		return
	}
	title, titleOK := validFollowUpTitle(input.Title, 240)
	if !titleOK || !validActionDate(input.DueDate) || input.SubmissionID <= 0 {
		writeOpportunityError(w, http.StatusBadRequest, "Enter a next action and choose a valid application record")
		return
	}

	a.intakeMu.Lock()
	defer a.intakeMu.Unlock()
	tx, err := a.db.Begin()
	if err != nil {
		writeOpportunityError(w, http.StatusInternalServerError, "Unable to save next action")
		return
	}
	defer tx.Rollback()
	var exists bool
	if err := tx.QueryRow(`SELECT EXISTS(SELECT 1 FROM submissions WHERE id=? AND job_id=?)`, input.SubmissionID, jobID).Scan(&exists); err != nil || !exists {
		writeOpportunityError(w, http.StatusConflict, "Choose a current application record before saving a next action")
		return
	}
	var id int64
	err = tx.QueryRow(`SELECT id FROM application_actions WHERE job_id=? AND submission_id=? AND completed=0`, jobID, input.SubmissionID).Scan(&id)
	now := time.Now().UTC().Format(time.RFC3339)
	if errors.Is(err, sql.ErrNoRows) {
		result, insertErr := tx.Exec(`INSERT INTO application_actions(job_id,submission_id,title,due_date,created_at,updated_at) VALUES(?,?,?,?,?,?)`, jobID, input.SubmissionID, title, input.DueDate, now, now)
		if insertErr != nil {
			log.Printf("save application action: %v", insertErr)
			writeOpportunityError(w, http.StatusInternalServerError, "Unable to save next action")
			return
		}
		id, err = result.LastInsertId()
	} else if err == nil {
		_, err = tx.Exec(`UPDATE application_actions SET title=?,due_date=?,updated_at=? WHERE id=?`, title, input.DueDate, now, id)
	}
	if err != nil {
		writeOpportunityError(w, http.StatusInternalServerError, "Unable to confirm saved next action")
		return
	}
	if err := tx.Commit(); err != nil {
		writeOpportunityError(w, http.StatusInternalServerError, "Unable to confirm saved next action")
		return
	}
	writeFollowUpResult(w, http.StatusOK, ApplicationAction{ID: id, SubmissionID: input.SubmissionID, Title: title, DueDate: input.DueDate})
}

func (a *App) updateApplicationActionAPI(w http.ResponseWriter, r *http.Request) {
	jobID, actionID, err := followUpRecordIDs(r, "actionID")
	if err != nil {
		writeOpportunityError(w, http.StatusNotFound, "Next action not found")
		return
	}
	var input struct {
		Title     string `json:"title"`
		DueDate   string `json:"dueDate"`
		Completed bool   `json:"completed"`
	}
	if !decodeOpportunityJSON(w, r, 8<<10, &input) {
		return
	}
	title, titleOK := validFollowUpTitle(input.Title, 240)
	if !titleOK || !validActionDate(input.DueDate) {
		writeOpportunityError(w, http.StatusBadRequest, "Enter a next action and a valid optional due date")
		return
	}
	completed := 0
	if input.Completed {
		completed = 1
	}
	result, err := a.db.Exec(`UPDATE application_actions SET title=?,due_date=?,completed=?,updated_at=? WHERE id=? AND job_id=?`,
		title, input.DueDate, completed, time.Now().UTC().Format(time.RFC3339), actionID, jobID)
	if err != nil {
		log.Printf("update application action: %v", err)
		writeOpportunityError(w, http.StatusInternalServerError, "Unable to save next action changes")
		return
	}
	changed, err := result.RowsAffected()
	if err != nil || changed == 0 {
		writeOpportunityError(w, http.StatusNotFound, "Next action not found")
		return
	}
	writeFollowUpResult(w, http.StatusOK, ApplicationAction{ID: actionID, Title: title, DueDate: input.DueDate, Completed: input.Completed})
}

func followUpRecordIDs(r *http.Request, recordKey string) (int64, int64, error) {
	jobID, err := followUpJobID(r)
	if err != nil {
		return 0, 0, err
	}
	recordID, err := strconv.ParseInt(r.PathValue(recordKey), 10, 64)
	if err != nil || recordID <= 0 {
		return 0, 0, sql.ErrNoRows
	}
	return jobID, recordID, nil
}

func writeFollowUpResult(w http.ResponseWriter, status int, value any) {
	w.Header().Set("Content-Type", "application/json; charset=utf-8")
	w.Header().Set("Cache-Control", "no-store")
	w.WriteHeader(status)
	_ = json.NewEncoder(w).Encode(value)
}

func (a *App) opportunityFollowUps() ([]OpportunityFollowUp, []OpportunityFollowUp, error) {
	now := time.Now().In(time.Local)
	interviews := []OpportunityFollowUp{}
	rows, err := a.db.Query(`SELECT i.id,j.id,j.title,j.company,j.host,i.title,i.starts_at
		FROM application_interviews i JOIN jobs j ON j.id=i.job_id
		WHERE i.completed=0 AND i.starts_at>=? ORDER BY i.starts_at,i.id LIMIT 8`, now.Format("2006-01-02T15:04"))
	if err != nil {
		return nil, nil, err
	}
	for rows.Next() {
		var item OpportunityFollowUp
		var jobTitle, company, host, when string
		if err := rows.Scan(&item.ID, &item.JobID, &jobTitle, &company, &host, &item.Detail, &when); err != nil {
			rows.Close()
			return nil, nil, err
		}
		item.Title = jobTitle
		item.Company = company
		if item.Company == "" {
			item.Company = host
		}
		item.When = when
		item.Href = "/jobs/" + strconv.FormatInt(item.JobID, 10) + "#history"
		interviews = append(interviews, item)
	}
	if err := rows.Err(); err != nil {
		rows.Close()
		return nil, nil, err
	}
	if err := rows.Close(); err != nil {
		return nil, nil, err
	}

	actions := []OpportunityFollowUp{}
	rows, err = a.db.Query(`SELECT x.id,j.id,j.title,j.company,j.host,x.title,x.due_date
		FROM application_actions x JOIN jobs j ON j.id=x.job_id
		WHERE x.completed=0 ORDER BY CASE WHEN x.due_date='' THEN 1 ELSE 0 END,x.due_date,x.id LIMIT 8`)
	if err != nil {
		return nil, nil, err
	}
	for rows.Next() {
		var item OpportunityFollowUp
		var jobTitle, company, host, dueDate string
		if err := rows.Scan(&item.ID, &item.JobID, &jobTitle, &company, &host, &item.Detail, &dueDate); err != nil {
			rows.Close()
			return nil, nil, err
		}
		item.Title = jobTitle
		item.Company = company
		if item.Company == "" {
			item.Company = host
		}
		item.When = dueDate
		item.Href = "/jobs/" + strconv.FormatInt(item.JobID, 10) + "#history"
		actions = append(actions, item)
	}
	if err := rows.Err(); err != nil {
		rows.Close()
		return nil, nil, err
	}
	if err := rows.Close(); err != nil {
		return nil, nil, err
	}
	return interviews, actions, nil
}
