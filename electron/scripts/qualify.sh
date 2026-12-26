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
YOURMOVE_ELECTRON_QUALIFY=1 YOURMOVE_ELECTRON_SCENARIO=review YOURMOVE_DATA_DIR="$review_workspace" node scripts/launch.mjs
writing_workspace=$(mktemp -d /private/tmp/yourmove-kan17-writing.XXXXXX)
printf 'kan17-native-fill-v1\n' > "$writing_workspace/.yourmove-kan17"
cp "$workspace/yourmove-backend" "$writing_workspace/yourmove-backend"
echo "Reusable writing workspace: $writing_workspace"
YOURMOVE_ELECTRON_QUALIFY=1 YOURMOVE_ELECTRON_SCENARIO=writing YOURMOVE_DATA_DIR="$writing_workspace" node scripts/launch.mjs
YOURMOVE_ELECTRON_QUALIFY=1 YOURMOVE_ELECTRON_SCENARIO=writing YOURMOVE_ELECTRON_RESTART=1 YOURMOVE_DATA_DIR="$writing_workspace" node scripts/launch.mjs
marketplace_workspace=$(mktemp -d /private/tmp/yourmove-kan17-marketplace.XXXXXX)
printf 'kan17-native-fill-v1\n' > "$marketplace_workspace/.yourmove-kan17"
cp "$workspace/yourmove-backend" "$marketplace_workspace/yourmove-backend"
echo "Marketplace acquisition workspace: $marketplace_workspace"
YOURMOVE_ELECTRON_QUALIFY=1 YOURMOVE_ELECTRON_SCENARIO=marketplace YOURMOVE_DATA_DIR="$marketplace_workspace" node scripts/launch.mjs
