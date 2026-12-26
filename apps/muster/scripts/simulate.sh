#!/bin/bash
set -euo pipefail
DIR="$HOME/.capy/work/agentbar-sim"
mkdir -p "$DIR/bin" "$DIR/projects/agentbar" "$DIR/projects/t3code" "$DIR/projects/Lumi-Term" "$DIR/projects/config"
cc -O2 -o "$DIR/bin/simagent" "$(dirname "$0")/simagent.c"
for name in claude codex opencode gemini droid aider; do cp "$DIR/bin/simagent" "$DIR/bin/$name"; done
PIDFILE="$DIR/pids.txt"
: > "$PIDFILE"
start() {
    local name="$1" mode="$2" dir="$3"
    (cd "$DIR/projects/$dir" && exec "$DIR/bin/$name" "$mode") &
    echo "$!" >> "$PIDFILE"
}
start claude run agentbar
start codex pause t3code
start gemini pause Lumi-Term
start droid run config
sleep 3600
