package app

import (
	"context"
	"database/sql"
	"encoding/json"
	"errors"
	"fmt"
	"net/url"
	"strings"
	"sync"
	"time"

	"github.com/jenksed/yourmove-go/internal/platforms"
)

var errNoDiscoverySearch = errors.New("Choose an enabled saved search to refresh")
var errDiscoveryRemoteFeedOnly = errors.New("Jobicy only lists remote roles. Choose Remote or Any, or add an employer board to this search.")
var errNoDiscoverySource = errors.New("No enabled sources cover this search. Change its sources or add a watched employer.")

const discoveryFeedCacheTTL = time.Hour

const discoveryTimeFormat = "2006-01-02T15:04:05.000000000Z"

type discoveryRefreshReport struct {
	Sources           int                     `json:"sources"`
	Requests          int                     `json:"requests"`
	Observations      int                     `json:"observations"`
	Matches           int                     `json:"matches"`
	Failures          int                     `json:"failures"`
	ElapsedMS         int64                   `json:"elapsedMs"`
	Checks            []discoverySourceReport `json:"checks"`
	UncoveredSearches []int64                 `json:"uncoveredSearches"`
}

type discoverySourceReport struct {
	ID          string                 `json:"id"`
	Name        string                 `json:"name"`
	Provider    string                 `json:"provider"`
	State       string                 `json:"state"`
	Received    int                    `json:"received"`
	LastSuccess string                 `json:"lastSuccess,omitempty"`
	CachedUntil string                 `json:"cachedUntil,omitempty"`
	Error       string                 `json:"error,omitempty"`
	Searches    []discoverySearchCount `json:"searches"`
}

type discoverySearchCount struct {
	SearchID  int64                      `json:"searchId"`
	Evaluated int                        `json:"evaluated"`
	Matched   int                        `json:"matched"`
	Rejected  map[discoveryRejection]int `json:"rejected"`
}

func (s discoverySearch) usesSource(source discoverySource) bool {
	return s.accepts(source.Provider) &&
		!(source.ID == jobicySource && (s.Remote == "onsite" || s.Remote == "hybrid"))
}

type discoveryCheck struct {
	source discoverySource
	batch  platforms.DiscoveryBatch
	at     time.Time
	cached bool
	err    error
}

