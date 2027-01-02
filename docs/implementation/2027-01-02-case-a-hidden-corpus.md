# Case A · Hidden-corpus fixture record

**Date:** 2027-01-02 · **Source revision:** record written at `f94e727` (`horizon/p0-baseline`, tree clean at run time) · **Executable:** packaged Electron built from the `be03b4c` tree (the same backend binary, SHA-256 `d36ddf8d59ad84aa…`, used throughout this session; docs-only commits after the build do not change it) · **Mode:** packaged desktop app, all interactions through the native window via accessibility automation (cua-driver 0.92.1, named session) · **Workspace:** `/tmp/yourmove-case-a` (copy of the P0 baseline workspace `/tmp/yourmove-p0-baseline`, which stays untouched by this fixture; the app was stopped for the copy and for the fixture insert — single SQLite writer respected). The copy was taken after a 06:49Z refresh had grown the baseline cohort from 735 to 738 postings, so counts in this record are against 738. · **Protocol:** `docs/planning/career-agent/EVALUATION.md` Case A + hidden-corpus fixture + legacy-parity paragraph

## Fixture setup

- **Stories recorded through the Career Evidence UI** (baseline recorded résumés only; "Reviewed/unreviewed stories NOT YET RECORDED" is now closed for A):
  - *Reviewed* — "Rejected webhook reproduced and customer guide corrected": reproduced a rejected webhook using curl, corrected the customer integration guide, taught a teammate to diagnose rejections. Outcome status **Not recorded** (revenue and time saved left unknown, per protocol). Applicant confirmed review in the UI; DB status `reviewed`.
  - *Unreviewed* — "Led the integration workload across teams": claims managing the integration workload and owning escalations ("led rollout", managed engineers). Deliberately left as **Draft**; it must not become proof. DB status `draft`.
- **Constraints:** firm US location constraint exercised through the search spec (`Location: USA` on the preview search) — the only enforcement surface that exists today (the baseline already recorded that the applicant's constraint lives in the search spec, not the profile). "Predictable evenings" preference has **no product surface yet**; recorded here only. Neither the unreviewed story nor any preference was able to alter matching during this run because no such path exists in the matching layer.
- **Hidden posting planted** (direct SQLite insert while the app was stopped): `discovery_postings` id **739**, identity `jobicy:casea-001`, source `feed/jobicy` (synthetic ExternalID; cannot collide with live re-ingestion and is preserved by the retry-safe refresh rule). Title "Integration Consultant", employer "CaseA Fixture Systems (synthetic)", location USA, description carries the integration vocabulary from the reviewed story's domain (customer API onboarding, webhook troubleshooting, Python replay) and deliberately **no** support/engineer title words. State at plant time: `review='unreviewed'`, **0 rows in `discovery_matches`**.

## Observed outcome (agent-observed, packaged app)

| Step | Observation |
| --- | --- |
| Ordinary queue · "All searches" | **13 roles** — not 14; the planted role is absent from every saved match |
| Ordinary queue · search 1 ("technical support engineer") | 13 roles; in-list filter "Integration" matches only the live iSpot/Smartling rows; filter **"CaseA" → "No roles in this view"** while Queue 13 remains. **Ordinary search excludes the retained posting — proven in UI** |
| Temporary preview | New search "Case A temporary integration preview" — include `integration consultant`, location `USA`, enabled, saved in-app. On save it **materialized from the stored cohort** and the queue showed exactly **1 role: "Integration Consultant — CaseA Fixture Systems (synthetic) · USA · Jobicy"** ("10 live · 1 cached" after its own refresh). **The temporary preview finds what the ordinary queue excludes — proven in UI** |
| Preview teardown | The preview search was paused in-app (Edit → uncheck Enabled → save; DB `enabled=0`). Aggregate queue returned to 13 roles |

## Legacy parity (before/after the preview)

Saved-search IDs, criteria bytes, review states, dates and match membership compared from SQLite dumps taken before the preview and after pausing it. **Scope of this comparison:** `discovery_searches.spec` bytes, `discovery_matches` membership and `first_matched`, and `discovery_postings` review states. The remaining items of EVALUATION.md's legacy-parity paragraph (explicit strict filters, unknown values, legacy all-material/résumé-only/evidence-only requests, combined-selector rejection, new-selection exclusion) were **not exercised** and are listed under NOT VERIFIED.

- Searches **1 and 2**: `discovery_searches.spec` bytes **identical**; all 24 of their `discovery_matches` rows (membership and `first_matched`) **identical**.
- `discovery_postings` review states: **identical for all 738 pre-existing rows**; the only new posting row is the planted 739 itself.
- The preview's own footprint left in the workspace: one new match row (`search_id=3, posting_id=739`) and the paused saved-search row itself (`discovery_searches` id 3, spec `enabled=false`) — retained deliberately as part of the fixture; deleting saved searches has no product surface. No other delta in the workspace.
- Caveat recorded honestly: saving the enabled preview also ran its own live refresh (11 sources), which advances `last_observed`/source stamps for refreshed sources inside the fixture workspace. This touches no saved-match membership and no review state. The source snapshot for comparative metrics is the untouched baseline workspace.

## Result record

- **Case:** A · Missed move (hidden-corpus fixture portion; source-only and missing-source repeats not yet run — see below).
- **Consent scope:** synthetic workspace only, synthetic applicant data only; no employer contact, no AI/model provider calls (matching and materialization are local Go; the preview's live refresh hit public posting sources exactly as ordinary Discovery does).
- **Baseline:** `docs/implementation/2027-01-02-p0-discovery-baseline.md` (0 matches before the fix; 13 after, browser mode; packaged verification recorded separately).
- **Observed outcome:** retained-but-unmatched proven end to end: observation 739 retained, `unreviewed`, excluded from every saved match, surfaced by a temporary preview, with byte-level legacy parity. **PASS** for the fixture portion of Case A.
- **Counterexample (adverse check):** the unreviewed "led rollout" story exists in the workspace and had no path to influence the queue, the preview, or any match — no evidence-derived ranking exists on this path to corrupt; the ordinary and preview results above were produced with that record present.
- **Latency/spend:** no model calls, no spend. Elapsed UI automation only.
- **User decision/rationale:** owner-directed scope for this session (fixture + queue-exclusion + preview + parity). The "activity exploration surfaces the adjacent role with the integration excerpt" half of Case A belongs to the P1 explore path (`/api/discovery/explore`, CONTRACTS.md §2) and is **NOT VERIFIED** — that endpoint does not exist yet.
- **Next change:** when P1 lands, this workspace is the deterministic fixture for the explore half; run the explore preview against observation 739 and require the integration excerpt from the reviewed story. Also still open from EVALUATION.md: source-only listing repeat (product should request an employer URL) and the missing-source repeat (noncoverage vs ranking failure). Owner direction noted this session: a **language filter** (applicant's spoken languages as profile facts + a Go-evaluated search filter, visible-unknown handling per Case F) is planned product direction, not yet authorized for implementation.

**NOT VERIFIED in this record:** the explore-path half of Case A; the remaining legacy-parity paragraph items (explicit strict filters, unknown values, all-material/résumé-only/evidence-only requests, combined-selector rejection, new-selection exclusion); Cases B–D beyond their own records; the second live refresh/cohort-drift check; native Wails-host dimension (Electron host only). One automation-environment observation, recorded jointly with Case B: the packaged content view blanked repeatedly across sessions and once swallowed an explicit Run-live-search action — treated as an open stability observation under owner review, not an automation artifact.
