package app

import (
	"crypto/sha256"
	"database/sql"
	"encoding/json"
	"errors"
	"fmt"
	"net/http"
	"net/url"
	"reflect"
	"regexp"
	"strconv"
	"strings"
	"unicode/utf8"

	"github.com/jenksed/yourmove-go/internal/application/browser"
	"github.com/jenksed/yourmove-go/internal/application/schema"
)

// An answer belongs to the exact destination and question definition. Identity
// changes create a separate answer, leaving earlier user work intact.
type preparedQuestion struct {
	AIChoices                 *answerAIChoices // Presentation only; server review reconstructs sources.
	AIProviders               []answerAIProviderOption
	AIDefaultProvider         string
	AIDefaultModel            string
	ReusableRevision          int64
	ReusableKey               string
	ReusableAnswer            string
	ReusableAvailable         bool
	JobID                     int64
	Destination               string
	Field                     schema.Field
	Key, Value, Source        string
	Revision                  int64
	Editable                  bool
	LibraryEligible           bool
	IsEarly                   bool
	EarlyAnswerID             int64
	DiscoverySource           string // Presentation identity for early-only assistance requests.
	DiscoveryFingerprint      string
	SourceQuestionID          string
	LibrarySuggestions        []answerLibrarySuggestion
	CareerEvidenceSuggestions []careerEvidenceSuggestion
	// LibraryAuto* carries exact automatic preparation from a single
	// equivalent Answer Library entry. Value holds the library answer for
	// review; Revision stays 0 until the applicant explicitly saves.
	LibraryAutoEntryID  int64
	LibraryAutoRevision int64
	LibraryAutoQuestion string
}
type questionPreparation struct {
	InspectionID           int64
	InspectionSource       string
	InspectionCompleteness string
	InspectionURL          string
	Questions              []preparedQuestion
	Previous               []savedApplicationAnswer
	SelectedKey            string // Presentation only; never used as save/transfer authority.
	ReturnNotice           string
}
type savedApplicationAnswer struct {
	Key, Label, Value string
	Revision          int64
}

func questionKey(destination, provider string, f schema.Field) string {
	data, _ := json.Marshal(struct {
		Destination, Provider string
		Field                 schema.Field
	}{destination, provider, f})
	return fmt.Sprintf("%x", sha256.Sum256(data))
}

var questionReturnKey = regexp.MustCompile(`^[a-f0-9]{64}$`)

var ashbyLiveFieldIdentity = regexp.MustCompile(`^browser:[0-9a-fA-F]{8}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{12}_([0-9a-fA-F]{8}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{12})$`)

func sameAshbyQuestionSchemaExceptIdentity(a, b schema.Field) bool {
	a.ID = ""
	b.ID = ""
	return reflect.DeepEqual(a, b)
}

func ashbyLiveStableIdentity(id string) string {
	matches := ashbyLiveFieldIdentity.FindStringSubmatch(id)
	if len(matches) != 2 {
		return ""
	}
	return strings.ToLower(matches[1])
}