func (a *App) refreshDiscovery(ctx context.Context, only int64, force bool, now time.Time) (discoveryRefreshReport, error) {
	var report discoveryRefreshReport
	searches, err := discoverySearches(ctx, a.db)
	if err != nil {
		return report, err
	}
	active := make([]discoverySearch, 0, len(searches))
	requested := make(map[int64]bool)
	for _, search := range searches {
		if search.Enabled {
			active = append(active, search)
			if only == 0 || only == search.ID {
				requested[search.ID] = true
			}
		}
	}
	if len(requested) == 0 {
		return report, errNoDiscoverySearch
	}
	sources, err := discoverySources(ctx, a.db)
	if err != nil {
		return report, err
	}
	var checks []discoveryCheck
	remoteFeedExcluded := false
	covered := make(map[int64]bool)
	for _, source := range sources {
		if !source.Enabled {
			continue
		}
		planned := false
		for _, search := range active {
			if !requested[search.ID] || !search.accepts(source.Provider) {
				continue
			}
			if !search.usesSource(source) {
				remoteFeedExcluded = true
				continue
			}
			planned = true
			covered[search.ID] = true
		}
		if planned {
			checks = append(checks, discoveryCheck{source: source})
		}
	}
	if len(checks) == 0 {
		if remoteFeedExcluded {
			return report, errDiscoveryRemoteFeedOnly
		}
		return report, errNoDiscoverySource
	}

	report.UncoveredSearches = []int64{}
	for _, search := range active {
		if requested[search.ID] && !covered[search.ID] {
			report.UncoveredSearches = append(report.UncoveredSearches, search.ID)
		}
	}

	network, cancel := context.WithTimeout(ctx, 45*time.Second)
	defer cancel()
	var workers sync.WaitGroup
	workers.Add(min(4, len(checks)))
	queue := make(chan *discoveryCheck, len(checks))
	for i := range checks {
		queue <- &checks[i]
	}
	close(queue)
	for range min(4, len(checks)) {
		go func() {
			defer workers.Done()
			for check := range queue {
				a.fetchDiscoverySource(network, check, force, now)
			}
		}()
	}
	workers.Wait()
	if err := ctx.Err(); err != nil {
		return report, err
	}

	tx, err := a.db.BeginTx(ctx, nil)
	if err != nil {
		return report, err
	}
	defer tx.Rollback()
	evaluatedAt := time.Now()
	report.Sources = len(checks)
	for _, check := range checks {
		report.Requests += check.batch.Requests
		if err := recordDiscoveryCheck(ctx, tx, &check); err != nil {
			return report, err
		}
		detail := discoverySourceReport{
			ID: check.source.ID, Name: check.source.Name, Provider: check.source.Provider, Received: len(check.batch.Postings),
			State: "live", LastSuccess: check.source.LastSuccess, Searches: []discoverySearchCount{},
		}
		switch {
		case check.cached:
			detail.State = "cached"
		case check.err != nil:
			detail.State = "failed"
			detail.Error = discoveryCheckError(check.err)
			report.Failures++
		default:
			detail.LastSuccess = check.at.Format(discoveryTimeFormat)
		}
		if check.source.ID == jobicySource && detail.State != "failed" {
			if success, err := time.Parse(time.RFC3339Nano, detail.LastSuccess); err == nil {
				detail.CachedUntil = success.Add(discoveryFeedCacheTTL).Format(discoveryTimeFormat)
			}
		}
		report.Observations += detail.Received
		counts, err := evaluateDiscoverySource(ctx, tx, check.source, active, evaluatedAt)
		if err != nil {
			return report, err
		}
		for _, count := range counts {
			if requested[count.SearchID] {
				detail.Searches = append(detail.Searches, count)
				report.Matches += count.Matched
			}
		}
		report.Checks = append(report.Checks, detail)
	}
	if err := tx.Commit(); err != nil {
		return report, err
	}
	report.ElapsedMS = time.Since(now).Milliseconds()
	return report, nil
}

func (a *App) fetchDiscoverySource(ctx context.Context, check *discoveryCheck, force bool, now time.Time) {
	check.at = time.Now().UTC()
	if check.source.ID == jobicySource {
		last, err := time.Parse(time.RFC3339Nano, check.source.LastSuccess)
		age := now.Sub(last)
		if !force && check.source.Error == "" && err == nil && age >= 0 && age < discoveryFeedCacheTTL {
			check.cached = true
			return
		}
		fetch := a.discoveryFeedFetch
		if fetch == nil {
			fetch = platforms.FetchJobicyFeed
		}
		check.batch, check.err = fetch(ctx)
	} else {
		board, err := platforms.ParseEmployerBoard(check.source.URL)
		if err != nil {
			check.err = err
			return
		}
		fetch := a.discoveryBoardFetch
		if fetch == nil {
			fetch = platforms.FetchEmployerBoard
		}
		check.batch, check.err = fetch(ctx, board)
	}
	check.at = time.Now().UTC()
}

