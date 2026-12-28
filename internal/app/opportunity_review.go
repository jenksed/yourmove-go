package app

import (
	"net/http"
	"regexp"
	"sort"
	"strings"
)

type opportunityReviewInput struct {
	JobID       int64  `json:"jobId"`
	Title       string `json:"title"`
	Description string `json:"description"`
	Source      string `json:"source"`
}

type postingExcerpt struct {
	Text     string  `json:"text"`
	Heading  string  `json:"heading"`
	Evidence []int64 `json:"evidence,omitempty"`
}

var requirementWording = regexp.MustCompile(`(?i)\b(required|requirement|requirements|must|minimum|preferred|qualifications)\b`)

// Keep the employer's wording and its heading. Unlabelled prose stays in
// posting details unless it explicitly signals a requirement.
func opportunityPostingExcerpts(description string) (details, requirements []postingExcerpt) {
	heading := ""
	var explicit, unsectioned []postingExcerpt
	for _, line := range strings.Split(description, "\n") {
		line = strings.TrimSpace(line)
		if line == "" {
			continue
		}
		label := strings.TrimSuffix(strings.ToLower(line), ":")
		switch label {
		case "posting description", "responsibilities", "what you'll do", "about the role", "benefits", "about us",
			"how success is measured", "equal employment opportunity statement", "criminal history consideration",
			"relevance to job responsibilities", "rights under the fair chance act",
			"requirements", "qualifications", "qualifications & skills", "qualifications and skills", "minimum qualifications",
			"preferred qualifications", "required qualifications", "nice to have", "skills",
			"experience requirements", "what you'll need", "what you bring":
			heading = strings.TrimSuffix(line, ":")
			continue
		}
		item := postingExcerpt{Text: line, Heading: heading}
		if requirementWording.MatchString(heading) || labelIsRequirementHeading(heading) {
			if len(explicit) < 8 {
				explicit = append(explicit, item)
			}
		} else if (heading == "" || strings.EqualFold(heading, "Posting description")) && requirementWording.MatchString(line) {
			if len(unsectioned) < 8 {
				unsectioned = append(unsectioned, item)
			}
		} else if len(details) < 6 {
			details = append(details, item)
		}
	}
	requirements = explicit
	if len(requirements) == 0 {
		requirements = unsectioned
	}
	return details, requirements
}

func labelIsRequirementHeading(heading string) bool {
	switch strings.ToLower(heading) {
	case "skills", "what you'll need", "what you bring", "nice to have":
		return true
	default:
		return false
	}
}

type opportunityEvidenceHit struct {
	ID      int64    `json:"id"`
	Title   string   `json:"title"`
	Actions string   `json:"actions"`
	Terms   []string `json:"terms"`
}

func (a *App) opportunityReviewAPI(w http.ResponseWriter, r *http.Request) {
	var input opportunityReviewInput
	if !decodeOpportunityJSON(w, r, 96<<10, &input) ||
		len(input.Title) > 1000 || len(input.Description) > 60_000 || input.JobID < 0 {
		writeOpportunityError(w, http.StatusBadRequest, "Posting text is invalid or too long.")
		return
	}
	var job Job
	if input.JobID > 0 {
		var err error
		job, err = a.jobByID(input.JobID)
		if err != nil {
			writeOpportunityError(w, http.StatusNotFound, "The saved opportunity is unavailable.")
			return
		}
	}
	title, description, source := strings.TrimSpace(input.Title), strings.TrimSpace(input.Description), input.Source
	if description == "" || (source != "page" && source != "selection") {
		title, description, source = job.Title, strings.TrimSpace(job.Description), "saved"
		if job.DescriptionManual {
			source = "edited"
		}
		if description == "" {
			source = ""
		}
	}
	if title == "" {
		title = job.Title
	}
	details, requirements := opportunityPostingExcerpts(description)
	evidence, writing, route, err := a.opportunityReviewKnowledge(job, title, description, details, requirements)
	if err != nil {
		writeOpportunityError(w, http.StatusInternalServerError, "Could not read local career knowledge.")
		return
	}
	writeResumeJSON(w, http.StatusOK, map[string]any{
		"title": title, "source": source, "details": details, "requirements": requirements,
		"evidence": evidence, "writing": writing,
		"resume": workspaceMatchJSON{
			Status: route.Status, FamilyName: route.FamilyName, ResumeID: route.ResumeID, ResumeName: route.ResumeName,
			TitleEvidence: route.TitleEvidence, ContextEvidence: route.ContextEvidence,
		},
	})
}

