#!/usr/bin/env bash
#
# install.sh - installs opencode-subs-usage for the current user by copying the runtime package
# into <Config>/opencode/plugins/opencode-subs-usage, where opencode-cli autodiscovers it.
#
# SAFETY: the default is a DRY RUN. Nothing is written unless --apply is passed, so running
# scripts/install.sh by accident does not touch the real profile. Installing for real changes the
# user's OpenCode config folder; ask before running with --apply.
#
# The installer copies only the runtime payload (package.json, src/, gui/plugin.toml,
# gui/init.js, gui/src/, gui/icons/, gui/locales/, gui/package.json, LICENSE, README.md). It never
# copies tests, docs, types, scripts or node_modules, and never touches credentials or databases.
#
# Usage: scripts/install.sh [--source DIR] [--data DIR] [--force] [--dry-run | --apply]

set -euo pipefail

say() { printf '%s\n' "$*"; }
warn() { printf '  warning: %s\n' "$*" >&2; }
die() { printf 'error: %s\n' "$*" >&2; exit 1; }

usage() {
    cat <<'EOF'
usage: install.sh [--source DIR] [--data DIR] [--force] [--dry-run | --apply]

  --source DIR  Repository root. Defaults to the parent folder of this script.
  --data DIR    OpenCode config root. Defaults to ${XDG_CONFIG_HOME:-$HOME/.config}/opencode.
  --force       Update an existing install in place (plugin-data and databases are kept).
  --dry-run     Print what would be copied or removed and change nothing (default).
  --apply       Really write the files (modifies the profile).
EOF
}

on_error() {
    local status=$?
    printf 'error: install failed (exit %s).\n' "$status" >&2
    printf '       nothing outside the plugin folder was changed.\n' >&2
    exit "$status"
}
trap on_error ERR

