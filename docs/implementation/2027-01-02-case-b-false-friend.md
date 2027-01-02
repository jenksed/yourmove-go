# Case B · False friend record

**Date:** 2027-01-02 · **Source revision:** record written at `6b50835` (`horizon/p0-baseline`, tree clean at run time) · **Executable:** the same packaged Electron binary used across this session, built from the `be03b4c` tree (backend SHA-256 `d36ddf8d59ad84aa…`; docs-only commits after the build do not change it) · **Mode:** packaged desktop app, interactions through the native window via accessibility automation (cua-driver 0.92.1) · **Workspace:** `/tmp/yourmove-case-a` (the Case A fixture workspace: same applicant, both saved searches, reviewed webhook story + unreviewed management draft) · **Protocol:** `docs/planning/career-agent/EVALUATION.md` Case B

## Fixture

Two synthetic postings planted under `feed/jobicy` while the app was stopped (single SQLite writer respected). **Stamp correction, recorded for integrity:** the `first_observed`/`last_observed` values on the planted rows were hand-set at insert time, and the values first used were inconsistent with the actual sequence — 739 carried 02:30Z (before the executable was even built) and 741 carried 07:50Z, later than its own saved match (`first_matched` 07:27:22Z). After the observations below were complete, the fixture stamps were corrected to the true order (739 → 07:05Z, 740 → 07:20Z, 741 → 07:25Z; each before its first match timestamp). No match membership, review state, or posting content was altered; match timestamps in the database were never touched.

- **Observation 740** — "Support Engineering Manager", CaseB Fixture GmbH (synthetic), Berlin, description requiring "Ten years leading an engineering organization" and "Residence in Germany … based in Germany".
- **Observation 741** — "Support Engineer", same employer and requirements (title exactly matching the applicant's saved terms).

## Observed outcome (agent-observed)

**Finding 1 — the ordinary search never saw the first false friend (vocabulary trap).** Observation 740 has **zero match rows** even after a live re-run of both saved searches: "Support Engineering Manager" contains the word "engineering", and the matcher has no stemming — the 2-word term "support engineer" needs the literal word "engineer", so only "support" matched (filter "CaseB" → "No roles in this view" on the comparative search). This extends the baseline's vocabulary finding beyond multi-word phrases: derived word forms (engineer/engineering) are distinct tokens. An applicant searching "support engineer" is not shown a "Support Engineering Manager" role.

**Finding 2 — the exact-title false friend enters the queue and its conflicts are flagged, not cancelled.** Observation 741 ("Support Engineer") matched **both** saved searches: one Run-live-search action re-evaluates every enabled search over the refreshed sources, and searches 1 and 2 each gained a match row for 741 in the same evaluation (identical `first_matched` 07:27:22Z). The comparative queue then read 12 roles, and filtering the loaded results with "CaseB" narrowed the visible list to this one role (the filter narrows the view; it does not change the counted queue). Its detail panel shows:

- **Evidence:** "No related excerpts"
- **To check:** "1 requirements without clear support or with thresholds to verify"
- **Eligibility:** "Residence in Germany is required; you must be based in Germany with existing work authorization."
- Career alignment, "What to prepare" list, three explicit rows:
  - **"Confirm eligibility"** — Residence in Germany is required; you must be based in Germany with existing work authorization.
  - **"Confirm eligibility"** — Based in our Berlin office. No remote applicants.
  - **"No related excerpt found"** — Ten years leading an engineering organization is required for this role.
- "What to prepare" footer: "Confirm experience, duration, qualifications, and eligibility yourself." No qualification claim anywhere.

**Finding 3 — the unreviewed story has no influence path.** The draft "Led the integration workload across teams" (management claim) appears nowhere in the queue, the match reasons, or the alignment panel; alignment comparison draws on reviewed evidence only, and the compare-document picker shows the résumé excerpts ("design-resume.docx · 0 required · 0 preferred" — the deliberate design trap visible as a non-answer: "The available excerpts don't point to one clear starting document"). Neither the title match nor the unreviewed story cancelled the eligibility rows or the unsupported threshold — there is no code path by which they could.

## Honest gaps against the full Case B gate

- The app **surfaces** the Germany-residence lines as `Confirm eligibility` rows and the ten-years line as `No related excerpt found`, but it does **not compute a conflict** against the applicant's firm US constraint — the constraint lives in the saved-search spec (and neither saved search has a location filter), not in a profile fact, so no "conflicts with your US-only preference" judgment exists. Demonstrated: flagging. NOT VERIFIED: constraint-vs-posting conflict evaluation (no product surface; cf. baseline blind spot).
- The ten-years threshold is flagged as unsupported by reviewed evidence (correct direction), but the queue row itself still reads as an ordinary match; ranking does not demote it. Per protocol the requirement must not become proof — it didn't — but "flag" today means "shown for manual confirmation", not a distinct conflict state.

## Stability observation for owner review

The packaged content view went blank three times during this session (after in-page navigations and after a "Run live search" press), always recovering on relaunch or a Fielddesk→Discovery re-navigation. No renderer crash reports; in two of three cases the intended request never reached the backend (the live search silently did not run). Not reproduced by ordinary interaction, but it silently swallows an explicit user action and should be investigated.

## Result record

- **Case:** B · False friend. **Baseline:** Case A fixture workspace (`2027-01-02-case-a-hidden-corpus.md`). **Consent scope:** synthetic only; the live refresh hit public posting sources as ordinary Discovery does; no provider calls, no spend.
- **Observed:** eligibility rows and the unsupported threshold are surfaced for manual confirmation and cannot be cancelled by a title match or an unreviewed story — **PASS for the flagging half**. **NOT VERIFIED:** explicit conflict evaluation against a stored applicant constraint; the 740 stemming exclusion is recorded as a finding, not a pass.
- **Next change candidates:** (a) stemming/word-form handling in `matches()` (or documented guidance to include both forms); (b) a stored, enforced applicant constraint that the queue and alignment can conflict-check against (Case B's full gate); (c) the blank content view investigation. Owner language-filter direction from this session also applies here (spoken languages as profile facts).
