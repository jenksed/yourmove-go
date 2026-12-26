# YourMove Electron experiment

This is an alternative desktop shell around the existing Go application and built React frontend. It keeps the Wails candidate untouched. The Electron window runs the real local YourMove server and displays employer-controlled pages in a separate Chromium `WebContentsView`.

## Launch on this Mac

Requirements: Go 1.27+, Node 24+, pnpm 10+, and macOS. From this directory:

```sh
npm install
pnpm --dir ../frontend install --frozen-lockfile
npm start
```

`npm start` builds the existing Vite frontend and Go backend, then opens the Electron app. In development, the app uses `electron/.data/synthetic/`. Packaged builds default to the separate `YourMove Electron` application-support directory. Choose an isolated synthetic workspace with `--data-dir=/absolute/path` or `YOURMOVE_DATA_DIR=/absolute/path`.

To prepare an unsigned local macOS `.app` folder:

```sh
npm run package:mac
```

The result is under `electron/release/mac-arm64/YourMove Electron.app`. It is a local candidate, not signed, notarized, or ready for distribution. Launch it with Finder or the executable inside `Contents/MacOS`.

The launch helper removes `ELECTRON_RUN_AS_NODE` from the Electron child environment. This shell variable is set in some coding environments and otherwise makes Electron load its main file as plain Node.

## Browser behavior

- Fielddesk uses the real Go HTTP app at an ephemeral `127.0.0.1` port.
- Opening a saved opportunity shows its website next to the YourMove companion. The companion shows the selected résumé, captured questions, saved-answer status, and controls that need manual review. For an unassociated page, use **Add to opportunities** to keep it.
- The app-owned toolbar provides back, forward, reload, editable destination, and return to Fielddesk. Enter an unassociated address directly for normal browsing.
- The employer view uses `persist:yourmove-employer`, separate from the Fielddesk view. It has Node integration off, context isolation on, sandboxing on, normal web security/certificate checks, no preload, and denied permission requests. New windows are redirected into the embedded view when their destination is HTTP(S).
- Return to Fielddesk and use **Continue applications** to reopen recent unfinished opportunities. Each opens the preparation desk alongside the last eligible page on the posting’s origin. **Original posting** returns to the saved posting. Login, cross-origin, query/fragment-dependent and failed pages may require navigating again from the last eligible page or opening the original posting.
- Switching opportunities or leaving for Fielddesk ends the automation session. The shared browser profile lives under `electron-session/` in the selected workspace. Go keeps saved questions, answers and document selections with their opportunity. Save or discard a YourMove draft before leaving or quitting. Employer page inputs and attachments may need to be entered again.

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

Use **Add to opportunities** to save a discovered posting for later. Use
**Application preparation** on a saved opportunity to return to its questions,
documents, and Fill review. Posting review keeps the employer pane wide and
uses local career material without calling an AI provider.

## Controlled form fixture

Run the fixture in another terminal:

```sh
node fixtures/form/server.mjs
```

Then enter `http://127.0.0.1:4174/form` in the toolbar. It has long synthetic posting text, a text input, textarea, checkbox, and a client-only review button that never submits to an employer.

## Capture and Fill walkthrough

1. Open a saved opportunity in Fielddesk. Use the embedded page to reach the employer application form.
2. Select **Capture questions** in the desk beside the employer page. Pick a question, browse **Previous writing** or **Reviewed Career Evidence**, and save your answer. **Use as starting draft** copies the selected writing into the editor for revision.
3. Use **Manage documents** to choose a résumé and **Preparation desk** in the toolbar to return. Open **Review and fill** in the desk, verify the displayed material and destination, then select **Fill Application**.
4. Check the exact values and attachment on the employer page. Handle unsupported controls manually. Use **Fielddesk** to return to your opportunities.

Go uses the existing Chromium inspection and guarded transfer code over an inherited process pipe. Electron restricts the allowed CDP methods and binds each operation to the selected opportunity and current page. The Go HTTP service requires a fresh host credential supplied by Electron’s trusted app session.

The reproducible macOS check uses a qualification build and fresh synthetic workspace:

```sh
sh scripts/qualify.sh
```

The check enters synthetic text in the embedded form, captures through the companion, selects a question, opens reviewed evidence, reuses previous writing, saves the answer in the companion, and activates the existing **Fill Application** button. It checks the resulting answer, preservation of existing text, exact attached file bytes, a refused Capture after navigation away, and zero submit events. It also checks draft protection, switches between two opportunities, then launches the same build on the same synthetic workspace to verify the return destination, persistent cookie, selected résumé, saved answers and continued preparation. A separate synthetic workspace checks two posting reviews in Electron, including retention, missing metadata, selected text, evidence sources, and different writing and résumé results.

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
