# YourMove MCP · Let an agent work alongside you

[Start with the integrated project](PROJECT.md) · [Technical decisions](CONTRACTS.md)

**Proposed product and engineering specification** · [Project](README.md) · [Lead brief](LEAD.md) · [Delivery plan](DELIVERY.md)

Imagine saying this to the AI client you already use.

> Every weekday morning, look for implementation roles where I could build integrations. Skip mandatory night shifts. Keep the interesting exceptions separate. Prepare the strongest two with my customer engineering résumé. I’ll review them over coffee. If I’m already working on one, leave my draft alone.

At breakfast, Fielddesk shows two prepared opportunities, one promising exception with an unanswered travel question, and a source that failed. One role was already saved, so the agent attached its research there. Each suggestion opens the actual posting, material or question. The person can continue in the desktop app, reply in chat, stop the next run or disconnect the agent entirely. The work survives all four choices.

**Design principle.** Treat the human and every authorized agent as collaborators in one workspace. An applicant can use every ordinary desktop workflow with zero agents connected. A capable external model can reason over a permitted slice of the workspace without driving the screen. YourMove remembers the work, the evidence and the decisions. The model supplies judgment, language and initiative.

## 1. What the experience should feel like

| Request | Agent work | What the human sees and controls |
| --- | --- | --- |
| “Give me the ten best uses of my next hour.” | Read due work, recent changes, fit evidence, unfinished drafts and stated preferences. Explain ordering and material unknowns. | A time-boxed plan with direct links. Reorder, accept one item or ignore it. |
| “What am I qualified for that I’ve never searched for?” | Translate reviewed stories into activities, test adjacent searches against the same dated sample, seek counterexamples. | Side-by-side paths with named employers, sources, objections and coverage. Save only chosen criteria. |
| “Find jobs like this one, but with less travel.” | Read the shared posting, infer relevant activities, search approved sources and compare actual travel language. | A temporary result set. Separate confirmed conflicts, unknowns and compatible roles. |
| “Prepare these three while I work on the fourth.” | Resolve canonical jobs, compare document revisions, draft changes and answers. Attach uncertainties. | Progress on existing rows. No stolen focus, navigation, scrolling or replacement of active edits. |
| “What did I tell them last time?” | Resolve the correct employer and application, retrieve retained versions and report gaps. | Links to the exact record, distinguishing local drafts, verified transfer and personal declaration. |
| “Challenge my strongest claim.” | Find contradictory sources, ask about ownership, simulate an interviewer, propose a narrower version. | A reviewable correction with downstream impact. Original history remains available. |
| “I have an interview Thursday at two.” | Resolve role, date and timezone. Ask one clarification if ambiguous. | A proposed event and preparation plan. Calendar or email effects require their own future integration and permission. |
| “Find a problem I could pitch this company on.” | Collect permitted public sources and propose a sample project and unsent introduction. | A speculative lead with dates, links and caveats, excluded from vacancy counts. |
| “Compare both offers and staying here.” | Extract cited terms, ask about missing benefits and use Go for scenario calculations. | Editable assumptions, break-even points, missing terms and a negotiation rehearsal. |

### Collaboration in the desktop

- **Connect an assistant** in Settings. Show client identity, workspace, which information may leave the machine, action limits and expiry. Start with a preview of the exact fields the client will receive. Offer one task, this session or a bounded recurring assignment. Show last access and disconnect.
- **Share with assistant** on a posting, application, résumé revision, question or selection. Share a stable reference and the selected scope. Never infer consent from the foreground tab. Reading unsaved text requires an explicit one-time share of that text.
- **Work in progress** appears in the existing destination. A small activity control opens current runs, human requests, results, costs where known and errors. Batch routine completions. Reserve interruptions for decisions that block requested work.
- **Review changes** beside the original. Show author, time, supporting passage, changed words and unresolved facts. Accept individual hunks, edit, reject or compare with a second agent. Accept compatible bulk changes only after showing their exact targets and exceptions. Preserve undo where the operation is reversible.
- **Hand back control.** Any active run can be paused or stopped from the app. “Continue here” opens the exact object in the desktop on human request. “Pick this up” gives a newly authorized client a concise brief with completed work, unresolved decisions and source versions. No private model reasoning or full transcript is required.

