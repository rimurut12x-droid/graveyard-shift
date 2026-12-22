#!/bin/sh
# Keeps a shift running until its deadline: restarts it if the process dies, keeps the Mac awake.
# usage: scripts/supervise.sh <shiftId> <hours>
set -u
SHIFT="$1"; HOURS="$2"
cd "$(dirname "$0")/.."
mkdir -p "state/$SHIFT"
LOG="state/$SHIFT/supervisor.log"
UNTIL=$(node -e "console.log(new Date(Date.now()+$HOURS*3600e3).toISOString())")
say() { echo "$(date -u +%Y-%m-%dT%H:%M:%SZ) $*" >> "$LOG"; }
say "supervisor start shift=$SHIFT until=$UNTIL"
caffeinate -dimsu -w $$ &
while :; do
  NOW=$(date -u +%Y-%m-%dT%H:%M:%SZ)
  if [ "$(printf '%s\n%s\n' "$NOW" "$UNTIL" | sort | head -1)" = "$UNTIL" ]; then say "deadline reached"; break; fi
  say "starting shift process"
  npx tsx src/cli.ts run --shift "$SHIFT" --until "$UNTIL" >> "state/$SHIFT/process.log" 2>&1
  CODE=$?
  if [ $CODE -eq 0 ]; then say "shift process exited 0 (done or deadline)"; break; fi
  say "shift process died (exit $CODE), restarting in 5 s"
  sleep 5
done
say "supervisor end"
