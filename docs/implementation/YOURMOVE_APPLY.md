# YourMove Apply — implementation checkpoint

Status: **NOT IMPLEMENTED**. This record captures the first feasibility checkpoint for the authorized Apply assignment. It does not claim a working first-party browser or owner acceptance.

## Starting point and observed behavior

- Worktree: `/Users/jenksed/Projects/worktrees/yourmove-apply`
- Branch: `experiment/yourmove-apply`
- Base: `a6d39d6f407ac9a3ee70de3acac3a18f05577127` (Fielddesk retained candidate)
- The candidate already provides visible Chromium launch through `--app=<application URL>`, a loopback CDP connection, question observation, and guarded answer/document transfer. Existing UI routes include `/jobs/{id}/browser/start`; handlers live in `internal/app/browser_handlers.go`.
- Production executable discovery in `internal/application/browser/chromium/executable.go` checks system Chrome/Chromium first and then Playwright caches. The browser profile is a temporary directory and is deleted on close. Thus current behavior does not meet browser independence or practical persistent state requirements.
- Wails' embedded macOS WebKit is not a drop-in runtime: the existing browser session and transfer implementation speaks Chromium CDP. A separate Wails WebView would need a new JS bridge and would put substantial compatibility work between the current ATS adapters and the actual page.

## Provisional direction

Keep the existing Chromium/CDP interaction mechanism and visible separate window. The smallest credible path is an app-managed Chromium distribution with a pinned supported build, per-user install/update lifecycle, and the existing CDP session. Do not switch to WebKit until a focused prototype proves it can preserve question capture and guarded Fill on the same controlled fixture.

This is a direction only, not a release recommendation. No runtime source, redistribution grant, signed/notarized macOS packaging, installed size, or security-update service has been qualified here. Playwright documents that its browser binaries are version-coupled and installed to OS-specific caches; that supports development use but is not evidence of redistribution rights or a production update channel. See [Playwright browser management](https://playwright.dev/docs/browsers). Chrome for Testing is versioned and does not auto-update, so shipping it would require YourMove to own updates; see [Chromium download guidance](https://new.chromium.org/getting-involved/download-chromium/).

## Checkpoint outcome

The workflow is not demonstrated in this candidate. No browser was launched, no controlled Capture/Fill result was observed, and no employer page was visited. The earlier Fielddesk implementation's test fixtures are not evidence of a visible product workflow. The next implementation step is a visible opportunity-to-managed-browser prototype using a runtime source that does not depend on system browser discovery, followed immediately by existing fixture Capture/Fill qualification.

## Distribution and security questions still open

1. Select a Chromium source whose redistribution terms have been reviewed for the intended personal macOS distribution.
2. Decide whether the signed app downloads a pinned runtime on first use or ships it in the installer; quantify download/install size and offline behavior.
3. Own a browser security update cadence and define how outdated runtimes are blocked or updated.
4. Qualify app signing/notarization, hardened runtime entitlements, file chooser behavior, persistent profile permissions, and lifecycle cleanup on supported macOS versions.
5. Demonstrate full workflow and browser independence in a clean macOS account with no Chrome, Chromium, or browser automation cache installed.

Until these are resolved and the working checkpoint is built, do not integrate this as a v1.0 release capability.