func (a *App) rotatedAshbyAnswer(job Job, item Inspection, current schema.Field, saved map[string]savedApplicationAnswer) (savedApplicationAnswer, bool, error) {
	if item.Source != "browser" || item.Platform != "ashby" || !browser.OwnsPostingURL(job.URL, item.ApplicationURL) {
		return savedApplicationAnswer{}, false, nil
	}
	applicationURL, err := url.Parse(item.ApplicationURL)
	if err != nil || !strings.HasSuffix(applicationURL.Path, "/application") {
		return savedApplicationAnswer{}, false, nil
	}
	stableID := ashbyLiveStableIdentity(current.ID)
	if stableID == "" {
		return savedApplicationAnswer{}, false, nil
	}
	rows, err := a.db.Query(`SELECT f.field_id,f.label,f.kind,f.required,f.sensitive,f.group_name,f.options_json
		FROM application_fields f JOIN application_inspections i ON i.id=f.inspection_id
		WHERE i.job_id=? AND i.source='browser' AND i.platform='ashby' AND i.application_url=? AND i.id<>?
			AND f.label=? AND f.kind=? AND lower(substr(f.field_id, -36))=?`, job.ID, item.ApplicationURL, item.ID, current.Label, current.Kind, stableID)
	if err != nil {
		return savedApplicationAnswer{}, false, err
	}
	defer rows.Close()
	matches := map[string]savedApplicationAnswer{}
	for rows.Next() {
		var old schema.Field
		var required, sensitive bool
		var options string
		if err := rows.Scan(&old.ID, &old.Label, &old.Kind, &required, &sensitive, &old.Group, &options); err != nil {
			return savedApplicationAnswer{}, false, err
		}
		old.Required, old.Sensitive = required, sensitive
		if err := json.Unmarshal([]byte(options), &old.Options); err != nil {
			return savedApplicationAnswer{}, false, err
		}
		if old.ID == current.ID || ashbyLiveStableIdentity(old.ID) != stableID || !sameAshbyQuestionSchemaExceptIdentity(old, current) {
			continue
		}
		key := questionKey(job.URL, item.Platform, old)
		if answer, ok := saved[key]; ok {
			matches[key] = answer
		}
	}
	if err := rows.Err(); err != nil {
		return savedApplicationAnswer{}, false, err
	}
	if len(matches) != 1 {
		return savedApplicationAnswer{}, false, nil
	}
	for _, answer := range matches {
		return answer, true, nil
	}
	return savedApplicationAnswer{}, false, nil
}

// LocalStatus describes preparation, not the contents of the employer's field.
func (q preparedQuestion) LocalStatus() string {
	if !q.Editable {
		return "Requires manual completion in Chromium"
	}
	if q.Value == "" {
		return "Needs your answer"
	}
	if q.Source == "Approved candidate information" {
		return "Approved candidate information; transfer requires your authorization"
	}
	if q.Source == libraryAutoSource {
		return "Automatically prepared from Answer Library; review and save locally. It has not been filled on the employer website."
	}
	if q.Revision > 0 {
		return "Answer saved locally. It has not been filled on the employer website."
	}
	return "Answer available locally; transfer requires your authorization"
}

func (q preparedQuestion) HelpEligible() bool { return q.Editable && narrativeAnswerEligible(q) }

func (p questionPreparation) WorkbenchQuestions() []preparedQuestion {
	var questions []preparedQuestion
	seen := make(map[string]bool)
	for _, q := range p.Questions {
		if q.Field.Kind != "file" && !strings.Contains(strings.ToLower(q.Field.Label), "cover letter") && !seen[q.Key] {
			// Identical ambiguous controls share one manual instruction, never duplicate
			// DOM identities. The authoritative preparation and eligibility stay intact.
			seen[q.Key] = true
			questions = append(questions, q)
		}
	}
	return collapseDegenerateManualLive(questions)
}

