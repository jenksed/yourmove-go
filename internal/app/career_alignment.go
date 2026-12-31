package app

import (
	"context"
	"encoding/json"
	"fmt"
	"github.com/jenksed/yourmove-go/internal/platforms"
	"net/http"
	"regexp"
	"slices"
	"strconv"
	"strings"
)

const alignmentDocumentLimit = 16

type alignmentReference struct {
	ID       int64  `json:"id"`
	Label    string `json:"label"`
	Excerpt  string `json:"excerpt"`
	Phrase   string `json:"phrase"`
	Mention  bool   `json:"mention,omitempty"`
	Revision int64  `json:"revision,omitempty"`
}

type alignmentCriterion struct {
	Text   string `json:"text"`
	Kind   string `json:"kind"`
	Verify bool   `json:"verify"`
}

type alignmentRow struct {
	Criterion    alignmentCriterion  `json:"criterion"`
	Document     *alignmentReference `json:"document,omitempty"`
	Evidence     *alignmentReference `json:"evidence,omitempty"`
	EvidenceAdds []string            `json:"evidenceAdds,omitempty"`
}

type alignmentDocument struct {
	Preferred  int            `json:"preferred"`
	ID         int64          `json:"id"`
	Name       string         `json:"name"`
	State      string         `json:"state"`
	Documented int            `json:"documented"`
	Rows       []alignmentRow `json:"rows"`
}

type careerAlignment struct {
	SelectedResumeID int64                  `json:"selectedResumeId"`
	Pinned           []preparationReference `json:"pinned,omitempty"`
	Editable         bool                   `json:"editable"`
	Documents        []alignmentDocument    `json:"documents"`
	Rows             []alignmentRow         `json:"rows"`
	RecommendedID    int64                  `json:"recommendedId,omitempty"`
	OmittedDocuments int                    `json:"omittedDocuments"`
	Location         string                 `json:"location,omitempty"`
	Arrangement      string                 `json:"arrangement,omitempty"`
}

var alignmentThreshold = regexp.MustCompile(`(?i)\b([0-9]+\+?\s*(years?|months?)|degree|certification|clearance|licen[sc]e)\b`)
var alignmentLogistics = regexp.MustCompile(`(?i)\b(relocat(e|ion)|visa|sponsorship|work authori[sz]ation|eligible to work|in-office|on-site|onsite|hybrid|travel|work remotely|remote within|based in)\b`)
var alignmentListOnly = regexp.MustCompile(`(?i)^(skills|technologies|tools|tooling|proficiencies|technical skills|stack)\s*:`)

var alignmentNamedTerm = regexp.MustCompile(`\b[A-Z][A-Za-z0-9]{1,}\b`)
var alignmentNegation = regexp.MustCompile(`(?i)\b(no experience|without experience|never used|no prior|not experienced|not familiar|learning|interested in|exposure to|without [[:alpha:]]+ experience)\b`)
var alignmentDescriptionHeading = regexp.MustCompile(`(?i)^(compensation(\s+(&|and)\s+benefits)?|benefits|disclosures|equal opportunity|location|what you will do):?$`)

func alignmentCriteria(description string) []alignmentCriterion {
	// Normalize common employer variants before the same requirement extractor
	// used by Opportunity Review. Preserve actual requirement wording.
	var lines []string
	for _, line := range strings.Split(truncateBytesRune(description, 60_000), "\n") {
		switch strings.TrimSuffix(strings.ToLower(strings.TrimSpace(line)), ":") {
		case "what you need", "what you will need", "what you’ll need", "what we're looking for",
			"what we’re looking for", "what you'll bring", "what you’ll bring", "what we look for",
			"who you are", "minimum requirements", "basic qualifications", "minimum skills and experience", "required skills and experience":
			line = "Requirements"
		case "desirable skills, knowledge, and experience", "bonus points", "nice-to-have", "preferred experience":
			line = "Preferred qualifications"
		}
		if alignmentDescriptionHeading.MatchString(strings.TrimSpace(line)) {
			line = "Benefits"
		}
		lines = append(lines, line)
	}
	_, requirements := opportunityPostingExcerpts(strings.Join(lines, "\n"))
	out := make([]alignmentCriterion, 0, len(requirements)+1)
	for _, excerpt := range requirements {
		text := strings.TrimSpace(strings.TrimLeft(excerpt.Text, "•-* "))
		if text == "" || strings.HasSuffix(text, ":") {
			continue
		}
		kind := "requirement"
		heading := strings.ToLower(excerpt.Heading)
		if strings.Contains(heading, "preferred") || heading == "nice to have" || strings.Contains(strings.ToLower(text), "preferred") {
			kind = "preferred"
		}
		verify := alignmentThreshold.MatchString(text)
		if alignmentLogistics.MatchString(text) {
			kind, verify = "eligibility", true
		}
		out = append(out, alignmentCriterion{text, kind, verify})
	}
	// An explicit eligibility sentence can sit above the requirements. Keep
	// it outside résumé comparison, and avoid deriving eligibility from it.
	for _, line := range lines {
		line = strings.TrimSpace(line)
		lower := strings.ToLower(line)
		if len(line) <= 320 && (strings.HasPrefix(lower, "available locations:") || strings.HasPrefix(lower, "available location:") ||
			alignmentLogistics.MatchString(line) &&
				(strings.Contains(lower, "this role") || strings.Contains(lower, "this is a") || strings.Contains(lower, "must") || strings.Contains(lower, "sponsorship"))) {
			if !slices.ContainsFunc(out, func(c alignmentCriterion) bool { return c.Text == strings.TrimSpace(strings.TrimLeft(line, "•-* ")) }) {
				out = append(out, alignmentCriterion{line, "eligibility", true})
			}
			break
		}
	}
	return out
}

