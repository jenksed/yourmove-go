package app

import (
	"context"
	"database/sql"
	"encoding/json"
	"fmt"
	"strings"
	"time"

	"github.com/jenksed/yourmove-go/internal/platforms"
)

const jobicySource = "feed/jobicy"

type discoverySource struct {
	ID          string `json:"id"`
	Provider    string `json:"provider"`
	URL         string `json:"url"`
	Name        string `json:"name"`
	Enabled     bool   `json:"enabled"`
	LastAttempt string `json:"lastAttempt,omitempty"`
	LastSuccess string `json:"lastSuccess,omitempty"`
	Error       string `json:"error,omitempty"`
}

var starterBoards = []struct{ name, url string }{
	{"Kinsta", "https://jobs.lever.co/kinsta"},
	{"Contentful", "https://job-boards.greenhouse.io/contentful"},
	{"Customer.io", "https://job-boards.greenhouse.io/customerio"},
	{"Fueled", "https://job-boards.greenhouse.io/fueledcareers"},
	{"Pantheon", "https://job-boards.greenhouse.io/pantheon"},
	{"Vercel", "https://job-boards.greenhouse.io/vercel"},
	{"Webflow", "https://jobs.ashbyhq.com/webflow"},
	{"Help Scout", "https://jobs.ashbyhq.com/helpscout"},
	{"Sanity", "https://jobs.ashbyhq.com/sanity"},
	{"Ashby", "https://jobs.ashbyhq.com/ashby"},
}

func seedDiscovery(db *sql.DB) error {
	tx, err := db.Begin()
	if err != nil {
		return err
	}
	defer tx.Rollback()
	for _, seed := range starterBoards {
		board, err := platforms.ParseEmployerBoard(seed.url)
		if err != nil {
			return err
		}
		if _, err := tx.Exec(`INSERT OR IGNORE INTO discovery_sources(id,provider,url,name,enabled)
			VALUES(?,?,?,?,1)`, board.Key(), board.Provider, board.URL(), seed.name); err != nil {
			return err
		}
	}
	if _, err := tx.Exec(`INSERT OR IGNORE INTO discovery_sources(id,provider,url,name,enabled)
		VALUES(?,'jobicy','','Jobicy',1)`, jobicySource); err != nil {
		return err
	}
	return tx.Commit()
}

type discoveryQueryer interface {
	QueryContext(context.Context, string, ...any) (*sql.Rows, error)
}

func discoverySources(ctx context.Context, db discoveryQueryer) ([]discoverySource, error) {
	rows, err := db.QueryContext(ctx, `SELECT id,provider,url,name,enabled,last_attempt,last_success,error
		FROM discovery_sources ORDER BY name COLLATE NOCASE,id`)
	if err != nil {
		return nil, err
	}
	defer rows.Close()
	out := []discoverySource{}
	for rows.Next() {
		var b discoverySource
		if err := rows.Scan(&b.ID, &b.Provider, &b.URL, &b.Name, &b.Enabled, &b.LastAttempt, &b.LastSuccess, &b.Error); err != nil {
			return nil, err
		}
		out = append(out, b)
	}
	return out, rows.Err()
}

func discoverySearches(ctx context.Context, db discoveryQueryer) ([]discoverySearch, error) {
	rows, err := db.QueryContext(ctx, `SELECT id,spec FROM discovery_searches ORDER BY id`)
	if err != nil {
		return nil, err
	}
	defer rows.Close()
	out := []discoverySearch{}
	for rows.Next() {
		var id int64
		var raw []byte
		var stored storedDiscoverySearch
		if err := rows.Scan(&id, &raw); err != nil {
			return nil, err
		}
		if err := json.Unmarshal(raw, &stored); err != nil {
			return nil, err
		}
		search := stored.discoverySearch
		search.ID = id
		search.materialized = stored.Materialized
		out = append(out, search)
	}
	return out, rows.Err()
}

// Stored searches from the legacy refresh-only matcher have no materialized
// marker. Reconcile them once, without fetching or discarding review history.
type storedDiscoverySearch struct {
	discoverySearch
	Materialized bool `json:"materialized"`
}

func (a *App) reconcileLegacyDiscoveryMatches(ctx context.Context) error {
	searches, err := discoverySearches(ctx, a.db)
	if err != nil {
		return err
	}
	for _, search := range searches {
		if search.materialized {
			continue
		}
		if _, err := a.saveDiscoverySearch(ctx, search); err != nil {
			return err
		}
	}
	return nil
}

