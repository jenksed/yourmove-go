# YourMove Apply — managed Chromium checkpoint

Status: **IMPLEMENTED, controlled fixture VERIFIED, native opportunity launch and live employer navigation NOT VERIFIED. Owner acceptance pending.**

## Candidate

- Worktree: `/Users/jenksed/Projects/worktrees/yourmove-apply`
- Branch: `experiment/yourmove-apply`
- Base Fielddesk revision: `a6d39d6f407ac9a3ee70de3acac3a18f05577127`
- Managed runtime: `$HOME/Library/Application Support/YourMove/BrowserRuntime`
- Executable observed: `.../chromium-1208/chrome-mac-arm64/Google Chrome for Testing.app/Contents/MacOS/Google Chrome for Testing`, version **145.0.7632.6**
- Runtime size after provisioning: **520 MB** (includes full browser, headless shell, and FFmpeg downloaded by Playwright)

Provision on macOS with `scripts/provision-browser.sh`. It uses Playwright 1.58.2 to download Chrome for Testing from `cdn.playwright.dev` directly into the YourMove-specific path. It does not use `/Applications`, PATH, or `~/Library/Caches/ms-playwright`. Start the native app with:

```sh
export YOURMOVE_BROWSER_HOME="$HOME/Library/Application Support/YourMove/BrowserRuntime"
go run -tags desktop .
```

The app's managed runtime setting takes precedence over the legacy executable override and system discovery. If configured but missing, launch fails with a provision command rather than silently falling back to a host browser. The visible session now opens a normal Chromium window with ordinary navigation controls. Managed sessions retain a per-posting browser profile under `~/Library/Application Support/YourMove/BrowserProfiles`; temporary qualification sessions retain their previous cleanup behavior.

## Evidence

- `go test ./internal/application/browser/chromium -count=1` passed, including managed executable precedence and existing launch behavior.
- `YOURMOVE_QUALIFY_BROWSER=1 YOURMOVE_BROWSER_HOME="$HOME/Library/Application Support/YourMove/BrowserRuntime" go test -tags qualification ./internal/app -run '^TestControlledProfileFactFill$|^TestControlledStructuredQuestionCapture$' -count=1` passed.
- Controlled Capture recognized supported native and custom controls while keeping manual-only questions out of Fill.
- Controlled React Apply → Fill → Go API → managed Chromium populated an ordinary answer and approved profile facts, attached the selected résumé and letter, preserved an existing employer value, left unsupported work authorization manual, and recorded zero submissions.
- Runtime path and version were printed from the YourMove directory above. The host also has Chrome Canary, so the clean-machine exclusion claim is based on executable selection and test runs using the explicit managed home, **not** a clean-account native launch with all host browsers removed.

No screenshot of a human-operated native opportunity session was captured. These qualification tests exercise the real managed binary and existing UI/API/transfer path, but they do not prove a person opened an opportunity in the Fielddesk native shell. No public employer application page was visited in this checkpoint. Do not claim either result.

## Distribution and maintenance

Playwright's browser documentation says browser builds are version-coupled and placed in OS-specific caches; here the installer overrides that path to provision YourMove's own directory: [Playwright browsers](https://playwright.dev/docs/browsers). Acquisition is directly from Playwright's CDN, while the distributed binary is Chrome for Testing. These are separate from shipping Chrome inside a YourMove app. Playwright's npm package is Apache-2.0, but that alone does not establish the Chromium/Google binary redistribution grant. No binary is bundled or redistributed by this change. Personal use downloads the runtime directly at user request.

Chrome for Testing does not auto-update. Re-running the provisioning script refreshes the pinned Playwright build and Playwright can change its pinned browser revision when updated, but no app-driven update or stale-version enforcement exists. Runtime download is about 162 MB before unpacking; current installed directory is 520 MB. This is a credible development/personal provisioning path, **not yet a release-ready maintenance or redistribution decision**. Verify the applicable Google Chrome for Testing terms, supported OS updates, signing/notarization behavior, and update cadence before release integration.

## Remaining compatibility limits

- The browser is still offered only for saved Ashby, Greenhouse, and Lever posting identities, matching existing ownership and adapter boundaries.
- Controlled fixtures prove supported control behavior, not universal ATS compatibility.
- Persistent profile state is keyed by saved posting URL and remains local; no profile cleanup UI or cross-posting login sharing is provided.
- Authentication and redirects are ordinary browser interaction but were not separately qualified here; file selection remains handled by native Chromium controls and the existing guarded upload path.
- Native opportunity-to-window behavior and a publicly accessible employer page remain the next evidence checkpoint. No employer submission occurred.