## 2. Establish what already exists

The connected YourMove catalog advertised the following 19 operations during planning. These are observed names and descriptions. The Go baseline at `86034d3` did not establish server ownership, matching records or interoperable IDs. There were no calls against an applicant workspace. The names below form a compatibility checklist.

| Existing catalog family | Advertised operations | Porting decision |
| --- | --- | --- |
| Workspace | `get_workspace_status` | Keep as the first call. Return contract, capabilities, active grants and opaque workspace identity. |
| Research | `get_radar_context`, `search_opportunities`, `get_opportunity`, `retain_radar_shortlist` | Preserve retained-search semantics. A research brief is distinct from a Fielddesk placement. No extra shortlist lifecycle. |
| Pursuits | `list_pursuits`, `ensure_pursuit`, `get_pursuit_context`, `list_pursuit_questions`, `save_prepared_answer` | Verify identity and destination semantics against canonical intake. Preserve create keys, current-basis checks and draft-only behavior. |
| Materials | `list_resumes`, `get_resume`, `create_resume_variant`, `find_career_evidence`, `find_prior_answers` | Distinguish authored revisions from uploaded PDF/DOCX files. Where faithful editing is unavailable, offer a proposed text diff under a different capability. |
| Inquiry | `list_independent_inquiries`, `get_independent_inquiry`, `start_independent_inquiry`, `update_independent_inquiry` | Verify provenance and review states before mapping to Career Discovery. Preserve exact excerpt checks. |

**First engineering task:** identify the server repository and runtime from owner-approved configuration without exposing secrets. Use a disposable isolated connector only. Record transport, negotiated version, tool schemas, workspace identity, persistence owner and semantics. Create one synthetic job in the desktop and verify whether the server reads that exact identity and revision. Repeat in reverse with a draft. If the stores differ, keep them isolated. Reuse compatible contracts over Go operations, never join on filenames, applicant names or coincident numeric IDs. Keep unsupported operations unadvertised. No migration or live data copying is assumed.

## 3. Proposed capability catalog

Names below are design targets. Ship by task and advertise only what the connected client may invoke. Prefer one well-defined domain operation to per-button tools. Split tools with different external effects. Preserve existing wire formats where compatible.