func recordDiscoveryCheck(ctx context.Context, tx *sql.Tx, check *discoveryCheck) error {
	if check.cached {
		return nil
	}
	stamp := check.at.Format(discoveryTimeFormat)
	success, message := check.source.LastSuccess, ""
	// Retry-safe preservation: a partial or failed list never advances the
	// last complete check or removes observations that were not returned.
	for _, posting := range check.batch.Postings {
		key, err := discoveryPostingKey(posting)
		if err != nil {
			check.err = errors.Join(check.err, err)
			continue
		}
		if posting.ExternalID == "" {
			source := platforms.NormalizePostingSourceResult(posting.Metadata.Source)
			if source.Validate(posting.URL, posting.Metadata.Description) != nil {
				posting.Metadata.Source = platforms.UnavailablePostingSource(platforms.PostingSourceInvalid)
			}
			posting.Metadata.Company = check.source.Name
		}
		data, err := json.Marshal(posting)
		if err != nil {
			return err
		}
		if _, err := tx.ExecContext(ctx, `INSERT INTO discovery_postings(identity, source_id, posting, first_observed, last_observed)
			VALUES(?,?,?,?,?) ON CONFLICT(identity) DO UPDATE SET posting=excluded.posting,last_observed=excluded.last_observed`,
			key, check.source.ID, data, stamp, stamp); err != nil {
			return err
		}
	}
	if check.err == nil {
		success = stamp
	} else {
		message = discoveryCheckError(check.err)
	}
	_, err := tx.ExecContext(ctx, `UPDATE discovery_sources SET last_attempt=?,last_success=?,error=? WHERE id=?`,
		stamp, success, message, check.source.ID)
	return err
}

func discoveryCheckError(err error) string {
	var network *url.Error
	switch {
	case errors.Is(err, context.DeadlineExceeded):
		return "The source timed out"
	case errors.As(err, &network):
		return "Could not reach the source"
	case errors.Is(err, platforms.ErrClosed):
		return "The source URL is unavailable"
	}
	// Provider decode errors include bounded operational messages. Avoid
	// returning remote response bodies or query strings to the workspace.
	message := err.Error()
	if strings.Contains(message, "http") || len(message) > 160 {
		return "The source returned an incomplete or invalid response"
	}
	return message
}

func evaluateDiscoverySource(ctx context.Context, tx *sql.Tx, source discoverySource, searches []discoverySearch, now time.Time) ([]discoverySearchCount, error) {
	rows, err := tx.QueryContext(ctx, `SELECT id,posting,first_observed FROM discovery_postings WHERE source_id=?`, source.ID)
	if err != nil {
		return nil, err
	}
	type evaluation struct {
		id      int64
		first   time.Time
		posting platforms.DiscoveredPosting
	}
	var posts []evaluation
	for rows.Next() {
		var post evaluation
		var raw []byte
		var first string
		err = rows.Scan(&post.id, &raw, &first)
		if err == nil {
			err = json.Unmarshal(raw, &post.posting)
		}
		if err != nil {
			rows.Close()
			return nil, err
		}
		post.first, _ = time.Parse(time.RFC3339Nano, first)
		posts = append(posts, post)
	}
	if err := rows.Err(); err != nil {
		rows.Close()
		return nil, err
	}
	rows.Close()

	stamp := now.UTC().Format(discoveryTimeFormat)
	var counts []discoverySearchCount
	for _, search := range searches {
		if !search.usesSource(source) {
			continue
		}
		count := discoverySearchCount{SearchID: search.ID, Evaluated: len(posts), Rejected: make(map[discoveryRejection]int)}
		for _, post := range posts {
			reasons, rejection := search.matches(post.posting, post.first, now)
			if rejection != "" {
				count.Rejected[rejection]++
				_, err = tx.ExecContext(ctx, `DELETE FROM discovery_matches WHERE search_id=? AND posting_id=?`, search.ID, post.id)
			} else {
				raw, _ := json.Marshal(reasons)
				_, err = tx.ExecContext(ctx, `INSERT INTO discovery_matches(search_id,posting_id,reasons,first_matched)
					VALUES(?,?,?,?) ON CONFLICT(search_id,posting_id) DO UPDATE SET reasons=excluded.reasons
					WHERE discovery_matches.reasons <> excluded.reasons`, search.ID, post.id, raw, stamp)
				count.Matched++
			}
			if err != nil {
				return nil, fmt.Errorf("save Discovery matches: %w", err)
			}
		}
		counts = append(counts, count)
	}
	return counts, nil
}
