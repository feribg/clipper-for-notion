#!/usr/bin/env bash
# One-shot setup after cloning: install deps, bundle the extension, generate
# the Safari Xcode wrapper if missing, build it, and launch the host app so
# the extension registers with Safari.
#
#   ./setup.sh            ad-hoc build ("Sign to Run Locally" — needs Safari's
#                         "Allow unsigned extensions" after every Safari quit)
#   ./setup.sh --team ABCDE12345
#                         signed build with your Apple Development team ID
#                         (free personal team works) — no unsigned toggle needed
set -euo pipefail
cd "$(dirname "$0")"

TEAM=""
if [[ "${1:-}" == "--team" && -n "${2:-}" ]]; then
  TEAM="$2"
fi

PROJECT="safari/Notion Clipper/Notion Clipper.xcodeproj"
BUNDLE_ID="com.feras.notion-clipper"

echo "==> Checking prerequisites"
command -v node >/dev/null || { echo "node is required (https://nodejs.org)"; exit 1; }
command -v xcodebuild >/dev/null || { echo "Xcode is required (App Store), then: xcodebuild -runFirstLaunch"; exit 1; }

echo "==> Installing dependencies"
npm install

echo "==> Building extension bundle (dist/)"
npm run build

if [[ ! -d "$PROJECT" ]]; then
  echo "==> Generating Safari Xcode project (one-time)"
  xcrun safari-web-extension-converter dist \
    --project-location safari \
    --app-name "Notion Clipper" \
    --bundle-identifier "$BUNDLE_ID" \
    --macos-only --no-open --no-prompt
  # The converter mismatches the app target's bundle id vs the extension's —
  # align them or the embedded-binary validation fails.
  sed -i '' "s/PRODUCT_BUNDLE_IDENTIFIER = \"com.feras.Notion-Clipper\"/PRODUCT_BUNDLE_IDENTIFIER = \"$BUNDLE_ID\"/g" \
    "$PROJECT/project.pbxproj"
fi

echo "==> Building Safari host app"
XCODE_ARGS=(-project "$PROJECT" -scheme "Notion Clipper" -configuration Debug -derivedDataPath safari/build build)
if [[ -n "$TEAM" ]]; then
  XCODE_ARGS+=(DEVELOPMENT_TEAM="$TEAM" CODE_SIGN_STYLE=Automatic CODE_SIGN_IDENTITY="Apple Development")
fi
xcodebuild "${XCODE_ARGS[@]}"

APP="safari/build/Build/Products/Debug/Notion Clipper.app"
echo "==> Launching host app to register the extension with Safari"
open "$APP"

cat <<'EOF'

Done. Next steps in Safari:
  1. If you built WITHOUT --team: Develop menu -> Developer Settings ->
     "Allow unsigned extensions" (re-enable after every full Safari quit).
     No Develop menu? Safari -> Settings -> Advanced -> "Show features for
     web developers".
  2. Safari -> Settings -> Extensions -> enable "Notion Clipper".
     (Using Safari profiles? Enable it per profile: Settings -> Profiles ->
     your profile -> Extensions.)
  3. Grant it access to api.notion.com (set to Allow) and the sites you clip.
  4. Click the toolbar icon -> Open Settings -> paste your Notion integration
     token + database ID(s) -> Connect & Save.

See README.md for the Notion-side setup (integration, sharing the databases).
EOF