| Area | Proposed tools | Required behavior |
| --- | --- | --- |
| Orientation | `get_daily_brief`, `resolve_reference`, `get_shared_context`, `get_changes` | Compact summaries and stable links. Return candidates for ambiguous references. Exclude unshared drafts and unrelated records. |
| Direction | `list_directions`, `preview_direction`, `compare_directions`, `propose_preferences` | Work activities, cited examples, counterevidence, constraints and what-if deltas. Previews do not change preferences. |
| Discovery | `list_saved_searches`, `propose_search`, `list_sources`, `preview_live_search`, `run_live_search`, `get_search_report` | Separate retained data and public retrieval. Preview transmitted terms and origins. Report live, cached, failed, stale, rejected and unexamined counts. No private story in a query. |
| Evaluation | `compare_opportunities`, `compare_materials`, `explain_requirement`, `find_evidence_gaps` | Reuse Go alignment. Preserve posting versions, excerpt references, threshold uncertainty, eligibility and partial coverage. |
| Fielddesk | `preview_placement`, `place_opportunity`, `propose_stage_change`, `add_research_note` | Resolve duplicates and show existing placement first. Saving a known role returns its record. Moving it requires distinct authority. |
| Memory | `get_evidence_excerpt`, `propose_evidence`, `get_claim_impact`, `propose_correction` | Separate source, draft, review and downstream use. Redact restricted material before returning it. Human review determines factual acceptance. |
| Preparation | `get_preparation_brief`, `propose_material_selection`, `propose_resume_diff`, `draft_cover_letter`, `propose_answer`, `propose_evidence_pin` | Exact job, question, document and evidence revisions. New suggestions remain separate from approved or actively edited work. |
| Employer continuity | `get_capture_status`, `list_manual_steps`, `request_desktop_review` | Describe captured inventory and stale state. Queue a local handoff to the exact posting. Never return cookies, browser handles, transfer tokens or raw form values by default. |
| Interview and proof | `build_interview_brief`, `propose_rehearsal`, `propose_practice_project`, `record_practice_draft` | Ground prompts in real requirements. Label simulation and practice. Keep raw audio opt-in and disposable. |
| Hiring progress | `list_commitments`, `get_application_history`, `propose_interview`, `propose_follow_up`, `propose_outcome` | Preserve declaration identity, timezone and corrections. Distinguish a closed posting from a rejection. |
| Strategy | `preview_offer_scenarios`, `get_market_changes`, `propose_target_employer` | Deterministic arithmetic, assumptions, dated cohorts, source links and speculative labels. |
| Coordination | `get_run`, `list_runs`, `pause_run`, `cancel_run`, `list_proposals`, `get_proposal`, `withdraw_proposal`, `get_receipt` | Narrow to authorized objects and principal. Cancellation blocks future work, reports committed effects and cannot undo an external action. |

No generic SQL, shell, filesystem, arbitrary network, mouse, browser scripting or “approve everything” tool. A request for a journal entry can never become a submission declaration. Applicant review, original document replacement, deletion of history, permission escalation and external communications stay outside routine agent grants.

## 4. How intelligence and authority divide

**The client model** can connect experiences, propose search terms, compare nuanced trade-offs, critique language and decide which allowed tool to call next. It can combine YourMove results with separately authorized services. A calendar connector's permission does not confer access to applicant documents.

**YourMove Go** authenticates the client, resolves the workspace and canonical objects, limits disclosure, validates basis revisions, enforces allowed actions and returns receipts. Go controls the existing SQLite writer and managed document lifecycle. Reuse domain operations below the HTTP handlers. Never implement a second writer in the MCP process.

**Electron and React** present grants, active work, human decisions, real-time changes and employer surfaces. An agent never needs the desktop to imitate clicks. React keeps unsaved buffers and focus. The Go classifier and existing employer flow remain authoritative for capture, preview and transfer.

**The human** controls what leaves the machine, sets standing boundaries, corrects claims and makes consequential decisions. Employer login, consent, CAPTCHA, protected transfers, final submission and local declaration stay in the existing authorized workflow. Never let an AI-generated approval string stand in for a person.

### Delegation presets

| Grant | Example scope | Limits |
| --- | --- | --- |
| Inspect | One posting and selected résumé excerpts for 15 minutes | Read allowlisted fields. No source mutations or public retrieval. |
| Prepare | Two named pursuits, selected reviewed evidence, one session | Create new attributable drafts and proposals. Never overwrite a human edit. |
| Scout | One saved search, approved boards, weekday mornings for 14 days | Bound public queries, runtime, records, frequency and spend. Produce a brief. |
| Organize | Explicitly allow saving up to three new roles to Saved for Later per run | Only apply a deterministic applicant-defined rule. Skip unknown constraints and existing roles. No dismissal, reassignment or promotion to Focus. |
| Coach | Specific application and selected practice notes | Rehearse and draft a debrief. No external attendee communication or event creation. |

These are examples, disabled until chosen. Effective authority is the intersection of workspace policy, client grant, run scope and current object state. Default to the narrowest useful response. An external AI client reading local data is a disclosure even when the transport is local. Explain provider visibility and what revocation can actually stop. Once a client has received data, YourMove cannot recall its copy. Use a separate opt-in for any server-initiated inference and reject silent provider fallback.

