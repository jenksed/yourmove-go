package app

import (
	"database/sql"
	"errors"
	"net/http"
	"regexp"
	"strconv"
	"strings"
	"time"
	"unicode/utf8"
)

type documentEvidenceExcerpt struct {
	Key, Text string
}

var experienceAction = regexp.MustCompile(`(?i)^(?:i\s+)?(?:administered|analyzed|automated|built|configured|coordinated|created|debugged|delivered|deployed|designed|developed|diagnosed|documented|escalated|handled|implemented|improved|inspected|investigated|isolated|led|maintained|managed|migrated|monitored|operated|owned|partnered|recovered|reproduced|resolved|restored|reviewed|supported|tested|trained|triaged|troubleshot|validated|wrote)\b`)

func documentEvidenceExcerpts(text string) []documentEvidenceExcerpt {
	const maxExcerpts = 40
	var actions, other []documentEvidenceExcerpt
	seen := make(map[string]bool)
	for _, line := range strings.Split(text, "\n") {
		line = strings.TrimSpace(line)
		if !careerEvidenceValidText(line, 1200) || utf8.RuneCountInString(line) < 40 || seen[line] {
			continue
		}
		seen[line] = true
		excerpt := documentEvidenceExcerpt{Key: careerDiscoveryHash(line), Text: line}
		start := strings.TrimLeft(line, "•●▪◦*-–— \t")
		if experienceAction.MatchString(start) {
			actions = append(actions, excerpt)
		} else {
			other = append(other, excerpt)
		}
	}
	if len(actions) == 0 {
		return other[:min(len(other), maxExcerpts)]
	}
	return actions[:min(len(actions), maxExcerpts)]
}

func (a *App) documentEvidenceSource(id int64) (Resume, []documentEvidenceExcerpt, error) {
	resume, err := a.resumeByID(id)
	if err != nil {
		return Resume{}, nil, err
	}
	text, err := a.extractResumeText(resume)
	if err != nil || !utf8.ValidString(text) {
		return resume, nil, ErrCareerEvidenceInvalid
	}
	excerpts := documentEvidenceExcerpts(text)
	if len(excerpts) == 0 {
		return resume, nil, ErrCareerEvidenceInvalid
	}
	return resume, excerpts, nil
}

func (a *App) documentEvidencePage(w http.ResponseWriter, r *http.Request) {
	resumes, err := a.allResumes()
	if err != nil {
		http.Error(w, "Unable to load Documents", http.StatusInternalServerError)
		return
	}
	data := careerEvidencePageData{SelectingDocument: true, Documents: resumes}
	status := http.StatusOK
	if selected := r.URL.Query().Get("document"); selected != "" {
		id, err := strconv.ParseInt(selected, 10, 64)
		if err != nil || id < 1 {
			http.NotFound(w, r)
			return
		}
		resume, excerpts, err := a.documentEvidenceSource(id)
		switch {
		case errors.Is(err, sql.ErrNoRows):
			data.Notice = "This document is no longer available. Choose another imported document."
			status = http.StatusNotFound
		case errors.Is(err, ErrCareerEvidenceInvalid):
			data.Document = &resume
			data.Notice = "YourMove couldn’t find usable excerpts in this copy. Try an imported DOCX or a PDF with selectable text."
			status = http.StatusUnprocessableEntity
		case err != nil:
			http.Error(w, "Unable to load this document", http.StatusInternalServerError)
			return
		default:
			data.Document, data.Excerpts = &resume, excerpts
			if r.URL.Query().Get("changed") == "1" {
				data.Notice = "That excerpt could not be verified. Choose from the current document below."
			}
		}
	}
	a.renderCareerEvidenceStatus(w, data, status)
}

func (a *App) createDocumentEvidence(w http.ResponseWriter, r *http.Request) {
	if !parseLocalForm(w, r, 2<<10) {
		return
	}
	id, err := strconv.ParseInt(r.PostForm.Get("document"), 10, 64)
	if err != nil || id < 1 || len(r.PostForm["document"]) != 1 || len(r.PostForm["hash"]) != 1 || len(r.PostForm["excerpt"]) != 1 {
		http.Error(w, "Choose an excerpt from an imported document.", http.StatusBadRequest)
		return
	}
	evidenceID, err := a.createCareerEvidenceFromDocument(id, r.PostForm.Get("hash"), r.PostForm.Get("excerpt"))
	switch {
	case errors.Is(err, sql.ErrNoRows), errors.Is(err, ErrCareerEvidenceInvalid):
		http.Redirect(w, r, "/career-evidence/from-document?document="+strconv.FormatInt(id, 10)+"&changed=1", http.StatusSeeOther)
	case err != nil:
		http.Error(w, "Unable to save this evidence proposal", http.StatusInternalServerError)
	default:
		http.Redirect(w, r, "/career-evidence/"+strconv.FormatInt(evidenceID, 10), http.StatusSeeOther)
	}
}

func (a *App) createCareerEvidenceFromDocument(id int64, hash, excerptKey string) (int64, error) {
	// Coordinate with document import, replacement, and removal until the
	// checked source identity and snapshot have been saved together.
	a.intakeMu.Lock()
	defer a.intakeMu.Unlock()

	resume, excerpts, err := a.documentEvidenceSource(id)
	if err != nil {
		return 0, err
	}
	if hash != resume.SHA256 {
		return 0, ErrCareerEvidenceInvalid
	}
	for _, excerpt := range excerpts {
		if excerpt.Key == excerptKey {
			return a.saveDocumentEvidenceDraft(resume, excerpt.Text)
		}
	}
	return 0, ErrCareerEvidenceInvalid
}

func (a *App) saveDocumentEvidenceDraft(resume Resume, excerpt string) (int64, error) {
	tx, err := a.db.Begin()
	if err != nil {
		return 0, err
	}
	defer tx.Rollback()

	var id int64
	err = tx.QueryRow(`SELECT id FROM career_evidence WHERE source_document_sha256=? AND source_writing=? ORDER BY id LIMIT 1`, resume.SHA256, excerpt).Scan(&id)
	if err == nil {
		return id, tx.Commit()
	}
	if !errors.Is(err, sql.ErrNoRows) {
		return 0, err
	}
	actions := strings.TrimLeft(excerpt, "•●▪◦*-–— \t")
	title := strings.Join(strings.Fields(actions), " ")
	if runes := []rune(title); len(runes) > 86 {
		title = string(runes[:85])
		if space := strings.LastIndexByte(title, ' '); space > 0 {
			title = title[:space]
		}
		title += "…"
	}
	now := time.Now().UTC().Format(time.RFC3339Nano)
	result, err := tx.Exec(`INSERT INTO career_evidence
		(title, actions, source_document_id, source_document_name, source_document_sha256, source_writing, created_at, updated_at)
		VALUES (?, ?, ?, ?, ?, ?, ?, ?)`, title, actions, resume.ID, resume.Name, resume.SHA256, excerpt, now, now)
	if err != nil {
		return 0, err
	}
	id, err = result.LastInsertId()
	if err != nil {
		return 0, err
	}
	return id, tx.Commit()
}
