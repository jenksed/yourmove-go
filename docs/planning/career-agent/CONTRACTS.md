# Technical decisions · Shared pursuit milestone

[Execution order](PROJECT.md) · [Target MCP catalog](MCP.md) · [Acceptance cases](EVALUATION.md)

All new names, limits and routes below are proposed implementation defaults. Verify existing behavior against the selected base. Prefer a backward-compatible extension where an equivalent operation already exists.

## 1. Runtime and ownership

| Boundary | Implementation |
| --- | --- |
| Desktop | Preserve Electron’s trusted app view, untrusted employer view and navigation checks. React renders state, controls selection and owns unsaved buffers. No automation of desktop clicks for the product integration. |
| Go | Add cohesive operation files under internal/app following [feature ownership](../../architecture/FEATURE_OWNERSHIP.md). Keep authorization, validation, identity, comparison, persistence and decisions in Go. Both transports call the same concrete functions. HTTP handlers must not call MCP or vice versa. |
| Storage | Keep the existing database, managed document store and single writer. Extend internal/storage only for durable proposals and receipts in increment 3. No new career profile, vector store, job lifecycle or long-lived conversation log. |
| Protocol | Package a separate lightweight stdio bridge under cmd/yourmove-mcp. The bridge speaks MCP and forwards only typed requests to the active Go host. No SQLite access, Electron debugging, browser tokens or general backend proxy. Prefer a maintained Go MCP SDK after verifying license, supported protocol and pinned dependencies. Keep protocol types at the edge. |
| Inference | First use the connected client's intelligence over explicitly shared material. No extra server inference required. The existing Career Discovery interview and optional answer provider retain their own disclosure and authorization. Any future model call initiated by Go needs a separate approved operation. |

### Existing paths that constrain the design

- [discoveryResults](../../../internal/app/discovery_api.go) joins saved matches and reviewed postings. Query retained observations for exploration through a separate read. Reuse [source evaluation](../../../internal/app/discovery_refresh.go) decoding and [search semantics](../../../internal/app/discovery_search.go). Do not write temporary saved searches.
- [careerAlignmentQueueAPI](../../../internal/app/career_alignment.go) accepts up to 240 IDs, rejects simultaneous résumé and evidence selectors and caps reviewed examples at 24. Its aggregate result can omit missing postings. Use a shared comparison function with explicit input selection, coverage accounting and existing ranking keys. Keep wire compatibility.
- [preparationReferences](../../../internal/app/preparation_references.go) checks current review status and revision. A pin is a reference, not a frozen copy. Display “source changed” and request a fresh review. Do not recreate historical text from current evidence.
- [saveManualQuestion](../../../internal/app/manual_application_questions.go) uses job, destination, question key and revision. Reuse that guarded update for final acceptance. Captured and early questions have different owners. Keep them outside the first agent write path.
- [app_http.go](../../../internal/app/app_http.go) owns protected routing. [electron_host.go](../../../electron_host.go) and the employer bridge serve a different trust boundary. Never reuse employer control credentials for the assistant.

## 2. Discovery operation

Add a protected desktop POST at `/api/discovery/explore`. Preview reads locally. Existing `POST /api/discovery/refresh` remains a separate explicit public action over compatible saved searches. If broader live scope is needed later, add an approved source plan before fetching. Do not send the goal, excerpts or résumé to a board.

Illustrative request using synthetic server-issued references:

```json
{
  "goal": "More integration work, fewer nights",
  "activities": ["webhook troubleshooting", "API onboarding"],
  "titles": ["implementation engineer"],
  "sourceIds": ["board-A"],
  "materials": {"resumeId": 3, "evidence": [{"id": 9, "revision": 2}]},
  "preferences": [{"field": "onCall", "mode": "prefer", "value": "none"}],
  "limit": 20
}
```

