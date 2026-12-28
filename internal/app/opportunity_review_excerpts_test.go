package app

import "testing"

func TestOpportunityReviewKeepsEmployerQualificationSection(t *testing.T) {
	_, got := opportunityPostingExcerpts("East Coast preferred.\nQUALIFICATIONS & SKILLS\nExperience running a CMS.\nProven ability to lead launches.\nCRIMINAL HISTORY CONSIDERATION\nEnsuring compliance with regulatory requirements")
	if len(got) != 2 || got[0].Text != "Experience running a CMS." || got[1].Text != "Proven ability to lead launches." {
		t.Fatalf("requirements = %+v", got)
	}
}
