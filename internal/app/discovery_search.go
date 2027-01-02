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
	materialized      bool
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

// discoveryTermSpec resolves a comma-separated search term. Role matching
// defaults to the posting title; keyword: opts into description matching.
// Surrounding double quotes request the literal phrase instead of the
// word-level rule (at least two of the term's words).
func discoveryTermSpec(raw string) (term, scope string, quoted bool) {
	term = strings.TrimSpace(raw)
	for _, prefix := range []string{"title:", "keyword:"} {
		if strings.HasPrefix(strings.ToLower(term), prefix) {
			scope = prefix
			term = strings.TrimSpace(term[len(prefix):])
			break
		}
	}
	if len(term) >= 2 && strings.HasPrefix(term, `"`) && strings.HasSuffix(term, `"`) {
		return strings.TrimSpace(term[1 : len(term)-1]), scope, true
	}
	return term, scope, false
}

func discoveryTerm(raw string, include bool) (string, string) {
	term, scope, _ := discoveryTermSpec(raw)
	return term, scope
}

// discoveryIncludeMatches applies the include rule to one resolved term.
// A single word stays a word-boundary substring; a multi-word term matches
// when at least two of its words appear in the text, so an applicant typing
// "technical support engineer" still reaches "Support Engineer" postings
// while unrelated roles sharing one word stay out. A quoted term requires
// the exact phrase.
func discoveryIncludeMatches(text, phrase string, quoted bool) bool {
	if quoted {
		return strings.Contains(text, phrase)
	}
	words := strings.Fields(strings.TrimSpace(phrase))
	if len(words) < 2 {
		return strings.Contains(text, phrase)
	}
	hits := 0
	for _, word := range words {
		if strings.Contains(text, " "+word+" ") {
			hits++
		}
	}
	return hits >= 2
}

type discoveryRejection string

const (
	discoveryExpired            discoveryRejection = "expired"
	discoveryWorkplaceUnknown   discoveryRejection = "workplace_unknown"
	discoveryWorkplaceMismatch  discoveryRejection = "workplace_mismatch"
	discoveryLocationMismatch   discoveryRejection = "location_mismatch"
	discoveryExcludedTerm       discoveryRejection = "excluded_term"
	discoveryRoleMismatch       discoveryRejection = "role_mismatch"
	discoveryPublicationUnknown discoveryRejection = "publication_unknown"
	discoveryPublicationWindow  discoveryRejection = "publication_window"
	discoveryObservedWindow     discoveryRejection = "observed_window"
	discoveryPayUnknown         discoveryRejection = "pay_unknown"
	discoveryPayBelowTarget     discoveryRejection = "pay_below_target"
)

// timeRejection also applies to materialized matches as the clock advances.
func (s discoverySearch) timeRejection(posting platforms.DiscoveredPosting, first, now time.Time) discoveryRejection {
	if !posting.ExpiresAt.IsZero() && !posting.ExpiresAt.After(now) {
		return discoveryExpired
	}
	cutoff := now.Add(-time.Duration(s.Days) * 24 * time.Hour)
	switch s.Freshness {
	case "published":
		if posting.PublishedAt.IsZero() {
			return discoveryPublicationUnknown
		}
		if posting.PublishedAt.Before(cutoff) || posting.PublishedAt.After(now) {
			return discoveryPublicationWindow
		}
	case "observed":
		if first.Before(cutoff) {
			return discoveryObservedWindow
		}
	}
	return ""
}

func (s discoverySearch) matches(posting platforms.DiscoveredPosting, first, now time.Time) ([]string, discoveryRejection) {
	if s.Remote != "any" && s.Remote != "" && posting.Workplace != s.Remote {
		if posting.Workplace == "" {
			return nil, discoveryWorkplaceUnknown
		}
		return nil, discoveryWorkplaceMismatch
	}
	var reasons []string
	if s.Location != "" {
		locationText := discoveryWords(posting.Location)
		if !strings.Contains(locationText, discoveryWords(s.Location)) {
			return nil, discoveryLocationMismatch
		}
		reasons = append(reasons, "Location: "+s.Location)
	}
	title, description := discoveryWords(posting.Metadata.Title), discoveryWords(posting.Metadata.Description)
	for _, raw := range discoveryTerms(s.Exclude) {
		term, scope := discoveryTerm(raw, false)
		phrase := discoveryWords(term)
		if phrase != "  " && (strings.Contains(title, phrase) || scope == "keyword:" && strings.Contains(description, phrase)) {
			return nil, discoveryExcludedTerm
		}
	}
	if s.Include != "" {
		matched := false
		for _, raw := range discoveryTerms(s.Include) {
			term, scope, quoted := discoveryTermSpec(raw)
			phrase := discoveryWords(term)
			if phrase == "  " {
				continue
			}
			text := title
			if scope == "keyword:" {
				text = description
			}
			if !discoveryIncludeMatches(text, phrase, quoted) {
				continue
			}
			reason := "Title: " + strings.TrimSpace(term)
			if scope == "keyword:" {
				reason = "Description: " + strings.TrimSpace(term)
			}
			reasons = append(reasons, reason)
			matched = true
		}
		if !matched {
			return nil, discoveryRoleMismatch
		}
	}
	if s.Remote != "" && s.Remote != "any" {
		reasons = append(reasons, "Work arrangement: "+posting.Workplace)
	}
	if rejected := s.timeRejection(posting, first, now); rejected != "" {
		return nil, rejected
	}
	switch s.Freshness {
	case "published":
		reasons = append(reasons, "Within publication window")
	case "observed":
		reasons = append(reasons, "Within first-observed window")
	}
	if s.MinAnnualUSD > 0 {
		switch {
		case posting.AnnualUSDMax >= float64(s.MinAnnualUSD):
			reasons = append(reasons, "Employer annual USD range reaches your preference")
		case posting.AnnualUSDMax == 0 && s.IncludeUnknownPay:
			reasons = append(reasons, "Comparable annual USD pay unavailable")
		case posting.AnnualUSDMax == 0:
			return nil, discoveryPayUnknown
		default:
			return nil, discoveryPayBelowTarget
		}
	}
	if len(reasons) == 0 {
		return []string{"Matches your provider selection"}, ""
	}
	return reasons, ""
}

// Rank the strongest persisted role evidence. Match reasons are read here to
// support existing match rows without rewriting applicant searches or reviews.
func discoveryRoleRelevance(title string, reasons []string) int {
	title = discoveryWords(title)
	role := strings.TrimSpace(title)
	for {
		word, rest, found := strings.Cut(role, " ")
		switch word {
		case "senior", "sr", "junior", "jr", "staff", "principal", "lead", "associate":
			if found {
				role = rest
				continue
			}
		}
		break
	}
	role = " " + role + " "
	score := 0
	for _, reason := range reasons {
		if term, ok := strings.CutPrefix(reason, "Title: "); ok {
			phrase := discoveryWords(term)
			switch {
			case title == phrase:
				return 4
			case strings.HasPrefix(role, phrase):
				score = max(score, 3)
			case strings.Contains(title, phrase):
				score = max(score, 2)
			default:
				// Word-level matches no longer imply substring containment.
				// Score by how many of the term's words the title shares.
				hits := 0
				for _, word := range strings.Fields(strings.TrimSpace(phrase)) {
					if strings.Contains(title, " "+word+" ") {
						hits++
					}
				}
				score = max(score, min(hits, 2))
			}
		} else if strings.HasPrefix(reason, "Description: ") {
			score = max(score, 1)
		}
	}
	return score
}
