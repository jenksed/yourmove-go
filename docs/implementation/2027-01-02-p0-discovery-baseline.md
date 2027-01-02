# P0 · Discovery baseline record

**Date:** 2027-01-02 · **Source revision:** `5f82d6c` (`horizon/p0-baseline`, tree clean at run time) · **Mode:** local browser host (`go run .`), synthetic workspace `/tmp/yourmove-p0-baseline` (`YOURMOVE_DATA_DIR`) · **Protocol:** `docs/planning/career-agent/DELIVERY.md` P0, acceptance cases per `EVALUATION.md`

## Setup

- Three synthetic résumés imported via `POST /api/resumes/import` (support, integration, design — the deliberate vocabulary trap included). Reviewed/unreviewed stories **NOT YET RECORDED**.
- Saved search 1 · "P0 baseline technical support engineer" — include `technical support engineer`, no location/exclude filters, all providers.
- Saved search 2 · "P0 comparative support engineer" — include `support engineer`, otherwise identical.

## Cohort capture (first live refresh)

| Metric | Value |
| --- | --- |
| Sources checked | 11 (Greenhouse×5, Ashby×4, Lever×1, Jobicy feed×1) |
| Requests / failures | 15 / **0** |
| Observations retained | **735** |
| Elapsed (cold, live) | 3.5 s |
| Elapsed (second, cached) | 1.6 s |
| Cohort composition | Jobicy feed 500 (~68%), watched employer boards 235 |

Cohort snapshot stored in `discovery_postings` with `first_observed`/`last_observed` stamps; per-source receipt in the refresh report (state `live`, per-search evaluated/matched/rejected counts).

## Baseline finding · ordinary title search returns zero

Saved search 1 ("technical support engineer" — the title an applicant would actually type) matched **0 of 735** postings; every source rejected the full cohort as `role_mismatch`.

Meanwhile the raw cohort contains at least 20 support-titled postings (Support Engineer ×4 Kinsta, Senior Support Engineer ×3 Sanity, Customer Support Engineer — Vercel, Senior IT Support Engineer — Pantheon, …) and 202 postings with "engineer" in the title.

**Root cause (traced):** include terms are exact substring matches against the normalized title (`internal/app/discovery_search.go` `matches()`, via `discoveryTerm` default scope `title:`). A multi-word phrase only matches titles containing the full phrase as a substring. "Support Engineer" does not contain "technical support engineer".

**Classification per the P0 decision gate:** postings are **present but excluded by the matching layer** — not a source-coverage failure (retrieval was complete, 0 failures) and not an ordering problem (the queue never received the candidates). This is the "present but buried" branch; the fix belongs in match semantics, not agents and not source selection.

## Comparative top ten · "support engineer" (2 words)

1. Web Integrations Support Engineer — Smartling (USA) · USD 90–110k · jobicy.com/jobs/173774
2. L1 Support Engineer, Spanish Bilingual — Instructure (USA) · USD 18–21/h · jobicy.com/jobs/174486
3. Support Engineer, EMEA FTC — Kinsta (Prague) · jobs.lever.co/kinsta/1131121f
4. Support Engineer, APAC FTC — Kinsta (Manila) · jobs.lever.co/kinsta/018871d3
5. Support Engineer, AMERS FTC — Kinsta (Mexico City) · jobs.lever.co/kinsta/50efeea5
6. Support Engineer — Kinsta (Mexico City) · jobs.lever.co/kinsta/4ccea588
7. Customer Support Engineer — Vercel (Remote, Australia) · greenhouse.io/vercel/jobs/6230763004
8. Senior Support Engineer, NORAM — Sanity (Remote US/Canada) · jobs.ashbyhq.com/sanity/319b30b0
9. Senior Support Engineer — Sanity (Remote UK) · jobs.ashbyhq.com/sanity/996c77df
10. Senior IT Support Engineer — Pantheon (Vancouver) · greenhouse.io/pantheon/jobs/8279043

## Cold return (case D, browser-mode slice)

Quit the serving process, relaunched the same source revision against the same `YOURMOVE_DATA_DIR`. Verified: both saved searches, all 735 postings, all 3 résumé rows, and the identical 10-match result set survived. No reseed. **PASS** for this slice; the packaged-executable dimension is verified below, and the broader packaged acceptance cases (A–D, employer sessions) and the Wails-host dimension remain untested.