// collapseDegenerateManualLive folds option-less manual-only rows into the
// single option-bearing manual-only row that shares their exact normalized
// wording, and folds the observed EasyPost split where one Lever Pronouns
// requirement arrives as multiple option-less manual rows. One employer
// requirement observed as both a choice collection and a degenerate control
// (for example a Lever select-all-that-apply block seen as a radio group plus
// an option-less checkbox) must present once, with the observed options and
// manual guidance intact.
//
// This is display-only and narrowly scoped: only triage-review rows (never
// answer tasks, profile facts, documents, or applicant-authored questions)
// with a stable display identity and no saved values participate. Rows with
// observer-fallback wording, empty wording, or saved values never merge.
// Wording groups with multiple option-bearing rows stay separate, and
// option-less groups fold only for the pronouns split (same Pronouns wording,
// all pronouns-manual, including the collapsed ambiguous group), so genuinely
// distinct same-worded controls stay separate. The underlying records, counts
// of saved answers, Previous writing, and Fill authority are untouched:
// review rows carry no values and no transfer eligibility.
func collapseDegenerateManualLive(questions []preparedQuestion) []preparedQuestion {
	describe := func(q preparedQuestion) (string, bool) {
		if writingCategory(q.Field, true, q.Editable) != "review" {
			return "", false
		}
		if q.Value != "" || q.Revision != 0 {
			return "", false
		}
		wording := reconciliationLabel(q.Field.Label)
		if wording == "" || inspectorFallbackLabel(wording) {
			return "", false
		}
		if displayQuestionIdentity(q.Field.ID) == "" {
			return "", false
		}
		return wording, true
	}
	groups := map[string][]int{}
	var order []string
	for i, q := range questions {
		wording, ok := describe(q)
		if !ok {
			continue
		}
		if _, seen := groups[wording]; !seen {
			order = append(order, wording)
		}
		groups[wording] = append(groups[wording], i)
	}
	drop := make([]bool, len(questions))
	required := make([]bool, len(questions))
	for i, q := range questions {
		required[i] = q.Field.Required
	}
	folded := false
	for _, wording := range order {
		members := groups[wording]
		var bearers []int
		for _, i := range members {
			if len(questions[i].Field.Options) > 0 {
				bearers = append(bearers, i)
			}
		}
		if len(bearers) == 1 {
			target := bearers[0]
			for _, i := range members {
				if i == target || len(questions[i].Field.Options) > 0 {
					continue
				}
				drop[i] = true
				folded = true
				required[target] = required[target] || questions[i].Field.Required
			}
			continue
		}
		if len(bearers) != 0 || len(members) < 2 {
			continue
		}
		// EasyPost split: one Lever Pronouns requirement observed as the
		// collapsed name=pronouns group (unsupported_ambiguous, nil options)
		// plus the id=customPronounsOption checkbox (empty options), same
		// Pronouns wording, both manual-only, no saved values. Fold
		// pronouns-only option-less groups that include the collapsed group;
		// all other option-less same-worded rows stay separate.
		hasAmbiguous := false
		allPronouns := true
		for _, i := range members {
			if questions[i].Field.Kind == "unsupported_ambiguous" {
				hasAmbiguous = true
			}
			if !isPronounsLabel(questions[i].Field.Label) || !pronounsRequiresManual(questions[i].Field) {
				allPronouns = false
				break
			}
		}
		if !hasAmbiguous || !allPronouns {
			continue
		}
		target := members[0]
		for _, i := range members[1:] {
			drop[i] = true
			folded = true
			required[target] = required[target] || questions[i].Field.Required
		}
	}
	if !folded {
		return questions
	}
	out := make([]preparedQuestion, 0, len(questions))
	for i, q := range questions {
		if drop[i] {
			continue
		}
		if required[i] != q.Field.Required {
			q.Field.Required = required[i]
		}
		out = append(out, q)
	}
	return out
}

// ActionableQuestions are supported application-specific questions. Profile
// facts and employer-only/manual controls stay available in separate summaries.
func (p questionPreparation) ActionableQuestions() []preparedQuestion {
	var questions []preparedQuestion
	for _, q := range p.WorkbenchQuestions() {
		if q.Editable && classifyApplicationField(q.Field, true).Role == fieldApplicationQuestion {
			questions = append(questions, q)
		}
	}
	return questions
}

// ProfileQuestions are ready, safely editable facts, not work left to answer.
// Keep Questions intact: presentation must never change transfer scope or hashes.
func (p questionPreparation) ProfileQuestions() []preparedQuestion {
	return p.partitionQuestions("profile")
}

func (p questionPreparation) EmployerQuestions() []preparedQuestion {
	return p.ActionableQuestions()
}

func (p questionPreparation) PreparedQuestions() []preparedQuestion {
	var questions []preparedQuestion
	for _, q := range p.ActionableQuestions() {
		if q.Value != "" {
			questions = append(questions, q)
		}
	}
	return questions
}

func (p questionPreparation) NeedsAnswerQuestions() []preparedQuestion {
	var questions []preparedQuestion
	for _, q := range p.ActionableQuestions() {
		if q.Value == "" {
			questions = append(questions, q)
		}
	}
	return questions
}

func (p questionPreparation) EmployerSiteQuestions() []preparedQuestion {
	return p.partitionQuestions("employer")
}

func (p questionPreparation) ManualReviewQuestions() []preparedQuestion {
	return p.partitionQuestions("review")
}

