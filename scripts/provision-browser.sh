#!/bin/sh
set -eu

if [ "$(uname -s)" != "Darwin" ]; then
  echo "Browser provisioning currently supports macOS only." >&2
  exit 1
fi

runtime_root="${YOURMOVE_BROWSER_HOME:-$HOME/Library/Application Support/YourMove/BrowserRuntime}"
case "$runtime_root" in /*) ;; *) echo "YOURMOVE_BROWSER_HOME must be absolute." >&2; exit 1 ;; esac
mkdir -p "$runtime_root"
chmod 700 "$runtime_root"

# Playwright downloads its pinned Chrome for Testing build directly from its
# official browser CDN into a YourMove-owned location, never its shared cache.
PLAYWRIGHT_BROWSERS_PATH="$runtime_root" npm exec --yes --package=playwright@1.58.2 -- playwright install chromium

browser="$(find "$runtime_root" -type f -path '*/Google Chrome for Testing.app/Contents/MacOS/Google Chrome for Testing' -print -quit)"
if [ -z "$browser" ] || [ ! -x "$browser" ]; then
  echo "Playwright completed without an executable Chrome for Testing runtime." >&2
  exit 1
fi
"$browser" --version
echo "YourMove browser runtime: $browser"
du -sh "$runtime_root"
