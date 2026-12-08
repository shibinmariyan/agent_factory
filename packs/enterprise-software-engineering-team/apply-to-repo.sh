#!/bin/sh
# Copies the generated pack into a clone of the team's repository, then puts the hand-written overlay files over it.
# Usage: apply-to-repo.sh <generated pack> <repository clone>
# It writes only inside the clone. It does not commit, tag or push.
set -e
[ -d "$1" ] && [ -d "$2" ] || { echo "Usage: apply-to-repo.sh <generated pack> <repository clone>" >&2; exit 64; }
here=$(cd "$(dirname "$0")" && pwd)
rsync -a --exclude README.md --exclude .git "$1"/ "$2"/
cp "$1"/README.md "$2"/PACK-README.md
cp "$here"/overlay/README.md "$here"/overlay/SECURITY.md "$2"/
cat "$here"/overlay/GOVERNANCE.owasp.md >> "$2"/GOVERNANCE.md