func (p questionPreparation) partitionQuestions(category string) []preparedQuestion {
	var questions []preparedQuestion
	for _, q := range p.WorkbenchQuestions() {
		if writingCategory(q.Field, true, q.Editable) == category {
			questions = append(questions, q)
		}
	}
	return questions
}

func (p *questionPreparation) selectQuestion(r *http.Request) {
	questions := p.EmployerQuestions()
	query, err := url.ParseQuery(r.URL.RawQuery)
	keys := query["question"]
	if err == nil && len(keys) == 1 && questionReturnKey.MatchString(keys[0]) {
		for _, q := range questions {
			if q.Key == keys[0] {
				p.SelectedKey = q.Key
				return
			}
		}
	}
	if len(keys) > 0 {
		p.ReturnNotice = "That question is no longer available in this observed form. Review the current questions below."
	}
	for _, q := range questions {
		if q.Value == "" {
			p.SelectedKey = q.Key
			return
		}
	}
	if len(questions) > 0 {
		p.SelectedKey = questions[0].Key
	}
}

func (q preparedQuestion) profileContact() bool {
	return isProfileField(q.Field)
}

func (a *App) prepareQuestions(job Job, p CandidateProfile) (questionPreparation, error) {
	var out questionPreparation
	if !browser.OwnsPostingURL(job.URL, job.URL) {
		return out, nil
	}
	item, err := a.latestValidInspectionForPosting(job.ID, "browser", job.URL)
	if errors.Is(err, sql.ErrNoRows) {
		return out, nil
	}
	if err != nil {
		return out, err
	}
	out.InspectionID = item.ID
	out.InspectionSource = item.Source
	out.InspectionCompleteness = item.Completeness
	out.InspectionURL = item.ApplicationURL
	rows, err := a.db.Query(`SELECT question_key,label,answer,revision FROM application_answers WHERE job_id=? AND destination=? AND provider=? ORDER BY question_key`, job.ID, job.URL, item.Platform)
	if err != nil {
		return out, err
	}
	saved := map[string]savedApplicationAnswer{}
	var ordered []savedApplicationAnswer
	for rows.Next() {
		var v savedApplicationAnswer
		if err := rows.Scan(&v.Key, &v.Label, &v.Value, &v.Revision); err != nil {
			rows.Close()
			return out, err
		}
		saved[v.Key] = v
		ordered = append(ordered, v)
	}
	err = rows.Err()
	rows.Close()
	if err != nil {
		return out, err
	}
	memory, err := a.reusableAnswers(job.URL)
	if err != nil {
		return out, err
	}
	counts := map[string]int{}
	ashbyStableCounts := map[string]int{}
	for _, f := range item.Fields {
		counts[f.ID]++
		if stableID := ashbyLiveStableIdentity(f.ID); stableID != "" {
			ashbyStableCounts[stableID]++
		}
	}
	platform := item.Platform
	if browser.PostingPlatform(job.URL) != platform {
		platform = ""
	}
	used := map[string]bool{}
	fields := make([]schema.Field, 0, len(item.Fields))
	for _, f := range item.Fields {
		fields = append(fields, f.Field)
	}
	hasSeparateGitHubDestination := hasSeparateGitHubProfileDestination(fields)
	for _, f := range item.Fields {
		key := questionKey(job.URL, item.Platform, f.Field)
		answer, exists := saved[key]
		if !exists && len(saved) > 0 && item.Source == "browser" && platform == "ashby" {
			stableID := ashbyLiveStableIdentity(f.ID)
			if stableID != "" && ashbyStableCounts[stableID] == 1 {
				answer, exists, err = a.rotatedAshbyAnswer(job, item, f.Field, saved)
				if err != nil {
					return out, err
				}
				if exists {
					key = answer.Key
				}
			}
		}
		memoryKey := reusableAnswerKey(job.URL, f.Field)
		reusable := memory[memoryKey]
		value, source := resolveApplicationAnswerForWebsite(f.Field, answer.Value, exists, p, reusable.Value, reusable.Revision > 0, hasSeparateGitHubDestination)
		supported := editableQuestionForPlatform(f.Field, counts[f.ID] == 1, platform, p)
		editable := !isProfileField(f.Field) && supported
		if !supported {
			value = ""
			source = ""
		}
		// Exact automatic preparation: when nothing is saved or supplied
		// (no explicit answer, profile fact, or employer memory), a single
		// equivalent library entry populates the preparation state for
		// review. Conflicting equivalents and related wording stay manual.
		var autoEntryID, autoRevision int64
		var autoQuestion string
		if value == "" && editable && answerLibraryEligible(f.Field, counts[f.ID] == 1) {
			if entry, ok := a.libraryAutoForLabel(f.Field.Label); ok {
				value = entry.Answer
				source = libraryAutoSource
				autoEntryID = entry.ID
				autoRevision = entry.Revision
				autoQuestion = entry.OriginalQuestion
			}
		}
		libraryEligible := exists && answer.Revision > 0 && strings.TrimSpace(answer.Value) != "" && validAnswerLibraryText(answer.Value) && answerLibraryEligible(f.Field, counts[f.ID] == 1)
		out.Questions = append(out.Questions, preparedQuestion{ReusableKey: memoryKey, ReusableRevision: reusable.Revision, ReusableAnswer: reusable.Value, ReusableAvailable: reusable.Revision > 0, JobID: job.ID, Destination: job.URL, Field: f.Field, Key: key, Value: value, Source: source, Revision: answer.Revision, Editable: editable, LibraryEligible: libraryEligible, LibraryAutoEntryID: autoEntryID, LibraryAutoRevision: autoRevision, LibraryAutoQuestion: autoQuestion})
		if exists && editable {
			used[key] = true
		}
	}
	for _, v := range ordered {
		if !used[v.Key] {
			out.Previous = append(out.Previous, v)
		}
	}
	return out, nil
}