var alignmentGeneric = " experience skills strong ability years understanding familiarity knowledge related excellent working work hands team teams scale production systems software backend technology technologies using support building build operating operate required preferred practical minimum demonstrated across designed designing developed developing delivered delivering engaged engaging implemented implementing provided providing built used works working able recent strong highly good effectively meaningful complex within including relevant substantive "

func alignmentSpecific(term string) bool {
	return len(term) >= 2 && !strings.Contains(alignmentGeneric, " "+term+" ") &&
		!strings.ContainsAny(term[:1], "0123456789")
}

type alignmentPassage struct {
	text  string
	terms []string
	words string
}

func alignmentPassages(text string) []alignmentPassage {
	var passages []alignmentPassage
	for _, line := range strings.Split(truncateBytesRune(text, 48_000), "\n") {
		line = strings.TrimSpace(line)
		if line == "" || alignmentNegation.MatchString(line) {
			continue
		}
		line = truncateBytesRune(line, 480)
		passages = append(passages, alignmentPassage{line, informativeAnswerLibraryTerms(line, 64), discoveryWords(line)})
	}
	return passages
}

// Each reference comes from one excerpt. Overlap spread over unrelated
// excerpts cannot produce one stronger-looking statement.
func alignmentFind(criterion alignmentCriterion, id int64, label string, passages []alignmentPassage) *alignmentReference {
	if criterion.Kind == "eligibility" {
		return nil
	}
	query := informativeAnswerLibraryTerms(criterion.Text, 32)
	queryWords := strings.Fields(discoveryWords(criterion.Text))
	var names []string
	firstWord := strings.Fields(criterion.Text)
	for _, name := range alignmentNamedTerm.FindAllString(criterion.Text, -1) {
		if len(firstWord) > 0 && name == firstWord[0] && name != strings.ToUpper(name) {
			continue
		}
		term := strings.ToLower(name)
		if alignmentSpecific(term) {
			names = append(names, term)
		}
	}
	best := 0
	var hit *alignmentReference
	for _, passage := range passages {
		score, signal := 0, ""
		for i := 1; i < len(queryWords); i++ {
			left, right := queryWords[i-1], queryWords[i]
			if slices.Contains(query, left) && slices.Contains(query, right) &&
				(alignmentSpecific(left) || alignmentSpecific(right)) &&
				strings.Contains(passage.words, " "+left+" "+right+" ") {
				score, signal = 3, left+" "+right
				break
			}
		}
		if score == 0 {
			var terms []string
			for _, term := range query {
				if alignmentSpecific(term) && slices.Contains(passage.terms, term) {
					terms = append(terms, term)
				}
			}
			if len(terms) >= 2 {
				score, signal = 2, strings.Join(terms[:2], ", ")
			} else {
				for _, name := range names {
					if strings.Contains(passage.words, " "+name+" ") {
						score, signal = 1, name
						break
					}
				}
			}
		}
		if score > 1 && (alignmentListOnly.MatchString(passage.text) ||
			(len(strings.Fields(passage.text)) <= 8 && strings.Contains(passage.text, ","))) {
			score = 1
		}
		if score > best {
			best = score
			hit = &alignmentReference{ID: id, Label: label, Excerpt: truncateBytesRune(passage.text, 480), Phrase: signal, Mention: score == 1}
		}
	}
	return hit
}

