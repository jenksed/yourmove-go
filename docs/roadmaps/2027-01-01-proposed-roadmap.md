# YourMove · From a promising role to the next commitment

**Proposed January 1, 2027** · Reviewed against macOS Electron and remote main at `ae59b53`. [Adopted release plan](../ROADMAP.md) · [Build and recovery](../TRY_IT.md)

**The next milestone should prove that someone can leave mid-application and return days later with confidence.** They should see where they stopped, what remains uncertain, and which document and answers belong to that employer. Once that works, spend the next increment helping them decide which roles deserve that effort.

## What changed since the adopted plan

| Evidence | Implication |
| --- | --- |
| In a restored synthetic workspace, the installed app showed 267 known roles, 261 queued and 240 compared. Both DiscoveryPage and Go's career_alignment enforce the limit. | Twenty-one queued roles had no comparison in that view. Treat unexamined, unclear and weak evidence as separate states. |
| Cloudflare’s Application Services role showed four requirements with excerpts for Customer Engineering, two for Platform Engineering and zero for Product Design. Singapore or Sydney was a separate check. The same runbook appeared under both kept and suggested evidence. | Bring location and unresolved conditions forward. Once kept, show the evidence once and make its use in an answer easy. |
| The same role had five questions without drafts and three employer-side checks. Earlier qualification observed occasional long waits when reopening Preparation. | Give saved work priority over refresh and distinguish a local draft from an employer-side action. Measure the delay before choosing a remedy. |
| Fielddesk has interviews and next actions. WorkspacePage includes follow-up editing and SubmissionSection offers exact résumé download with a missing-file state. | Much of the original v0.4 and v0.5 scope exists in source. Verify reachability in the packaged Electron journey, especially from History. |

This was a targeted product review using synthetic records. The proposed targets below are design goals. Real applicant outcomes, live employer acceptance and upgrades from personal installations remain unmeasured.

## Order of work

### 1 · Resume work reliably

**First change.** Save a draft, leave through Fielddesk, restart offline and reopen the same role. Time the first usable local content and trace workspace, continuation, questions and alignment requests separately. Establish which operation blocks the desk. Render the saved record as soon as its identity is verified, with independent progress and retry for delayed sections. Keep employer actions gated by current destination and revision checks.

- Give each active Fielddesk row one useful next action derived from existing Go state. Open the exact unfinished question or due commitment when known. Keep Focus and Saved for Later under applicant control.
- Show the active workspace location and a route to backup instructions. Test a closed-workspace restore before changing durable state.
- Turn the reproduced shutdown race into a repeatable regression. Stabilize intermittent toolbar and reusable-writing tests and investigate the separate recovery fixture’s unsaved-draft timeout.

**Exit test.** Across ten cold opens on the reference Mac with a 250+ role workspace, aim for saved work usable within two seconds in nine. Include a stalled provider, a failed section and rapid switching between two jobs. Require zero cross-job content, lost drafts or unrequested transfers. Compare restored document bytes, evidence references and answers. Record timing and failures locally.

### 2 · Make the review queue trustworthy at volume

**Start with coverage.** Run the same technical-support search on a fresh workspace and one with watched boards. When results are sparse, show which sources answered, which failed and which relevant boards the applicant can opt into. Keep prior observations dated. Preserve saved criteria and distinguish first seen, updated and previously reviewed postings.

- Measure 30, 240 and 500 postings with three résumés. Use the existing bounded Go operation in cancellable batches if the measured cost permits. Otherwise offer an explicit next batch. Keep selection stable as results arrive.
- Put the strongest requirement excerpt and the most consequential unresolved condition beside the role. Separate title relevance, document wording, reviewed examples and eligibility. Keep unknowns visible. Give a known Fielddesk role a direct return path.
- Test ranking with a vocabulary-heavy résumé, a concrete experience example, a location conflict and a sparse posting. Ask the reviewer to identify why each appeared and what still needs checking.

**Exit test.** Put the strongest documented example at position 241. It must be reachable through comparison. Switching lenses mid-run must discard stale results. Refreshing and reopening a saved role must preserve one canonical opportunity. A failed source must remain distinguishable from a successful search with zero matches.

### 3 · Reduce repeated preparation

Keep one opportunity-specific set of materials. Carry the chosen résumé revision and kept evidence into the question desk. Show an excerpt’s source and offer explicit insertion into an editable draft. Preserve existing text and the original evidence. Show a short list of remaining decisions, including manual employer controls, alongside reviewed answers.

**Exit test.** Prepare two related roles with different résumés and one shared evidence example. Adapt an answer for the second, revise the source later and reopen both. Verify the first answer, retained revisions and selected files. Compare elapsed time and workspace switches against the same task on the baseline. Require fewer repeated lookups and no loss of provenance. Exercise authorized transfer only in controlled fixtures with existing values, regenerated controls and a foreign destination.

### 4 · Close the loop after applying

Walk the existing History, interview and next-action flows from the packaged shell. Repair only the breaks observed. Link a due item to the right application declaration, its exact résumé where available, and the next editable commitment. Clearly label a missing historical attachment. Keep local declaration and personal employer submission distinct.

**Exit test.** Record two synthetic declarations for one role, correct one, change the active résumé and return a week later. Retrieve the right historical file, reschedule an interview and complete a follow-up. Verify the correction preserves the commitment and the next-action list updates after restart. Test a missing file and a declaration without a résumé.

### 5 · Qualify a daily-use release

Run the complete two-application week unaided with representative users. Observe where they hesitate, lose work or misread evidence. Repeat on a clean Mac and a copied predecessor workspace, including backup, upgrade, rollback and restore. Check keyboard-only operation, both appearances and the smallest supported window throughout. Publish an operation-specific support matrix for intake, capture and Fill.

**Decision gate.** Choose the successor desktop host and supported migration path before committing to distribution. Electron is the working local baseline. Wails remains relevant for published installations. Require separate owner approval for platform support, signing, notarization, updates and publication.

## How this changes sequencing

Keep the adopted two-application week as the acceptance scenario. Bring recovery forward from v0.9 and verify it at each milestone. Treat v0.4–0.5 as a gap assessment. Move conversational questions, proposed edits and voice behind observed difficulty with the direct workflow. Revisit them first with a read-only query that links back to the underlying record. Extend providers only when repeated searches expose a specific coverage gap and a public source can be qualified.

**Recommended first work package:** instrument and replay the cold return, repair the measured blocker, then verify draft recovery and the existing History route. Stop there for review before changing ranking or storage. Keep Go authoritative, reuse SQLite and existing posting identities, and keep all evaluation local by default. This proposal sets neither release dates nor new Linear assignments.
