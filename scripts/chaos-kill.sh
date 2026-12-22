#!/bin/sh
# Pull-the-plug test: waits a random number of minutes, then kill -9s the running shift process.
# usage: scripts/chaos-kill.sh <shiftId> <minMinutes> <maxMinutes>
set -u
SHIFT="$1"; MIN="$2"; MAX="$3"
cd "$(dirname "$0")/.."
LOG="state/$SHIFT/supervisor.log"
WAIT=$(( (MIN + $(od -An -N2 -tu2 /dev/urandom | tr -d ' ') % (MAX - MIN + 1)) * 60 ))
echo "$(date -u +%Y-%m-%dT%H:%M:%SZ) chaos-kill armed: in $((WAIT / 60)) min" >> "$LOG"
sleep "$WAIT"
PID=$(cat "state/$SHIFT/shift.pid" 2>/dev/null || true)
if [ -n "$PID" ] && kill -0 "$PID" 2>/dev/null; then
  kill -9 "$PID"
  echo "$(date -u +%Y-%m-%dT%H:%M:%SZ) chaos-kill: kill -9 $PID (pull the plug)" >> "$LOG"
else
  echo "$(date -u +%Y-%m-%dT%H:%M:%SZ) chaos-kill: no running shift process" >> "$LOG"
fi
