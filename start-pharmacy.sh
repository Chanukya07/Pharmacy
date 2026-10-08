#!/bin/sh
set -eu
cd "$(dirname "$0")"

if [ ! -f app.py ] || [ ! -f scripts/launch.py ] || [ ! -f static/index.html ]; then
  echo "Pharmacy Desk files are incomplete. Extract the entire ZIP before starting it." >&2
  exit 1
fi

if command -v python3 >/dev/null 2>&1 && python3 -c 'import sys; raise SystemExit(0 if sys.version_info >= (3, 10) else 1)' >/dev/null 2>&1; then
  exec python3 scripts/launch.py
fi
if command -v python >/dev/null 2>&1 && python -c 'import sys; raise SystemExit(0 if sys.version_info >= (3, 10) else 1)' >/dev/null 2>&1; then
  exec python scripts/launch.py
fi

echo "Pharmacy Desk needs Python 3.10 or newer. Install Python and try again." >&2
exit 1
