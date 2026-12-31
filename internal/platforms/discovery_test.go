package platforms

import (
	"context"
	"io"
	"net/http"
	"strings"
	"testing"
)

func TestGreenhouseBoardSeparatesUpdateFromPublication(t *testing.T) {
	board, err := ParseEmployerBoard("https://boards.greenhouse.io/fixture/jobs/42?utm_source=test")
	if err != nil || board.URL() != "https://job-boards.greenhouse.io/fixture" {
		t.Fatalf("board = %+v, %v", board, err)
	}
	client := &http.Client{Transport: workableRoundTripper(func(r *http.Request) (*http.Response, error) {
		if r.URL.String() != "https://boards-api.greenhouse.io/v1/boards/fixture/jobs?content=true" {
			t.Fatalf("unexpected discovery destination %s", r.URL)
		}
		body := `{"jobs":[{"id":42,"title":"Web operations","updated_at":"2026-12-29T10:00:00Z","location":{"name":"Remote, US"},"content":"<p>Run the website</p>"}],"meta":{"total":2}}`
		return &http.Response{StatusCode: http.StatusOK, Body: io.NopCloser(strings.NewReader(body))}, nil
	})}
	result, err := fetchEmployerBoard(context.Background(), client, board)
	if err == nil || result.Requests != 1 || len(result.Postings) != 1 {
		t.Fatalf("expected one usable observation and an incomplete board: %+v %v", result, err)
	}
	posting := result.Postings[0]
	if !posting.PublishedAt.IsZero() || posting.UpdatedAt.IsZero() || posting.Workplace != "remote" ||
		posting.Metadata.Source.Validate(posting.URL, posting.Metadata.Description) != nil {
		t.Fatalf("posting facts or evidence = %+v", posting)
	}
}

func TestDiscoveryRejectsUnsafeBoardAndKeepsLeverRegionsDistinct(t *testing.T) {
	for _, raw := range []string{
		"http://jobs.ashbyhq.com/fixture", "https://jobs.lever.co.evil.test/fixture",
		"https://user@job-boards.greenhouse.io/fixture", "https://jobs.lever.co:443/fixture",
		"https://jobs.ashbyhq.com/fixture/bad", "https://example.com/fixture",
	} {
		if _, err := ParseEmployerBoard(raw); err == nil {
			t.Errorf("accepted unsafe board URL %q", raw)
		}
	}
	global, _ := ParseEmployerBoard("https://jobs.lever.co/fixture")
	eu, _ := ParseEmployerBoard("https://jobs.eu.lever.co/fixture")
	if global.Key() == eu.Key() {
		t.Fatalf("Lever regions collapsed: %+v %+v", global, eu)
	}
}

func TestTeamtailorReadsPublishedTimeWithRSSOffset(t *testing.T) {
	board, err := ParseEmployerBoard("https://fixture.teamtailor.com/jobs.rss")
	if err != nil {
		t.Fatal(err)
	}
	client := &http.Client{Transport: workableRoundTripper(func(r *http.Request) (*http.Response, error) {
		body := `<rss><channel><title>Fixture</title><item><title>Web operations</title><description>Public job description</description><link>https://fixture.teamtailor.com/jobs/42-web-operations</link><pubDate>Wed, 30 Dec 2026 17:25:05 +0100</pubDate></item></channel></rss>`
		return &http.Response{StatusCode: http.StatusOK, Body: io.NopCloser(strings.NewReader(body))}, nil
	})}
	result, err := fetchEmployerBoard(context.Background(), client, board)
	if err != nil || len(result.Postings) != 1 {
		t.Fatalf("RSS board = %+v, %v", result, err)
	}
	if got := result.Postings[0].PublishedAt.String(); got != "2026-12-30 16:25:05 +0000 UTC" {
		t.Fatalf("publication = %s", got)
	}
}

func TestJobicyPayUsesReportedPeriod(t *testing.T) {
	client := &http.Client{Transport: workableRoundTripper(func(r *http.Request) (*http.Response, error) {
		body := `{"jobs":[
			{"id":1,"url":"https://jobicy.com/jobs/1-engineer","jobTitle":"Software Engineer","salaryMin":120000,"salaryMax":160000,"salaryCurrency":"USD","salaryPeriod":"yearly"},
			{"id":2,"url":"https://jobicy.com/jobs/2-engineer","jobTitle":"Software Engineer","salaryMin":50,"salaryMax":80,"salaryCurrency":"USD","salaryPeriod":"hourly"},
			{"id":3,"url":"https://jobicy.com/jobs/3-engineer","jobTitle":"Software Engineer","annualSalaryMin":90000,"annualSalaryMax":110000,"salaryCurrency":"USD"}
		]}`
		return &http.Response{StatusCode: http.StatusOK, Body: io.NopCloser(strings.NewReader(body))}, nil
	})}
	result, err := fetchJobicyFeed(context.Background(), client)
	if err != nil || len(result.Postings) != 3 {
		t.Fatalf("unexpected feed: %+v, %v", result, err)
	}
	for i, want := range []struct {
		text string
		max  float64
	}{
		{"USD 120000–160000 / year", 160000},
		{"USD 50–80 / hourly", 0},
		{"USD 90000–110000 / year", 110000},
	} {
		if p := result.Postings[i]; p.Metadata.SalaryText != want.text || p.AnnualUSDMax != want.max {
			t.Errorf("row %d: got %q and %v, want %q and %v", i, p.Metadata.SalaryText, p.AnnualUSDMax, want.text, want.max)
		}
	}
}
