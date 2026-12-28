#!/usr/bin/env sh
# RawaQ AI installer for Linux and macOS. Installs the `rawaq` command from npm, then runs `rawaq install`.
# Database: set RAWAQ_ADMIN_DATABASE_URL (creates a restricted app role; URL not stored) or RAWAQ_DATABASE_URL.
set -eu
need() { command -v "$1" >/dev/null 2>&1 || { echo "Missing: $1. Install Node.js 22 or newer (npm included) first." >&2; exit 1; }; }
need node; need npm
major=$(node -p "process.versions.node.split('.')[0]")
[ "$major" -ge 22 ] || { echo "Node.js 22 or newer is required (found $(node -v))." >&2; exit 1; }
prefix="${RAWAQ_NPM_PREFIX:-$HOME/.rawaq-npm}"
echo "Installing rawaq-ai into $prefix (no system-wide changes)..."
npm install --global --prefix "$prefix" rawaq-ai
export PATH="$prefix/bin:$PATH"
if [ -z "${RAWAQ_ADMIN_DATABASE_URL:-}${RAWAQ_DATABASE_URL:-}" ]; then
  echo "Installed. Set RAWAQ_ADMIN_DATABASE_URL or RAWAQ_DATABASE_URL, then run: rawaq install"
else
  rawaq install
fi
echo "Add to your shell profile: export PATH=\"$prefix/bin:\$PATH\""
