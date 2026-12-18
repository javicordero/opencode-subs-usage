#!/usr/bin/env bash
# Headless smoke test of the GUI half against what the repository ships: runs the real desktop
# binary with --plugin-dir on a fixture session in completely isolated XDG/Rune directories and
# checks that the two header rings render. Does not touch the user's profile or server.
set -euo pipefail
desktop=${1:?Usage: bash scripts/validate.sh /path/to/opencode-dev}
here=$(cd "$(dirname "$0")" && pwd)
repo=$(cd "$here/.." && pwd)
base=${TMPDIR:-/tmp}
root=$(mktemp -d "$base/subs-usage-validate.XXXXXX")
trap 'rm -rf -- "$root"' EXIT
mkdir -p "$root/home" "$root/rune"/{config,data,cache,state}
env -u OPENCODE_SERVER_URL -u OPENCODE_SERVER_PASSWORD -u OPENCODE_CONFIG_DIR \
    HOME="$root/home" XDG_CONFIG_HOME="$root/rune/config" XDG_DATA_HOME="$root/rune/data" \
    XDG_CACHE_HOME="$root/rune/cache" XDG_STATE_HOME="$root/rune/state" \
    RUNE_DIRS_ROOT="$root/rune" \
    timeout 60 "$desktop" --plugin-dir "$repo/gui" --scene session \
    --snap "$root/snap.png" --tree "$root/tree.json" --at 1.5 --size 1200x700 --theme dark \
    >"$root/run.out" 2>"$root/run.err"
[ -s "$root/snap.png" ] || { cat "$root/run.err" >&2; exit 1; }
python3 - "$root/tree.json" <<'PY'
import json, sys
tree = json.load(open(sys.argv[1]))
els = tree.get("elements", [])
def rect_for(key):
    for e in els:
        if e.get("key") == key:
            return e.get("rect")
    return None
openai = rect_for("subs-usage-openai-anchor")
go = rect_for("subs-usage-go-anchor")
context = None
for e in els:
    if e.get("key") == "session-header-context":
        context = e.get("rect")
        break
if not openai or not go:
    print("missing quota ring anchors", file=sys.stderr)
    sys.exit(1)
if not context:
    print("host context indicator missing", file=sys.stderr)
    sys.exit(1)
if not (openai[0] < go[0] < context[0]):
    print("wrong header order: openai=%s go=%s context=%s" % (openai, go, context), file=sys.stderr)
    sys.exit(1)
PY
if grep -qi 'icons/.*ignored\|icons/.*rejected' "$root/run.err"; then
    cat "$root/run.err" >&2
    exit 1
fi
echo "validate: OK (rings rendered in isolated fixture session)"