package app

import (
	"bytes"
	"context"
	"strings"
	"testing"
)

func TestCareerAlignmentSeparatesSourcesAndThresholds(t *testing.T) {
	a, _ := testWorkspace(t)
	platform, err := a.importResume("Platform.docx", bytes.NewReader(careerDOCX(t,
		"Operated distributed systems and asynchronous execution for an event gateway.",
		"Built and maintained Python services.", "Provisioned cloud infrastructure on AWS.")))
	if err != nil {
		t.Fatal(err)
	}
	if _, err := a.importResume("Product Design.docx", bytes.NewReader(careerDOCX(t,
		"Led usability studies and prototyped a design system."))); err != nil {
		t.Fatal(err)
	}
	entry := addCareerEvidenceForSearch(t, a, careerEvidenceContent{
		Title: "Gateway rollout", Situation: "An overloaded gateway", Actions: "Shipped a Rust service into the gateway.",
		OutcomeState: "unknown",
	}, true)
	addCareerEvidenceForSearch(t, a, careerEvidenceContent{
		Title: "Unreviewed eligibility", Situation: "Draft", Actions: "Work authorization in Canada.",
		OutcomeState: "unknown",
	}, false)
	text := "This is a hybrid role in San Francisco.\nWhat you need:\n" +
		"5+ years working with distributed systems and asynchronous execution.\n" +
		"Experience shipping Python and Rust.\nHands-on experience with cloud infrastructure on AWS.\nMust be eligible to work in the USA.\nCompensation & Benefits\nRetirement contribution."
	got, err := a.compareCareerAlignment(context.Background(), text, "San Francisco", "hybrid")
	if err != nil || got.RecommendedID != platform.ID || len(got.Documents) != 2 || len(got.Rows) != 5 {
		t.Fatalf("unexpected comparison: %+v, %v", got, err)
	}
	doc := got.Documents[0]
	if doc.Documented != 2 || !doc.Rows[0].Criterion.Verify || doc.Rows[0].Document == nil {
		t.Fatalf("years threshold and related experience should be separate: %+v", doc.Rows[0])
	}
	pythonRust := doc.Rows[1]
	if pythonRust.Document == nil || !pythonRust.Document.Mention || pythonRust.Evidence == nil ||
		pythonRust.Evidence.ID != entry.ID || strings.Join(pythonRust.EvidenceAdds, " ") != "rust" {
		t.Fatalf("Python and Rust have separate source evidence: %+v", pythonRust)
	}
	for _, row := range doc.Rows[3:] {
		if row.Criterion.Kind != "eligibility" || row.Document != nil || row.Evidence != nil {
			t.Fatalf("eligibility was treated as résumé coverage: %+v", row)
		}
	}
	if got.Location != "San Francisco" || got.Documents[1].Documented != 0 {
		t.Fatalf("location or comparison ordering changed: %+v", got)
	}
}

func TestCareerAlignmentAbstainsOnNoRequirementsAndNegatedExperience(t *testing.T) {
	a, _ := testWorkspace(t)
	got, err := a.compareCareerAlignment(context.Background(), "Join our growing company.", "", "")
	if err != nil || len(got.Rows) != 0 || got.RecommendedID != 0 {
		t.Fatalf("unsupported posting: %+v, %v", got, err)
	}
	if ref := alignmentFind(alignmentCriterion{Text: "Experience with Kubernetes clusters."}, 1, "Resume",
		alignmentPassages("No experience operating Kubernetes clusters.")); ref != nil {
		t.Fatalf("negated experience became positive evidence: %+v", ref)
	}
}

func TestCareerAlignmentIgnoresGenericOverlap(t *testing.T) {
	criterion := alignmentCriterion{Text: "Systems thinking at scale. You've designed for interconnected surfaces where decisions ripple across teams."}
	passages := alignmentPassages("Designed distributed systems for asynchronous execution across a fleet of queue workers.")
	if got := alignmentFind(criterion, 1, "Platform", passages); got != nil {
		t.Fatalf("generic wording inflated relevance: %+v", got)
	}
}