## Blind spots recorded

- No location constraint was applied to these searches, so the top ten includes Prague, Manila and Australia roles despite the synthetic applicant's firm US constraint; the applicant's constraint lives in the search spec, not in the profile, so nothing enforces it.
- Pay is unknown on most board postings; `includeUnknownPay: true` was required to avoid a `pay_unknown` sweep.
- The Jobicy feed alone is ~68% of the cohort — title-vocabulary conclusions are weighted toward one aggregator.
- The 3-word natural-title failure generalizes: any applicant phrasing that isn't a literal substring of posted titles yields an empty queue with no explanation surfaced (rejection reasons are stored but not shown as guidance).

## Packaged-executable verification (2027-01-02, agent-observed)

**Mode:** packaged Electron app built from the `be03b4c` tree on `horizon/p0-baseline` (tree clean at build time; worktree `/Users/jenksed/Projects/worktrees/yourmove-go-horizon`). Backend binary SHA-256 `d36ddf8d59ad84aa…`, built 2027-01-02 01:39. The docs-only commits added to this branch later that day (`f94e727` and later) do not change the binary; the Case A and Case B records below ran the same executable. Launched via `electron/scripts/launch-packaged.sh /tmp/yourmove-p0-baseline` (same synthetic workspace as the browser-mode run, no reseed). All interactions performed through the native window via accessibility automation (cua-driver 0.92.1); no direct HTTP calls to the app server (direct requests are refused without the desktop host credential, as designed).

- **Title search:** selecting saved search "P0 baseline technical support engineer" in the packaged app showed **13 roles** (matches the browser-mode re-run). Choosing **Run live search** re-evaluated live from the packaged binary: report showed "11 live · 0 cached", 11 sources, **13 roles**, with the support-titled postings visible in the queue (L1 Support Engineer — Instructure, Sr. Director Technical Support & Integrations — iSpot, Support Systems Engineer — CareDx, Technical Support Specialist II — Smartsheet, Web Integrations Support Engineer — Smartling, Customer Support Engineer — Vercel, Senior IT Support Engineer — Pantheon, Senior Support Engineer — Sanity). **PASS.**
- **Cold return:** quit the app (process exit confirmed), relaunched the same executable (same backend SHA-256) on the same `/tmp/yourmove-p0-baseline` workspace without reseeding. Both saved searches persisted; "P0 baseline technical support engineer" again showed **13 roles** from persisted state (no live run after relaunch); the comparative search also selectable. **PASS** for the packaged case-D slice.
- A content-view blanking glitch recurred across packaged sessions (three occurrences; see `2027-01-02-case-b-false-friend.md`), twice after in-page navigations and once swallowing an explicit Run-live-search action that never reached the backend. Initially attributed to automation mis-aims; the recurrence and swallowed actions are stronger than that first attribution, so it is recorded as an **unresolved stability observation under owner review**, not dismissed as automation error.

## NOT VERIFIED

- Cases C–D acceptance runs (constraint conflict, design trap); Cases A and B are recorded in `2027-01-02-case-a-hidden-corpus.md` and `2027-01-02-case-b-false-friend.md`, each with its own residual NOT VERIFIED items (Case A's explore half, Case B's constraint-conflict evaluation).
- A second live refresh on a later date to measure cohort drift and `newToday` behavior. (An interim drift is already visible: the baseline cohort of 735 grew to 738 postings after a 06:49Z refresh during later fixture work on a copy workspace — the baseline workspace itself was not modified.)

## Next change

P1 direction work should treat title matching as the demonstrated blocker: activity-term proposals must be evaluated against the same substring rule until match semantics are widened (e.g. all-terms-in-any-order or `keyword:`-style expansion) behind explicit, reviewable search terms. Do not add agents on top of the current matching rule.

**Addressed in commit `be03b4c`** (on `main` and on this branch; `internal/app/discovery_search.go`): a multi-word include term now matches when at least two of its words appear in the title, in any order; a term wrapped in double quotes still requires the exact phrase; `keyword:` scope and exclude terms keep their stricter behavior. Re-verification against the baseline cohort: search 1 returned 13 matches (was 0), including every support-titled posting recorded above. The live re-run used the local browser host; packaged-executable verification is recorded above.