func (a *App) saveApplicationAnswer(w http.ResponseWriter, r *http.Request) {
	id, err := parseJobID(r)
	if err != nil {
		http.NotFound(w, r)
		return
	}
	if !parseLocalForm(w, r, 24<<10) {
		return
	}
	fail := func(message string, status int) {
		w.Header().Set("Content-Type", "text/html; charset=utf-8")
		w.Header().Set("Cache-Control", "private, no-store")
		w.WriteHeader(status)
		// This recovery value never enters questionPreparation or any transfer scope.
		_ = a.resources.jobDetailTemplate.ExecuteTemplate(w, "answer-save-error", struct {
			ID             int64
			Message, Value string
		}{id, message, strings.ReplaceAll(strings.ToValidUTF8(r.PostForm.Get("answer"), "�"), "\x00", "�")})
	}
	job, err := a.jobByID(id)
	if err != nil {
		http.NotFound(w, r)
		return
	}
	if job.Stage == StageApplied || job.Stage == StageClosed || job.SubmissionCount > 0 {
		fail("This application is no longer active", 409)
		return
	}
	p, err := a.candidateProfile()
	if err != nil {
		fail("Unable to read candidate information", 500)
		return
	}
	prepared, err := a.prepareQuestions(job, p)
	if err != nil {
		fail("Unable to read questions", 500)
		return
	}
	key := r.PostForm.Get("question_key")
	var question *preparedQuestion
	for i := range prepared.Questions {
		if prepared.Questions[i].Key == key {
			question = &prepared.Questions[i]
		}
	}
	if question != nil && !question.Editable {
		fail("This question requires manual completion in Chromium. It cannot be saved as a supported local answer.", 409)
		return
	}
	revision, revErr := strconv.ParseInt(r.PostForm.Get("revision"), 10, 64)
	if question == nil || r.PostForm.Get("destination") != job.URL {
		fail("Not saved because the observed question changed. Review the current form before editing.", 409)
		return
	}
	if revErr != nil || question.Revision != revision {
		fail("The saved answer changed in another window. Review the current answer before editing.", 409)
		return
	}
	value := r.PostForm.Get("answer")
	if message := validateApplicationAnswerValue(*question, value); message != "" {
		fail(message, 422)
		return
	}
	// Optimistic revision checking prevents a stale tab from overwriting edits.
	reuse := r.PostForm.Get("reusable") == "yes"
	if reuse && (question.ReusableKey == "" || strings.TrimSpace(value) == "") {
		fail("Only a qualified nonempty answer can be reusable", 422)
		return
	}
	memoryRevision, memoryErr := strconv.ParseInt(r.PostForm.Get("reusable_revision"), 10, 64)
	if reuse && (memoryErr != nil || memoryRevision != question.ReusableRevision) {
		fail("The reusable original changed. Review it before replacing it.", 409)
		return
	}
	tx, err := a.db.Begin()
	if err != nil {
		fail("Unable to save the answer", 500)
		return
	}
	defer tx.Rollback()
	if err := persistApplicationAnswer(tx, job, *question, revision, value, reuse, memoryRevision); err != nil {
		switch {
		case errors.Is(err, errApplicationAnswerConflict):
			fail("This answer changed in another window. Reload Prepare.", 409)
		case errors.Is(err, errReusableAnswerConflict):
			fail("The reusable original changed. Reload Prepare.", 409)
		case errors.Is(err, errReusableAnswerInvalid):
			fail("Only a qualified nonempty answer can be reusable", 422)
		default:
			fail("Unable to save the answer", 500)
		}
		return
	}
	if err := tx.Commit(); err != nil {
		fail("Unable to save the answer", 500)
		return
	}
	http.Redirect(w, r, fmt.Sprintf("/jobs/%d?question=%s#prepare", id, key), http.StatusSeeOther)
}

