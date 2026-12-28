package platforms

import (
	"context"
	"errors"
	"strings"
	"testing"
)

// LinkedIn is manual-only: identity/branding are offline URL checks and
// FetchJob returns before any client use. No test here contacts a network.
func TestLinkedInDirectPostingIdentity(t *testing.T) {
	for _, test := range []struct {
		name string
		url  string
	}{
		{"numeric", "https://www.linkedin.com/jobs/view/1234567890"},
		{"bare host trailing slash", "https://linkedin.com/jobs/view/1234567890/"},
		{"tracking and fragment", "https://www.linkedin.com/jobs/view/1234567890?trk=public_jobs_jserp-result&refId=abc&trackingId=xyz#details"},
		{"slug form", "https://www.linkedin.com/jobs/view/software-engineer-at-example-corp-1234567890"},
		{"slug form tracking trailing slash", "https://www.linkedin.com/jobs/view/software-engineer-at-example-corp-1234567890/?trk=abc&refId=def"},
	} {
		t.Run(test.name, func(t *testing.T) {
			if got := PostingProvider(test.url); got != "linkedin" {
				t.Fatalf("PostingProvider = %q, want linkedin", got)
			}
			if got := PostingProviderLabel(PostingProvider(test.url)); got != "LinkedIn" {
				t.Fatalf("label = %q, want LinkedIn", got)
			}
			identity, err := LinkedInPostingIdentity(test.url)
			if err != nil {
				t.Fatalf("identity error: %v", err)
			}
			if want := (PostingIdentity{Provider: "linkedin", PostingID: "1234567890"}); identity != want {
				t.Fatalf("identity = %+v, want %+v", identity, want)
			}
			canonical, err := LinkedInCanonicalPostingURL(test.url)
			if err != nil {
				t.Fatalf("canonical error: %v", err)
			}
			if want := "https://www.linkedin.com/jobs/view/1234567890"; canonical != want {
				t.Fatalf("canonical = %q, want %q", canonical, want)
			}
		})
	}
}

func TestLinkedInNonPostingAndSpoofRejection(t *testing.T) {
	for _, test := range []struct {
		name         string
		url          string
		wantProvider string
	}{
		// Exact LinkedIn hosts brand, but strict identity fails.
		{"search", "https://www.linkedin.com/jobs/search/?keywords=engineer&location=Remote", "linkedin"},
		{"jobs list", "https://linkedin.com/jobs/", "linkedin"},
		{"profile", "https://www.linkedin.com/in/some-person/", "linkedin"},
		{"company", "https://www.linkedin.com/company/example-corp/", "linkedin"},
		{"view without id", "https://www.linkedin.com/jobs/view", "linkedin"},
		{"view slash without id", "https://www.linkedin.com/jobs/view/", "linkedin"},
		{"view non-numeric slug tail", "https://www.linkedin.com/jobs/view/software-engineer", "linkedin"},
		{"extra path segment", "https://www.linkedin.com/jobs/view/1234567890/extra", "linkedin"},
		// Spoofs never brand and never identify.
		{"suffix spoof www", "https://www.linkedin.com.evil.example/jobs/view/1234567890", ""},
		{"suffix spoof bare", "https://linkedin.com.evil.example/jobs/view/1234567890", ""},
		{"prefix lookalike", "https://evil-linkedin.com/jobs/view/1234567890", ""},
		{"extra subdomain label", "https://sub.www.linkedin.com/jobs/view/1234567890", ""},
		{"http scheme", "http://www.linkedin.com/jobs/view/1234567890", ""},
		{"userinfo", "https://user@www.linkedin.com/jobs/view/1234567890", ""},
		{"userinfo password", "https://user:pass@www.linkedin.com/jobs/view/1234567890", ""},
		{"userinfo host trick", "https://www.linkedin.com@evil.example/jobs/view/1234567890", ""},
		{"explicit port 443", "https://www.linkedin.com:443/jobs/view/1234567890", ""},
		{"explicit port", "https://linkedin.com:8443/jobs/view/1234567890", ""},
	} {
		t.Run(test.name, func(t *testing.T) {
			if got := PostingProvider(test.url); got != test.wantProvider {
				t.Fatalf("PostingProvider = %q, want %q", got, test.wantProvider)
			}
			if _, err := LinkedInPostingIdentity(test.url); err == nil {
				t.Fatalf("identity accepted %q", test.url)
			}
			if _, err := LinkedInCanonicalPostingURL(test.url); err == nil {
				t.Fatalf("canonical accepted %q", test.url)
			}
		})
	}
}

func TestLinkedInFetchJobIsManualOnly(t *testing.T) {
	for _, raw := range []string{
		"https://www.linkedin.com/jobs/view/1234567890?trk=abc",
		"https://www.linkedin.com/jobs/view/software-engineer-at-example-corp-1234567890/",
		"https://www.linkedin.com/jobs/search/?keywords=engineer",
		"https://linkedin.com/jobs/",
		"https://www.linkedin.com/in/some-person/",
		"https://www.linkedin.com/company/example-corp/",
	} {
		_, err := FetchJob(context.Background(), raw)
		if !errors.Is(err, ErrUnsupported) {
			t.Fatalf("FetchJob(%q) err = %v, want ErrUnsupported", raw, err)
		}
		if errors.Is(err, ErrClosed) {
			t.Fatalf("FetchJob(%q) err = %v, must not be ErrClosed", raw, err)
		}
		if !strings.Contains(err.Error(), "manual-only") ||
			!strings.Contains(err.Error(), "does not fetch LinkedIn automatically") {
			t.Fatalf("FetchJob(%q) err = %v, want manual-only message", raw, err)
		}
	}
	// A spoof host is not LinkedIn and must not gain its manual message/brand,
	// but still fails closed as unsupported without any fetch.
	_, err := FetchJob(context.Background(), "https://www.linkedin.com.evil.example/jobs/view/1234567890")
	if !errors.Is(err, ErrUnsupported) || errors.Is(err, ErrClosed) {
		t.Fatalf("spoof FetchJob err = %v, want ErrUnsupported only", err)
	}
}
