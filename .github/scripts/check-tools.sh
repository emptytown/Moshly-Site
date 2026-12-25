#!/usr/bin/env bash
# Opens Moshly and every tool, and prints one line for each one that is down.
# Tools with a database answer only when the database does too.
set -u

CHECKS="
Moshly|https://moshly.io/api/health|\"ok\":true
Quote|https://quote.moshly.io/api/health|\"ok\":true
MerchPad|https://merchpad.moshly.io/api/health|\"ok\":true
Run|https://run.moshly.io/health|\"database\":\"up\"
Rank|https://rank.moshly.io/api/trpc/system.health|\"ok\":true
Days|https://days.moshly.io/|<html
Brain|https://brain.moshly.io/|<html
Time|https://time.moshly.io/|<html
Tonic|https://tonic.moshly.io/|<html
Hz|https://hz.moshly.io/|<html
FifthSense|https://fifthsense.moshly.io/|<html
"

check() {
  local name=$1 url=$2 expected=$3 answer
  # The servers sleep when nobody uses them: give them time, and three chances.
  for attempt in 1 2 3; do
    answer=$(curl -sSL --max-time 40 -w '\n%{http_code}' "$url" 2>/dev/null)
    if [ "${answer##*$'\n'}" = 200 ] && grep -qiF -- "$expected" <<<"$answer"; then return; fi
    [ "$attempt" -lt 3 ] && sleep "${RETRY_WAIT:-20}"
  done
  echo "- $name ($url): code ${answer##*$'\n'}"
}

while IFS='|' read -r name url expected; do
  [ -n "$name" ] && check "$name" "$url" "$expected" &
done <<<"${CHECKS_OVERRIDE:-$CHECKS}"
wait
