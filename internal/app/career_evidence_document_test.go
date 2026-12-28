package app

import (
	"bytes"
	"net/http"
	"net/http/httptest"
	"net/url"
	"strconv"
	"strings"
	"testing"

	"github.com/jenksed/yourmove-go/internal/application/schema"
)

func TestDocumentCareerEvidenceRequiresReviewOfVerifiedSource(t *testing.T) {
	a, _ := testWorkspace(t)
	mux := newMux(a)
	const excerpt = "• Diagnosed WordPress hosting failures by inspecting server logs and plugin behavior."
	resume, err := a.importResume("Synthetic support.docx", bytes.NewReader(careerDOCX(t, "Work history", excerpt)))
	if err != nil {
		t.Fatal(err)
	}
	const route = "/career-evidence/from-document"
	documentID := strconv.FormatInt(resume.ID, 10)
	preview := httptest.NewRecorder()
	mux.ServeHTTP(preview, httptest.NewRequest(http.MethodGet, "http://localhost"+route+"?document="+documentID, nil))
	if preview.Code != http.StatusOK || !strings.Contains(preview.Body.String(), excerpt) {
		t.Fatalf("expected the verified source in preview, got %d: %s", preview.Code, preview.Body.String())
	}
	values := url.Values{"document": {documentID}, "hash": {resume.SHA256}, "excerpt": {"forged"}}
	if forged := postCareerEvidence(mux, route, values); forged.Header().Get("Location") != route+"?document="+documentID+"&changed=1" {
		t.Fatalf("expected refusal of forged excerpt: %d %s", forged.Code, forged.Header().Get("Location"))
	}
	if entries, err := a.careerEvidenceEntries(); err != nil || len(entries) != 0 {
		t.Fatalf("forged proposal created a record: %v, %v", entries, err)
	}
	values.Set("excerpt", careerDiscoveryHash(excerpt))
	const entryPath = "/career-evidence/1"
	for i := 0; i < 2; i++ {
		created := postCareerEvidence(mux, route, values)
		if created.Code != http.StatusSeeOther || created.Header().Get("Location") != entryPath {
			t.Fatalf("create or retry: %d %s", created.Code, created.Header().Get("Location"))
		}
	}
	desktop := postApp(newDesktopMux(a), route, values, "wails://localhost", "1")
	if desktop.Code != http.StatusOK || !strings.Contains(desktop.Body.String(), `window.location.replace("/career-evidence/1")`) {
		t.Fatalf("expected Wails proposal navigation: %d %s", desktop.Code, desktop.Body.String())
	}
	evidence, err := careerEvidenceByID(a.db, 1)
	if err != nil || evidence.Status != "draft" || evidence.SourceDocumentID != resume.ID ||
		evidence.SourceDocumentName != resume.Name || evidence.SourceDocumentSHA256 != resume.SHA256 ||
		evidence.SourceWriting != excerpt || evidence.Situation != "" || evidence.OutcomeState != "not_recorded" {
		t.Fatalf("unexpected document proposal: %+v, %v", evidence, err)
	}
	questions := []preparedQuestion{{
		Key: "wordpress", Editable: true,
		Field: schema.Field{ID: "story", Kind: "textarea", Label: "Tell us about your WordPress hosting experience."},
	}}
	if matches, err := a.careerEvidenceSuggestionsForQuestions(questions); err != nil || len(matches["wordpress"]) != 0 {
		t.Fatalf("unreviewed evidence surfaced: %+v, %v", matches, err)
	}
	content := evidence.content()
	content.Title = "WordPress hosting support"
	content.Situation = "I provided support to customers whose WordPress sites were unavailable."
	approval := careerEvidenceForm(evidence.Revision, content)
	if refused := postCareerEvidence(mux, entryPath+"/review", approval); refused.Code != http.StatusBadRequest ||
		!strings.Contains(refused.Body.String(), content.Situation) {
		t.Fatalf("missing confirmation must refuse approval and keep the edit: %d", refused.Code)
	}
	approval.Set("confirm_review", "yes")
	if reviewed := postCareerEvidence(mux, entryPath+"/review", approval); reviewed.Code != http.StatusSeeOther {
		t.Fatalf("approve document proposal: %d %s", reviewed.Code, reviewed.Body.String())
	}
	matches, err := a.careerEvidenceSuggestionsForQuestions(questions)
	if err != nil || len(matches["wordpress"]) != 1 || matches["wordpress"][0].Evidence.SourceDocumentName != resume.Name {
		t.Fatalf("approved source missing in preparation: %+v, %v", matches, err)
	}
	if err := a.deleteResume(resume.ID); err != nil {
		t.Fatal(err)
	}
	kept, err := careerEvidenceByID(a.db, 1)
	if err != nil || kept.SourceWriting != excerpt || kept.SourceDocumentSHA256 != resume.SHA256 {
		t.Fatalf("original excerpt changed after document removal: %+v, %v", kept, err)
	}
}
