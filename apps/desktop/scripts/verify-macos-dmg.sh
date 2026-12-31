#!/bin/bash
set -euo pipefail
image=${1:?Expected a DMG path}
mount=$(mktemp -d)
hdiutil verify "$image"
hdiutil attach -quiet -readonly -nobrowse -mountpoint "$mount" "$image"
trap 'hdiutil detach "$mount" && rmdir "$mount"' EXIT
codesign --verify --deep --strict --verbose=1 "$mount/Forge.app"
test -f "$mount/Forge.app/Contents/Resources/company-desktop/src/renderer/app.js"
test -f "$mount/Forge.app/Contents/Resources/company-desktop/dist/preload.cjs"
test -f "$mount/Forge.app/Contents/Resources/company-desktop/dist/preload-api.cjs"
node "$(dirname "$0")/test-packaged-company.mjs" "$mount/Forge.app/Contents/MacOS/Forge"