normalize_path() {
    local path=$1 part out=""
    local -a parts
    IFS=/ read -r -a parts <<< "$path"
    for part in "${parts[@]}"; do
        case $part in
            ''|.) ;;
            ..) out=${out%/*} ;;
            *) out=$out/$part ;;
        esac
    done
    printf '%s\n' "${out:-/}"
}

absolute_path() {
    case $1 in
        /*) normalize_path "$1" ;;
        *) normalize_path "$PWD/$1" ;;
    esac
}

strictly_under() {
    local parent=$1 child=$2
    [ "$child" != "$parent" ] || return 1
    case $child in
        "$parent"/*) return 0 ;;
        *) return 1 ;;
    esac
}

manifest_value() {
    local text=$1 key=$2 line rest
    while IFS= read -r line; do
        line=${line#"${line%%[![:space:]]*}"}
        case $line in
            "$key"[[:space:]]*=*) ;;
            *) continue ;;
        esac
        rest=${line#*=}
        rest=${rest#"${rest%%[![:space:]]*}"}
        case $rest in
            \"*) ;;
            *) continue ;;
        esac
        rest=${rest#\"}
        printf '%s\n' "${rest%%\"*}"
        return 0
    done <<< "$text"
    return 0
}

package_value() {
    python3 -c 'import json,sys; print(json.load(open(sys.argv[1])).get(sys.argv[2], ""))' "$1" "$2" 2>/dev/null || true
}

source_arg=""
data_arg=""
force=0
dry_run=1

while [ $# -gt 0 ]; do
    case $1 in
        --source)
            [ $# -ge 2 ] || { usage >&2; die "--source needs a folder."; }
            source_arg=$2
            shift 2
            ;;
        --source=*) source_arg=${1#*=}; shift ;;
        --data)
            [ $# -ge 2 ] || { usage >&2; die "--data needs a folder."; }
            data_arg=$2
            shift 2
            ;;
        --data=*) data_arg=${1#*=}; shift ;;
        --force|-f) force=1; shift ;;
        --dry-run|--what-if|--whatif|-n) dry_run=1; shift ;;
        --apply) dry_run=0; shift ;;
        --help|-h) usage; exit 0 ;;
        *) usage >&2; die "unknown argument: $1" ;;
    esac
done

script_dir=$(CDPATH= cd -P "$(dirname "$0")" && pwd -P)
if [ -z "$source_arg" ]; then
    source_root=$(normalize_path "$script_dir/..")
else
    source_root=$(absolute_path "$source_arg")
fi
[ -d "$source_root" ] || die "no folder $source_root; pass --source <repository root>."

pkg_path=$source_root/package.json
manifest_path=$source_root/gui/plugin.toml
[ -f "$pkg_path" ] || die "no package.json in $source_root; pass --source <repository root>."
[ -f "$manifest_path" ] || die "no gui/plugin.toml in $source_root."
plugin_id=$(manifest_value "$(<"$manifest_path")" id)
package_name=$(package_value "$pkg_path" name)
[ -n "$plugin_id" ] || die "gui/plugin.toml has no quoted id."
[ -n "$package_name" ] || die "package.json has no name."
if ! [[ $plugin_id =~ ^[a-z][a-z0-9-]{0,63}$ ]]; then
    die "plugin id '$plugin_id' is not a simple plugin id."
fi
if [ "$plugin_id" != "$package_name" ]; then
    die "gui/plugin.toml id '$plugin_id' does not match package name '$package_name'."
fi
if ! python3 - "$pkg_path" <<'PY'
import json, sys
pkg = json.load(open(sys.argv[1]))
exports = pkg.get("exports") or {}
sys.exit(0 if exports.get(".") == "./src/server.js" and exports.get("./gui-experimental") == "./gui/plugin.toml" else 1)
PY
then
    die "package.json exports must map '.' to ./src/server.js and './gui-experimental' to ./gui/plugin.toml."
fi

payload=("package.json" "LICENSE" "README.md" "gui/plugin.toml" "gui/package.json" "gui/init.js")
source_prefix=$source_root/
for tree in src gui/src gui/icons gui/locales; do
    tree_path=$source_root/$tree
    [ -d "$tree_path" ] || die "missing folder $tree_path"
    while IFS= read -r -d '' file; do
        payload+=("${file#"$source_prefix"}")
    done < <(find "$tree_path" -type f -print0 | sort -z)
    while IFS= read -r -d '' link; do
        warn "skipping link $link"
    done < <(find "$tree_path" -type l -print0)
done

for relative in "${payload[@]}"; do
    [ -f "$source_root/$relative" ] || die "missing file $source_root/$relative; nothing was copied."
done

if [ -z "$data_arg" ]; then
    case ${XDG_CONFIG_HOME:-} in
        /*) config_root=$XDG_CONFIG_HOME/opencode ;;
        *) [ -n "${HOME:-}" ] || die "HOME is not set; pass --data <path>."
           config_root=$HOME/.config/opencode ;;
    esac
else
    config_root=$data_arg
fi
config_root=$(absolute_path "$config_root")
if [ -e "$config_root" ] && [ ! -d "$config_root" ]; then
    die "$config_root is a file, not a folder."
fi
plugins_dir=$config_root/plugins
if [ -e "$plugins_dir" ] && [ ! -d "$plugins_dir" ]; then
    die "$plugins_dir is a file, not a folder."
fi
if [ -d "$plugins_dir" ]; then
    plugins_dir=$(CDPATH= cd -P "$plugins_dir" && pwd -P)
fi
destination=$plugins_dir/$plugin_id
strictly_under "$plugins_dir" "$destination" || die "refusing a destination outside $plugins_dir: $destination"
if [ -L "$destination" ]; then
    die "refusing to install into a link: $destination"
fi

destination_existed=0
if [ -d "$destination" ]; then
    destination_existed=1
elif [ -e "$destination" ]; then
    die "$destination is a file, not a folder."
fi
if [ "$destination_existed" -eq 1 ] && [ "$force" -eq 0 ]; then
    say "error: $destination already exists."
    say "       pass --force to update it in place (plugin-data and databases are kept)."
    exit 1
fi
if [ "$destination_existed" -eq 1 ] && [ -f "$destination/gui/plugin.toml" ]; then
    old_id=$(manifest_value "$(<"$destination/gui/plugin.toml")" id)
    if [ -n "$old_id" ] && [ "$old_id" != "$plugin_id" ]; then
        die "destination holds plugin '$old_id', not '$plugin_id': $destination"
    fi
fi

say "Subs Usage - install"
say "  source      $source_root"
say "  plugin      $plugin_id"
say "  destination $destination"
say "  files       ${#payload[@]}"
say ""
if [ "$dry_run" -eq 1 ]; then
    say "  DRY RUN: nothing is copied or removed. Pass --apply to install."
    say ""
fi

ensure_dir() {
    local dir=$1 rest cur=$destination segment
    rest=${dir#"$destination"}
    rest=${rest#/}
    [ -n "$rest" ] || return 0
    local -a segments
    IFS=/ read -r -a segments <<< "$rest"
    for segment in "${segments[@]}"; do
        [ -n "$segment" ] || continue
        cur=$cur/$segment
        if [ -L "$cur" ]; then
            warn "replacing link $cur with a folder"
            rm -f "$cur"
        fi
        [ -d "$cur" ] || mkdir "$cur"
    done
}

if [ "$destination_existed" -eq 0 ]; then
    if [ "$dry_run" -eq 1 ]; then
        say "  whatif: create $destination"
    else
        mkdir -p "$destination"
    fi
else
    say "  updating $destination in place"
fi

for relative in "${payload[@]}"; do
    from=$source_root/$relative
    to=$destination/$relative
    strictly_under "$destination" "$to" || die "refusing to write outside $destination: $to"
    if [ "$dry_run" -eq 1 ]; then
        say "  whatif: copy $relative"
        continue
    fi
    ensure_dir "$(dirname "$to")"
    if [ -L "$to" ]; then rm -f "$to"; fi
    cp -f "$from" "$to"
done

expected_dirs=()
for relative in "${payload[@]}"; do
    parent=$(dirname "$relative")
    while [ "$parent" != "." ] && [ -n "$parent" ]; do
        expected_dirs+=("$parent")
        parent=$(dirname "$parent")
    done
done

is_expected_file() {
    local needle=$1 item
    for item in "${payload[@]}"; do
        [ "$item" = "$needle" ] && return 0
    done
    return 1
}
is_expected_dir() {
    local needle=$1 item
    [ ${#expected_dirs[@]} -gt 0 ] || return 1
    for item in "${expected_dirs[@]}"; do
        [ "$item" = "$needle" ] && return 0
    done
    return 1
}
is_empty_dir() { [ -z "$(ls -A "$1")" ]; }
remove_one() {
    local item=$1
    if [ "$dry_run" -eq 1 ]; then
        say "  whatif: remove $item"
        return 0
    fi
    if [ -d "$item" ] && [ ! -L "$item" ]; then rmdir "$item"; else rm -f "$item"; fi
    say "  removed $item"
}
remove_stale() {
    local dir=$1 entry relative
    for entry in "$dir"/* "$dir"/.[!.]* "$dir"/..?*; do
        if [ ! -e "$entry" ] && [ ! -L "$entry" ]; then continue; fi
        if ! strictly_under "$destination" "$entry"; then
            warn "leaving $entry (outside $destination)"
            continue
        fi
        relative=${entry#"$destination"}
        relative=${relative#/}
        if [ -L "$entry" ]; then
            is_expected_file "$relative" || remove_one "$entry"
            continue
        fi
        if [ -d "$entry" ]; then
            remove_stale "$entry"
            [ -d "$entry" ] || continue
            if is_expected_dir "$relative"; then continue; fi
            if [ "$dry_run" -eq 1 ] || is_empty_dir "$entry"; then remove_one "$entry"; fi
        else
            if ! is_expected_file "$relative"; then remove_one "$entry"; fi
        fi
    done
}
if [ "$destination_existed" -eq 1 ]; then
    remove_stale "$destination"
fi

if [ "$dry_run" -eq 0 ]; then
    for required in package.json gui/plugin.toml gui/init.js src/server.js; do
        [ -f "$destination/$required" ] || die "the copy did not produce $destination/$required"
    done
fi

say ""
if [ "$dry_run" -eq 1 ]; then
    say "  DRY RUN: nothing was written."
    exit 0
fi
say "  done."
say ""
cat <<'EOF'
Next:
  - Restart OpenCode / Rune (or restart the local server; the plugin is loaded by opencode-cli and
    its GUI is served to Rune as a Package plugin).
  - Rune asks once: Enable plugin "Subs Usage"? Review the capability server-write and choose
    Enable. Consent is keyed to the SHA-256 of the GUI files: editing gui/* asks again.
  - Alternative: put the repository directory in the "plugins" array of opencode.json instead.
EOF

exit 0