# YourMove · Integrated engineering commission for GLM 5.3

**Start here.** Proposed engineering baseline, January 2027. Reviewed on `86034d3` plus the two planning commits through `e176e8d`. The first deliverable is a working career decision shared between an applicant and an assistant. Product implementation, a change in release strategy and publication each require their own authority.

[Product journey](README.md) · [Operator brief](LEAD.md) · [Engineering contracts](CONTRACTS.md) · [Work packages](DELIVERY.md) · [Agent capabilities](MCP.md) · [Test protocol](EVALUATION.md)

## Commission to paste into a new lead session

> Lead YourMove from the current approved checkout. Read AGENTS.md and docs/planning/career-agent/PROJECT.md first. Confirm assignment, branch, worktree and dirty state. Use CONTRACTS.md for technical decisions and this file for order and boundaries. When commissioned for the first milestone, implement increments 0–3 below, demonstrate the thin journey on packaged Electron and report the stop decision. Keep subsequent increments as backlog. Own integration, evidence and recovery. Inspect independent contributions yourself. Keep the application useful with the assistant disconnected. Never substitute model output for an employer fact, a reviewed personal claim or applicant permission. Use only synthetic workspaces for qualification. Preserve the existing submission boundary. Do not infer permission to send private material to a model from the choice of engineering lead.

## Decision after reviewing both plans

**Build a shared pursuit first.** The applicant asks “Can I move from support into integrations without taking night shifts?” An assistant finds an adjacent opening the title search missed, points out a schedule uncertainty and drafts an answer. The applicant corrects one sentence in the app while the assistant is working. They can recover both versions, choose what to keep and reopen tomorrow. This one demonstration tests the competitive proposition, the data model, the permission model and ordinary desktop usability.

| Tension in the earlier plans | Resolution for implementation |
| --- | --- |
| Two roadmaps and an extensive tool catalog could generate three separate backlogs. | Use the increment table below as the execution order. DELIVERY describes outcomes, MCP describes the target capability set. Only expose tools with proven desktop counterparts. |
| A résumé lens and a reviewed story were assumed to work together. | The legacy queue endpoint rejects two selectors. Add an explicit, bounded selection to the new operation. Preserve the old endpoint and its single-lens callers. |
| Ranking the existing queue cannot discover everything. | Search observed postings outside saved matches before ranking. A source that was never retrieved requires a separate refresh. Treat these as different failures. |
| Some existing tools save answers and create pursuits directly. | First shared write is an alternate proposal for one existing manual question. The desktop owns acceptance. Advertise no direct draft writer until its semantics are separately demonstrated. |
| Background intelligence was promised alongside an app-bound server. | Deliver interactive execution first. A later scheduler must prove exclusive writer ownership and expiring consent before running while the app is closed. |
| The adopted roadmap defers MCP. Linear contains older branch-specific instructions. | This is a proposal to change sequencing. Keep NEW-24 separate. Map its behaviors to the current host and obtain a baseline decision before implementing that issue. Owner decision 2027-01-02: the deferral stands — this proposal is retained as reference, not filed work. |

## Increments and merge boundaries

One row is a review boundary. Split changes further when needed. Each row ends with working software or a falsifiable investigation. Parentheses link to the existing work packages. Timing in DELIVERY is indicative. Progress follows evidence.

| Order | Dependencies and ownership | Build and show | Gate |
| --- | --- | --- | --- |
| 0 · Observe (P0, C0) | Lead owns baseline. Desktop and connector audits can run independently. | Freeze a public cohort and synthetic workspaces A and B. Record title-only top ten, hidden observations, current cold-open timings and two-application recovery. Compare connector contracts and identities in isolated mode. | Distinguish absent, filtered and poorly ordered roles. Produce a capability matrix with unknowns. No writes to an unidentified store. |
| 1 · Find (P1, P2) | 0. Go retrieval first, React consumes the agreed result. | Applicant enters activities directly. Run one transient search, inspect a missing-title role and a counterexample. Save an eligible role through normal intake. Reopen it. | A–D. Original search bytes and match membership unchanged by preview. The feature works offline over retained data. |
| 2 · Explain (C1, P4 subset) | 1. Local adapter and desktop consent can proceed against fixed synthetic responses. | Share just the selected job and excerpts. External assistant proposes alternate activities and one objection. Person inspects the source, tries the idea and sees what changed. | B, F, M. No provider call on the direct path. Malformed model output and client disconnect leave ordinary Discovery usable. |
| 3 · Collaborate (C2, R1 subset) | 2 and verified local restore. Lead owns transactions. | An assistant proposes an alternate answer for an existing manual question. Human edits first. Resolve conflict, accept a fresh alternative and reopen after restart. | D, H, N–P. First milestone ends here. Record a go, revise or stop decision. |
| 4 · Scale (P3, P4, R1) | 1–3. | Measure 30/240/500 roles, complete partial coverage, compare routes and recover stalled sections. | E, F and ten cold returns. Require a stable selection and a clear partial state. |
| 5 · Remember (M1, M2, C3) | 3–4. | Reviewed interview story changes an assessment. Reversible application-specific résumé diff, explicitly pinned evidence and two independently saved answers. | H, I. Verify document fidelity before offering file export. |
| 6 · Return (M3, R2) | 5. R2 also requires its own authorized baseline. | Rehearse aloud or in text. Record a synthetic interview and follow-up, then recover the exact materials. | G, J. Preserve timezone, declaration identity and correction semantics. |
| 7 · Delegate (S1, C4) | 4–5 and proven cancellation. | First an on-demand digest. Then one scheduled, revocable research brief over named sources. | K, P. No silent provider switch or undeclared background work. |
| 8 · Prove (S2, S3) | 5–7. | Produce a practice artifact, test the two-application week and compare decisions with the original baseline. | L plus all relevant prior gates. Review pilot outcomes before scaling. |
| 9 · Expand (C5) | 8 and individual product decisions. | Offer comparison, internal promotion, post-hire memory and reverse search in that order. | Each starts as one direct desktop operation. Add an agent tool only after access and recovery tests. |

**Critical path:** incremental discovery → scoped collaboration → reversible proposal → useful return. A blocked external host does not prevent the desktop journey or a synthetic protocol harness. It does prevent claiming live interoperability. A missing provider does not authorize replacing it. Preserve the first failed result when a rerun passes.

## Lead operating rules

- Keep one integration checkout and small reviewable branches. Assign independent owners for public retrieval fixtures, UI, protocol testing and adversarial review only where authorized. The lead owns identity, schema, permissions and release evidence. No overlapping writers on a mutable contract.
- Begin each increment by recording the reproducible failure or missing capability. End with the source revision, migration state, executable hash, before/after behavior, first failures, actual model and consent scope where relevant, and remaining risks. Keep one short running handoff in the authorized tracker. Never store applicant text, secrets or raw model logs there.
- A demonstrated overwrite, identity leak, unauthorized transfer, accidental submission or unrecoverable upgrade stops integration. Disable the affected capability, preserve the workspace and repair it before widening scope. Ship independent desktop improvements separately if appropriate.
- The owner decides external provider/data permissions, paid services, release host, public distribution and changes to strategic scope. Engineering defaults are local-only, no paid calls, no unattended service, no outgoing messages and no automatic submission. Do not block direct development on these decisions.
- Use [the build guide](../../TRY_IT.md) and [acceptance protocol](EVALUATION.md). Recheck the actual deployment baseline after any intervening merge. The project's Markdown IDs are planning references. They do not change Linear status.
