#!/bin/sh
set -eu
cd "$(dirname "$0")/.."
cp LICENSE firefox/LICENSE
npm ci --ignore-scripts
npm run vendor
npm test
npm run lint
npm run build