func (a *App) compareCareerAlignment(ctx context.Context, description, location, arrangement string) (careerAlignment, error) {
	result := careerAlignment{
		Documents: []alignmentDocument{}, Rows: []alignmentRow{}, Location: location, Arrangement: arrangement,
	}
	criteria := alignmentCriteria(description)
	evidence, err := careerReviewedEvidence(a)
	if err != nil {
		return result, err
	}
	type evidencePassages struct {
		record   CareerEvidence
		passages []alignmentPassage
	}
	var reviewed []evidencePassages
	for _, record := range evidence {
		reviewed = append(reviewed, evidencePassages{record, alignmentPassages(record.Actions)})
	}
	for _, criterion := range criteria {
		row := alignmentRow{Criterion: criterion}
		for _, entry := range reviewed {
			if ref := alignmentFind(criterion, entry.record.ID, entry.record.Title, entry.passages); ref != nil {
				if row.Evidence == nil || (row.Evidence.Mention && !ref.Mention) {
					ref.Revision = entry.record.Revision
					row.Evidence = ref
				}
				if !ref.Mention {
					break
				}
			}
		}
		result.Rows = append(result.Rows, row)
	}
	resumes, err := a.allResumes()
	if err != nil {
		return result, err
	}
	for _, resume := range resumes {
		if err := ctx.Err(); err != nil {
			return result, err
		}
		if resume.ArchivedAt != "" || resume.IsMaster {
			continue
		}
		if len(result.Documents) >= alignmentDocumentLimit {
			result.OmittedDocuments++
			continue
		}
		document := alignmentDocument{ID: resume.ID, Name: resume.Name, State: "readable", Rows: slices.Clone(result.Rows)}
		if len(criteria) > 0 {
			text, err := a.extractResumeText(resume)
			if err != nil || strings.TrimSpace(text) == "" {
				document.State = "unreadable"
			} else {
				document = alignDocument(document, alignmentPassages(text))
			}
		}
		result.Documents = append(result.Documents, document)
	}
	slices.SortStableFunc(result.Documents, func(a, b alignmentDocument) int {
		if a.Documented != b.Documented {
			return b.Documented - a.Documented
		}
		if a.Preferred != b.Preferred {
			return b.Preferred - a.Preferred
		}
		return strings.Compare(a.State, b.State)
	})
	if len(result.Documents) > 0 {
		best := result.Documents[0]
		next := alignmentDocument{}
		if len(result.Documents) > 1 {
			next = result.Documents[1]
		}
		if best.Documented >= 2 && best.Documented > next.Documented ||
			best.Documented == 0 && best.Preferred >= 2 && best.Preferred > next.Preferred {
			result.RecommendedID = best.ID
		}
	}
	return result, nil
}

func alignDocument(document alignmentDocument, passages []alignmentPassage) alignmentDocument {
	for i := range document.Rows {
		row := &document.Rows[i]
		row.Document = alignmentFind(row.Criterion, document.ID, document.Name, passages)
		if row.Document != nil && !row.Document.Mention {
			if row.Criterion.Kind == "preferred" {
				document.Preferred++
			} else {
				document.Documented++
			}
		}
		if row.Evidence != nil && row.Document != nil {
			docWords, evidenceWords := discoveryWords(row.Document.Excerpt), discoveryWords(row.Evidence.Excerpt)
			for _, term := range informativeAnswerLibraryTerms(row.Criterion.Text, 32) {
				if alignmentSpecific(term) && strings.Contains(evidenceWords, " "+term+" ") && !strings.Contains(docWords, " "+term+" ") {
					row.EvidenceAdds = append(row.EvidenceAdds, term)
				}
			}
		}
	}
	return document
}

const alignmentQueueLimit = 240

type alignmentQueueResult struct {
	SupportKind string `json:"supportKind,omitempty"`
	Preferred   int    `json:"preferred"`
	covered     int
	ID          int64  `json:"id"`
	Related     int    `json:"related"`
	Mentions    int    `json:"mentions"`
	HasCriteria bool   `json:"hasCriteria"`
	Document    string `json:"document,omitempty"`
	Support     string `json:"support,omitempty"`
	Evidence    int    `json:"evidence"`
	Open        int    `json:"open"`
	Eligibility string `json:"eligibility,omitempty"`
}

