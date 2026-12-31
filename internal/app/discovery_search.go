package app

import (
	"fmt"
	"slices"
	"strings"
	"time"
	"unicode"

	"github.com/jenksed/yourmove-go/internal/platforms"
)

type discoverySearch struct {
	ID                int64    `json:"id"`
	Name              string   `json:"name"`
	Include           string   `json:"include"`
	Exclude           string   `json:"exclude"`
	Location          string   `json:"location"`
	Remote            string   `json:"remote"`
	Freshness         string   `json:"freshness"`
	Days              int      `json:"days"`
	MinAnnualUSD      int      `json:"minAnnualUSD"`
	IncludeUnknownPay bool     `json:"includeUnknownPay"`
	Providers         []string `json:"providers"`
	Enabled           bool     `json:"enabled"`
	NewToday          int      `json:"newToday"`
}

type discoveryProvider struct {
	ID          string `json:"id"`
	Label       string `json:"label"`
	Mode        string `json:"mode"`
	Detail      string `json:"detail"`
	LastSuccess string `json:"lastSuccess,omitempty"`
	LastAttempt string `json:"lastAttempt,omitempty"`
	Error       string `json:"error,omitempty"`
}

var discoveryProviders = []discoveryProvider{
	{ID: "greenhouse", Label: "Greenhouse", Mode: "board", Detail: "Public listings from watched employer boards"},
	{ID: "ashby", Label: "Ashby", Mode: "board", Detail: "Public listings from watched employer boards"},
	{ID: "lever", Label: "Lever", Mode: "board", Detail: "Public listings from watched global and EU employer boards"},
	{ID: "personio", Label: "Personio", Mode: "board", Detail: "Public XML from watched employer boards"},
	{ID: "jobicy", Label: "Jobicy", Mode: "feed", Detail: "Up to 500 recent remote listings per check. Apply from the Jobicy listing."},
	{ID: "indeed", Label: "Indeed", Mode: "link", Detail: "Open a search on Indeed"},
	{ID: "linkedin", Label: "LinkedIn", Mode: "link", Detail: "Open a search on LinkedIn"},
	{ID: "recruitee", Label: "Recruitee", Mode: "unavailable", Detail: "Discovery access requires employer credentials after the announced API change"},
	{ID: "teamtailor", Label: "Teamtailor", Mode: "board", Detail: "Public RSS from watched employers that enable the feed"},
	{ID: "smartrecruiters", Label: "SmartRecruiters", Mode: "board", Detail: "Public listing titles and locations. Full details are checked when you import."},
	{ID: "workable", Label: "Workable", Mode: "unavailable", Detail: "Individual posting retrieval is available"},
	{ID: "jobvite", Label: "Jobvite", Mode: "unavailable", Detail: "Board feed requires employer credentials"},
	{ID: "workday", Label: "Workday", Mode: "unavailable", Detail: "Individual posting retrieval is available"},
	{ID: "icims", Label: "iCIMS", Mode: "unavailable", Detail: "Individual posting retrieval is available"},
	{ID: "paylocity", Label: "Paylocity", Mode: "unavailable", Detail: "Individual posting retrieval is available"},
}

func (s *discoverySearch) validate() error {
	for _, field := range []*string{&s.Name, &s.Include, &s.Exclude, &s.Location} {
		*field = strings.TrimSpace(*field)
	}
	if s.ID < 0 || s.Name == "" || len(s.Name) > 120 || len(s.Include) > 600 || len(s.Exclude) > 600 ||
		len(s.Location) > 160 || strings.ContainsRune(s.Name+s.Include+s.Exclude+s.Location, 0) {
		return fmt.Errorf("Enter a search name and shorten any long filters")
	}
	if s.Remote == "" {
		s.Remote = "any"
	}
	if s.Freshness == "" {
		s.Freshness = "any"
	}
	if !slices.Contains([]string{"any", "remote", "hybrid", "onsite"}, s.Remote) {
		return fmt.Errorf("Choose a work arrangement")
	}
	if !slices.Contains([]string{"any", "published", "observed"}, s.Freshness) ||
		(s.Freshness != "any" && (s.Days < 1 || s.Days > 365)) {
		return fmt.Errorf("Choose a freshness window from 1 to 365 days")
	}
	if s.Freshness == "any" {
		s.Days = 0
	}
	if s.MinAnnualUSD < 0 || s.MinAnnualUSD > 2_000_000 {
		return fmt.Errorf("Enter an annual USD amount from 0 to 2,000,000")
	}
	slices.Sort(s.Providers)
	s.Providers = slices.Compact(s.Providers)
	for _, id := range s.Providers {
		if !slices.ContainsFunc(discoveryProviders, func(p discoveryProvider) bool { return p.ID == id && p.Mode != "unavailable" }) {
			return fmt.Errorf("Select an available discovery provider")
		}
	}
	s.NewToday = 0
	return nil
}

