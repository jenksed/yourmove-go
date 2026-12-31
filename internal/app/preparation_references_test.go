package app

import (
	"bytes"
	"context"
	"errors"
	"testing"

	"github.com/jenksed/yourmove-go/internal/platforms"
)

func TestNavigatorRequiresMoreThanSkillsListForStrongSignal(t *testing.T) {
	requirement := alignmentCriterion{Text: "Experience deploying distributed systems with Terraform."}
	ref := alignmentFind(requirement, 1, "Résumé", alignmentPassages("Skills: Terraform, distributed systems, AWS"))
	if ref == nil || !ref.Mention {
		t.Fatalf("skills list should remain a mention: %+v", ref)
	}
	posting := platforms.DiscoveredPosting{Location: "Remote within Spain", Metadata: platforms.Metadata{
		Description: "Available Location: Singapore / Sydney\nRequirements\nExperience deploying distributed systems with Terraform.",
	}}
	result := navigatorComparison(2, posting, []navigatorDocument{{
		resume:   Resume{ID: 1, Name: "Platform résumé"},
		passages: alignmentPassages("Designed distributed systems and deployed infrastructure using Terraform."),
	}}, nil)
	if result.Related != 1 || result.Eligibility != "Available Location: Singapore / Sydney" {
		t.Fatalf("experience and eligibility were conflated: %+v", result)
	}
}

func TestPreparationAdoptsCurrentReferencesAndPreservesPriorChoice(t *testing.T) {
	a, _ := testWorkspace(t)
	ctx := context.Background()
	first, err := a.importResume("Platform.docx", bytes.NewReader(careerDOCX(t, "Operated distributed systems.")))
	if err != nil {
		t.Fatal(err)
	}
	second, err := a.importResume("Support.docx", bytes.NewReader(careerDOCX(t, "Managed technical escalations.")))
	if err != nil {
		t.Fatal(err)
	}
	jobID, _, err := a.storeJobIfNew(Job{URL: "https://job-boards.greenhouse.io/fixture/jobs/10", Host: "job-boards.greenhouse.io", Title: "Support Engineer"})
	if err != nil {
		t.Fatal(err)
	}

	var noSelection int64
	if err := a.assignResumeIfCurrent(jobID, first.ID, &noSelection); err != nil {
		t.Fatal(err)
	}
	if err := a.assignResumeIfCurrent(jobID, second.ID, &noSelection); err == nil {
		t.Fatal("stale adoption overwrote a selected document")
	}
	job, err := a.jobByID(jobID)
	if err != nil || job.SelectedResumeID != first.ID {
		t.Fatalf("selected résumé changed: %+v %v", job, err)
	}

	known := addCareerEvidenceForSearch(t, a, careerEvidenceContent{
		Title: "Escalation example", Situation: "A customer issue", Actions: "Managed technical escalations.", OutcomeState: "unknown",
	}, true)
	if err := a.keepPreparationEvidence(ctx, jobID, known.ID, known.Revision, false); err != nil {
		t.Fatal(err)
	}
	if err := a.reopenCareerEvidence(known.ID, known.Revision); err != nil {
		t.Fatal(err)
	}
	reopened, err := a.preparationReferences(ctx, jobID)
	if err != nil || len(reopened) != 1 || reopened[0].Current || reopened[0].Actions != "" {
		t.Fatalf("reopened evidence remained reusable: %+v %v", reopened, err)
	}
	if err := a.keepPreparationEvidence(ctx, jobID, known.ID, known.Revision, false); !errors.Is(err, errPreparationReferenceChanged) {
		t.Fatalf("stale keep: %v", err)
	}
	if err := a.keepPreparationEvidence(ctx, jobID, known.ID, known.Revision, true); err != nil {
		t.Fatal(err)
	}
}
