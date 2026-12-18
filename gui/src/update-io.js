// The file and process side of the in-app update: every read, write, hash, extraction and copy
// goes through Process.RunAsync, because the contract exposes no filesystem service outside the
// active workspace. Paths are always passed as argv or through `$1`, never spliced into a shell
// command. Linux is the supported platform for this flow; Windows is gated in the UI.
//
// Unlike a native Rune plugin installed under <data>/plugins/<id>, Subs Usage is an OpenCode
// server plugin autodiscovered from ${XDG_CONFIG_HOME:-$HOME/.config}/opencode/plugins/<id>
// (the same folder scripts/install.sh writes). The config root is read once through bash.
"use strict";

const MAX_OUTPUT = 16 << 20;
const DEFAULT_TIMEOUT = 30;
const PLUGIN_ID = "opencode-subs-usage";
const ZIP_NAME = "opencode-subs-usage.zip";
const SUMS_NAME = "SHA256SUMS";

function usable(path) {
  return (
    typeof path === "string" &&
    path !== "" &&
    path !== "/" &&
    path !== "\\" &&
    path.indexOf("..") === -1
  );
}

function joinPath(base, leaf) {
  const left = String(base).replace(/\/+$/, "");
  const right = String(leaf).replace(/^\/+/, "");
  return left === "" ? "/" + right : left + "/" + right;
}

// Standard base64 for a Uint8Array; the source has no Buffer or btoa.
function toBase64(bytes) {
  const alphabet = "ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/";
  let out = "";
  let i = 0;
  while (i < bytes.length) {
    const b0 = bytes[i] & 0xff;
    const has1 = i + 1 < bytes.length;
    const has2 = i + 2 < bytes.length;
    const b1 = has1 ? bytes[i + 1] & 0xff : 0;
    const b2 = has2 ? bytes[i + 2] & 0xff : 0;
    out += alphabet.charAt(b0 >> 2);
    out += alphabet.charAt(((b0 & 0x03) << 4) | (b1 >> 4));
    out += has1 ? alphabet.charAt(((b1 & 0x0f) << 2) | (b2 >> 6)) : "=";
    out += has2 ? alphabet.charAt(b2 & 0x3f) : "=";
    i += 3;
  }
  return out;
}

