#!/usr/bin/env bash
# Writes the current year into this project's own copyright notices.
# Usage: bash .github/set-year.sh [YEAR]
set -euo pipefail
cd "$(dirname "$0")/.."
export y="${1:-$(TZ=Africa/Cairo date +%Y)}"
[[ "$y" =~ ^20[0-9]{2}$ ]] || { echo "bad year: $y" >&2; exit 1; }
git ls-files -z -- . ':!vendor' ':!.github' | xargs -0 -r grep -lIZ -E 'Mr\. Joe|RawaQ|\.svg\?v=|&#169;' \
  | xargs -0 -r perl -CSD -Mutf8 -pi -e '
    BEGIN { $y = $ENV{y}; ($bn = $y) =~ tr/0-9/০-৯/ }
    s/(Copyright )20\d\d( Mr\. Joe)/$1$y$2/g;
    s/(Signature of Mr\. Joe, copyright )20\d\d/$1$y/g;
    s/(&#169; )20\d\d(<\/text>)/$1$y$2/g;
    s/(© )20[0-9][0-9]( RawaQ)/$1$y$2/g;
    s/(© )২০[০-৯]{2}( RawaQ)/$1$bn$2/g;
    s/(<small>© )20\d\d(<\/small>)/$1$y$2/g;
    s/(signature-(?:dark|light)\.svg\?v=)20\d\d/$1$y/g;
  '
