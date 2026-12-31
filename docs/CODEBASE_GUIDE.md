# YourMove Go — Codebase Field Guide and Repository Cleanup Plan

The source map covers the Electron mainline candidate and the retained local browser and Wails entry points. Dated reports in `docs/implementation/` describe particular qualification artifacts.

## What this guide is for

Find the smallest correct set of files for a change; understand how a user action reaches data or Chromium; make and test changes manually; and improve the public repository without dragging an active product through a speculative architectural rewrite.

## The mental model

```text
Electron → protected Go backend ┐
Browser main.go ──────────────────┼── app.New(Config) → internal/app.App
macOS Wails desktop.go ────────────┘           │
                         HTTP handlers + HTML templates
                                    │
                       feature/domain operations
                         /                  \
                SQLite + files      sessionHost (memory)
                                           │
                                  Chromium Session (CDP)
                                           │
                                     Employer form
```

- `electron/main.cjs` owns the trusted React host and separate employer Chromium view. It starts the bundled Go backend. `electron_host.go` connects the protected Go transport and the scope-checked Electron browser bridge.
- `main.go` (`!desktop`) runs a local HTTP server on `127.0.0.1:3000`.
- `desktop.go` (`desktop && darwin`) embeds that same HTTP application in Wails and supplies native file dialogs and browser launching.
- `internal/app/app_http.go` defines `App`, routes, and local request-host/origin checks.
- `internal/app` owns application implementation and its tests. Root Go files only bootstrap browser/Wails execution and embed resources; the established internal packages remain dependencies of the application.
- The browser and Wails entry paths call `app.New(app.Config{…})`, then `Handler()` for browser mode or `DesktopHandler()` for Wails. `Close()` terminates managed browser sessions; the entry point closes its database afterward. Only Wails receives the native file-dialog/browser callbacks.
- Root `assets.go` embeds `templates/`, `static/`, and the single editable `prompts/cover_letter.md`. Entry points pass those filesystems and instructions to `app.New`; construction parses each page with its shared partials once and returns an error for invalid templates. Production needs no repository working directory. Tests initialize the same resources explicitly from repository fixtures in `internal/app/resources_test.go`.
- `templates/*.html` are **server-rendered**; `static/ui.js` and `static/inspection.js` add enhancement and polling. Go POST handlers remain the mutation authority.
- SQLite and document bytes are durable; an open employer `sessionHost`/Chromium state is not durable across process exit.
- `internal/platforms` fetches *job-posting metadata*. `internal/application/providers` retrieves *public application requirements* (Greenhouse question definitions; Ashby's documented posting API exposes no application questions — early Ashby questions come only from the read-only rendered preview). `internal/application/browser` observes the *live employer page*. `internal/application/browser/chromium` launches Chromium and performs CDP reads/writes. These are four different purposes. Discovery never happens automatically: public/early discovery and managed capture each require an explicit applicant action, and neither grants transfer authority.

| Mainline workflow | Start here |
| --- | --- |
| Discovery and Career Navigator | `internal/app/discovery_*.go`, `internal/app/career_alignment.go`, `frontend/src/features/discovery/` |
| Public employer board/feed intake | `internal/platforms/discovery*.go` and the relevant per-provider adapter |
| Fielddesk and canonical posting intake | `internal/app/opportunities_api.go`, `internal/app/single_intake.go`, `frontend/src/features/opportunities/` |
| Résumé files and reviewed evidence | `internal/app/resumes.go`, `internal/app/career_evidence.go` |
| Preparation and retained references | `frontend/src/features/application-workspace/`, `internal/app/workspace_writing_api.go`, `internal/app/preparation_references.go` |

## One request, end to end

### Opening the Prepare workspace

1. `GET /jobs/{id}` is registered in `internal/app/app_http.go`.
2. `internal/app/handlers.go: jobDetail` loads the job and related records for the workspace.
3. `internal/app/application_handlers.go` defines the `jobWorkspace` view data; `internal/app/application_continuation.go: summarizePreparation` derives the next action without transferring anything.
4. `templates/job.html` renders the existing state, including exact transfer scope and the appropriate form.
5. `static/ui.js` controls tabs, question focus, dirty editing and other browser-side conveniences; `static/inspection.js` polls for new observations without silently discarding unsaved changes.

### Clicking Fill application / Continue application

1. Form POST to `/jobs/{id}/continue` → `internal/app/application_continuation.go: continueApplication`.
2. It validates the saved destination, parses the displayed `include_resume`, `include_letter` and `include_answers` flags, and independently calls:
   - `internal/app/browser_handlers.go: resumeHandoffCommand`;
   - `internal/app/cover_letter_transfer.go: coverLetterCommand`;
   - `internal/app/application_answer_transfer.go: answerTransferCommand`.
3. Each subcommand rechecks its own material identities, hashes/revisions, destination, current eligibility and active session; it **arms** its operation, not a blanket application submission.
4. `internal/app/browser_session.go: sessionHost` starts/owns the browser and its polling watcher. The watcher invokes `tryResume`, `tryContacts`, `tryCoverLetter` and `tryAnswers` as eligible.
5. `internal/application/browser/chromium/*` evaluates the current employer page and performs the actual CDP operation while preserving manual values and avoiding unsafe replay.
6. Individual observed results flow back to `browserRunState` and the Prepare UI. **Selecting a document or filling a field is not proof the employer accepted or submitted the application.**
7. `POST /jobs/{id}/submit` is a distinct user-confirmed *local record*; no YourMove operation automatically submits the employer application.

### Persistence and restarting

- `internal/storage/paths.go: storage.ApplicationStorage` selects an absolute workspace location, normally `~/Library/Application Support/YourMove` on macOS, or the `YOURMOVE_DATA_DIR` override, and handles legacy database migration.
- `internal/storage/sqlite.go: storage.OpenDB` uses one SQLite connection and creates/upgrades the schema through private initialization logic.
- `internal/app/jobs.go`, `internal/app/resumes.go`, `internal/app/candidate_profile.go`, `internal/app/cover_letters.go`, `internal/app/application_answers.go`, `internal/app/reusable_answers.go`, and `internal/app/application_inspections.go` read/write their durable records.
- `internal/app/answer_library.go` stores independently curated snapshots. `internal/app/answer_library_handlers.go` owns promotion, listing, editing, and deletion. `internal/app/answer_library_search.go` indexes and ranks only those snapshots; `internal/app/application_answers.go` attaches a bounded, read-only related-writing view to supported active narrative questions.
- `internal/app/career_evidence.go` stores applicant-curated experience records independently of jobs and answers. `internal/app/career_evidence_handlers.go` owns drafts, revision-checked editing/deletion, and explicit applicant review. The `career_evidence` table has no job or Answer Library foreign key; source writing is retained as a text snapshot. `reviewed` means the applicant confirmed the content, not that another party verified it.
- Stored resumes live in a separate `resumes/` directory within the workspace. Back up the database **and** that directory together, with the app stopped.

The main persisted records map to these tables and files:

| Data | Persistence location |
| --- | --- |
| Opportunities and selected resume | `jobs` table in SQLite |
| Resume metadata and bytes | `resumes` table plus files in the workspace `resumes/` directory; bytes are checked by SHA-256 |
| Candidate information and approval | The single `candidate_profile` row in SQLite |
| Cover-letter drafts | `cover_letters` table, including draft text and source resume/job hashes |
| Observed application form | `application_inspections`, `application_fields` and `application_steps` store observed structure, not a live browser session |
| Employer answers | `application_answers` stores job/destination/provider-specific answers; `reusable_answers` stores separately approved employer-scoped answers |
| Curated prior writing | `answer_library` stores user-promoted question-and-answer snapshots with source context, source revision, and an independent library revision |
| Applicant-curated experience | `career_evidence` stores situation, actions, optional context/tools/outcome, explicit outcome state, source snapshot, applicant review status, revision, and timestamps; it has no job or Answer Library foreign key |

### Answer Library data flow

- Promotion loads the saved answer and current stored inspection identity on the server. The library row contains its own question/answer copy and source metadata, without a `jobs` foreign key; deleting the job therefore preserves the curated copy.
- Editing or deleting a library row changes only that row. Re-promoting the same unchanged job/destination/provider/question/revision returns the existing copy. A newer saved source revision creates a separate snapshot instead of overwriting library edits.
- Startup adds normalized question and answer token columns to older Answer Library tables and backfills only rows already present in `answer_library`. It does not scan or promote `application_answers`.
- `answer_library_search.go` ranks the original question more heavily than bounded answer-token support and phrase overlap. Prepare renders at most three excerpts for eligible narrative questions. Full answer content is fetched only after the user expands a suggestion, from the local content route.
- The **Use as starting point** POST revalidates the current active question and source library ID, then returns a local JSON copy. Browser code places it into the current textarea as unsaved text; the normal Save answer locally form remains responsible for persistence. The Answer Library is not consulted by `resolveApplicationAnswer`, `reusable_answers`, or browser transfer authorization.
- Explicit library search posts its query in the request body so it does not appear in the URL. Results retain the original question and source context and link to a server-rendered full entry for manual reading/copying without JavaScript.
- Creating Career Evidence from a library entry stores an independent snapshot of the original question, writing, and source labels. The applicant rewrites that material into situation, actions, and any actual outcome; the server does not extract claims. Repeated creation while the evidence record exists opens that same draft, and deleting either record does not cascade to the other.

### Question Workbench writing references

- `internal/app/application_answers.go: prepareQuestions` requests Answer Library matches and Career Evidence matches independently for active application questions. Each retrieval failure is logged without question or answer content and does not stop preparation.
- `internal/app/career_evidence_search.go` loads at most 1,000 recently updated reviewed records once per preparation, reuses Answer Library tokenization and stopwords, and ranks title, context/actions, and technology overlap deterministically. It returns at most two entries per eligible narrative question and does not combine its score with previous-writing matches.
- The Career Evidence section in `templates/job.html` is read-only reference material. It renders action excerpts, actual/unknown/not-recorded outcome status, and complete evidence with any source-writing snapshot inside native `<details>`. Its manage link opens separately; no evidence is copied into the application editor.
- Saving an employer answer remains the explicit `/jobs/{id}/answers/save` action. Career Evidence is not part of answer resolution, approved profile data, transfer scope, employer form submission, or AI provider input.

- An app restart does not restore an in-memory employer browser session, its unsubmitted form changes or its last transient transfer statuses. Never make a UI promise to the contrary.

## What to edit, by goal

| You want to change… | First file to inspect | Follow into… | Minimal verification |
| --- | --- | --- | --- |
| Opportunity list appearance | `templates/jobs.html` | `internal/app/ui_pages.go`, `static/styles.css`, `static/ui.js` | render test + open `/jobs` |
| A field on a job | `templates/job.html` | `internal/app/handlers.go: editJob`, `internal/app/jobs.go`, `internal/storage/sqlite.go` if persisted | add/edit/restart on isolated data |
| Batch URL import limits/duplicates | `internal/app/intake.go` | `internal/app/intake_handlers.go`, `internal/app/intake_test.go` | repeated/invalid URL import |
| Posting title/company/description fetch | `internal/platforms/*` | `internal/app/handlers.go: fetchPostingDetails`, `internal/app/enrichment.go` | platform tests + actual supported posting if safe |
| Queue / next-job ordering | `internal/app/triage.go` | `internal/app/ui_pages.go`, `internal/app/application_continuation.go: nextApplication` | synthetic mix of ready/closed/applied jobs |
| Role-family suggestion | `internal/app/role_families.go: matchResume` | `internal/app/family_handlers.go`, `templates/families.html` | family match tests; no silent resume reassignment |
| Resume import/change | `internal/app/resumes.go` | `internal/app/application_handlers.go`, `templates/resumes.html`, `templates/job.html` | stored bytes/hash, selection and restart |
| Candidate facts / approval | `internal/app/candidate_profile.go` | `internal/app/inspection_handlers.go`, `internal/app/application_answers.go` | approval and resolution tests |
| Cover-letter prompt/provider | `prompts/cover_letter.md`, `internal/app/cover_letters.go`, `internal/coverletter/provider/providers.go` | `internal/coverletter/provider/subscription.go`, `templates/job.html` | provider test + saved draft untouched on error |
| Letter editing or save behavior | `internal/app/cover_letters.go` | `templates/job.html`, `static/ui.js`, `internal/app/desktop_redirect.go` | save/reopen/Unicode/error recovery |
| Letter attachment/text fill | `internal/app/cover_letter_transfer.go` | `internal/app/browser_session.go`, `chromium/cover_letter.go`, `chromium/attachment.go` | controlled fixture checks exact content and repeat-upload suppression |
| Employer question preparation | `internal/app/application_answers.go` | `internal/app/reusable_answers.go`, `templates/job.html`, `static/ui.js` | identity/revision/option/explicit override checks |
| Field-role classification question | `internal/app/application_field_classification.go` | `internal/app/application_answer_policy.go`, `docs/architecture/APPLICATION_FIELD_CLASSIFICATION.md` | classifier test + qualification fixture; never duplicate rules in React or another Go subsystem |
| Questions workflow / unsupported posting | `internal/app/workspace_writing_api.go` | `internal/app/workspace_continuation_api.go`, `frontend/src/features/application-workspace/WritingSection.tsx` | `ownsPosting` gating, dimmed UI with guidance, preserved Previous writing |
| ATS support by operation | `docs/implementation/ats-platform-integration-notes.md` | `internal/application/browser/posting.go`, `internal/platforms/*`, `internal/application/providers/*` | intake ≠ discovery ≠ capture ≠ Fill; update the matrix when support changes |
| Curated previous writing | `internal/app/answer_library.go`, `internal/app/answer_library_search.go` | `internal/app/answer_library_handlers.go`, `templates/answer_library.html`, `templates/job.html`, `static/ui.js`, `internal/storage/sqlite.go` | promotion identity, deterministic retrieval, independent lifecycle, unsaved starting point |
| Employer answer transfer | `internal/app/application_answer_transfer.go` | `internal/app/browser_session.go`, `chromium/answer.go` | controlled fixture controls, manual value preservation |
| How one-click continuation is composed | `internal/app/application_continuation.go` | `internal/app/handoff_state.go`, `internal/app/application_handlers.go`, `templates/job.html` | exact flags and independent partial failures |
| Browser start/stop/recovery | `internal/app/browser_handlers.go` | `internal/app/browser_session.go`, `chromium/chromium.go` | isolated browser session and recovery checks |
| Employer field detection | `internal/application/browser/inspect.js` | `observation.go`, `internal/app/application_inspections.go`, `schema/schema.go` | browser observation fixtures |
| ATS field-mutation logic | `internal/application/browser/chromium/answer.go`, `contact.go`, `attachment.go` | `chromium.go`, `posting.go` | controlled browser fixture; never use a live submission as a test |
| Desktop-only navigation or origin handling | `internal/app/desktop_redirect.go` | `desktop.go`, `internal/app/app_http.go` | desktop-tagged tests + macOS manual route |
| Native file save/export | `internal/app/desktop_export.go` | `internal/app/attachment_downloads.go`, `internal/app/application_handlers.go`, `desktop.go` | native Save/Cancel and exact exported bytes |
| App data directory / legacy import | `internal/storage/paths.go` | `internal/storage/sqlite.go`, `internal/app/resumes.go` | synthetic workspace; confirm normal data untouched |

## How to make one manual change without getting lost

1. **Choose an observable behavior.** Example: after saving a resume, stay on Prepare.
2. **Find the UI control.** Search `templates/job.html` for `action="/jobs/` or `Save resume`; identify the exact HTTP method/path and field `name=` attributes.
3. **Find its registration.** Search `internal/app/app_http.go` for that route; open the handler, not the entire repository.
4. **Find where the decision is made.** For a redirect, start in `internal/app/application_handlers.go: setJobResume`. For a presentation label, start in `internal/app/application_continuation.go` or `internal/app/handoff_state.go` rather than modifying browser logic.
5. **Check the state owner.** Does it change SQLite data, a temporary `sessionHost` operation, or a view-only projection? Make the change in the owner, not in three duplicated displays.
6. **Make the smallest edit; preserve posted field names and identity/revision checks.** Native Wails GET redirects are specially adapted; changing redirect destinations can affect `internal/app/desktop_redirect.go`.
7. **Run targeted tests, then broader tests if needed.** Exercise the real browser/desktop path for visual or host-sensitive behavior, with isolated data.
8. **Read the diff.** Confirm no incidental changes, private data or build artifacts. Commit only the intended unit.

Useful commands from the repo root:

```sh
rg -n 'Save resume|/jobs/\{id\}/resume' templates internal/app/app_http.go internal/app/application_handlers.go
rg -n '^func .*setJobResume|^func .*jobDetail' --glob '*.go'
git diff --check
git diff --stat
go test ./...
go test -tags desktop ./...   # on supported macOS toolchain
```

### A persistent, isolated development environment on macOS

A normal `go run .` uses the real default YourMove workspace, and a first launch can consider a legacy `jobs.db` in the current working directory. For manual practice, build once, then run from a clean runner directory with a **different persistent data directory**:

```sh
mkdir -p /tmp/yourmove-go-manual-runner
go build -o /tmp/yourmove-go-manual-runner/yourmove .
(cd /tmp/yourmove-go-manual-runner && \
  YOURMOVE_DATA_DIR="$HOME/Library/Application Support/YourMove-Manual-Dev" \
  ./yourmove)
```

This intentionally does **not** start the Wails window; it opens local browser mode at `http://127.0.0.1:3000`. Use the same `YOURMOVE_DATA_DIR` on subsequent runs to retain experiments. Do not use that path for automated qualification involving destructive data fixtures. Run the app under the exact Go toolchain declared in `go.mod` (currently Go 1.27.3). Do not run two instances against the same managed Chromium/session workflow.

For a native-only change, verify `go test -tags desktop ./...` and `go run -tags desktop .` on macOS with an explicitly isolated workspace. Wails behavior is not fully proven by an ordinary browser request.

## The most important boundaries to preserve

- **UI rendering ≠ authority.** A hidden input/value in a form isn't sufficient: the Go POST handler must validate the current job, destination, content identity and revision.
- **Local save ≠ employer transmission.** Editing a letter or answering a question in YourMove must not automatically send it to an employer.
- **Browser-selected file ≠ employer acceptance.** Keep the observed outcome language honest.
- **Employer completion ≠ local recording.** The user submits in the employer browser; YourMove records the user's confirmation separately.
- **Persistent record ≠ active browser session.** An SQLite answer can survive restart; the same Chromium tab and in-memory operation cannot be assumed to.
- **Manual correction takes precedence.** Browser mutation should preserve existing values when ambiguous or manually filled.
- **Field role is intrinsic to the control.** `classifyApplicationField` (`internal/app/application_field_classification.go`) is the only authority for profile/question/document/employer-only/unsupported decisions. Never re-derive roles from values, saved approval, provenance, or history. Authoritative reference: `docs/architecture/APPLICATION_FIELD_CLASSIFICATION.md`.
- **A captured question is not a Fill target.** Transfer eligibility (`ReadyAnswers`, `pendingAnswers`), explicit authorization (displayed scope + revision hash), and browser-side revalidation are separate gates owned by `application_answer_transfer.go`, `application_continuation.go`, `workspace_continuation_api.go`, and `browser_session.go`. Profile/contact Fill and answer Fill are independent operations.
- **Unsupported postings disable managed capture.** `browser.OwnsPostingURL` gates live preparation and browser routes; Questions exposes `ownsPosting` and React dims capture while preserving saved writing. Dimming is not a complete manual-preparation fallback (no manual question-creation workflow exists yet).

## Repository cleanup: recommended order

### Pass 0: Protect and inspect before changing anything

```sh
git status --short
git branch --show-current
git ls-files > /tmp/yourmove-tracked-files.txt
git diff --stat
git diff --check
```

Back up the **real application workspace** separately from Git before storage/migration experiments. Do not `git clean -fdx`, reset, squash, or delete worktrees while any pending branch/data recovery matters. Treat history and private evidence as separate concerns.

Check for accidentally tracked `.db`, `.db-wal`, document files, cached browser profiles, `.env`, logs, screenshots, provider requests/responses, or applicant content. Keep local evaluation evidence and machine-specific agent/editor settings out of commits unless they are deliberate, sanitized repository fixtures. `.gitignore` does not untrack already committed files; if any sensitive data was ever committed, deleting it from HEAD alone does not remove it from history.

### Pass 1: Make the public entry point truthful

1. Keep the supplied marketing illustration as the README's primary visual. Add an application screenshot only when it is a real capture with synthetic or redacted data, and label it clearly.
2. State *exactly* what users can run/download. Do not imply a signed installer exists if one has not been published.
3. Describe supported employer workflows as qualified per feature; do not equate page metadata support with safe form-filling support.
4. Provide simple developer orientation: where routes are, how to run tests, where data is saved, and how to build safely.
5. Add a clear `LICENSE` **only after choosing the intended grant of rights**; don't call an unlicensed repo open source.
6. Keep the Go module identifier and internal imports aligned with the canonical repository path, `github.com/jenksed/yourmove-go`. A module-path change should update imports in production and test files together, without changing package names or dependencies.

### Pass 2: Reduce contradictory documentation

- `docs/history/WAILS_COMPAT.md` retains the historical Wails compatibility spike; verify any actionable claims against current source and developer guidance before reusing them.
- `docs/history/UI_WORKBENCH.md` retains the historical workbench notes. Active design guidance lives in `docs/design/`, with repository navigation in this guide.
- `docs/design/application-workbench-v1.md` is a proposal, not an implementation contract. Keep that status visible if the design is retained.
- Keep date-stamped implementation and qualification reports under `docs/implementation/` as historical records. Use this guide and `docs/RELEASE_CHECKLIST.md` for current architecture and release status; do not treat an old report as a current site-compatibility claim.
- Keep current-user and developer entry points clear: `README.md`, `docs/TRY_IT.md`, `docs/FEEDBACK.md`, `docs/RELEASE_CHECKLIST.md`, and this guide. Keep dated implementation records separate from current instructions.
- Graft is an optional navigation accelerator. This guide, ordinary Go tooling, `rg`, and direct source inspection are sufficient for development without it.

### Pass 3: Improve file hygiene, not package count

- Add focused ignores for local `.env` files, SQLite sidecars/DBs, private resume data directories, platform junk, logs, temporary exports, test output and `.app` build artifacts. Don't blanket-ignore test fixtures, deliberately checked-in assets, PDFs or DOCX files that tests need.
- Verify `.github/ISSUE_TEMPLATE` privacy warnings and add a minimal issue/feedback entry point if the repository expects reports.
- Add a small CI job running `go test ./...` when the declared Go version is available on the runner. Run desktop-tagged tests on an appropriate macOS runner only if it is a maintained supported path. The goal is a reliable signal, not a large matrix.
- Keep the root entry points small and application implementation in `internal/app`. Established `internal/*` packages already provide focused boundaries; add packages only for a concrete need.
- If you do split a large file, split **by responsibility and caller workflow**, initially within the same package. Example: `internal/app/resumes.go` currently mixes document parsing/identity, registry operations and confirmed submission history. `submissions.go` is a credible low-risk separation within `internal/app`, but only if you're actually editing that area. Avoid broad file moves while stabilizing application throughput.

### Pass 4: Validate the public result

```sh
gofmt -w <changed-go-files>
go test ./...
go test -tags desktop ./...   # supported macOS host
git diff --check
git status --short
```

Review rendered README links, issue templates, sample commands, release claims, and a clean checkout / clean data-dir startup. Check tracked files rather than trusting `.gitignore` alone. Keep repo-document cleanup in separate commits from runtime behavior and Go module rename.

## What not to do

- Do not expand the application relocation into speculative domain-package extractions.
- Do not rename route paths, form `name=` attributes or Wails redirect targets during cosmetic cleanup.
- Do not merge `internal/platforms` and `internal/application/providers`; they serve different information boundaries.
- Do not replace SQLite with a repository abstraction or introduce a general state machine because there are several status fields.
- Do not remove regression fixtures or tests solely to reduce file count.
- Do not delete old docs before checking what is linked from the README and GitHub issues.
- Do not conflate a passing Go unit suite with a native Wails or real employer acceptance test.

## Practical control trace: save an employer answer

Use this path to follow one visible control through the application:

1. Find the rendered answer form in `templates/job.html` and its `POST /jobs/{id}/answers/save` action.
2. Find that route in `internal/app/app_http.go` and the handler `internal/app/application_answers.go: saveApplicationAnswer`.
3. Follow answer preparation and source selection through `prepareQuestions` and `resolveApplicationAnswer` in the same file, with approved profile fields in `internal/app/candidate_profile.go` and reusable answers in `internal/app/reusable_answers.go`.
4. Confirm the per-job answer is written to `application_answers` in SQLite. Employer transfer is a separate action handled by `internal/app/application_answer_transfer.go` and the browser session.
5. Use `internal/app/application_answers_test.go` or `internal/app/question_workbench_test.go` for focused local verification, then run the broader suite when appropriate.

---

## File index after application relocation

These descriptions are navigation hints checked against the relocated source; refer to source before editing. Files suffixed `_test.go` verify behavior and should normally be changed only when the intended behavior or fixtures change.

### Root Go bootstrap and resources (4 production files; 0 test files)

| File | Role |
| --- | --- |
| `assets.go` | Embed templates, static files and cover-letter writing instructions |
| `desktop.go` | macOS/Wails desktop entry, native window and file dialogs |
| `desktop_probe.go` | Opt-in diagnostic probe for Wails request bodies |
| `main.go` | Non-desktop entry point and localhost HTTP server |

### Application implementation (36 production files)

| File | Role |
| --- | --- |
| `internal/app/ai_handlers.go` | AI connection/setup presentation |
| `internal/app/app.go` | Application configuration, template initialization, handler API and session cleanup |
| `internal/app/app_http.go` | App composition, HTTP routes and local-request defenses |
| `internal/app/application_answer_transfer.go` | Scoped prepared-answer authorization and session transfer |
| `internal/app/application_answers.go` | Observed question identity, answer resolution, local editor and saving |
| `internal/app/application_continuation.go` | Exact scoped continuation composition and next-application action |
| `internal/app/application_handlers.go` | Job workspace view structs; documents, resume selection and submission endpoints |
| `internal/app/application_inspections.go` | Persistent definitions-only application inspection records |
| `internal/app/attachment_downloads.go` | Saved cover-letter HTTP download |
| `internal/app/attachment_names.go` | File naming for saved downloaded documents |
| `internal/app/browser_handlers.go` | Managed browser actions, status, start/recheck/close and resume command |
| `internal/app/browser_session.go` | Active browser ownership, session watcher and transfer execution |
| `internal/app/candidate_profile.go` | Candidate profile model and persistence |
| `internal/app/cover_letter_document.go` | Saved-letter PDF creation and content hash |
| `internal/app/cover_letter_transfer.go` | Letter transfer authorization, staging and session execution |
| `internal/app/cover_letters.go` | Cover-letter draft persistence, source evidence, generate/save handlers |
| `internal/app/deletion.go` | Job deletion with history integrity |
| `internal/app/deletion_handlers.go` | Single and batch delete HTTP actions |
| `internal/app/desktop_export.go` | Trusted Wails Save dialog and exact file export |
| `internal/app/desktop_redirect.go` | Trusted Wails request origin and safe POST-to-GET redirect adapter |
| `internal/app/enrichment.go` | Background (in-process) posting-metadata enrichment worker |
| `internal/app/enrichment_handlers.go` | Enrichment page and actions |
| `internal/app/family_handlers.go` | Role-family and utilities HTTP endpoints; local form helper |
| `internal/app/handlers.go` | Jobs pages, job workspace assembly, job edits and posting refresh |
| `internal/app/handoff_state.go` | Browser result summary for presentation |
| `internal/app/inspection_handlers.go` | Candidate page plus inspection page/HTTP actions |
| `internal/app/intake.go` | URL normalization, deduplication and batch import logic |
| `internal/app/intake_handlers.go` | HTTP entry for batch URL import |
| `internal/app/jobs.go` | Job model, stage/priority labels and SQLite queries/updates |
| `internal/app/posting_open.go` | Native/HTTP action to open an employer posting |
| `internal/app/requirements_handlers.go` | Read-only application requirements summary |
| `internal/app/resumes.go` | Resume import/verification/extraction, assignment, review tokens and submissions |
| `internal/app/reusable_answers.go` | Exact employer/question-scoped approved answer reuse |
| `internal/app/role_families.go` | Role-family storage and deterministic resume suggestion |
| `internal/app/triage.go` | Queue next-action and next-job recommendation |
| `internal/app/ui_pages.go` | Opportunity dashboard summary and recorded-applications page |

### Newer application files added after the relocation snapshot

These files postdate the file index above and are the current owners of their
behavior; prefer them over older prose when they disagree.

| File | Role |
| --- | --- |
| `internal/app/application_field_classification.go` | Authoritative field-role classifier and `writingCategory` projection |
| `internal/app/application_answer_policy.go` | Stable identity, editability, employer-only predicates, answer resolution |
| `internal/app/early_application_answers.go` | Early (public/preview) discovery inventory, local saves, reconciliation |
| `internal/app/application_answer_reconciliation.go` | Early-to-live reconciliation (presentation data; accept revalidates) |
| `internal/app/workspace_writing_api.go` | React Questions JSON transport (`ownsPosting`, unified inventory, saves) |
| `internal/app/workspace_continuation_api.go` | React Apply JSON transport (scope, browser ops, continue, submit, history) |
| `internal/app/workspace_discovery_api.go` | Public/preview discovery transport |
| `internal/app/application_brief.go` | Read-only applicant-facing preparation brief |
| `internal/app/browser_session.go` (expanded) | Session ownership, watcher, and per-item Fill execution (`tryAnswers`, `tryContacts`) |

Authoritative behavior references: `docs/architecture/APPLICATION_FIELD_CLASSIFICATION.md`
(classification and capture/Fill architecture) and
`docs/implementation/ats-platform-integration-notes.md` (per-operation platform support).

### Established internal packages and browser assets (55 files)

| File | Role |
| --- | --- |
| `internal/application/browser/chromium/answer.go` | Live employer question-answer mutations and readback |
| `internal/application/browser/chromium/attachment.go` | Resume/letter file-input selection and exact attachment |
| `internal/application/browser/chromium/attachment_test.go` | Tests for attachment |
| `internal/application/browser/chromium/chromium.go` | Managed Chromium process, CDP endpoint, observation and serialized work |
| `internal/application/browser/chromium/chromium_test.go` | Tests for chromium |
| `internal/application/browser/chromium/contact.go` | Employer contact-field mutations and outcomes |
| `internal/application/browser/chromium/cover_letter.go` | Employer letter text-field filling |
| `internal/application/browser/chromium/executable.go` | Locate supported Chromium executable |
| `internal/application/browser/chromium/executable_test.go` | Tests for executable |
| `internal/application/browser/chromium/handoff_integration_test.go` | Tests for handoff integration |
| `internal/application/browser/chromium/platform_forms_test.go` | Tests for platform forms |
| `internal/application/browser/chromium/qualification.go` | Test/qualification-only Chromium fixture helpers |
| `internal/application/browser/chromium/transport.go` | CDP WebSocket dial helper |
| `internal/application/browser/chromium/transport_test.go` | Tests for transport |
| `internal/application/browser/chromium/trial_run_test.go` | Controlled local Chromium fixture test |
| `internal/application/browser/contact.go` | Contact/answer values and field outcome types |
| `internal/application/browser/inspect.js` | JavaScript payload injected for read-only employer form observation |
| `internal/application/browser/observation.go` | Live structural observation representation and schema conversion |
| `internal/application/browser/observation_test.go` | Tests for observation |
| `internal/application/browser/posting.go` | Supported posting detection and owned-URL checks |
| `internal/application/browser/posting_test.go` | Tests for posting |
| `internal/application/browser/script.go` | Embed the inspection script |
| `internal/application/discovery/discovery.go` | Read-only application requirements dispatcher |
| `internal/application/discovery/discovery_test.go` | Tests for discovery |
| `internal/application/flow/flow.go` | Conservative classification of observed actions |
| `internal/application/flow/flow_test.go` | Tests for flow |
| `internal/application/providers/ashby/ashby.go` | Public Ashby application field inspection |
| `internal/application/providers/ashby/ashby_test.go` | Tests for ashby |
| `internal/application/providers/ashby/destination.go` | Qualified Ashby application destination resolution |
| `internal/application/providers/greenhouse/greenhouse.go` | Public Greenhouse application requirements inspection |
| `internal/application/providers/greenhouse/greenhouse_test.go` | Tests for greenhouse |
| `internal/application/schema/schema.go` | Provider-neutral application field/result schema and fingerprint |
| `internal/application/schema/schema_test.go` | Tests for schema |
| `internal/coverletter/provider/providers.go` | Cover-letter provider configuration and API adapters |
| `internal/coverletter/provider/providers_test.go` | Provider transport and configuration tests |
| `internal/coverletter/provider/subscription.go` | CLI subscription provider connection and execution |
| `internal/coverletter/provider/subscription_test.go` | Subscription provider tests |
| `internal/documents/documents.go` | Document extraction, preview and byte identity |
| `internal/documents/documents_test.go` | Document parsing and identity tests |
| `internal/platforms/api.go` | Bounded provider HTTP fetch and parsing helpers |
| `internal/platforms/api_test.go` | Tests for api |
| `internal/platforms/ashby.go` | Ashby job metadata retrieval |
| `internal/platforms/ashby_test.go` | Tests for ashby |
| `internal/platforms/closed_test.go` | Tests for closed |
| `internal/platforms/description.go` | Posting-description processing helpers |
| `internal/platforms/greenhouse.go` | Greenhouse job metadata retrieval |
| `internal/platforms/greenhouse_test.go` | Tests for greenhouse |
| `internal/platforms/lever.go` | Lever job metadata retrieval |
| `internal/platforms/lever_test.go` | Tests for lever |
| `internal/platforms/paylocity.go` | Other supported posting-metadata path |
| `internal/platforms/paylocity_test.go` | Tests for paylocity |
| `internal/platforms/platforms.go` | Job-posting metadata dispatcher and errors |
| `internal/storage/paths.go` | Application workspace paths, permissions and legacy database migration |
| `internal/storage/sqlite.go` | SQLite opening, connection policy, schema creation and additive migrations |
| `internal/storage/sqlite_test.go` | Isolated storage path and legacy migration coverage |

### HTML templates (13 files)

| File | Role |
| --- | --- |
| `templates/ai.html` | AI generation connection settings/help |
| `templates/applications.html` | Manually recorded application list |
| `templates/candidate.html` | Profile editing/approval |
| `templates/enrichment.html` | Posting refresh/enrichment screen |
| `templates/families.html` | Role-family matching controls |
| `templates/import_results.html` | Batch import results |
| `templates/inspection.html` | Browser and requirements inspection page |
| `templates/job.html` | Per-job Overview/Prepare/History workspace and action forms |
| `templates/jobs.html` | Opportunities/queue list and import/add forms |
| `templates/partials.html` | Common HTML shell and shared rendering fragments |
| `templates/requirements.html` | Read-only discovered application requirements |
| `templates/resumes.html` | Document library and import/management forms |
| `templates/utilities.html` | Utilities navigation |

### Static assets and browser-side enhancement (7 files)

| File | Role |
| --- | --- |
| `static/inspection.js` | Browser observation/status polling and dirty-editor refresh guard |
| `static/styles.css` | Global design tokens, components and responsive styling |
| `static/ui.js` | Client-side enhancement: tabs, question focus, dirty forms and UX |
| `static/yourmove-symbol-primary.svg` | Primary YourMove mark |
| `static/yourmove-wordmark-primary.svg` | Primary YourMove wordmark |
| `static/yourmove-logo.png` | Raster application logo asset |
| `static/yourmove-wordmark-reverse.svg` | Reverse YourMove wordmark |

### Application tests / qualification (45 files)

| File | Role |
| --- | --- |
| `internal/app/application_answer_transfer_test.go` | Tests for application answer transfer |
| `internal/app/application_answers_test.go` | Tests for application answers |
| `internal/app/application_continuation_test.go` | Tests for application continuation |
| `internal/app/application_runtime_qualification_test.go` | Opt-in/controlled qualification for application runtime |
| `internal/app/application_test.go` | Tests for application |
| `internal/app/application_throughput_test.go` | Tests for application throughput |
| `internal/app/attachment_names_test.go` | Tests for attachment names |
| `internal/app/browser_handlers_test.go` | Tests for browser handlers |
| `internal/app/browser_preflight_test.go` | Tests for browser preflight |
| `internal/app/browser_recovery_test.go` | Tests for browser recovery |
| `internal/app/candidate_profile_autofill_test.go` | Tests for candidate profile autofill |
| `internal/app/closed_posting_test.go` | Tests for closed posting |
| `internal/app/contact_qualification_test.go` | Opt-in/controlled qualification for contact |
| `internal/app/cover_letter_independence_qualification_test.go` | Opt-in/controlled qualification for cover letter independence |
| `internal/app/cover_letter_transfer_test.go` | Tests for cover letter transfer |
| `internal/app/cover_letter_workbench_qualification_test.go` | Opt-in/controlled qualification for cover letter workbench |
| `internal/app/cover_letter_workbench_test.go` | Tests for cover letter workbench |
| `internal/app/cover_letters_test.go` | Tests for cover letters |
| `internal/app/cover_source_errors_test.go` | Tests for cover source errors |
| `internal/app/database_test.go` | Tests for database |
| `internal/app/deletion_test.go` | Tests for deletion |
| `internal/app/desktop_export_test.go` | Tests for desktop export |
| `internal/app/desktop_http_test.go` | Tests for desktop http |
| `internal/app/desktop_redirect_test.go` | Tests for desktop redirect |
| `internal/app/enrichment_test.go` | Tests for enrichment |
| `internal/app/handlers_test.go` | Tests for handlers |
| `internal/app/handoff_state_test.go` | Tests for handoff state |
| `internal/app/inspection_markup_test.go` | Tests for inspection markup |
| `internal/app/inspection_test.go` | Tests for inspection |
| `internal/app/intake_test.go` | Tests for intake |
| `internal/app/job_brief_test.go` | Tests for job brief |
| `internal/app/opportunity_queue_qualification_test.go` | Opt-in/controlled qualification for opportunity queue |
| `internal/app/posting_open_test.go` | Tests for posting open |
| `internal/app/profile_completion_qualification_test.go` | Opt-in/controlled qualification for profile completion |
| `internal/app/profile_question_presentation_test.go` | Tests for profile question presentation |
| `internal/app/question_workbench_qualification_test.go` | Opt-in/controlled qualification for question workbench |
| `internal/app/question_workbench_test.go` | Tests for question workbench |
| `internal/app/release_data_test.go` | Tests for release data |
| `internal/app/resources_test.go` | Shared fixture initialization, invalid-template failures and independent application resources |
| `internal/app/resume_continuity_test.go` | Tests for resume continuity |
| `internal/app/resume_selector_test.go` | Tests for resume selector |
| `internal/app/reusable_answers_test.go` | Tests for reusable answers |
| `internal/app/role_families_test.go` | Tests for role families |
| `internal/app/trial_profile_test.go` | Tests for approved profile field mapping |
| `internal/app/ui_pages_test.go` | Tests for ui pages |

### Repository root configuration and documentation (7 files)

| File | Role |
| --- | --- |
| `.gitignore` | Git ignore rules for local files/artifacts |
| `.ignore` | Ripgrep search exceptions for ignored graph |
| `AGENTS.md` | Agent-specific navigation and design rules |
| `README.md` | Public project introduction and source-run instructions |
| `go.mod` | Go module identity, language/toolchain and dependencies |
| `go.sum` | Go dependency checksums |
| `opencode.json` | Local developer-agent Graft MCP configuration |

### Embedded writing instructions (2 files)

| File | Role |
| --- | --- |
| `prompts/README.md` | Contributor workflow for the cover-letter instruction source |
| `prompts/cover_letter.md` | Single version-controlled instruction source embedded by root `assets.go` and passed through `app.Config` |

### Repository presentation asset (1 file)

| File | Role |
| --- | --- |
| `docs/images/yourmove-hero.png` | README marketing illustration; not an application screenshot |

### Current and reference documentation (7 files)

| File | Role |
| --- | --- |
| `docs/FEEDBACK.md` | How to report user experience safely |
| `docs/RELEASE_CHECKLIST.md` | Current/historical release readiness checklist |
| `docs/TRY_IT.md` | User-friendly source preview walkthrough and storage warnings |
| `docs/design/DESIGN_SYSTEM.md` | UI design foundations |
| `docs/design/RULES.md` | Additional UI composition rules |
| `docs/design/application-workbench-v1.md` | Earlier proposed workbench design; not the implementation contract |
| `docs/CODEBASE_GUIDE.md` | Verified route, persistence, browser, and developer map |

### Dated implementation reports (7 files)

| File | Role |
| --- | --- |
| `docs/implementation/2026-10-20-application-continuity.md` | Dated engineering handoff or qualification notes; not necessarily current |
| `docs/implementation/2026-10-20-application-experience.md` | Dated engineering handoff or qualification notes; not necessarily current |
| `docs/implementation/2026-10-20-question-workbench.md` | Dated engineering handoff or qualification notes; not necessarily current |
| `docs/implementation/2026-10-20-v01-critical-path-implementation.md` | Dated engineering handoff or qualification notes; not necessarily current |
| `docs/implementation/2026-10-20-v01-release-readiness.md` | Dated engineering handoff or qualification notes; not necessarily current |
| `docs/implementation/2026-10-21-trial-run-fixes.md` | Dated local-fixture trial notes; not universal employer-site qualification |
| `docs/implementation/ats-platform-integration-notes.md` | Dated engineering handoff or qualification notes; not necessarily current |

### Historical documents (14 files)

| File | Role |
| --- | --- |
| `docs/history/G1_APPLICATIONS.md` | Superseded milestone/history note; preserve only as reference |
| `docs/history/G2_BULK_TRIAGE.md` | Superseded milestone/history note; preserve only as reference |
| `docs/history/G3_ENRICH_DELETE.md` | Superseded milestone/history note; preserve only as reference |
| `docs/history/G4_DOCUMENT_ROUTING.md` | Superseded milestone/history note; preserve only as reference |
| `docs/history/G5_2_BROWSER_INSPECTION.md` | Superseded milestone/history note; preserve only as reference |
| `docs/history/G5_3_WAILS_INSPECTION.md` | Superseded milestone/history note; preserve only as reference |
| `docs/history/G5_5_RESUME_HANDOFF.md` | Superseded milestone/history note; preserve only as reference |
| `docs/history/G5_6_BROWSER_RECOVERY.md` | Superseded milestone/history note; preserve only as reference |
| `docs/history/G5_7_TRANSPORT_RELIABILITY.md` | Superseded milestone/history note; preserve only as reference |
| `docs/history/G5_9_HANDOFF_QUALIFICATION.md` | Superseded milestone/history note; preserve only as reference |
| `docs/history/G5_INSPECTION.md` | Superseded milestone/history note; preserve only as reference |
| `docs/history/UI_WORKBENCH.md` | Historical workbench design and workflow notes |
| `docs/history/VISUALS.md` | Historical screenshot capture and art-direction notes |
| `docs/history/WAILS_COMPAT.md` | Historical Wails compatibility spike; verify before reusing |

### Release tooling (5 files)

| File | Role |
| --- | --- |
| `release/macos/Info.plist` | macOS app bundle metadata |
| `release/macos/README.md` | macOS build/distribution/release instructions |
| `release/macos/build.sh` | macOS package build |
| `release/macos/distribute.sh` | Signing/notarization distribution procedure |
| `release/macos/source_manifest.py` | Release source-manifest metadata generation |

### GitHub repository templates (2 files)

| File | Role |
| --- | --- |
| `.github/ISSUE_TEMPLATE/bug-report.md` | Public bug report template |
| `.github/ISSUE_TEMPLATE/experience-feedback.md` | Public experience-feedback template |


---

**Maintenance:** This guide was updated for the application relocation from the source commit identified above. Reconfirm source and route signatures after code changes; dated implementation notes are historical evidence, not current release or compatibility claims.

## AI-assisted narrative answers

The Question Workbench offers **Draft answer with AI** only for current, editable narrative questions accepted by the existing conservative Answer Library policy. `application_answer_ai.go` owns eligibility, source projection, deterministic budgets, snapshot reconstruction, request authorization, and output validation. `application_answer_ai_state.go` owns the bounded in-memory ticket registry. `application_answer_ai_presentation.go` supplies unselected source choices, with suggestions first and at most 30 additional recent records per category.

All four operations are local protected POST routes under `/jobs/{id}/answers/ai/`: `review`, `generate`, `adopt-check`, and `cancel`. Responses are JSON with `Cache-Control: private, no-store`, including Wails-compatible HTTP responses. Review reconstructs selected sources locally and never calls a model. Generation requires fresh ticket-specific generation and external-transmission acknowledgments. All providers currently require the latter because local-only inference cannot be established.

A snapshot binds job/destination/provider, exact observed field/key, saved revision, resolved baseline hash, provider/model, instruction/policy hashes, source creation identities/revisions/hashes, and canonical projected payload. It is reconstructed before transmission, after execution, and before adoption. Career Evidence supplies reviewed factual experience; previous writing supplies phrasing/structure only. Resume bytes use the existing integrity-checked extraction path. Employer content supplies requirements, never applicant qualifications. Writing excerpts retain complete question/provenance and shorten only example text; context excerpts retain title/employer and shorten only the description. Oversized provenance is rejected. Unknown or unrecorded outcomes are not supplied as actual results.

Tickets are process-local, cryptographically random, capped at 16, and single-use for provider execution. Atomic reservation allows one invocation per ticket and one invocation in flight per job, including cancellation while the provider is still returning. Reviews expire after 10 minutes and completed previews after 30. Expiration cleanup is opportunistic; shutdown cancels active requests. No transaction or registry mutex spans model execution, and there is no generated-answer database table.

`Runner.GenerateNarrative` in the existing provider package shares transport, configuration, endpoint restrictions, and CLI protections with cover letters, using a separate request profile. It runs once with a 120-second deadline and no application retry, fallback, or repair call. Vendor CLI internals remain vendor-owned. The independently embedded `prompts/application_answer.md` controls editorial guidance; Go owns non-negotiable source, consent, and output safeguards. See `prompts/README.md` for rebuild and testing instructions.

`static/ui.js` keeps generation controls outside answer-save forms. Preview is read-only. Adoption obtains a fresh server check, verifies exact editor/key/revision and unchanged textarea contents, asks before replacement, rechecks after confirmation, then dispatches the existing input event. It never changes hidden revisions or marks a form saved. Bounded same-tab preview recovery uses `yourmove:pending-edits:<path>:ai:<question>` in sessionStorage and stores no source payload. Missing/expired server tickets permit copying only. Storage failure leaves the preview in-page and activates existing navigation protection. Existing Save answer locally, employer transfer authorization, and manual employer submission remain authoritative.

Synthetic verification lives in `application_answer_ai_test.go`, `application_answer_ai_presentation_test.go`, provider `narrative_test.go`, and the opt-in `application_answer_ai_qualification_test.go`. Run the browser fixture with `YOURMOVE_QUALIFY_BROWSER=1 go test -count=1 -tags qualification ./internal/app -run TestControlledNarrativeAnswerWorkbench -v`. This is controlled Chromium qualification, not native Wails WebView qualification.
