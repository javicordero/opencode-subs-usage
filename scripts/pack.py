#!/usr/bin/env python3
"""Builds the redistributable archive for opencode-subs-usage.

Writes dist/opencode-subs-usage-<version>.zip with the runtime install set: package.json,
LICENSE, README.md, src/, gui/package.json, gui/plugin.toml, gui/init.js, gui/src/, gui/icons/,
gui/locales/ and scripts/install.sh. Tests, docs, types, node_modules, dist and screenshots are
never included.

Every entry lives at the archive root, in deterministic order, with a fixed timestamp and mode,
so the same tree produces the same archive. Verified by default: the listing is printed,
package.json version and gui/plugin.toml id/version/contract must agree, and the entry set must
match the install set.

Pass --fixed-name to also write opencode-subs-usage.zip (byte copy for releases/latest) and
SHA256SUMS beside the versioned archive.

Usage: scripts/pack.py [--source DIR] [--output ZIP] [--skip-verify] [--fixed-name]
"""

import argparse
import hashlib
import json
import os
import re
import sys
import zipfile
from pathlib import Path

FIXED_TIME = (1980, 1, 1, 0, 0, 0)
FILE_MODE = 0o644 << 16
FIXED_FILES = (
    "package.json",
    "LICENSE",
    "README.md",
    "gui/package.json",
    "gui/plugin.toml",
    "gui/init.js",
    "scripts/install.sh",
)
REQUIRED_DIRS = ("src", "gui/src", "gui/icons", "gui/locales")


def say(message=""):
    print(message, flush=True)


def warn(message):
    print("  warning: " + message, file=sys.stderr, flush=True)


def die(message):
    print("error: " + message, file=sys.stderr, flush=True)
    sys.exit(1)


def manifest_value(text, key):
    match = re.search(r'(?m)^\s*' + re.escape(key) + r'\s*=\s*"([^"]+)"', text)
    return match.group(1) if match else None


def tree_files(root, directory):
    found = []
    for current, dirnames, filenames in os.walk(root / directory, followlinks=False):
        dirnames.sort()
        for name in sorted(filenames):
            path = Path(current) / name
            if path.is_symlink():
                warn("skipping link " + str(path))
                continue
            if path.is_file():
                found.append(path.relative_to(root).as_posix())
        for name in dirnames:
            if (Path(current) / name).is_symlink():
                warn("skipping link " + str(Path(current) / name))
    return found


def install_set(source):
    for directory in REQUIRED_DIRS:
        if not (source / directory).is_dir():
            die("missing folder " + str(source / directory))
    names = list(FIXED_FILES)
    for directory in REQUIRED_DIRS:
        names.extend(tree_files(source, directory))
    for name in names:
        if not (source / name).is_file():
            die("missing file " + str(source / name) + "; nothing was packed.")
    return sorted(set(names))


def write_zip(source, output, names):
    output.parent.mkdir(parents=True, exist_ok=True)
    if output.exists():
        output.unlink()
    with zipfile.ZipFile(output, "w", zipfile.ZIP_DEFLATED) as archive:
        for name in names:
            info = zipfile.ZipInfo(name, date_time=FIXED_TIME)
            info.compress_type = zipfile.ZIP_DEFLATED
            info.create_system = 3
            info.external_attr = FILE_MODE
            archive.writestr(info, (source / name).read_bytes())


def sha256(path):
    digest = hashlib.sha256()
    with path.open("rb") as stream:
        for chunk in iter(lambda: stream.read(1024 * 1024), b""):
            digest.update(chunk)
    return digest.hexdigest()


def verify(source, output, expected, pkg, manifest):
    say("Verify - listing")
    plugin_id = manifest_value(manifest, "id")
    version = manifest_value(manifest, "version")
    contract = manifest_value(manifest, "contract")
    if pkg.get("name") != plugin_id:
        die("package name and gui/plugin.toml id differ.")
    if pkg.get("version") != version:
        die("package.json version and gui/plugin.toml version differ.")
    with zipfile.ZipFile(output) as archive:
        infos = archive.infolist()
        names = [info.filename for info in infos]
        for info in infos:
            say("  " + info.filename + "  (" + str(info.file_size) + " bytes)")
        for name in names:
            if name.endswith("/") or "\\" in name or name.startswith("./"):
                die("bad entry name: " + name)
        packed = archive.read("gui/plugin.toml").decode("utf-8")
        if manifest_value(packed, "version") != version or manifest_value(packed, "contract") != contract:
            die("the packed manifest does not match the source contract/version.")
        packed_pkg = json.loads(archive.read("package.json").decode("utf-8"))
        if packed_pkg.get("version") != version or packed_pkg.get("name") != plugin_id:
            die("the packed package.json does not match.")
        if names != expected:
            die("the archive contents differ from the install set.")
        forbidden = [
            name for name in names
            if name.startswith(("docs/", "test/", "types/", "node_modules/", "dist/", ".git/"))
            or name.endswith(".log")
            or (name.startswith("scripts/") and name != "scripts/install.sh")
        ]
        if forbidden:
            die("forbidden entries: " + ", ".join(forbidden))
        say("  " + str(len(names)) + " entries, runtime set only")


def main():
    parser = argparse.ArgumentParser(
        description="Builds dist/opencode-subs-usage-<version>.zip from the runtime install set."
    )
    parser.add_argument("--source", default="", help="repository root; defaults to this script's parent")
    parser.add_argument("--output", default="", help="archive path; defaults to <source>/dist/opencode-subs-usage-<version>.zip")
    parser.add_argument("--skip-verify", action="store_true", help="only build: no listing, no checks")
    parser.add_argument("--fixed-name", action="store_true", help="also write opencode-subs-usage.zip and SHA256SUMS beside the archive")
    args = parser.parse_args()

    here = Path(__file__).resolve().parent
    source = Path(os.path.abspath(args.source)) if args.source else here.parent
    if not source.is_dir():
        die("no folder " + str(source) + "; pass --source <repository root>.")
    pkg_path = source / "package.json"
    manifest_path = source / "gui" / "plugin.toml"
    if not pkg_path.is_file() or not manifest_path.is_file():
        die("package.json or gui/plugin.toml missing in " + str(source))
    try:
        pkg = json.loads(pkg_path.read_text(encoding="utf-8"))
    except Exception as error:
        die("package.json is not valid JSON: " + str(error))
    manifest = manifest_path.read_text(encoding="utf-8")
    version = pkg.get("version")
    if not version:
        die("package.json has no version.")
    expected = install_set(source)
    output = Path(os.path.abspath(args.output)) if args.output else source / "dist" / ("opencode-subs-usage-" + version + ".zip")
    write_zip(source, output, expected)
    say("Packed " + str(output))
    if not args.skip_verify:
        verify(source, output, expected, pkg, manifest)
    if args.fixed_name:
        fixed = output.parent / "opencode-subs-usage.zip"
        fixed.write_bytes(output.read_bytes())
        digest_versioned = sha256(output)
        digest_fixed = sha256(fixed)
        if digest_versioned != digest_fixed:
            die("fixed-name copy differs from the versioned archive.")
        sums = output.parent / "SHA256SUMS"
        sums.write_text(
            digest_versioned + "  " + output.name + "\n"
            + digest_fixed + "  " + fixed.name + "\n",
            encoding="utf-8",
        )
        say("Wrote " + str(fixed) + " and " + str(sums))


if __name__ == "__main__":
    main()