# YourMove UI foundations

**Status:** working design language, not a component-library project. Existing `static/styles.css` tokens and server-rendered Go templates remain the implementation. Revise this document when an actual design decision changes.

## Product character

YourMove is a focused local-first desktop workbench for applying to jobs. The interface should feel considered, capable, and calm. It is not a dashboard of everything the system knows. It should make the user's next decision obvious, show the evidence behind relevant recommendations, and leave submission authority with the user.

Aesthetic direction: **editorial utility with precise operational feedback**. Preserve the current YourMove wordmark and typography baseline. Fewer decorative cards, fewer repeated titles and instructions, more intentional negative space. Avoid generic gradient heroes and oversized banners inside task workflows.

## Foundations already implemented

- **Typography:** system sans-serif in `styles.css`; use size, weight, and alignment for hierarchy before introducing labels, pills, or decorative frames. One page heading; section headings identify tasks, not marketing promises.
- **Color:** existing light/dark tokens (`--color-bg`, `--color-surface`, `--color-text`, `--color-muted`, `--color-border`, `--color-primary`, semantic attention/info/danger variants). Green is an action accent, not a background treatment for every section. There is one canonical palette (fielddesk values) shared identically by Go pages (`static/styles.css`), React pages (`frontend/src/shared/quiet-ink.css`), and the Electron toolbar; in System mode (no explicit `data-theme`) the `prefers-color-scheme: dark` block applies the same values as explicit dark, and an explicit Light/Dark choice wins over System.
- **Spacing:** prefer a stable rhythm of 8 / 12 / 16 / 24 px. Dense form controls are fine; large vertical gaps must separate *decisions* rather than decorate individual inputs.
- **Surfaces:** start with page background + separators. Add a panel only when it encloses a meaningful independent workspace or evidence group. No default panel-within-panel stacks.
- **Status:** expose selected, missing, ready, active, interrupted, and recorded only when they change the user's action or interpretation. Do not use badge chips for ordinary metadata.
- **Controls:** use one visually dominant action per decision context. Other destinations and optional activities should be links or secondary controls. Never demote consent, irreversible actions, or recovery just to save space.
- **Disclosure:** native `<details>` is suitable for optional activities (cover-letter generation, diagnostics, recorded-submission form). Essential blockers and the immediate next action stay outside disclosure.

## Screen compositions

| Surface | Primary user decision | Secondary information |
| --- | --- | --- |
| Opportunities | Which opportunity should I work on? | Sorting, filters, bulk operations |
| Job overview | Is this opportunity worth pursuing / do details need correction? | Source provenance, deletion |
| Preparation | What can I answer or assemble before I open the employer application? | Question source, previous writing, reviewed evidence, document selection |
| Employer application | What remains on this form, and what am I authorizing for transfer? | Capture, selected materials, contextual return to Preparation, troubleshooting |
| Applications | Which recorded submission should I review? | Evidence caveat and history count |
| History | What submission did I record? | Details and notes |

These are distinct compositions, not variations of the same dashboard card stack.

## Behavior is not styling

The Go handlers remain authoritative. Keep server-backed form POSTs, explicit resume selection saving, per-action permission checks, source verification, draft versioning, and human submission confirmation. A WebView decoration must not imply the employer accepted an attachment or submission. Local and remote generation consent must remain explicit. Browser and Wails redirect compatibility are separate concerns.

The design must degrade honestly: without JavaScript, the page, forms, and sections remain usable; when JavaScript is present, hash-addressable tabs and progressively enhanced controls must still work. Honor keyboard navigation, focus indication, accessible labels, responsive layout, and reduced-motion preferences.

## Change discipline

Start from a real screenshot at ~1280 px and a narrow window (~390 px). Record (1) the current decision, (2) competing visual elements, (3) what was removed/deprioritized, (4) what user's ability must remain, and (5) a real-path check. Prefer adjusting one screen and its CSS selectors to inventing reusable abstractions. Reuse existing markup/tokens. Only promote a pattern to a shared component after observing another genuine consumer.

## R2: object-first layout and measurable consistency

The screenshot of an existing cover-letter draft revealed a missing rule: **a produced artifact must be easier to access than the tool that produced it**. When a letter exists, the editor opens first; model selection and regeneration live in a named secondary disclosure. When the letter is absent, the generation form is the main task. This lifecycle ordering is a composition decision, not a new model or storage state.

**Type and prose:** Operational headings name the current artifact or action; avoid a second marketing introduction inside a subtask. Keep body/textarea reading width roughly within 65–90 characters per line; for the writing desk, use a ~780px maximum width rather than stretching to the whole content region. Concise help text appears adjacent to its relevant field, not as a page-length preamble.

**Controls:** Standard labeled text inputs and selects use a 42px target height with consistent border, radius, and vertical alignment. Avoid native macOS dropdown size differences where they disrupt visual equality. The appearance selector, checkboxes, and file controls retain their appropriate variants. Verify the desktop WebView rendering as the final visual source of truth.

**Document lifecycle:** Rows show the object, current status and frequent action. Only then show lower-frequency maintenance operations through "Manage document." Native `<details>` provides mouse, keyboard, and no-JavaScript access without introducing client state or changing server forms.

**State-specific disclosures:** A saved letter has an editable artifact even if generation sources are no longer present; never conceal editing behind fresh generation readiness. Conversely, a missing job description or master resume blocks *generation*, not the ability to read or edit an existing saved draft.

**Cross-surface consistency:** Prepare, Documents and AI Connections share the same typography and action hierarchy, not identical card structures. The shell, color tokens, and other application screens remain stable; another screen only adopts a specific primitive when the same problem is observed there.

See `RULES.md` R6–R10 for specific failure modes and verification criteria.

## Prepare: discovered questions and exact reuse

Full-width Preparation is the primary application workspace. It shows saved and open answers from Go’s question projection, with materials and a direct route to the existing document selector. The active question and editor lead. Previous writing and reviewed evidence are available on demand, and question provenance stays accessible beside the editor.

The desktop opens with task navigation. The address and browser navigation appear during browsing, and an explicit Open website control makes them available from other views. The employer application presents the live page and a compact companion. Hide workspace gives the employer page the full window. Show workspace restores the same view and preserves the live page. Capture can lead directly back to Preparation, and returning to the employer application keeps the open page. Transfer review displays the destination and included material before the applicant authorizes Fill. Errors remain visible in the activity where they block the next step. Submission stays with the applicant.

## Fielddesk: continue work first

Fielddesk pairs unfinished applications and their Go-projected progress with a dated follow-through column. The existing suggestion appears beside the active work and the rationale follows the resume entry when it refers to the same opportunity. The two working regions stack at constrained widths. Search, filters and bulk controls belong with Saved opportunities.

Use the forest-green accent for focus and meaningful actions in both appearances. Keep comfortable writing measures, plain section hierarchy and restrained separators. Preserve effective collection-and-detail layouts in the libraries.

Posting review leads with requirements to investigate and related career material, with original excerpts available for inspection. Recorded opportunities lead with interviews and next actions while preserving access to the local submission and its materials.