type navigatorDocument struct {
	resume   Resume
	passages []alignmentPassage
}

type navigatorEvidence struct {
	entry    CareerEvidence
	passages []alignmentPassage
}

// Read one bounded batch through the existing observation identity. Keep the
// caller's queue order as a stable tie-break when evidence is equal.
func (a *App) navigatorPostings(ctx context.Context, ids []int64) (map[int64]platforms.DiscoveredPosting, error) {
	args := make([]any, len(ids))
	for i, id := range ids {
		args[i] = id
	}
	rows, err := a.db.QueryContext(ctx, `SELECT id,posting FROM discovery_postings WHERE id IN (`+
		strings.TrimSuffix(strings.Repeat("?,", len(args)), ",")+`)`, args...)
	if err != nil {
		return nil, err
	}
	defer rows.Close()
	postings := make(map[int64]platforms.DiscoveredPosting, len(ids))
	for rows.Next() {
		var id int64
		var raw []byte
		if err := rows.Scan(&id, &raw); err != nil {
			return nil, err
		}
		var posting platforms.DiscoveredPosting
		if err := json.Unmarshal(raw, &posting); err != nil {
			return nil, fmt.Errorf("read Discovery observation: %w", err)
		}
		postings[id] = posting
	}
	return postings, rows.Err()
}

func navigatorComparison(id int64, posting platforms.DiscoveredPosting, docs []navigatorDocument, evidence []navigatorEvidence) alignmentQueueResult {
	result := alignmentQueueResult{ID: id}
	criteria := alignmentCriteria(posting.Metadata.Description)
	criteriaRows := make([]alignmentRow, 0, len(criteria))
	for _, criterion := range criteria {
		row := alignmentRow{Criterion: criterion}
		for _, entry := range evidence {
			ref := alignmentFind(criterion, entry.entry.ID, entry.entry.Title, entry.passages)
			if ref == nil {
				continue
			}
			if row.Evidence == nil || !ref.Mention {
				row.Evidence = ref
			}
			if !ref.Mention {
				break
			}
		}
		criteriaRows = append(criteriaRows, row)
	}
	best := alignmentDocument{Rows: criteriaRows}
	tied := false
	for _, doc := range docs {
		candidate := alignDocument(alignmentDocument{ID: doc.resume.ID, Name: doc.resume.Name, Rows: slices.Clone(criteriaRows)}, doc.passages)
		if candidate.Documented > best.Documented ||
			(candidate.Documented == best.Documented && candidate.Preferred > best.Preferred) || best.ID == 0 {
			best, tied = candidate, false
		} else if candidate.Documented == best.Documented && candidate.Preferred == best.Preferred {
			tied = true
		}
	}
	if best.Documented+best.Preferred > 0 && !tied {
		result.Document = best.Name
	}
	result.Related, result.Preferred = best.Documented, best.Preferred
	examples := make(map[int64]bool)
	for _, row := range best.Rows {
		if row.Criterion.Kind == "eligibility" {
			if result.Eligibility == "" {
				result.Eligibility = truncateBytesRune(row.Criterion.Text, 160)
			}
			continue
		}
		result.HasCriteria = true
		hasDocument := row.Document != nil && !row.Document.Mention
		hasEvidence := row.Evidence != nil && !row.Evidence.Mention
		if row.Criterion.Kind != "preferred" && (hasDocument || hasEvidence) {
			result.covered++
		}
		if row.Document != nil && !row.Document.Mention && result.Support == "" {
			result.Support = truncateBytesRune(row.Criterion.Text, 150)
			result.SupportKind = "posting"
		}
		if row.Document != nil && row.Document.Mention {
			result.Mentions++
		}
		if row.Evidence != nil && !row.Evidence.Mention && (row.Document == nil || row.Document.Mention || len(row.EvidenceAdds) > 0) {
			examples[row.Evidence.ID] = true
			if result.Support == "" {
				result.Support = row.Evidence.Label
				result.SupportKind = "evidence"
			}
		}
		if (!hasDocument && !hasEvidence && row.Criterion.Kind != "preferred") || row.Criterion.Verify {
			result.Open++
		}
	}
	result.Evidence = len(examples)
	if result.Eligibility == "" {
		result.Eligibility = posting.Location
	}
	return result
}