func (a *App) saveDiscoverySearch(ctx context.Context, search discoverySearch) (int64, error) {
	spec, err := json.Marshal(storedDiscoverySearch{discoverySearch: search, Materialized: true})
	if err != nil {
		return 0, err
	}
	tx, err := a.db.BeginTx(ctx, nil)
	if err != nil {
		return 0, err
	}
	defer tx.Rollback()
	if search.ID == 0 {
		result, err := tx.ExecContext(ctx, `INSERT INTO discovery_searches(spec) VALUES(?)`, spec)
		if err != nil {
			return 0, err
		}
		search.ID, err = result.LastInsertId()
		if err != nil {
			return 0, err
		}
	} else {
		result, err := tx.ExecContext(ctx, `UPDATE discovery_searches SET spec=? WHERE id=?`, spec, search.ID)
		if err != nil {
			return 0, err
		}
		if count, err := result.RowsAffected(); err != nil || count == 0 {
			if err == nil {
				err = sql.ErrNoRows
			}
			return 0, err
		}
	}

	if !search.Enabled {
		return search.ID, tx.Commit()
	}

	sources, err := discoverySources(ctx, tx)
	if err != nil {
		return 0, err
	}
	now := time.Now()
	for _, source := range sources {
		if search.usesSource(source) {
			if _, err := evaluateDiscoverySource(ctx, tx, source, []discoverySearch{search}, now); err != nil {
				return 0, err
			}
		} else if _, err := tx.ExecContext(ctx, `DELETE FROM discovery_matches WHERE search_id=?
			AND posting_id IN (SELECT id FROM discovery_postings WHERE source_id=?)`, search.ID, source.ID); err != nil {
			return 0, err
		}
	}
	return search.ID, tx.Commit()
}

func discoveryBoardSuggestions(ctx context.Context, db discoveryQueryer, watched []discoverySource) ([]discoverySource, error) {
	seen := make(map[string]bool)
	for _, board := range watched {
		seen[board.ID] = true
	}
	rows, err := db.QueryContext(ctx, `SELECT url,company FROM jobs ORDER BY id DESC`)
	if err != nil {
		return nil, err
	}
	defer rows.Close()
	out := []discoverySource{}
	for _, candidate := range []struct{ name, url string }{
		{"Cloudflare", "https://job-boards.greenhouse.io/cloudflare"},
		{"GitLab", "https://job-boards.greenhouse.io/gitlab"},
		{"Canonical", "https://job-boards.greenhouse.io/canonical"},
		{"Datadog", "https://job-boards.greenhouse.io/datadog"},
	} {
		board, err := platforms.ParseEmployerBoard(candidate.url)
		if err != nil {
			return nil, err
		}
		if !seen[board.Key()] {
			seen[board.Key()] = true
			out = append(out, discoverySource{ID: board.Key(), URL: board.URL(), Name: candidate.name, Provider: board.Provider})
		}
	}
	for rows.Next() && len(out) < 30 {
		var raw, company string
		if err := rows.Scan(&raw, &company); err != nil {
			return nil, err
		}
		board, err := platforms.ParseEmployerBoard(raw)
		if err != nil || seen[board.Key()] {
			continue
		}
		seen[board.Key()] = true
		if strings.TrimSpace(company) == "" {
			company = board.Board
		}
		out = append(out, discoverySource{ID: board.Key(), URL: board.URL(), Provider: board.Provider, Name: company})
	}
	return out, rows.Err()
}

func (a *App) discoveryPosting(ctx context.Context, id int64) (platforms.DiscoveredPosting, string, error) {
	var raw []byte
	var observed string
	var posting platforms.DiscoveredPosting
	err := a.db.QueryRowContext(ctx, `SELECT posting,last_observed FROM discovery_postings WHERE id=?`, id).Scan(&raw, &observed)
	if err != nil {
		return posting, "", err
	}
	err = json.Unmarshal(raw, &posting)
	return posting, observed, err
}

func discoveryPostingKey(posting platforms.DiscoveredPosting) (string, error) {
	if posting.ExternalID != "" {
		if posting.Source != "jobicy" || posting.Identity != (platforms.PostingIdentity{}) {
			return "", fmt.Errorf("invalid unresolved discovery identity")
		}
		return posting.Source + ":" + posting.ExternalID, nil
	}
	if err := posting.Identity.ValidateURL(posting.URL); err != nil {
		return "", err
	}
	return postingURLIdentity(posting.URL), nil
}

// Intake only offers the board. Watching still requires an explicit action.
func (a *App) discoveryBoardOffer(ctx context.Context, raw, company string) *discoverySource {
	normalized, _, err := normalizePostingURL(raw)
	if err != nil {
		return nil
	}
	id, err := platforms.DiscoveryPostingIdentity(normalized)
	if err != nil {
		return nil
	}
	board, err := platforms.ParseEmployerBoard(normalized)
	if err != nil {
		return nil
	}
	var enabled bool
	err = a.db.QueryRowContext(ctx, `SELECT enabled FROM discovery_sources WHERE id=?`, board.Key()).Scan(&enabled)
	if enabled || (err != nil && err != sql.ErrNoRows) {
		return nil
	}
	if company == "" {
		company = id.Board
	}
	return &discoverySource{ID: board.Key(), URL: board.URL(), Provider: board.Provider, Name: company}
}
