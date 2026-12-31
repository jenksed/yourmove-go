# Run YourMove locally

This is the authoritative source-run quickstart for contributors and people evaluating YourMove. **Only macOS has been tested. Windows and Linux commands below are unverified and may fail.** Packaged releases are governed by `docs/releases/`, the [release policy](RELEASE_POLICY.md), and the [release checklist](RELEASE_CHECKLIST.md), not by this guide; there is no qualified Windows/Linux desktop build.

[Back to README](../README.md) · [Codebase guide](CODEBASE_GUIDE.md) · [Give feedback](FEEDBACK.md)

## Requirements and supported platforms

- Git and **Go 1.27.3**, matching `go.mod`. These commands compile and run from source; they do not install a packaged application.
- A browser to visit the local interface at `http://127.0.0.1:3000`.
- To inspect or fill employer forms: a locally installed Chrome/Chromium executable. Basic opportunity, resume and draft management does not require it. The Chromium discovery path is not qualified on Windows or Linux.
- For the optional Wails desktop development host: **macOS only tested**, with Xcode Command Line Tools. Wails v3 is a beta dependency. A Windows native entry point exists in source (`desktop_windows.go`) but has no Windows 11 native acceptance; there is no Linux native entry point.

| Platform | Source-run local web interface | Native Wails host | Installable release |
| --- | --- | --- | --- |
| macOS (Apple Silicon) | Tested | Development only, not fully accepted for public distribution | See `docs/releases/` and the release policy |
| Windows | **Not tested** | Implemented, not natively verified (no Windows 11 acceptance: window presentation, managed-Chromium Fill, and upgrade unobserved) | None (held back; see `docs/releases/0.2.0-macos.md`) |
| Linux | **Not tested** | Not implemented | None |

Passing a build or opening the local UI does not qualify browser-based employer automation or native file dialogs.

## Build and run the macOS Electron app

Use an Apple Silicon Mac with Git, Go **1.27.3**, Node **26.3.0** (see `.nvmrc`), and pnpm **10.14.0**. The pinned Career Discovery Go module requires repository read access or its verified source snapshot. Use your normal Git credentials and set `GOPRIVATE=github.com/jenksed/*`. A separate Chrome install is unnecessary for the embedded Electron view.

```sh
git clone https://github.com/jenksed/yourmove-go.git
cd yourmove-go
export GOPRIVATE=github.com/jenksed/*
pnpm --dir frontend install --frozen-lockfile
npm --prefix electron ci
npm --prefix electron run package:mac
```

The bundle is `electron/release/mac-arm64/YourMove Electron.app`. The package is for local use. Signing, notarization, and distribution are separate release steps. To try the build with fresh data, run from the repository root:

```sh
workspace="$(mktemp -d)"
sh electron/scripts/launch-packaged.sh "$workspace"
```

### Workspace selection, backup, and restore

A direct packaged launch defaults to `~/Library/Application Support/YourMove Electron/workspace`. The published Wails app normally uses `~/Library/Application Support/YourMove`. To open an existing workspace, quit every YourMove instance using it, back it up, then pass its absolute path to the launcher. Keep a copy from before an upgrade.

```sh
workspace="$HOME/Library/Application Support/YourMove Electron/workspace"
backup="$HOME/YourMove-backup-$(date +%Y%m%d-%H%M%S)"
ditto "$workspace" "$backup"
```

The whole directory matters. It contains the SQLite database, managed résumé files, and Electron session and runtime state. To recover, quit the app, copy the backup to a **new** directory with `ditto`, launch against that copy, and compare your opportunities, documents, and preparation before using it. Leave the original in place. A managed employer form session can require reopening or navigating to the form after restart.

