package app

import (
	"context"
	"database/sql"
	"errors"
	"net/http"
)

type preparationReference struct {
	ID       int64  `json:"id"`
	Revision int64  `json:"revision"`
	Title    string `json:"title,omitempty"`
	Actions  string `json:"actions,omitempty"`
	Current  bool   `json:"current"`
}

func (a *App) preparationReferences(ctx context.Context, jobID int64) ([]preparationReference, error) {
	rows, err := a.db.QueryContext(ctx, `SELECT p.evidence_id,p.revision,
		CASE WHEN e.status='reviewed' AND e.revision=p.revision THEN e.title ELSE '' END,
		CASE WHEN e.status='reviewed' AND e.revision=p.revision THEN e.actions ELSE '' END,
		e.status='reviewed' AND e.revision=p.revision
		FROM job_preparation_evidence p JOIN career_evidence e ON e.id=p.evidence_id
		WHERE p.job_id=? ORDER BY p.evidence_id`, jobID)
	if err != nil {
		return nil, err
	}
	defer rows.Close()
	out := []preparationReference{}
	for rows.Next() {
		var ref preparationReference
		if err := rows.Scan(&ref.ID, &ref.Revision, &ref.Title, &ref.Actions, &ref.Current); err != nil {
			return nil, err
		}
		ref.Actions = careerEvidenceActionExcerpt(ref.Actions)
		out = append(out, ref)
	}
	return out, rows.Err()
}

var errPreparationReferenceChanged = errors.New("The opportunity or reviewed evidence changed. Reload Preparation.")

func (a *App) keepPreparationEvidence(ctx context.Context, jobID, evidenceID, revision int64, remove bool) error {
	tx, err := a.db.BeginTx(ctx, nil)
	if err != nil {
		return err
	}
	defer tx.Rollback()
	var editable bool
	if err := tx.QueryRowContext(ctx, `SELECT EXISTS(SELECT 1 FROM jobs WHERE id=? AND stage NOT IN ('applied','closed') AND
		NOT EXISTS(SELECT 1 FROM submissions WHERE job_id=jobs.id))`, jobID).Scan(&editable); err != nil {
		return err
	}
	if !editable {
		return errPreparationReferenceChanged
	}
	if remove {
		result, err := tx.ExecContext(ctx, `DELETE FROM job_preparation_evidence WHERE job_id=? AND evidence_id=? AND revision=?`, jobID, evidenceID, revision)
		if err != nil {
			return err
		}
		if count, err := result.RowsAffected(); err != nil {
			return err
		} else if count == 0 {
			return errPreparationReferenceChanged
		}
	} else {
		var current bool
		if err := tx.QueryRowContext(ctx, `SELECT EXISTS(SELECT 1 FROM career_evidence WHERE id=? AND revision=? AND status='reviewed')`, evidenceID, revision).Scan(&current); err != nil {
			return err
		}
		if !current {
			return errPreparationReferenceChanged
		}
		if _, err := tx.ExecContext(ctx, `INSERT INTO job_preparation_evidence(job_id,evidence_id,revision) VALUES(?,?,?)
			ON CONFLICT(job_id,evidence_id) DO UPDATE SET revision=excluded.revision`, jobID, evidenceID, revision); err != nil {
			return err
		}
	}
	return tx.Commit()
}

func (a *App) preparationEvidenceAPI(w http.ResponseWriter, r *http.Request) {
	id, err := parseJobID(r)
	if err != nil {
		writeOpportunityError(w, http.StatusNotFound, "Opportunity not found.")
		return
	}
	var input struct {
		EvidenceID int64 `json:"evidenceId"`
		Revision   int64 `json:"revision"`
		Remove     bool  `json:"remove"`
	}
	if !decodeOpportunityJSON(w, r, 4<<10, &input) {
		return
	}
	if input.EvidenceID < 1 || input.Revision < 1 {
		writeOpportunityError(w, http.StatusBadRequest, "Choose reviewed evidence.")
		return
	}
	err = a.keepPreparationEvidence(r.Context(), id, input.EvidenceID, input.Revision, input.Remove)
	if errors.Is(err, errPreparationReferenceChanged) || errors.Is(err, sql.ErrNoRows) {
		writeOpportunityError(w, http.StatusConflict, errPreparationReferenceChanged.Error())
		return
	}
	if handleDiscoveryStoreError(w, err) {
		return
	}
	refs, err := a.preparationReferences(r.Context(), id)
	if handleDiscoveryStoreError(w, err) {
		return
	}
	writeDiscoveryJSON(w, refs)
}
