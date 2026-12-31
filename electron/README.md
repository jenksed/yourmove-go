# YourMove Electron desktop host

This is the desktop host for the current mainline candidate. The historically published Wails releases have a separate distribution and qualification record. The Electron window runs the real local YourMove server and displays employer-controlled pages in a separate Chromium `WebContentsView`.

## Launch on this Mac

Requirements: Go 1.27.3, Node 26.3.0, pnpm 10.14.0, and Apple Silicon macOS. See the [mainline quickstart](../docs/TRY_IT.md#build-and-run-the-macos-electron-app) for Go module access and workspace recovery. From this directory:

```sh
npm ci
pnpm --dir ../frontend install --frozen-lockfile
npm start
```

`npm start` builds the existing Vite frontend and Go backend, then opens the Electron app. In development, the app uses `electron/.data/synthetic/`. The packaged default is `workspace` inside the `YourMove Electron` application-support directory. Choose an isolated synthetic workspace with `--data-dir=/absolute/path` or `YOURMOVE_DATA_DIR=/absolute/path`. The development launcher resolves relative workspace paths from `electron/`.

To prepare an unsigned local macOS `.app` folder:

```sh
npm run package:mac
```

The result is under `electron/release/mac-arm64/YourMove Electron.app`. It is a local candidate, not signed, notarized, or ready for distribution. Launch it with Finder or the executable inside `Contents/MacOS`.

For an isolated ordinary packaged launch, run `sh scripts/launch-packaged.sh /absolute/path/to/synthetic-workspace` from the Electron directory. An alternate bundle path can be supplied as the second argument. Both launch helpers clear `ELECTRON_RUN_AS_NODE`, which can otherwise make a direct executable launch run as Node and exit without opening a window. The launchers and direct packaged launches use `electron-userdata` under the selected workspace. Development and direct packaged launches honor an explicit `--user-data-dir`. The packaged helper always selects the workspace path.

## Browser behavior

- Fielddesk uses the real Go HTTP app at an ephemeral `127.0.0.1` port.
- Opening a saved opportunity starts in full-width Preparation. Choose Employer application to open the browser with a companion for Capture, readiness, and transfer. For an unassociated page, use **Add to opportunities** to keep it.
- YourMove navigation stays visible across Fielddesk, opportunity work, Career Evidence, Previous writing, Documents, and Submissions. Choose **Browse** and enter a website address for general browsing. Back, forward, reload, and the address appear beneath the primary navigation while the browser is open.
- The employer view uses `persist:yourmove-employer`, separate from the Fielddesk view. It has Node integration off, context isolation on, sandboxing on, normal web security/certificate checks, no preload, and denied permission requests. New windows are redirected into the embedded view when their destination is HTTP(S).
- Return to Fielddesk and use **Continue applications** to reopen recent unfinished opportunities. Preparation opens first. Employer application resumes the last eligible page on the posting’s origin. **Original posting** returns to the saved posting. Login, cross-origin, query/fragment-dependent and failed pages may require navigating again from the last eligible page or opening the original posting.
- Navigating to Fielddesk, Career Evidence, or other local sections hides the employer page. Reopen the same opportunity and choose **Employer application** to reveal the live page with its current form values. Hidden pages cannot run Capture or Fill. Opening another opportunity, starting a new general browse from a local section, or opening the original posting can replace the live page. After quitting, only the last eligible destination and saved YourMove materials can be restored. Save or discard a YourMove draft before leaving or quitting.

## Review an opportunity

Open a posting in the address bar and choose **Read posting**, or open a saved
opportunity and choose **Review posting**. The review uses the employer's
structured posting data when available. For pages without it, select the
relevant text in the employer pane and choose **Review selected text**. A saved
opportunity can also use its existing description. The review shows which
source it used.

Read the excerpts, inspect related reviewed evidence and previous writing,
and see which résumé your routing rules suggest. Requirements with no related
reviewed record are listed for investigation. Relevance is based on shared
wording and the existing local search. Check the full posting and evidence
before deciding whether to pursue the role.

Review or correct the role title and employer, then use **Add to opportunities** to save the posting. On a saved opportunity, **Preparation** opens the writing workspace and links to résumé and cover-letter selection. Posting review keeps the employer pane wide and
uses local career material without calling an AI provider.

## Controlled form fixture

Run the fixture in another terminal:

```sh
node fixtures/form/server.mjs
```

Then enter `http://127.0.0.1:4174/form` in the toolbar. It has long synthetic posting text, a text input, textarea, checkbox, and a client-only review button that never submits to an employer.

## Capture and Fill walkthrough

1. Open a saved opportunity from Fielddesk. Prepare any known questions and choose materials from **Manage documents**.
2. Choose **Employer application**, navigate to the form, and select **Capture questions**. Return to **Preparation**. Open **Previous writing and evidence** when you need references, then save your answer.
3. Return to **Employer application** to resume the same page. Choose **Review and fill**, verify the saved materials and destination, then select **Fill Application**.
4. Check the resulting values and attachment. Complete other fields and submit on the employer site yourself. Use **Fielddesk** to return to your opportunities.

Go uses the existing Chromium inspection and guarded transfer code over an inherited process pipe. Electron restricts the allowed CDP methods and binds each operation to the selected opportunity and current page. The Go HTTP service requires a fresh host credential supplied by Electron’s trusted app session.

The reproducible macOS check uses a qualification build and fresh synthetic workspace:

```sh
sh scripts/qualify.sh
```

The check enters synthetic text in the embedded form, captures through the companion, selects a question, opens reviewed evidence, reuses previous writing, saves the answer in Preparation, and activates the existing **Fill Application** button. It checks the resulting answer, preservation of existing text, exact attached file bytes, a refused Capture after navigation away, and zero submit events. It also checks draft protection, switches between two opportunities, then launches the same build on the same synthetic workspace to verify the return destination, persistent cookie, selected résumé, saved answers and continued preparation. It also checks the same live employer document and its typed text after visiting Fielddesk and Career Evidence, with observation refused while the page is hidden. A separate synthetic workspace checks two posting reviews in Electron, including retention, missing metadata, selected text, evidence sources, and different writing and résumé results.

## Keep useful writing

Save the answer for the current application first. On an eligible saved
narrative, choose **Keep for future applications**. The preparation desk
opens the reusable copy with its source and any linked Career Evidence.
Use **Save reusable copy** to remove employer-specific details or revise
the wording. The application answer keeps its original text.

For a later role, check **Previous writing** in posting review or beside the
question you are preparing. **Preview full text** and **Use as starting draft**
place the reusable wording into that application's editor for adaptation.
Keeping writing does not create a reviewed Career Evidence record.

## Current boundaries

- Existing opportunity, career evidence, previous writing, documents, submissions, and other Go/React screens remain available in Fielddesk.
- Existing Wails-only native Go callbacks (system browser open, native resume picker, native export dialog, updater lifecycle) are not yet wired to Electron. Standard HTML file selection and download routes are still available through Chromium.
- Capture and Fill use existing ATS support and controls. Qualification covers a synthetic form and résumé attachment. Live ATS behavior, cover-letter attachment, and real employer authentication require separate qualification.
- No applicant info was used in the qualification run. Do not log into employer sites, upload a real résumé, accept consent, solve CAPTCHA, or submit an application as part of this experiment.

## Runtime and updates

This experiment pins Electron `45.8.2`, which bundles Chromium `156.0.8078.159` and Node `24.24.0` (stable release on December 17, 2026; see [Electron releases](https://releases.electronjs.org/?channel=stable)). Review the Electron security and release feeds before any personal use; update the pinned Electron patch regularly, rebuild the `.app`, and repeat the local shell and browser fixture checks. Do not leave a stale Chromium runtime in normal use.

### Marketplace discovery and preparation

Choose **Browse**, then **Indeed** or **LinkedIn**, or paste a direct job link into
the address bar. YourMove can save an Indeed `/viewjob?jk=…` or LinkedIn
`/jobs/view/…` posting with the title, employer, and notes you enter. Equivalent
supported direct links resolve to the same saved opportunity. The original saved
URL and your edits stay with that record. Use browser Back to return to your search,
or open the saved opportunity to review your notes against career evidence and
prepare answers and documents.

If the site asks for sign-in or verification, you can use your ordinary browser
and paste a direct posting URL into Fielddesk. Search pages and ambiguous redirect
links cannot be saved as individual jobs. Marketplace notes are entered by the
applicant. An external Apply link can stay beside the same open opportunity
during the session, with manual application and submission. After restart,
YourMove restores saved preparation and the eligible posting URL.
