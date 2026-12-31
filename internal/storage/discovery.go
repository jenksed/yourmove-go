package storage

import (
	"database/sql"
	"fmt"
)

func initializeDiscovery(db *sql.DB) error {
	tx, err := db.Begin()
	if err != nil {
		return err
	}
	defer tx.Rollback()
	for _, statement := range []string{
		`CREATE TABLE IF NOT EXISTS discovery_searches (
			id INTEGER PRIMARY KEY, spec BLOB NOT NULL
		)`,
		`CREATE TABLE IF NOT EXISTS discovery_sources (
			id TEXT PRIMARY KEY, provider TEXT NOT NULL, url TEXT NOT NULL, name TEXT NOT NULL,
			enabled INTEGER NOT NULL, last_attempt TEXT NOT NULL DEFAULT '',
			last_success TEXT NOT NULL DEFAULT '', error TEXT NOT NULL DEFAULT ''
		)`,
		`CREATE TABLE IF NOT EXISTS discovery_postings (
			id INTEGER PRIMARY KEY, identity TEXT NOT NULL UNIQUE,
			source_id TEXT NOT NULL REFERENCES discovery_sources(id),
			posting BLOB NOT NULL, first_observed TEXT NOT NULL, last_observed TEXT NOT NULL,
			review TEXT NOT NULL DEFAULT 'unreviewed' CHECK(review IN ('unreviewed','shortlisted','dismissed'))
		)`,
		`CREATE INDEX IF NOT EXISTS discovery_postings_source ON discovery_postings(source_id)`,
		`CREATE TABLE IF NOT EXISTS job_preparation_evidence (
			job_id INTEGER NOT NULL REFERENCES jobs(id) ON DELETE CASCADE,
			evidence_id INTEGER NOT NULL REFERENCES career_evidence(id) ON DELETE CASCADE,
			revision INTEGER NOT NULL,
			PRIMARY KEY(job_id, evidence_id)
		)`,
		`CREATE TABLE IF NOT EXISTS discovery_matches (
			search_id INTEGER NOT NULL REFERENCES discovery_searches(id) ON DELETE CASCADE,
			posting_id INTEGER NOT NULL REFERENCES discovery_postings(id) ON DELETE CASCADE,
			reasons BLOB NOT NULL, first_matched TEXT NOT NULL,
			PRIMARY KEY(search_id, posting_id)
		)`,
	} {
		if _, err := tx.Exec(statement); err != nil {
			return fmt.Errorf("initialize Discovery: %w", err)
		}
	}
	return tx.Commit()
}
