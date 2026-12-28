package platforms

import (
	"fmt"
	"net/url"
	"regexp"
	"strings"
)

var indeedJobKey = regexp.MustCompile(`^[A-Za-z0-9]{1,16}$`)

func indeedHost(host string) bool {
	switch strings.ToLower(host) {
	case "indeed.com", "www.indeed.com", "uk.indeed.com", "ca.indeed.com",
		"au.indeed.com", "de.indeed.com", "fr.indeed.com", "ie.indeed.com",
		"in.indeed.com", "jp.indeed.com", "nl.indeed.com":
		return true
	default:
		return false
	}
}

// IsIndeedSite recognizes Indeed and its regional subdomains for UI routing.
func IsIndeedSite(raw string) bool {
	u, err := url.Parse(raw)
	if err != nil || (u.Scheme != "https" && u.Scheme != "http") {
		return false
	}
	host := strings.TrimSuffix(strings.ToLower(u.Hostname()), ".")
	return host == "indeed.com" || strings.HasSuffix(host, ".indeed.com")
}

// IndeedPostingKey returns Indeed's stable job key for a supported direct
// posting URL, or an empty string for search, redirector, and malformed URLs.
func IndeedPostingKey(raw string) string {
	identity, err := IndeedPostingIdentity(raw)
	if err != nil {
		return ""
	}
	return strings.TrimPrefix(identity, "indeed:")
}

// IndeedPostingIdentity returns a stable identity for a supported public
// posting URL. Search pages and redirector links are intentionally excluded:
// only a direct viewjob URL carrying exactly one job key is identifiable.
// The region and tracking parameters do not change Indeed's posting key.
func IndeedPostingIdentity(raw string) (string, error) {
	u, err := url.Parse(raw)
	if err != nil || u.Scheme != "https" || u.Opaque != "" || !indeedHost(u.Hostname()) ||
		u.User != nil || u.Port() != "" || u.EscapedPath() != "/viewjob" {
		return "", fmt.Errorf("%w: use a direct Indeed viewjob URL", ErrUnsupported)
	}
	query, err := url.ParseQuery(u.RawQuery)
	keys := query["jk"]
	if err != nil || len(keys) != 1 || !indeedJobKey.MatchString(keys[0]) {
		return "", fmt.Errorf("Indeed posting URL needs one valid job key (jk)")
	}
	return "indeed:" + keys[0], nil
}