func (a *App) opportunityReviewKnowledge(job Job, title, description string, details, requirements []postingExcerpt) ([]opportunityEvidenceHit, []answerLibrarySuggestion, MatchRecommendation, error) {
	var emptyRoute MatchRecommendation
	docs, err := a.careerEvidenceSearchDocuments()
	if err != nil {
		return nil, nil, emptyRoute, err
	}
	frequency := careerEvidenceDocumentFrequency(docs)
	termsByID := map[int64]map[string]struct{}{}
	var ids []int64
	match := func(query string) []int64 {
		var matches []int64
		for _, result := range rankCareerEvidenceDocumentsWithFrequency(query, docs, 2, frequency) {
			id := result.document.evidenceID
			matches = append(matches, id)
			if termsByID[id] == nil {
				ids = append(ids, id)
				termsByID[id] = map[string]struct{}{}
			}
			for _, term := range informativeAnswerLibraryTerms(query, 32) {
				if _, shared := result.document.allTerms[term]; shared {
					termsByID[id][term] = struct{}{}
				}
			}
		}
		return matches
	}

	match(title)
	for i := range requirements {
		requirements[i].Evidence = match(requirements[i].Text)
	}
	for i := range details {
		details[i].Evidence = match(details[i].Text)
	}
	records, err := a.careerEvidenceDetails(ids)
	if err != nil {
		return nil, nil, emptyRoute, err
	}
	var evidence []opportunityEvidenceHit
	for _, id := range ids {
		record, reviewed := records[id]
		if !reviewed {
			continue
		}
		var terms []string
		for term := range termsByID[id] {
			terms = append(terms, term)
		}
		sort.Strings(terms)
		evidence = append(evidence, opportunityEvidenceHit{id, record.Title, careerEvidenceActionExcerpt(record.Actions), terms})
	}
	writing, err := a.opportunityReviewWriting(title, requirements, details)
	if err != nil {
		return nil, nil, emptyRoute, err
	}
	families, err := a.allFamilies()
	if err != nil {
		return nil, nil, emptyRoute, err
	}
	resumes, err := a.allResumes()
	if err != nil {
		return nil, nil, emptyRoute, err
	}
	job.Title, job.Description = title, description
	return evidence, writing, matchResume(job, families, resumes), nil
}

func (a *App) opportunityReviewWriting(title string, requirements, details []postingExcerpt) ([]answerLibrarySuggestion, error) {
	docs, err := a.answerLibrarySearchDocuments()
	if err != nil {
		return nil, err
	}
	var ranked []rankedAnswerLibraryDocument
	seen := map[int64]bool{}
	queries := []string{title}
	for _, excerpts := range [][]postingExcerpt{requirements, details} {
		for _, excerpt := range excerpts {
			queries = append(queries, excerpt.Text)
		}
	}
	for _, query := range queries {
		for _, hit := range rankAnswerLibraryDocuments(query, docs, 2) {
			if !seen[hit.Document.EntryID] {
				seen[hit.Document.EntryID] = true
				ranked = append(ranked, hit)
				if len(ranked) == 3 {
					return a.answerLibraryExcerpts(ranked)
				}
			}
		}
	}
	return a.answerLibraryExcerpts(ranked)
}
