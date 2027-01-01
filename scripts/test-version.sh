#!/usr/bin/env bash
# Runs the playground's tests against another version of Strapi, with the plugin installed from
# the package that would be published. Usage: scripts/test-version.sh <strapi version> [jest args]
set -euo pipefail
version="$1"
shift
root="$(cd "$(dirname "$0")/.." && pwd)"
app="$(mktemp -d "${TMPDIR:-/tmp}/playground-${version}-XXXXXX")"
trap 'rm -rf "${app:?}"' EXIT

cp -r "$root/playgrounds/app/." "$app"
rm -rf "$app/node_modules" "$app/dist" "$app/.tmp"
(cd "$root/packages/plugin-shield" && npm pack --silent --pack-destination "$app" >/dev/null)
package="$(ls "$app"/*.tgz)"

VERSION="$version" PACKAGE="$package" APP="$app" node -e '
  const fs = require("fs");
  const file = `${process.env.APP}/package.json`;
  const json = JSON.parse(fs.readFileSync(file, "utf8"));
  for (const name of Object.keys(json.dependencies)) {
    if (name.startsWith("@strapi/")) json.dependencies[name] = process.env.VERSION;
  }
  json.dependencies["@strapi-community/plugin-shield"] = `file:${process.env.PACKAGE}`;
  json.dependencies.pg = "^8.13.0";
  json.dependencies.mysql2 = "^3.9.8";
  fs.writeFileSync(file, JSON.stringify(json, null, 2));
'
cd "$app"
npm install --no-audit --no-fund --legacy-peer-deps --silent
node_modules/.bin/jest --forceExit "$@"
