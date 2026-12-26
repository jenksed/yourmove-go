#!/bin/sh
set -eu
cd "$(dirname "$0")/.."
npm run build
workspace=$(mktemp -d /private/tmp/yourmove-kan17-electron.XXXXXX)
printf 'kan17-native-fill-v1\n' > "$workspace/.yourmove-kan17"
echo "Synthetic workspace: $workspace"
(cd .. && go build -tags qualification -o "$workspace/yourmove-backend" .)
YOURMOVE_ELECTRON_QUALIFY=1 YOURMOVE_DATA_DIR="$workspace" node scripts/launch.mjs
YOURMOVE_ELECTRON_QUALIFY=1 YOURMOVE_ELECTRON_RESTART=1 YOURMOVE_DATA_DIR="$workspace" node scripts/launch.mjs
