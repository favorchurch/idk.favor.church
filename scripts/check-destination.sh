#!/bin/sh
# Stop before writing to a repository that is not as visible as you think.
# Usage: sh scripts/check-destination.sh <owner/repo> <public|private>
[ $# -eq 2 ] || { echo "usage: $0 <owner/repo> <public|private>" >&2; exit 2; }
actual="$(gh api "repos/$1" --jq .visibility 2>/dev/null)" || { echo "STOP: could not read that repository's visibility." >&2; exit 1; }
if [ "$actual" != "$2" ]; then
  echo "STOP: that repository is $actual, not $2. Do not write to it." >&2
  exit 1
fi
echo "Confirmed $actual."
