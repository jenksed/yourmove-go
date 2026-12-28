package platforms

import (
	"fmt"
	"net/url"
	"regexp"
	"strings"
)

// LinkedIn support here is manual-only discovery/retention evidence, not
// retrieval. Official basis consulted 2026-12-26:
//
//   - LinkedIn User Agreement (linkedin.com/legal/user-agreement), §8.2
//     "Dos and Don'ts": no software, scripts, robots, crawlers, or browser
//     plugins to scrape or copy the Services; no overriding security or
//     bypassing access controls; no bots or unauthorized automated methods,
//     unless explicitly permitted by LinkedIn in a separate writing.
//   - LinkedIn API Terms of Use (developer.linkedin.com/legal), §§1.2, 2.1,
//     3.1(24): API access requires signing in and registering an application;
//     vetted/partner job integrations require a separate agreement; and
//     accessing or storing LinkedIn content obtained by scraping outside
//     the APIs is prohibited.
//
// YourMove holds no such permission or partnership, so it never fetches
// LinkedIn automatically: there is no network path to LinkedIn in this file.
// The applicant opens the posting in their own browser and pastes its details
// into the existing manual detail-saving flow. Identity and branding below
// mint no retrieval, browser-capture, or Fill authority.

var linkedInSlug = regexp.MustCompile(`^[a-z0-9]+(?:-[a-z0-9]+)*$`)

func linkedInHost(host string) bool {
	switch strings.ToLower(host) {
	case "linkedin.com", "www.linkedin.com":
		return true
	default:
		return false
	}
}

// LinkedInPostingIdentity returns the strict identity of a direct LinkedIn
// posting URL: https, exact linkedin.com/www.linkedin.com host, no userinfo
// or port, path /jobs/view/{numericID} (optionally one trailing slash) or the
// slug form /jobs/view/{slug-}{numericID} whose final hyphen segment is the
// numeric ID. Query and fragment tracking data never affect identity.
func LinkedInPostingIdentity(raw string) (PostingIdentity, error) {
	u, err := url.Parse(raw)
	if err != nil || u.Scheme != "https" || !linkedInHost(u.Hostname()) ||
		u.User != nil || u.Port() != "" || u.Opaque != "" {
		return PostingIdentity{}, fmt.Errorf("%w: use a direct LinkedIn posting URL", ErrUnsupported)
	}
	escaped := u.EscapedPath()
	if strings.ContainsAny(escaped, "%\\") {
		return PostingIdentity{}, fmt.Errorf("unsupported LinkedIn posting path")
	}
	parts := strings.Split(strings.TrimPrefix(strings.TrimSuffix(escaped, "/"), "/"), "/")
	if len(parts) != 3 || parts[0] != "jobs" || parts[1] != "view" {
		return PostingIdentity{}, fmt.Errorf("unsupported LinkedIn posting path")
	}
	segment := parts[2]
	postingID := segment
	if i := strings.LastIndex(segment, "-"); i >= 0 {
		if !linkedInSlug.MatchString(segment[:i]) {
			return PostingIdentity{}, fmt.Errorf("unsupported LinkedIn posting path")
		}
		postingID = segment[i+1:]
	}
	if !decimalPostingID.MatchString(postingID) {
		return PostingIdentity{}, fmt.Errorf("unsupported LinkedIn posting path")
	}
	return PostingIdentity{Provider: "linkedin", PostingID: postingID}, nil
}

// LinkedInCanonicalPostingURL strips slug and all tracking/query/fragment
// data, returning https://www.linkedin.com/jobs/view/{numericID} for a strict
// direct posting URL. Intake (internal/app) may use it later to canonicalize
// saved LinkedIn links; this package does not fetch that URL.
func LinkedInCanonicalPostingURL(raw string) (string, error) {
	identity, err := LinkedInPostingIdentity(raw)
	if err != nil {
		return "", err
	}
	return "https://www.linkedin.com/jobs/view/" + identity.PostingID, nil
}

// fetchLinkedInManualOnly is the only LinkedIn fetch outcome: manual-only,
// wrapping ErrUnsupported so existing intake saves the posting and routes the
// applicant to paste details themselves. It is never ErrClosed — a source
// YourMove does not fetch proves nothing about whether a posting is open.
func fetchLinkedInManualOnly() (Metadata, error) {
	return Metadata{}, fmt.Errorf("%w: LinkedIn postings are manual-only in YourMove; open the posting in your browser and paste its details into Edit details; YourMove does not fetch LinkedIn automatically", ErrUnsupported)
}