func (s discoverySearch) accepts(provider string) bool {
	return len(s.Providers) == 0 || slices.Contains(s.Providers, provider)
}

func discoveryTerms(value string) []string {
	return strings.FieldsFunc(value, func(r rune) bool { return r == ',' || r == '\n' })
}

func discoveryWords(value string) string {
	words := strings.FieldsFunc(strings.ToLower(value), func(r rune) bool {
		return !unicode.IsLetter(r) && !unicode.IsDigit(r) && r != '+' && r != '#'
	})
	return " " + strings.Join(words, " ") + " "
}

// Included role terms default to title-only. Searching a full description is
// opt-in with keyword:, since descriptions commonly mention adjacent roles.
func discoveryTerm(raw string, include bool) (string, string) {
	term := strings.TrimSpace(raw)
	for _, prefix := range []string{"title:", "keyword:"} {
		if strings.HasPrefix(strings.ToLower(term), prefix) {
			return strings.TrimSpace(term[len(prefix):]), prefix
		}
	}
	// Role matching defaults to the posting title. Description matching is
	// available only when a search explicitly prefixes a term with keyword:.
	return term, "title:"
}

func (s discoverySearch) matches(posting platforms.DiscoveredPosting, first, now time.Time) []string {
	if s.Remote != "any" && s.Remote != "" && posting.Workplace != s.Remote {
		return nil
	}
	var reasons []string
	if s.Location != "" {
		locationText := discoveryWords(posting.Location)
		if !strings.Contains(locationText, discoveryWords(s.Location)) {
			return nil
		}
		reasons = append(reasons, "Location: "+s.Location)
	}
	title, description := discoveryWords(posting.Metadata.Title), discoveryWords(posting.Metadata.Description)
	for _, raw := range discoveryTerms(s.Exclude) {
		term, scope := discoveryTerm(raw, false)
		phrase := discoveryWords(term)
		if phrase != "  " && (strings.Contains(title, phrase) || scope == "keyword:" && strings.Contains(description, phrase)) {
			return nil
		}
	}
	if s.Include != "" {
		matched := false
		for _, raw := range discoveryTerms(s.Include) {
			term, scope := discoveryTerm(raw, true)
			phrase := discoveryWords(term)
			if phrase == "  " {
				continue
			}
			switch {
			case strings.Contains(title, phrase):
				reasons = append(reasons, "Title: "+strings.TrimSpace(term))
			case scope == "keyword:" && strings.Contains(description, phrase):
				reasons = append(reasons, "Description: "+strings.TrimSpace(term))
			default:
				continue
			}
			matched = true
		}
		if !matched {
			return nil
		}
	}
	if s.Remote != "" && s.Remote != "any" {
		reasons = append(reasons, "Work arrangement: "+posting.Workplace)
	}
	cutoff := now.Add(-time.Duration(s.Days) * 24 * time.Hour)
	switch s.Freshness {
	case "published":
		if posting.PublishedAt.IsZero() || posting.PublishedAt.Before(cutoff) || posting.PublishedAt.After(now) {
			return nil
		}
		reasons = append(reasons, "Within publication window")
	case "observed":
		if first.Before(cutoff) {
			return nil
		}
		reasons = append(reasons, "Within first-observed window")
	}
	if s.MinAnnualUSD > 0 {
		switch {
		case posting.AnnualUSDMax >= float64(s.MinAnnualUSD):
			reasons = append(reasons, "Employer annual USD range reaches your preference")
		case posting.AnnualUSDMax == 0 && s.IncludeUnknownPay:
			reasons = append(reasons, "Comparable annual USD pay unavailable")
		default:
			return nil
		}
	}
	if len(reasons) == 0 {
		return []string{"Matches your provider selection"}
	}
	return reasons
}