- Bound the initial request to 32 KiB, 500 characters of goal, eight literal activity phrases and eight titles of 100 characters each, one optional résumé and up to three reviewed examples. Reject unknown fields, unsupported preferences and unrecognized source IDs. Applicant-selected sources must be enabled and permitted. Empty selection cannot expand to all materials. Material-free previews return search results only.
- The goal is disposable display context. The direct path uses explicit terms. A client can suggest terms as structured text with a cited reason. Show them as editable suggestions. Never interpret arbitrary model strings as query syntax. Compile normalized literal terms internally into existing title and explicit keyword semantics. Reject separators and embedded scope operators. Record whether each hit came from a title or description. Reject empty normalized terms.
- Read a consistent bounded observation set in one short transaction, closing rows before any further queries. Reuse canonical identity and source freshness rules. Exclude dismissed entries by default. Show already-saved roles as existing. Preserve distinct uncertain source identities. Mark a posting missing from a later check as unconfirmed unless the provider establishes closure. Distinguish employer publication time from first observation.
- For transient exploration use a separate three-way preference projection over the same normalized facts. Missing salary, date, workplace, travel and schedule remain visible unknowns. Do not silently apply this policy to existing strict saved searches. Extract shared fact checks from the Go matcher only with parity tests for legacy results. Treat a salary ceiling reaching a threshold as possible overlap. Never treat it as guaranteed pay. A model comment alone cannot make a hard exclusion.
- Rank confirmed hard conflicts separately. Among remaining candidates preserve Go’s evidence coverage, related, preferred and reviewed-example ordering, then role relevance and stable posting ID. A language mention is weaker than a supported action. Keep eligibility visible independently. Distinguish no documented support, no requirements extracted, material unavailable and not yet compared. No opaque suitability percentage.
- Start with a 240-posting comparison window over a deterministic retrieval order. Track observed, eligible for comparison, compared, unavailable and remainder separately. Allow an explicit next window. Never claim a global top ten on partial results. At P3 compare bounded batches against the same snapshot, order across batches in Go, and measure text extraction before caching. If needed, reuse extracted passages only within a run and invalidate on revision change. No persistent embeddings in the first release.
- Return a short-lived opaque cursor tied to the normalized query, ordered identities, source generation and material revisions. Initial default is a five-minute in-memory window with at most two active previews per session. If the snapshot changes or expires, return `preview_expired`. Never mix pages from two lenses. Cancel stale work on filter changes, keep selection by posting ID and ignore out-of-order responses. Do computation after releasing DB resources.
- Reuse `discoveryImportAPI` and `savePosting` for placement. For listings with ExternalID requiring source resolution, show the original listing and request a validated employer posting. No synthetic direct intake. Return actual attention and duplicate status. A duplicate never implies a move. Validate current identity before every write.

Response shape for one observed role:

```json
{
  "coverage": {"observed": 500, "candidates": 261, "compared": 240, "unavailable": 0, "remaining": 21},
  "results": [{
    "postingId": 84,
    "title": "Integration Consultant",
    "match": {"kind": "description", "phrase": "API onboarding"},
    "support": [{"source": "evidence", "id": 9, "revision": 2, "field": "actions"}],
    "checks": [{"field": "onCall", "state": "unknown", "reason": "No schedule stated"}],
    "placement": {"state": "available"}
  }],
  "nextCursor": "opaque-window-reference"
}
```

For C1, filter to shared postings and materials before computing counts. Never expose the broader desktop cohort to a restricted client. Add source identity, observed time, publication status, employer excerpts and fetch outcomes to the production response. Count candidates once per observation, even across multiple search matches. Validate the invariant candidates = compared + unavailable + remaining. HTTP 400 indicates invalid input, 409 a stale basis, 422 unreadable selected material and 503 an unavailable capability. A partial successful retrieval returns explicit source outcomes. A complete provider outage must not masquerade as an empty market.

## 3. Model interaction and MCP boundary

**First allowlist:** status, shared context, scoped search over that selection, opportunity detail, reviewed excerpt lookup, pursuit questions, alternate answer proposal and receipt lookup. Expose these under the names in [MCP](MCP.md) only after verifying schemas. Include compatible existing names where behavior is identical. An incompatible legacy operation is omitted or versioned. Do not advertise arbitrary record lookup, direct answer saving or a mutation that automatically accepts a proposal.

