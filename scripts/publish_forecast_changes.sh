#!/usr/bin/env bash
# Publish one already-committed forecast or browser-tested HTML change.
# Never force-push and never silently resolve a data conflict.
set -euo pipefail
mode="${1:?usage: publish_forecast_changes.sh json|html}"
case "$mode" in json|html) ;; *) echo "invalid publication mode: $mode" >&2; exit 2;; esac
if ! git diff --quiet || ! git diff --cached --quiet; then
  echo "::error::Tracked working tree must be clean before forecast publication."
  git status --short
  exit 1
fi
for attempt in 1 2 3 4 5; do
  if git push origin HEAD:main; then exit 0; fi
  if [ "$attempt" -eq 5 ]; then echo "::error::Push retries exhausted"; exit 1; fi
  git fetch origin '+refs/heads/main:refs/remotes/origin/main'
  if [ "$mode" = html ] && ! git diff --quiet HEAD^ origin/main -- index.html; then
    echo "::warning::Dashboard HTML changed upstream after browser testing; keeping the newer published HTML. Forecast JSON was already published."
    exit 0
  fi
  if ! git rebase origin/main; then
    git rebase --abort || true
    echo "::error::Concurrent changes overlap; refusing to discard or overwrite them."
    exit 1
  fi
  sleep 3
done