var (
	errApplicationAnswerConflict = errors.New("application answer revision conflict")
	errReusableAnswerConflict    = errors.New("reusable answer revision conflict")
	errReusableAnswerInvalid     = errors.New("reusable answer is not qualified")
)

func validateApplicationAnswerValue(question preparedQuestion, value string) string {
	if len(value) > 12000 || !utf8.ValidString(value) || strings.ContainsRune(value, 0) {
		return "Answer is too long or invalid"
	}
	if question.Field.Kind == "select" || question.Field.Kind == "radio" {
		valid := value == ""
		for _, option := range question.Field.Options {
			if option == value {
				valid = true
			}
		}
		if !valid {
			return "Choose an observed option"
		}
	}
	if question.Field.Kind == "checkbox" && value != "" && value != "true" && value != "false" {
		return "Choose Yes or No"
	}
	return ""
}

// Both ordinary live edits and explicitly accepted early drafts use this
// persistence path, so application-answer revision semantics stay identical.
func persistApplicationAnswer(tx *sql.Tx, job Job, question preparedQuestion, revision int64, value string, reuse bool, memoryRevision int64) error {
	result, err := tx.Exec(`INSERT INTO application_answers(job_id,destination,provider,question_key,label,answer,revision) VALUES(?,?,?,?,?,?,1)
 ON CONFLICT(job_id,destination,provider,question_key) DO UPDATE SET answer=excluded.answer,revision=application_answers.revision+1 WHERE application_answers.revision=?`, job.ID, job.URL, browser.PostingPlatform(job.URL), question.Key, question.Field.Label, value, revision)
	if err != nil {
		return err
	}
	n, err := result.RowsAffected()
	if err != nil || n != 1 {
		return errApplicationAnswerConflict
	}
	if reuse {
		if question.ReusableKey == "" || strings.TrimSpace(value) == "" {
			return errReusableAnswerInvalid
		}
		result, err = tx.Exec(`INSERT INTO reusable_answers(question_key,employer_scope,label,answer,revision) VALUES(?,?,?,?,1)
 ON CONFLICT(question_key) DO UPDATE SET answer=excluded.answer,revision=reusable_answers.revision+1 WHERE reusable_answers.revision=?`, question.ReusableKey, answerEmployerScope(job.URL), question.Field.Label, value, memoryRevision)
		if err != nil {
			return err
		}
		n, err = result.RowsAffected()
		if err != nil || n != 1 {
			return errReusableAnswerConflict
		}
	}
	return nil
}