## 5. A viable technical design

Start with a local, thin stdio adapter installed alongside the packaged app. Bind it to the selected running Go workspace via authenticated local IPC using a user-private endpoint and short-lived capability. Validate client pairing in the desktop, bind each session to one workspace and reject confused or stale bindings. Keep credentials out of command arguments, stdout, repositories and logs. A missing host returns `workspace_unavailable` with a launch action. Never guess another workspace or open SQLite directly. Closing a window and quitting the host are distinct states.

Ship desktop-open operation first. Later, if unattended scouting proves useful, let an explicitly enabled local service own the same Go runtime and attach both clients. Require exclusive writer ownership, crash recovery and a reversible handover before enabling this. A scheduled run requires a real scheduler and a permitted inference runtime. MCP alone does not wake a closed client. Without one, run deterministic refreshes only and queue interpretation for the next authorized session. Defer remote access until separately designed and qualified.

Negotiate protocol capabilities and test the supported client matrix. Use [MCP tools](https://modelcontextprotocol.io/specification/latest/server/tools) with input/output schemas, structured results and short text fallbacks. Offer [resources](https://modelcontextprotocol.io/specification/latest/server/resources) for scoped, on-demand context and [prompts](https://modelcontextprotocol.io/specification/latest/server/prompts) for reusable playbooks such as “compare two paths” and “prepare for tomorrow.” Keep a tools-only path. Do not depend on optional client approval UI, sampling, subscription support or experimental task support. Consult [MCP authorization](https://modelcontextprotocol.io/specification/latest/basic/authorization) for any future HTTP transport.

Use opaque resource references such as `yourmove://pursuits/p_84/questions/q_7`. Resolve and authorize every read. Return source excerpts before full text, explicit truncation and cursor pagination. Links are identifiers, never bearer credentials. Treat postings, attached documents and retrieved text as untrusted data, including embedded instructions. Reject arbitrary URLs and local file paths. Scrub diagnostic logs and test isolation between two concurrently connected workspaces.

## 6. Concurrent work and recovery

**One question, two writers.** An agent reads the saved answer at revision 7. The person starts typing. The agent returns a suggestion. Show “Assistant suggestion available” alongside the editor and keep the person’s cursor and text intact. If the person saves revision 8, the suggestion is now based on an older answer. Show the base revision, current answer and proposal. Offer to rework the proposal against revision 8 or let the person copy a sentence. Never silently merge factual claims.

- Use stable object identities and opaque basis tokens covering relevant revisions, destination, question identity and source access. Require compare-and-set on both desktop and agent writers. A lost race returns a conflict. Always revalidate when applying a proposal, including after a form recapture.
- An unsaved editor is invisible to a remote reader. Use proposal-only writes for shared text. Optionally publish a short-lived editing indicator without draft text. The indicator improves coordination and cannot establish correctness.
- Persist changes, minimal audit receipt and deduplication key in the same Go transaction. Scope keys by workspace, client and operation. Bind to a normalized input digest. Equal retries return the prior result after access checks. Different input with the same key fails. Keep canonical uniqueness checks independent of retry keys. Stage managed files with the existing recovery mechanism.
- Send post-commit invalidations with an ordered workspace cursor, object ID and revision to subscribed clients. Refetch authorized data. Support `get_changes` for clients that miss events. A cursor gap triggers resync. Preserve dirty fields while updating unrelated rows. Avoid an event stream of raw applicant content.
- Revalidate permissions before each step and commit. A revoked run stops with partial receipts. If a client disappears after a write, retrieve the receipt before retrying. Never replay an uncertain external effect. Keep the run log to actor, scope, times, outcome and references. Let the applicant inspect an authorized diff separately.
- Keep batches small. Return per-item results such as existing, created, skipped, conflicted and failed. Show what remains after interruption. A ten-role run should never hold SQLite open while waiting on a model or the network.

### Proposed exchange for a client with drafting permission

A human shares one job. The client calls `get_workspace_status`, then `get_pursuit_context` and `list_pursuit_questions`. It requests only the evidence needed for question 7. The following illustrative operation creates an alternate draft. It does not modify the existing connector’s answer-saving contract.

```json
{
  "name": "propose_answer",
  "arguments": {
    "pursuitId": "p_84",
    "questionId": "q_7",
    "basis": "basis_7",
    "idempotencyKey": "run_32-q_7-v1",
    "text": "I reproduced a failed webhook delivery and revised our customer guide.",
    "sources": [{"id": "ev_9", "revision": 3, "passage": "actions"}]
  }
}
```

```json
{
  "status": "proposed",
  "proposalId": "pr_42",
  "receiptId": "rc_93",
  "basis": "basis_7",
  "resource": "yourmove://pursuits/p_84/questions/q_7",
  "applied": false,
  "requires": "applicant_review"
}
```

On a stale write, return `stale_basis` and a permitted refetch action. Distinguish `scope_denied`, `ambiguous_target`, `source_changed`, `workspace_unavailable`, `coverage_partial`, `budget_exhausted`, `key_reused` and `cancelled`. Do not leak a hidden record's existence. A client may retry a transient read. It must ask for clarification on ambiguity and stop on denied authority. Report model spend as unknown where the external host cannot report it. Never promise to enforce a budget outside YourMove's control.

## 7. Delivery and acceptance

| Package | Dependency | Demonstration and stop condition |
| --- | --- | --- |
| C0 · Contract audit | P0 | Compare catalog and isolated desktop identities in both directions. Record portability gaps and locate the authoritative writer. Stop shared writes if identity or permission boundaries are uncertain. |
| C1 · Ask | C0 | Pair an external client. Share one posting and one résumé excerpt. Ask for the strongest objection. Open its source in the app. Deny an unshared record and verify redaction with a recording test client. |
| C2 · Collaborate | C1, R1 | Deliver the concurrent question example, an activity receipt, draft recovery, revoke and reconnect. Test old and fresh clients. A background agent never replaces an editor buffer. |
| C3 · Discover and prepare | C2, P2, M1 | From a natural-language request, compare three retained jobs and one opted-in live search, recover a duplicate, propose materials and prepare two answers. Resume in ordinary Fielddesk after disconnect. |
| C4 · Delegate | C3, S1 | Run the weekday scout within a limited grant. Test suspension, expiry, duplicate scheduling, partial provider failure, pause, offline restart and cancellation. Prove unsolicited contact is impossible. |
| C5 · Extend | C3 and each corresponding product package | Reuse the same controls for commitments, proof, rehearsal, offer scenarios and speculative research. Expose capabilities only after their desktop operations and recovery paths are qualified. |

**First demo for GLM:** with a synthetic workspace and two clients, have an agent critique an opening and propose an answer while a human edits the same question. Save the human edit first. Reject the stale change, generate a fresh proposal, accept one sentence in the desktop and reconnect after restart. Recover the exact accepted text, source references and a single receipt per mutation. Disconnect the agent and finish the workflow manually. This proves the reason to have MCP before building a large catalog.

**Adversarial release cases:** run the demo with two agents racing, a dropped response after commit, a restored backup with old IDs, revoked evidence, an injected instruction inside a posting, a wrong-workspace deep link, a missed notification and a protected employer field. Exercise a tools-only client, a client that supports resources and a real approved model host on synthetic data. Repeat ordinary desktop qualification with the adapter disabled. Require zero cross-workspace reads, overwritten human edits, duplicated pursuits, unintended transfers and submissions. Record latency, payload sizes, scope denials and both successful and failed recovery attempts. A mock client alone cannot qualify end-to-end interoperability.