If the app opens on an unexpectedly empty list, verify the workspace path first. If the backend exits at startup, launch with the helper in Terminal and check the reported error. If a source fails, open Discovery's Source coverage. A live refresh checks enabled boards; paused boards retain their previously observed data. For a transfer problem, confirm the saved posting and current employer destination, recapture as needed, and inspect the Fill preview before authorizing. Save diagnostics without applicant content or tokens.

### Regression checks

Run after building the frontend (`pnpm --dir frontend build`):

```sh
go test ./...
go test -tags desktop ./...
pnpm --dir frontend test
sh electron/scripts/qualify.sh
```

The `desktop` tag covers the Wails build. The Electron qualification script uses synthetic workspaces and separate controlled forms; it is not a live provider or distribution check. See the [source map](CODEBASE_GUIDE.md) and [Electron host guide](../electron/README.md).

## Run the local browser interface

### macOS (tested)

In Terminal, using an installed Go toolchain and Git:

```sh
git clone https://github.com/jenksed/yourmove-go.git
cd yourmove-go
go run .
```

### Windows (not tested)

In PowerShell, with Git and Go installed and available on `PATH`:

```powershell
git clone https://github.com/jenksed/yourmove-go.git
cd yourmove-go
go run .
```

This is an **unverified source-run attempt**, not a Windows installer. Windows executable discovery was repaired in source (Windows binary extensions, install-location and Playwright-cache lookup) but has no qualified Windows browser-discovery path: employer-form assistance is unverified and may not work even if the HTTP interface starts.

### Linux (not tested)

In a terminal, with Git and Go installed and available on `PATH`:

```sh
git clone https://github.com/jenksed/yourmove-go.git
cd yourmove-go
go run .
```

This is an **unverified source-run attempt**, not a Linux installer. A Chrome/Chromium binary on `PATH` may be discoverable, but employer-form assistance has not been qualified.

### After starting

If startup succeeds, open `http://127.0.0.1:3000` on the **same computer**. The server listens only on loopback, not on a public interface. Stop it with Ctrl+C. If port 3000 is occupied, read the terminal error instead of stopping another YourMove process. The app does not automatically submit applications.

## Use an isolated data directory

YourMove stores `jobs.db` and imported document files under its workspace. Default locations are chosen by `internal/storage/paths.go`:

| Platform | Default workspace |
| --- | --- |
| macOS | `~/Library/Application Support/YourMove` |
| Windows (untested) | Under the user's roaming configuration directory, normally `%APPDATA%\YourMove` |
| Linux (untested) | `$XDG_CONFIG_HOME/YourMove` when set, otherwise `~/.config/YourMove` |

Set `YOURMOVE_DATA_DIR` to an **absolute** path before launch to keep test data separate from a normal workspace.

macOS or Linux (sh-compatible shell):

```sh
export YOURMOVE_DATA_DIR="$(mktemp -d)"
go run .
```

Windows PowerShell (untested):

```powershell
$env:YOURMOVE_DATA_DIR = Join-Path $env:LOCALAPPDATA 'YourMove-Source-Test'
go run .
```

The Windows example retains test data across restarts; the Unix example uses a fresh temporary directory. These examples assume you are already in the repository root. Browser mode, the macOS Wails host and the Electron shell all use the selected path. Quit the app before backing up its workspace, and copy the **whole workspace**, including the database and `resumes/` directory. An open employer browser session will **not** survive restart.

**Legacy-workspace caution:** If the selected directory is empty and a `jobs.db` exists in the current working directory, startup may migrate that old jobs-only database. Use a clean checkout without an existing repository-root database for a completely empty evaluation; never point destructive tests at your normal workspace.

## Run the macOS Wails development host

From the repository root on macOS:

```sh
go run -tags desktop .
```

This opens the same Go application and routes in a Wails window. The `desktop` entry point is built only for Darwin. This command is a development run; it does not create a signed or notarized app. The local candidate recipe and its current limits are in [release/macos/README.md](../release/macos/README.md).

## Run the Electron development host