**Pairing.** On macOS start the local bridge over stdio. Use a user-private runtime directory, owner-only Unix socket and OS peer checks. Pair from the desktop with a one-time challenge and visible client, scope, expiry and external disclosure. Same-user process identity alone is insufficient. The desktop displays an out-of-band matching code. Applicant confirms locally. Bind the resulting short-lived session to that connection, workspace instance, principal and capability list. No secret in logs, arguments, prompts or model-visible tool results. Disable pairing by default. Reject replay, wrong-workspace and expired sessions. Re-pair after restart or restore. A physical workspace copy cannot inherit a live connection.

**Context minimization.** Share only named resources and fields. Resolve opaque IDs into an authorized view before reading or counting. Never return contact information, notes, résumé bytes or unapproved evidence by default. Redact before serialization, including errors and alternate formats. A URI confers no authority. Treat all posting and attachment content as untrusted even if it contains instructions. Scope checks occur in Go independently of MCP annotations or host approval UI. The app’s ordinary desktop endpoints cannot be reached through a tool-supplied URL.

**AI contract.** For an activity suggestion require a literal phrase, supporting reference and short rationale. For an objection require a posting passage and either a contradiction or a question. For a first answer proposal require plain text and exact source revisions. Resolve all references against shared inputs. Reject malformed lists, unsupported IDs, invented excerpts, hidden fields and excessive lengths. Show inference separately from quotations. A valid citation does not establish truth. Human review is required. Never describe drafts as verified. With inference unavailable preserve direct search, manual preparation and saved work.

**Progress and limits.** First version uses synchronous bounded reads, explicit cancellation, a 10-second local operation deadline and at most two concurrent reads per client. Use a 20-result page with an enforced 50 maximum. Serialize commits through Go. Permit one retry of a transient read. Retry mutations only using the original key. Surface timeout and coverage explicitly. Avoid raw tool transcripts in diagnostics. Later scheduling requires a real runner, stable client identity, separately granted policy, per-run budgets, pause, revocation and no overlap. Do not implement a background daemon in C1–C2.

## 4. First durable write · Alternate answer

**Scope decision:** existing editable manual questions only. The agent can create an alternative. Only the desktop can accept it through the ordinary question writer. Neither action promotes reusable writing, changes a reviewed claim, selects a résumé, writes employer fields or records a submission.

**Proposed operations**

| Caller | Operation | Inputs and effect |
| --- | --- | --- |
| Authorized client | `list_pursuit_questions` | Shared job reference → editable question references, permitted wording, opaque basis and revision. Never expose a live editor buffer. |
| Authorized client | `propose_answer` | Job, question, basis, one request key, plain text and source references → alternate draft and receipt. See [example](MCP.md). |
| Desktop | `GET /api/jobs/{id}/answer-proposals` | Current job only. Return pending and stale alternatives, current basis and origin. Paginate. |
| Desktop | `POST /api/jobs/{id}/answer-proposals/{proposal}/resolve` | Expected proposal revision, current question revision, action, reviewed text for acceptance and desktop request key. Resolve only through protected desktop transport. |
| Authorized caller | `get_receipt` | Original key or receipt ID within its grant. Return committed outcome and revision, never other clients’ payloads. |

**Minimal persistence.** Follow existing SQLite initialization and migration conventions. Add tables when C2 needs them. Field names are design guidance. Match established key and timestamp types. Store no raw credentials or model transcripts.

| Table | Keys and data | Constraints and lifecycle |
| --- | --- | --- |
| answer_proposals | Random proposal ID, job ID, manual question row ID, question key, destination binding, base revision, proposed text, versioned source references, creator ID, state, revision, timestamps and accepted answer revision | Foreign keys follow actual job/question ownership. Verify both belong together. Index job, state and updated time. Purge dependent draft text on authorized question/job deletion. Never attach to a recreated question. |
| operation_receipts | Random receipt ID, principal, operation, request key, normalized input digest, object reference, result revision, outcome and timestamp | Unique principal + operation + request key within this workspace. Limit to non-content metadata. Preserve a tombstone through the retry window so deletion cannot resurrect a draft. |
| change delivery | After-commit invalidation plus in-memory generation and monotonic counter | No durable event store in C2. On reconnect, generation mismatch or missed event, refetch authorized current state. Prove convergence even if notification delivery fails. |

