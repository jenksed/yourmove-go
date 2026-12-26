package app

import (
	"net/url"
	"strings"

	"github.com/jenksed/yourmove-go/internal/platforms"
)

// A recognized marketplace is useful for applicant-led browsing and intake.
// This classification grants no employer-browser authority.
func marketplaceContext(raw string) (name string, recognized bool) {
	if platforms.IsIndeedSite(raw) {
		return "Indeed", platforms.IndeedPostingKey(raw) != ""
	}
	u, err := url.Parse(raw)
	if err == nil {
		host := strings.TrimSuffix(strings.ToLower(u.Hostname()), ".")
		if host == "linkedin.com" || strings.HasSuffix(host, ".linkedin.com") {
			_, err := platforms.LinkedInPostingIdentity(raw)
			return "LinkedIn", err == nil
		}
	}
	return "", false
}
