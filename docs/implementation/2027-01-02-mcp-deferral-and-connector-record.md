# MCP deferral and connector provenance record

**Date:** 2027-01-02 · **Type:** owner decision record (docs only; no code, no roadmap re-planning, no Linear changes) · **Related:** `docs/ROADMAP.md` §4 decision 5 and §8 "Explicitly deferred capabilities"; `docs/planning/career-agent/MCP.md`; `docs/planning/career-agent/DELIVERY.md` "Parallel MCP delivery"

## Decision

The owner reviewed the career-agent proposal (`docs/planning/career-agent/`, delivery packages C0–C5 in `DELIVERY.md`) on 2027-01-02 and decided that **the adopted roadmap's MCP deferral stands**: MCP interoperability remains unplanned through v1.0 and is revisited only after the S3 pilot completes or on a concrete external trigger — for example the partner connector actually shipping, or a real applicant-facing interoperability request. This decision supplements the reopen condition already recorded in ROADMAP §8 ("Explicitly deferred capabilities"). The rationale, as recorded from the owner's review (owner rationale is not independently verifiable from the repository): the capacity and demonstrated-job rules in the roadmap (§4 decision 4, §8's support-capacity condition), packages C1–C5 are gated behind desktop capabilities that don't exist yet so they idle regardless, and the S3 pilot is the real decision point. The proposal documents stay in the repository as a reference design; their substance is unchanged, and the spots that presented them as awaiting adoption now record the decision.

## Connector provenance (as established by this repository)

- **Catalog:** the 19-operation catalog listed in `MCP.md` §2 came from an external "connected YourMove catalog" **as advertised during planning**, observed at planning baseline `86034d3` (merge of PR #29, `docs/proposed-roadmap-2027`). `MCP.md` itself records: "The Go baseline at `86034d3` did not establish server ownership, matching records or interoperable IDs. There were no calls against an applicant workspace."
- **Connector repo/location:** unknown — ask owner. Nothing in this repository establishes where, or whether, that server is built or hosted.
- **Owner/counterparty:** unknown — ask owner. The name "Astra" appears in this repository only in unrelated 2026 records (the October product-experience exploration, the v0.2 macOS updater and develop-integration notes); no record ties it to the connected catalog.
- **Status:** the catalog was *advertised* (observed names and descriptions only). Beyond that advertisement: unknown — ask owner (built / in progress / not started is not established by repo evidence).
- **Trust boundary:** the compatibility checklist in `MCP.md` §2 is an observation from `86034d3` and **may have drifted**; if MCP work ever starts it must be re-observed, not trusted. No connector, repository, or service belonging to any counterparty was accessed for this record.

## Revival path

If MCP work ever starts, the first step is **C0 — the contract audit** per `MCP.md` §2: compare the (re-observed) catalog and isolated desktop identities in both directions, record portability gaps, and locate the authoritative writer. Per `MCP.md` itself, C0's first engineering task includes owner-approved connector configuration, pairing a disposable connector, and one synthetic shared-write probe with reverse-draft recovery — synthetic workspace only, no applicant data. C1–C5 remain gated behind the desktop increments they name and are **not filed issues** — filing C0 is a future owner decision, to be weighed against the roadmap's capacity and demonstrated-job rules and the S3 pilot outcome.

## Change list (this record)

- `docs/ROADMAP.md` — header status line replaced with the recorded decision (§4, §5 and the release sequence untouched).
- `docs/planning/career-agent/DELIVERY.md` — "reopens the MCP deferral … for owner review" replaced with the decision.
- `docs/planning/career-agent/PROJECT.md`, `docs/planning/career-agent/README.md` — one matching line each.
- Consistency sweep `grep -ri "pending owner review|reopens the MCP deferral"` over `docs/`: before, two spots presented the proposal as awaiting a decision (the ROADMAP.md header and DELIVERY.md); after, no live awaiting-decision spot remains. The pattern still matches this record's own quotations of the replaced wording, plus `docs/implementation/product-experience-implementation/ACCEPTANCE.md:3`, where "pending owner review" refers to an unrelated October 2026 PR. `docs/BACKLOG.md` and Linear untouched.