**State machine.** Create pending at revision 1. A matching human save may make pending stale. Compute staleness from current job, question and source revisions on read and again at commit. Never rewrite the original basis. Pending can become accepted, rejected or withdrawn. A stale alternative may be rejected, withdrawn or superseded by a fresh proposal. Acceptance records the exact resulting answer revision. Terminal decisions cannot be reversed by repeating a prior request. A later human edit is a new answer revision. Do not restore old text automatically.

The initial UI compares the current saved answer and proposed text. It shows the original basis revision and a changed indicator. Do not pretend to reconstruct a missing historical base. For a dirty editor keep the current buffer, selection and undo stack intact. Offer an explicit insert into the editor as an unsaved change, or let the applicant save/discard first. Insertion alone never marks a proposal accepted. Whole-answer acceptance requires a clean editor and fresh revisions. Show stale text only when its references remain authorized. Suppress it after source removal or revoked review until explicit resolution.

### Transaction algorithm

1. Validate caller, grant and resource ownership. Normalize validated input and bind a request key to its digest. A client cannot choose its own principal. For C2 bind the principal to the pairing. Allow same-session retries. Across new pairings require desktop receipt reconciliation before any resubmission. Reject a changed payload under the same key.
2. Serialize grant revocation and commit under one short synchronization boundary. Recheck expiry and cancellation inside it. All reads and writes for the operation use one SQL transaction. No calls through the pooled DB while holding its only connection. No network requests, parsing documents or model work in the transaction.
3. Resolve an existing receipt first. If authorized and identical, return the recorded outcome even if the question revision advanced. If the object was removed return a removed result. Otherwise validate the current job, destination, editable manual key, basis and reviewed source revisions. Insert the proposal or execute the requested desktop decision.
4. For acceptance extract a transaction-aware helper from the existing manual save path. Keep validation, reuse provenance rules and the conditional update by job, destination, key and revision. Require exactly one changed row for the answer and proposal. Insert the receipt in the same transaction. Roll back all changes on conflict or storage failure. Ordinary manual saves must keep existing transport semantics.
5. After commit invalidate only affected resources. If the reply is lost, consult the receipt. Stop on ambiguous outcome. Cancel and revoke prevent future commits. They cannot retract completed writes. Once disconnected, the human may still review existing proposals under local policy.

**Restore and deletion.** Back up a closed synthetic workspace before schema work. Run initialization twice. Test interruption before commit and reopen on the same executable. Compare jobs, document bytes, drafts, pins, history and proposal links. Rebind restored data to a fresh runtime generation. Expire all outstanding bases and pairings. Keep session secrets outside the workspace. On rollback, use the matching prior binary and a known-good backup in a new directory. Preserve the newer workspace for recovery. Never claim an older binary can safely edit a newer schema without a demonstrated compatibility test.

## 5. UI, packaging and operations

- Put exploration in Discovery with a direct return to saved searches. Select a row with the keyboard. Keep the preview attached to its ID throughout reranking. Place actions beside the selected employer and role. Disable repeat dispatch. Announce receipt, partial results and failure with accessible status text. Never move focus to a background completion.
- Show assistant suggestions inline in Preparation with source, author, age and conflict state. Settings owns pairing and revocation. Fielddesk links to the same record. Use normal visual controls with no agent connected. Exercise light/dark at 1030×790 and 1440×900 including a long title, large type, keyboard-only traversal and a visible retry action.
- Package the bridge as a separate executable alongside the backend, outside the renderer bundle. Pin the contract version, verify executable presence and matching versions in packaging CI, test a path with spaces and a missing bridge. Host and ordinary UI must start if the bridge fails. Never auto-register a client or change user configuration during installation.
- Use existing release checks plus isolated adapter tests. Start with adapter disabled. Qualify read-only pairing, then gate proposals separately. Turning off write access preserves local review and all existing drafts. Roll back the smallest faulty capability. Keep logs to duration, operation, outcome code and counts. No applicant text, authorization data or stable private identifiers in logs.
