package app

import "strings"

// Prior application drafts are references for recognizable writing tasks. They
// stay outside the Answer Library, automatic preparation and transfer scope.
type applicationDraftReference struct {
	ID       int64  `json:"id"`
	Question string `json:"question"`
	Employer string `json:"employer"`
	JobTitle string `json:"jobTitle"`
	Body     string `json:"body"`
}

func applicationDraftTopic(label string) string {
	label = strings.ToLower(strings.TrimSpace(strings.TrimPrefix(strings.TrimSpace(label), "*")))
	for _, suffix := range []string{"(optional)", "(required)"} {
		label = strings.TrimSpace(strings.TrimSuffix(label, suffix))
	}
	switch label {
	case "cover letter", "summary":
		return label
	default:
		return ""
	}
}

func (a *App) addApplicationDraftReferences(job Job, questions []writingQuestionJSON) error {
	byTopic := make(map[string][]applicationDraftReference)
	for i := range questions {
		question := &questions[i]
		if question.TriageCategory != "answer" || !question.Editable ||
			(!question.IsManual && question.Kind != "textarea" && question.Kind != "text") {
			continue
		}
		topic := applicationDraftTopic(question.Label)
		if topic == "" {
			continue
		}
		references, loaded := byTopic[topic]
		if !loaded {
			var err error
			references, err = a.applicationDraftReferences(job.ID, topic)
			if err != nil {
				return err
			}
			byTopic[topic] = references
		}
		question.ApplicationDrafts = references
	}
	return nil
}

func (a *App) applicationDraftReferences(currentJobID int64, topic string) ([]applicationDraftReference, error) {
	rows, err := a.db.Query(`SELECT q.id, q.question, j.company, j.title, q.answer
		FROM manual_application_questions q JOIN jobs j ON j.id = q.job_id AND j.url = q.destination
		WHERE q.job_id <> ? AND trim(q.answer) <> ''
		AND trim(replace(replace(ltrim(lower(trim(q.question)), '* '), '(optional)', ''), '(required)', '')) = ?
		ORDER BY q.updated_at DESC, q.id DESC LIMIT 2`, currentJobID, topic)
	if err != nil {
		return nil, err
	}
	defer rows.Close()
	var result []applicationDraftReference
	for rows.Next() {
		var ref applicationDraftReference
		if err := rows.Scan(&ref.ID, &ref.Question, &ref.Employer, &ref.JobTitle, &ref.Body); err != nil {
			return nil, err
		}
		result = append(result, ref)
	}
	return result, rows.Err()
}
