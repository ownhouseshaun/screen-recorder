#!/bin/bash
# Makes the pictures of one lane: tools/howto/run.sh <folder for the pictures> <lane> (after "npx electron-vite build").
cd "$(dirname "$0")/../.."
exec xvfb-run -a -s "-screen 0 3400x2200x24" node "tools/howto/lane-$2.cjs" "$1" $3