The Electron shell is a separate, unpublished macOS candidate around the same Go application and React frontend. It is not the published Wails v0.3.0 release. From `electron/` (see [electron/README.md](../electron/README.md) for requirements and boundaries):

```sh
npm install
pnpm --dir ../frontend install --frozen-lockfile
npm start
```

Without `--data-dir` or `YOURMOVE_DATA_DIR`, `npm start` uses `electron/.data/synthetic`. To choose an isolated workspace, pass an absolute path, for example `npm start -- --data-dir=/absolute/path/to/synthetic-workspace`. Relative workspace paths passed to the development launcher resolve from `electron/`. Electron uses `electron-userdata` under the selected workspace unless you pass `--user-data-dir` yourself. For a packaged candidate, `sh scripts/launch-packaged.sh /absolute/path/to/synthetic-workspace` selects the workspace and sets `--user-data-dir` to its `electron-userdata` subdirectory. A direct packaged launch without a workspace override still opens `workspace` inside the `YourMove Electron` application-support directory.

## Run the tests

```sh
go test ./...
go test -tags desktop ./...
```

The first command tests browser mode and shared application logic. The second compiles and tests the **macOS-only** desktop build path; do not run it on Windows or Linux. Both commands passed on Go 1.27.2, Darwin/arm64, at baseline commit `2345d3157eb61e8ed7633a7ad8d8d5c318b50227`. Opt-in browser qualification tests use local fixtures and extra environment guards; inspect the specific test before enabling one.

For a focused test while iterating:

```sh
go test ./... -run TestName -count=1
```

## Troubleshooting and platform limitations

- **`go` or `git` not found:** Install the required tool, restart the terminal and check `go version` / `git --version`.
- **Port 3000 already in use:** Stop the instance you started or check what else is listening before relaunching. The default port is 3000; set `YOURMOVE_HTTP_PORT` to another loopback port to run alongside it.
- **Chrome/Chromium not found:** Employer-form operations need a local Chromium-compatible executable. You may set `YOURMOVE_CHROMIUM` to an absolute executable path; macOS is the only platform where this path has been exercised. Windows executable acceptance was repaired in source but never qualified on a Windows host, so setting the override on Windows is not a verified fix.
- **An employer form doesn't fill:** Only selected controls/platforms are supported. Do not treat a successful posting fetch, question discovery, or UI startup as proof of managed capture or live form support. See the [per-operation platform support](implementation/ats-platform-integration-notes.md) and [field classification](architecture/APPLICATION_FIELD_CLASSIFICATION.md) references.
- **Windows/Linux issues:** Windows cross-compilation is verified in CI, but neither platform has native acceptance evidence. Report the OS/architecture, `go version`, exact command and sanitized error output. Do not include personal resumes or employer form data.

For the macOS candidate package and its signing/installation limitations, see [release/macos/README.md](../release/macos/README.md) and the [release checklist](RELEASE_CHECKLIST.md).

## Follow a change and debug it

Start with the source map in the [codebase guide](CODEBASE_GUIDE.md). It shows how a template control maps to an HTTP route, handler, persistence operation, and browser command.

For browser mode, keep the server terminal open to read startup and error logs, and use the browser's developer tools to inspect the local page. Reproduce data-related issues with a separate `YOURMOVE_DATA_DIR`; reproduce logic issues with a focused Go test. A managed employer browser session is in memory and does not return after the YourMove process exits.

## Try the workflow and report friction

Save an opportunity, review its imported details, add a test resume if needed, and read the Prepare workspace. If you choose to open an employer form, review it yourself. Do not submit an application as part of a test. Only record a completed application in YourMove after you have actually submitted it yourself.

[Report a bug](https://github.com/jenksed/yourmove-go/issues/new?template=bug-report.md) or [share experience feedback](https://github.com/jenksed/yourmove-go/issues/new?template=experience-feedback.md). Remove personal and employer application data from logs or screenshots before posting.