function createUpdateIo({ Process, App }) {
  async function run(program, args, options) {
    const spec = {
      program,
      args,
      timeout: options && options.timeout ? options.timeout : DEFAULT_TIMEOUT,
      encoding: "utf8",
    };
    if (options && typeof options.stdin === "string") {
      spec.stdin = options.stdin;
    }
    if (options && typeof options.cwd === "string" && options.cwd !== "") {
      spec.cwd = options.cwd;
    }
    try {
      const result = await Process.RunAsync(spec);
      return result && typeof result === "object" ? result : { ok: false, error: "no result" };
    } catch (e) {
      return { ok: false, error: String(e && e.message ? e.message : e) };
    }
  }

  function ok(extra) {
    return Object.assign({ ok: true }, extra || {});
  }

  function fail(detail) {
    return { ok: false, error: typeof detail === "string" ? detail : "" };
  }

  function output(result) {
    if (!result || result.ok !== true) {
      return fail(result && result.error ? result.error : "process failed");
    }
    if (result.stdout && result.stdout.length > MAX_OUTPUT) {
      return fail("output too large");
    }
    return ok({ value: typeof result.stdout === "string" ? result.stdout : "" });
  }

  function pluginDataDir() {
    try {
      const value = App.PluginDataDir();
      return typeof value === "string" ? value : "";
    } catch {
      return "";
    }
  }

  // Mirrors scripts/install.sh's default config root:
  // ${XDG_CONFIG_HOME:-$HOME/.config}/opencode (an absolute XDG_CONFIG_HOME wins).
  async function dataDir() {
    const script =
      'if [ -n "${XDG_CONFIG_HOME:-}" ] && [ "${XDG_CONFIG_HOME#/}" != "$XDG_CONFIG_HOME" ]; then ' +
      'printf "%s/opencode" "${XDG_CONFIG_HOME%/}"; ' +
      'elif [ -n "${HOME:-}" ]; then printf "%s/.config/opencode" "${HOME%/}"; fi';
    const result = await run("bash", ["-c", script], { timeout: 10 });
    if (!result || result.ok !== true) {
      return "";
    }
    const value = typeof result.stdout === "string" ? result.stdout.trim() : "";
    return value.charAt(0) === "/" ? value : "";
  }

  async function pluginDir() {
    const base = await dataDir();
    return base === "" ? "" : joinPath(joinPath(base, "plugins"), PLUGIN_ID);
  }

  function backupPath(version, ms) {
    const pluginData = pluginDataDir();
    if (pluginData === "" || typeof version !== "string" || version === "") {
      return "";
    }
    const date = new Date(typeof ms === "number" ? ms : 0).toISOString().replace(/[:.]/g, "-");
    return joinPath(joinPath(pluginData, "backups"), version + "-" + date);
  }

  // The tools every Linux update step calls; a missing one is a clear failure before any network.
  // python3 is required by scripts/install.sh to read package.json.
  async function checkTools() {
    const tools = ["bash", "base64", "sha256sum", "unzip", "find", "cp", "mkdir", "chmod", "python3"];
    const result = await run(
      "bash",
      [
        "-c",
        'for t in "$@"; do command -v "$t" >/dev/null 2>&1 || printf "%s\\n" "$t"; done',
        "sh",
      ].concat(tools),
      { timeout: 15 }
    );
    if (!result || result.ok !== true) {
      return fail("tool check failed");
    }
    const missing = (typeof result.stdout === "string" ? result.stdout : "")
      .split(/\r?\n/)
      .filter(function (line) {
        return line !== "";
      });
    return ok({ value: missing });
  }

  // The first free "<version>-<timestamp>[-2|-3...]" folder; ready shows this exact path.
  async function uniqueBackupPath(version, ms) {
    const base = backupPath(version, ms);
    if (base === "") {
      return fail("no backup path");
    }
    for (let index = 1; index < 100; index += 1) {
      const candidate = index === 1 ? base : base + "-" + index;
      const exists = await dirExists(candidate);
      if (exists && exists.ok === true && exists.value === false) {
        return ok({ value: candidate });
      }
    }
    return fail("no backup path");
  }

  async function mkdirs(path) {
    if (!usable(path)) {
      return fail("unusable path");
    }
    const result = await run("mkdir", ["-p", path], { timeout: 15 });
    return result && result.ok === true ? ok() : fail("mkdir failed");
  }

  async function removeTree(path) {
    if (!usable(path)) {
      return fail("unusable path");
    }
    const result = await run("bash", ["-c", 'rm -rf "$1"', "sh", path], { timeout: 30 });
    return result && result.ok === true ? ok() : fail("remove failed");
  }

  async function copyTree(from, to) {
    if (!usable(from) || !usable(to)) {
      return fail("unusable path");
    }
    const result = await run("cp", ["-a", from, to], { timeout: 60 });
    return result && result.ok === true ? ok() : fail("copy failed");
  }

  async function fileExists(path) {
    if (!usable(path)) {
      return ok({ value: false });
    }
    const result = await run("bash", ["-c", 'test -f "$1"', "sh", path], { timeout: 10 });
    return ok({ value: Boolean(result && result.ok === true) });
  }

  async function dirExists(path) {
    if (!usable(path)) {
      return ok({ value: false });
    }
    const result = await run("bash", ["-c", 'test -d "$1"', "sh", path], { timeout: 10 });
    return ok({ value: Boolean(result && result.ok === true) });
  }

  // One folder per run, so two windows never share a zip or a staging tree.
  async function prepareTemp(version) {
    let temp = "";
    try {
      temp = App.TempDir();
    } catch {
      temp = "";
    }
    if (typeof temp !== "string" || temp === "") {
      return fail("no temp folder");
    }
    const safeVersion = String(version || "update").replace(/[^0-9A-Za-z._-]/g, "-");
    const suffix = Math.random().toString(36).slice(2, 10);
    const root = joinPath(joinPath(temp, "update"), safeVersion + "-" + suffix);
    const made = await mkdirs(root);
    if (made.ok !== true) {
      return fail("temp folder failed");
    }
    return ok({
      value: {
        root,
        zipPath: joinPath(root, ZIP_NAME),
        sumsPath: joinPath(root, SUMS_NAME),
        stage: joinPath(root, "payload"),
      },
    });
  }

  async function writeBytes(path, bytes) {
    if (!usable(path) || !bytes || typeof bytes.length !== "number" || bytes.length === 0) {
      return fail("no bytes");
    }
    const result = await run("bash", ["-c", 'base64 -d > "$1"', "sh", path], {
      stdin: toBase64(bytes),
      timeout: 60,
    });
    if (!result || result.ok !== true) {
      return fail("write failed");
    }
    const check = await fileExists(path);
    return check && check.ok === true && check.value === true ? ok() : fail("write missing");
  }

  async function sha256(path) {
    const result = await run("sha256sum", [path], { timeout: 30 });
    const read = output(result);
    if (read.ok !== true) {
      return fail("sha256sum failed");
    }
    const match = /^([0-9a-fA-F]{64})\s+/.exec(read.value);
    return match ? ok({ value: match[1].toLowerCase() }) : fail("sha256sum output");
  }

  async function readText(path) {
    const result = await run("cat", [path], { timeout: 30 });
    return output(result);
  }

  // `unzip -Z -l` gives the mode, the uncompressed size and the name of every entry.
  async function listEntries(zipPath) {
    const result = await run("unzip", ["-Z", "-l", zipPath], { timeout: 30 });
    const read = output(result);
    if (read.ok !== true) {
      return fail("zip listing failed");
    }
    const entries = [];
    const lines = read.value.split(/\r?\n/);
    for (const line of lines) {
      const match = /^(\S+)\s+\S+\s+\S+\s+(\d+)\s+\S+\s+\d+\s+\S+\s+\S+\s+\S+\s+(.+)$/.exec(line);
      if (match) {
        entries.push({ name: match[3], size: Number(match[2]), link: match[1].charAt(0) === "l" });
      }
    }
    if (entries.length === 0) {
      return fail("zip listing empty");
    }
    return ok({ value: entries });
  }

  // `unzip -Z -l` prints one line per entry; a symlink's mode line starts with `l`.
  async function listSymlinks(zipPath) {
    const result = await run("unzip", ["-Z", "-l", zipPath], { timeout: 30 });
    const read = output(result);
    if (read.ok !== true) {
      return fail("zip listing failed");
    }
    const links = read.value.split(/\r?\n/).filter(function (line) {
      return /^l[rwx-]{9}\s/.test(line);
    });
    return ok({ value: links });
  }

  async function extract(zipPath, stage) {
    const made = await mkdirs(stage);
    if (made.ok !== true) {
      return fail("stage failed");
    }
    const result = await run("unzip", ["-q", zipPath, "-d", stage], { timeout: 60 });
    return result && result.ok === true ? ok() : fail("unzip failed");
  }

  async function findSymlinks(directory) {
    const result = await run("find", [directory, "-type", "l", "-print"], { timeout: 30 });
    const read = output(result);
    if (read.ok !== true) {
      return fail("find failed");
    }
    const links = read.value.split(/\r?\n/).filter(function (line) {
      return line !== "";
    });
    return ok({ value: links });
  }

  async function backup(from, to) {
    if (!usable(from) || !usable(to)) {
      return fail("unusable path");
    }
    // cp -a into an existing folder would nest "to/from"; never allow that.
    const exists = await dirExists(to);
    if (!exists || exists.ok !== true || exists.value !== false) {
      return fail("backup target exists");
    }
    const parent = to.slice(0, to.lastIndexOf("/"));
    const made = await mkdirs(parent);
    if (made.ok !== true) {
      return fail("backup folder failed");
    }
    const copied = await copyTree(from, to);
    if (copied.ok !== true) {
      return fail("backup copy failed");
    }
    const check = await dirExists(to);
    return check && check.ok === true && check.value === true ? ok() : fail("backup missing");
  }

  async function restore(pluginPath, backupPathValue) {
    if (!usable(pluginPath) || !usable(backupPathValue)) {
      return fail("unusable path");
    }
    // A 555 folder with 444 files makes rm -rf delete the writable subtrees and then fail on
    // the rest, leaving a half-removed plugin. Make the tree owner-writable first, or leave it
    // exactly as it is; the backup's cp -a restores the original modes.
    const writable = await run("chmod", ["-R", "u+rwX", pluginPath], { timeout: 60 });
    if (!writable || writable.ok !== true) {
      return fail("restore writable failed");
    }
    const removed = await removeTree(pluginPath);
    if (removed.ok !== true) {
      return fail("restore cleanup failed");
    }
    const copied = await copyTree(backupPathValue, pluginPath);
    if (copied.ok !== true) {
      return fail("restore copy failed");
    }
    const check = await dirExists(pluginPath);
    return check && check.ok === true && check.value === true ? ok() : fail("restore missing");
  }

  async function install(payload, data) {
    const script = joinPath(joinPath(payload, "scripts"), "install.sh");
    // scripts/install.sh is dry-run by default: --apply is what makes it replace the files.
    const result = await run(
      "bash",
      [script, "--source", payload, "--data", data, "--force", "--apply"],
      { timeout: 120 }
    );
    if (!result || result.ok !== true) {
      return fail(result && result.stderr ? result.stderr : "installer failed");
    }
    return ok();
  }

  return {
    pluginDataDir,
    dataDir,
    pluginDir,
    backupPath,
    uniqueBackupPath,
    checkTools,
    prepareTemp,
    writeBytes,
    sha256,
    readText,
    listEntries,
    listSymlinks,
    extract,
    findSymlinks,
    fileExists,
    dirExists,
    backup,
    restore,
    install,
  };
}

module.exports = {
  createUpdateIo,
  toBase64,
  joinPath,
  PLUGIN_ID,
  ZIP_NAME,
  SUMS_NAME,
};
