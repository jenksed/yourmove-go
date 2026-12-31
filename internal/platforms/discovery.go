package platforms

import (
	"context"
	"fmt"
	"net/http"
	"net/url"
	"strings"
	"time"
)

// EmployerBoard is the collection portion of a PostingIdentity. URL and
// Key are derived from provider-owned parsing, never from a feed response.
type EmployerBoard struct {
	Provider string `json:"provider"`
	Board    string `json:"board"`
	Region   string `json:"region,omitempty"`
}

func (b EmployerBoard) Key() string { return b.Provider + "/" + b.Region + "/" + b.Board }

func (b EmployerBoard) URL() string {
	switch b.Provider {
	case "greenhouse":
		return "https://job-boards.greenhouse.io/" + b.Board
	case "ashby":
		return "https://jobs.ashbyhq.com/" + b.Board
	case "lever":
		host := "jobs.lever.co"
		if b.Region == "eu" {
			host = "jobs.eu.lever.co"
		}
		return "https://" + host + "/" + b.Board
	case "smartrecruiters":
		return "https://careers.smartrecruiters.com/" + b.Board
	case "personio", "teamtailor":
		return "https://" + b.Board + "/"
	}
	return ""
}

// ParseEmployerBoard accepts a supported board URL or a validated posting
// on that board. Unknown hosts and ambiguous paths never become requests.
func ParseEmployerBoard(raw string) (EmployerBoard, error) {
	raw = strings.TrimSpace(raw)
	if id, err := DiscoveryPostingIdentity(raw); err == nil && len(id.Board) <= 120 {
		return boardFromPosting(id), nil
	}
	u, err := url.Parse(raw)
	if err != nil || u.Scheme != "https" || u.User != nil || u.Port() != "" || u.Opaque != "" {
		return EmployerBoard{}, ErrUnsupported
	}
	if vendor, err := vendorPostingURL(raw, ".jobs.personio.de", ".jobs.personio.com"); err == nil && (vendor.Path == "" || vendor.Path == "/") {
		id, err := PersonioPostingIdentity("https://" + vendor.Host + "/job/1?" + vendor.RawQuery)
		if err == nil {
			return boardFromPosting(id), nil
		}
	}
	if vendor, err := vendorPostingURL(raw, ".teamtailor.com"); err == nil && (vendor.Path == "" || vendor.Path == "/" || vendor.Path == "/jobs" || vendor.Path == "/jobs.rss") {
		return EmployerBoard{Provider: "teamtailor", Board: vendor.Host}, nil
	}
	parts := pathSegments(u.Path)
	if len(parts) != 1 || !safeToken(parts[0]) || len(parts[0]) > 120 {
		return EmployerBoard{}, ErrUnsupported
	}
	b := EmployerBoard{Board: parts[0]}
	switch u.Host {
	case "job-boards.greenhouse.io", "boards.greenhouse.io":
		b.Provider = "greenhouse"
	case "careers.smartrecruiters.com", "jobs.smartrecruiters.com":
		b.Provider, b.Board = "smartrecruiters", strings.ToLower(b.Board)
	case "jobs.ashbyhq.com":
		b.Provider, b.Board = "ashby", strings.ToLower(b.Board)
	case "jobs.lever.co":
		b.Provider, b.Region = "lever", "global"
	case "jobs.eu.lever.co":
		b.Provider, b.Region = "lever", "eu"
	default:
		return EmployerBoard{}, ErrUnsupported
	}
	return b, nil
}

func boardFromPosting(id PostingIdentity) EmployerBoard {
	if id.Provider == "personio" {
		// Language variants describe the same positions. Watch the employer once.
		id.Region = ""
	}
	return EmployerBoard{Provider: id.Provider, Board: id.Board, Region: id.Region}
}

func DiscoveryPostingIdentity(raw string) (PostingIdentity, error) {
	switch PostingProvider(raw) {
	case "ashby":
		id, err := AshbyPostingIdentity(raw)
		id.Board = strings.ToLower(id.Board)
		return id, err
	case "greenhouse":
		board, id, err := parseGreenhouseURL(raw)
		return PostingIdentity{Provider: "greenhouse", Board: board, PostingID: id}, err
	case "lever":
		board, id, api, err := parseLeverURL(raw)
		return PostingIdentity{Provider: "lever", Board: board, Region: leverRegion(api), PostingID: id}, err
	case "personio":
		return PersonioPostingIdentity(raw)
	case "teamtailor":
		return TeamtailorPostingIdentity(raw)
	case "smartrecruiters":
		board, id, err := parseSmartRecruitersURL(raw)
		return PostingIdentity{Provider: "smartrecruiters", Board: strings.ToLower(board), PostingID: id}, err
	default:
		return PostingIdentity{}, ErrUnsupported
	}
}

// DiscoveredPosting retains provider facts separately from observation times.
// Feed-only results carry Source and ExternalID until an ATS identity is known.
type DiscoveredPosting struct {
	Identity     PostingIdentity
	Source       string
	ExternalID   string
	URL          string
	Metadata     Metadata
	Location     string
	Workplace    string
	PublishedAt  time.Time
	UpdatedAt    time.Time
	ExpiresAt    time.Time
	AnnualUSDMax float64
}

// DiscoveryBatch can carry usable observations alongside an incomplete check.
// Consumers must never infer closure from absence.
type DiscoveryBatch struct {
	Postings []DiscoveredPosting
	Requests int
}

type employerBoardReader func(context.Context, *http.Client, EmployerBoard) (DiscoveryBatch, error)

func FetchEmployerBoard(ctx context.Context, board EmployerBoard) (DiscoveryBatch, error) {
	return fetchEmployerBoard(ctx, postingClient(), board)
}

func fetchEmployerBoard(ctx context.Context, client *http.Client, board EmployerBoard) (DiscoveryBatch, error) {
	validated, err := ParseEmployerBoard(board.URL())
	if err != nil || validated != board {
		return DiscoveryBatch{}, ErrUnsupported
	}
	var read employerBoardReader
	switch board.Provider {
	case "greenhouse":
		read = discoverGreenhouse
	case "ashby":
		read = discoverAshby
	case "lever":
		read = discoverLever
	case "personio":
		read = discoverPersonio
	case "teamtailor":
		read = discoverTeamtailor
	case "smartrecruiters":
		read = discoverSmartRecruiters
	}
	return read(ctx, client, board)
}

func discoveryDate(raw string) time.Time {
	date, err := time.Parse(time.RFC3339, raw)
	if err != nil || date.Year() < 2000 {
		return time.Time{}
	}
	return date.UTC()
}

func normalizeWorkplace(value, location, title string) string {
	switch strings.ToLower(strings.TrimSpace(value)) {
	case "remote":
		return "remote"
	case "hybrid":
		return "hybrid"
	case "onsite", "on-site", "on site":
		return "onsite"
	}
	for _, field := range []string{location, title} {
		for _, term := range strings.FieldsFunc(strings.ToLower(field), func(r rune) bool { return r < 'a' || r > 'z' }) {
			switch term {
			case "hybrid", "onsite", "remote":
				return term
			}
		}
	}
	return ""
}

func discoveryRowError(provider string, invalid int) error {
	if invalid > 0 {
		return fmt.Errorf("%s returned %d unusable entries", provider, invalid)
	}
	return nil
}
