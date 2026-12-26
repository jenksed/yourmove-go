package platforms

import (
	"context"
	"errors"
	"testing"
)

func TestIndeedPostingIdentity(t *testing.T) {
	for _, raw := range []string{
		"https://www.indeed.com/viewjob?jk=1234abcd&from=email",
		"https://indeed.com/viewjob?from=search&jk=1234abcd",
		"https://uk.indeed.com/viewjob?jk=1234abcd&from=shareddesktop",
	} {
		got, err := IndeedPostingIdentity(raw)
		if err != nil || got != "indeed:1234abcd" {
			t.Errorf("IndeedPostingIdentity(%q) = %q, %v", raw, got, err)
		}
	}
	if !IsIndeedSite("https://secure.indeed.com/account") || IsIndeedSite("https://indeed.com.evil.test/") {
		t.Fatal("Indeed site routing accepted/rejected the wrong host")
	}
	if got := IndeedPostingKey("https://www.indeed.com/viewjob?jk=1234abcd&from=search"); got != "1234abcd" {
		t.Fatalf("IndeedPostingKey = %q", got)
	}
	if got := IndeedPostingKey("https://www.indeed.com/jobs?q=engineer&jk=1234abcd"); got != "" {
		t.Fatalf("search URL got posting key %q", got)
	}

	for _, raw := range []string{
		"https://www.indeed.com/jobs?q=engineer&jk=1234abcd", // a search is not a posting
		"https://www.indeed.com/pagead/clk?jk=1234abcd",      // redirector is not a posting
		"https://indeed.com.example/viewjob?jk=1234abcd",
		"https://indeed.com/viewjob?jk=1234abcd&jk=efgh5678",
		"https://indeed.com/viewjob?jk=bad%20key",
	} {
		if _, err := IndeedPostingIdentity(raw); err == nil {
			t.Errorf("accepted non-identity URL %q", raw)
		}
	}
}

func TestIndeedMetadataFetchRemainsManualOnly(t *testing.T) {
	_, err := FetchJob(context.Background(), "https://www.indeed.com/viewjob?jk=1234abcd")
	if !errors.Is(err, ErrUnsupported) {
		t.Fatalf("FetchJob error = %v; want ErrUnsupported", err)
	}
}
