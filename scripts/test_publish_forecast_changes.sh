#!/usr/bin/env bash
set -euo pipefail
publisher="$(cd "$(dirname "$0")" && pwd)/publish_forecast_changes.sh"
tmp="$(mktemp -d)";trap 'rm -rf "$tmp"' EXIT
git init --bare -q --initial-branch=main "$tmp/remote.git"
git clone -q "$tmp/remote.git" "$tmp/a"
cd "$tmp/a"
git config user.name test;git config user.email test@example.invalid
printf 'old forecast\n' > forecast.json
printf 'old dashboard\n' > index.html
git add .;git commit -qm base;git push -q origin main
git clone -q "$tmp/remote.git" "$tmp/b"
cd "$tmp/b";git config user.name test;git config user.email test@example.invalid
# Simulate another workflow committing while the NOAA run downloads data.
printf 'new soundings\n' > sounding.json;git add sounding.json;git commit -qm soundings;git push -q origin main
cd "$tmp/a";printf 'new forecast\n' > forecast.json;git add forecast.json;git commit -qm forecast
bash "$publisher" json
git fetch -q origin main
test "$(git show origin/main:forecast.json)" = 'new forecast'
test "$(git show origin/main:sounding.json)" = 'new soundings'
# Concurrent HTML edit must not be overwritten by an already browser-tested revision.
cd "$tmp/b";git pull -q --ff-only;printf 'upstream dashboard\n' > index.html;git add index.html;git commit -qm upstream;git push -q origin main
cd "$tmp/a";printf 'tested dashboard\n' > index.html;git add index.html;git commit -qm tested
bash "$publisher" html
git fetch -q origin main
test "$(git show origin/main:index.html)" = 'upstream dashboard'
# Dirty working tree is rejected before rebase.
printf 'uncommitted\n' > index.html
if bash "$publisher" json; then echo "dirty tree unexpectedly accepted";exit 1;fi
# A genuinely overlapping JSON edit is not auto-resolved or overwritten.
git reset -q --hard origin/main
cd "$tmp/b"
printf 'upstream forecast\n' > forecast.json;git add forecast.json;git commit -qm upstream_forecast;git push -q origin main
cd "$tmp/a"
printf 'competing forecast\n' > forecast.json;git add forecast.json;git commit -qm conflicting_forecast
if bash "$publisher" json; then echo "overlapping forecast unexpectedly published";exit 1;fi
git fetch -q origin main
test "$(git show origin/main:forecast.json)" = 'upstream forecast'
echo 'PASS concurrent JSON publication, preservation of upstream HTML, dirty-tree guard, overlapping-data conflict guard'
