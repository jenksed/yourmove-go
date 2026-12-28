#!/bin/sh
set -eu
if [ "$#" -lt 1 ] || [ "$#" -gt 2 ]; then
  echo "Usage: $0 /absolute/path/to/synthetic-workspace [path/to/YourMove Electron.app]" >&2
  exit 2
fi
case "$1" in
  /*) ;;
  *) echo "Use an absolute workspace path." >&2; exit 2 ;;
esac
electron_dir=$(CDPATH= cd -- "$(dirname -- "$0")/.." && pwd)
bundle="${2:-$electron_dir/release/mac-arm64/YourMove Electron.app}"
unset ELECTRON_RUN_AS_NODE
export YOURMOVE_DATA_DIR="$1"
exec "$bundle/Contents/MacOS/YourMove Electron" --user-data-dir="${1%/}/electron-userdata"