func (a *App) careerAlignmentQueueAPI(w http.ResponseWriter, r *http.Request) {
	var input struct {
		ResumeID   int64   `json:"resumeId"`
		EvidenceID int64   `json:"evidenceId"`
		PostingIDs []int64 `json:"postingIds"`
	}
	if !decodeOpportunityJSON(w, r, 16<<10, &input) {
		return
	}
	if input.ResumeID < 0 || input.EvidenceID < 0 || (input.ResumeID > 0 && input.EvidenceID > 0) ||
		len(input.PostingIDs) == 0 || len(input.PostingIDs) > alignmentQueueLimit {
		writeOpportunityError(w, http.StatusBadRequest, "Choose one scope and up to 240 postings.")
		return
	}
	resumes, err := a.allResumes()
	if handleDiscoveryStoreError(w, err) {
		return
	}
	var docs []navigatorDocument
	for _, resume := range resumes {
		if resume.IsMaster || resume.ArchivedAt != "" || input.EvidenceID > 0 || (input.ResumeID > 0 && input.ResumeID != resume.ID) {
			continue
		}
		if len(docs) == alignmentDocumentLimit || r.Context().Err() != nil {
			break
		}
		text, err := a.extractResumeText(resume)
		if err == nil && strings.TrimSpace(text) != "" {
			docs = append(docs, navigatorDocument{resume, alignmentPassages(text)})
		}
	}
	if input.ResumeID > 0 && len(docs) == 0 {
		writeOpportunityError(w, http.StatusUnprocessableEntity, "That résumé is unavailable or unreadable.")
		return
	}
	reviewed, err := careerReviewedEvidence(a)
	if handleDiscoveryStoreError(w, err) {
		return
	}
	var evidence []navigatorEvidence
	if input.ResumeID == 0 {
		for i := len(reviewed) - 1; i >= 0 && len(evidence) < 24; i-- {
			entry := reviewed[i]
			if input.EvidenceID == 0 || input.EvidenceID == entry.ID {
				evidence = append(evidence, navigatorEvidence{entry, alignmentPassages(entry.Actions)})
			}
		}
	}
	if input.EvidenceID > 0 && len(evidence) == 0 {
		writeOpportunityError(w, http.StatusConflict, "That Career Evidence record is no longer reviewed.")
		return
	}
	postings, err := a.navigatorPostings(r.Context(), input.PostingIDs)
	if handleDiscoveryStoreError(w, err) {
		return
	}
	results := make([]alignmentQueueResult, 0, len(postings))
	for _, id := range input.PostingIDs {
		if r.Context().Err() != nil {
			return
		}
		posting, exists := postings[id]
		if !exists {
			continue
		}
		delete(postings, id)
		results = append(results, navigatorComparison(id, posting, docs, evidence))
	}
	slices.SortStableFunc(results, func(a, b alignmentQueueResult) int {
		if a.covered != b.covered {
			return b.covered - a.covered
		}
		if a.Related != b.Related {
			return b.Related - a.Related
		}
		if a.Preferred != b.Preferred {
			return b.Preferred - a.Preferred
		}
		return b.Evidence - a.Evidence
	})
	writeDiscoveryJSON(w, results)
}

func (a *App) careerAlignmentAPI(w http.ResponseWriter, r *http.Request) {
	id, err := strconv.ParseInt(r.PathValue("id"), 10, 64)
	if err != nil || id <= 0 {
		writeOpportunityError(w, http.StatusNotFound, "Posting not found.")
		return
	}
	var description, location, arrangement string
	var saved Job
	if r.PathValue("kind") == "discovery" {
		posting, _, lookupErr := a.discoveryPosting(r.Context(), id)
		err = lookupErr
		description, location, arrangement = posting.Metadata.Description, posting.Location, posting.Workplace
	} else if r.PathValue("kind") == "jobs" {
		job, lookupErr := a.jobByID(id)
		err = lookupErr
		description = job.Description
		saved = job
	} else {
		writeOpportunityError(w, http.StatusNotFound, "Posting not found.")
		return
	}
	if handleDiscoveryStoreError(w, err) {
		return
	}
	result, err := a.compareCareerAlignment(r.Context(), description, location, arrangement)
	if handleDiscoveryStoreError(w, err) {
		return
	}
	if saved.ID > 0 {
		result.SelectedResumeID = saved.SelectedResumeID
		result.Editable = !saved.IsTerminal()
		result.Pinned, err = a.preparationReferences(r.Context(), saved.ID)
		if handleDiscoveryStoreError(w, err) {
			return
		}
	}
	writeDiscoveryJSON(w, result)
}
