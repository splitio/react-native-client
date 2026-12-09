#!/bin/bash

set -euo pipefail

ROOT_DIR=$(cd "$(dirname "$0")/.." && pwd)
WORK_DIR=$(mktemp -d "${TMPDIR:-/tmp}/splitio-react-native-test.XXXXXX")
APP_DIR="$WORK_DIR/app"
trap 'rm -rf "$WORK_DIR"' EXIT

cd "$ROOT_DIR"
npm run build
TARBALL=$(npm pack --ignore-scripts --silent --pack-destination "$WORK_DIR")

mkdir "$APP_DIR"
cd "$APP_DIR"
npm init -y > /dev/null
npm install --ignore-scripts --no-audit --no-fund \
  "$WORK_DIR/$TARBALL" \
  react-native@0.88.0 \
  react@19.3.0 \
  @react-native-community/cli@20.2.0 \
  @react-native/babel-preset@0.88.0 \
  @react-native/metro-config@0.88.0

node <<'NODE'
const path = require('path');

const sdkDir = path.dirname(require.resolve('@splitsoftware/splitio-react-native/package.json'));
const shimPath = require.resolve('event-target-shim', { paths: [sdkDir] });
const EventTarget = require(shimPath);
const { version } = require('event-target-shim/package.json');

if (!version.startsWith('5.')) throw new Error(`Expected event-target-shim v5, found ${version}`);
if (typeof EventTarget !== 'function') throw new Error('event-target-shim v5 default export is not a constructor');
console.log(`Resolved event-target-shim@${version} from ${shimPath}`);
NODE

cat > index.js <<'EOF'
require('@splitsoftware/splitio-react-native');
EOF

cat > babel.config.js <<'EOF'
module.exports = { presets: ['module:@react-native/babel-preset'] };
EOF

cat > metro.config.js <<'EOF'
const { getDefaultConfig, mergeConfig } = require('@react-native/metro-config');
module.exports = mergeConfig(getDefaultConfig(__dirname), {});
EOF

CI=1 ./node_modules/.bin/react-native bundle \
  --entry-file index.js \
  --platform ios \
  --dev false \
  --bundle-output "$WORK_DIR/index.bundle" \
  --reset-cache

echo 'React Native 0.88 clean-install and Metro bundle checks passed.'
