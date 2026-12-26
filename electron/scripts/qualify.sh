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
review_workspace=$(mktemp -d /private/tmp/yourmove-kan17-review.XXXXXX)
printf 'kan17-native-fill-v1\n' > "$review_workspace/.yourmove-kan17"
cp "$workspace/yourmove-backend" "$review_workspace/yourmove-backend"
echo "Opportunity review workspace: $review_workspace"
YOURMOVE_ELECTRON_QUALIFY=1 YOURMOVE_ELECTRON_REVIEW=1 YOURMOVE_DATA_DIR="$review_workspace" node scripts/launch.mjs
