// The in-app update state machine: check -> available -> download -> verify -> ready -> install
// -> done, with a neutral failed(reason) at any step. It never runs on load and never installs
// without the explicit ready confirmation. All file work is injected through update-io, so tests
// can drive the whole flow without a host or a network.
"use strict";

const updates = require("./updates");
const { ZIP_NAME, SUMS_NAME, joinPath } = require("./update-io");

const PLUGIN_ID = "opencode-subs-usage";
const MANIFEST_PATH = "gui/plugin.toml";
const MAX_ZIP_BYTES = 64 << 20;
const MAX_UNCOMPRESSED_BYTES = 256 << 20;
const MAX_SUMS_BYTES = 4096;
const DOWNLOAD_TIMEOUT = 60;
const BUSY_PHASES = ["checking", "downloading", "verifying", "installing"];
const REQUIRED_FILES = ["package.json", "gui/init.js", "scripts/install.sh", "src/server.js"];
const REQUIRED_DIRS = ["src", "gui/src", "gui/icons", "gui/locales"];

function manifestValue(text, key) {
  const match = new RegExp('^\\s*' + key + '\\s*=\\s*"([^"]+)"', "m").exec(
    typeof text === "string" ? text : ""
  );
  return match ? match[1] : "";
}

// The hash for one asset in a SHA256SUMS file: "hash  name" or "hash *name".
function checksumFor(text, name) {
  const lines = (typeof text === "string" ? text : "").split(/\r?\n/);
  for (const line of lines) {
    const match = /^([0-9a-fA-F]{64})\s+\*?(.+?)\s*$/.exec(line);
    if (match && match[2] === name) {
      return match[1].toLowerCase();
    }
  }
  return "";
}

// A zip entry that must never reach the staging folder. Directory entries end with "/" and pass.
function zipEntryProblem(name) {
  if (typeof name !== "string" || name === "") {
    return "empty";
  }
  if (name.indexOf("\\") !== -1) {
    return "separator";
  }
  if (name.charAt(0) === "/" || /^[A-Za-z]:/.test(name)) {
    return "absolute";
  }
  const parts = name.split("/");
  for (const part of parts) {
    if (part === "..") {
      return "traversal";
    }
  }
  return null;
}

function reasonResult(reason) {
  return { ok: false, code: "update.failed", detail: reason };
}

function createUpdateFlow({ Http, io, platform, now, changed }) {
  const state = { phase: "idle", version: "", reason: "", backup: "" };
  let work = null;

  function notify() {
    if (typeof changed === "function") {
      try {
        changed();
      } catch {
        // A redraw that cannot run leaves the state as it is.
      }
    }
  }

  function set(next) {
    state.phase = next.phase;
    state.version = typeof next.version === "string" ? next.version : "";
    state.reason = typeof next.reason === "string" ? next.reason : "";
    state.backup = typeof next.backup === "string" ? next.backup : "";
    notify();
  }

  function snapshot() {
    return {
      phase: state.phase,
      version: state.version,
      reason: state.reason,
      backup: state.backup,
    };
  }

  function busy() {
    return BUSY_PHASES.indexOf(state.phase) !== -1;
  }

  // A failed restore keeps the backup path so the user can recover the previous files by hand.
  function fail(reason, backup) {
    work = null;
    set({
      phase: "failed",
      version: state.version,
      reason,
      backup: typeof backup === "string" ? backup : "",
    });
    return reasonResult(reason);
  }

  async function fetchBytes(url) {
    try {
      const response = await Http.FetchAsync({
        url,
        method: "GET",
        responseType: "bytes",
        timeout: DOWNLOAD_TIMEOUT,
      });
      return response && response.ok === true && response.bytes ? response.bytes : null;
    } catch {
      return null;
    }
  }

  async function check() {
    if (busy()) {
      return { ok: false, code: "update.busy", detail: "" };
    }
    work = null;
    set({ phase: "checking", version: "", reason: "", backup: "" });
    let result = null;
    try {
      result = await updates.checkLatest(Http);
    } catch {
      result = null;
    }
    if (!result || result.ok === false) {
      return fail("check");
    }
    const value = result.value && typeof result.value === "object" ? result.value : {};
    if (value.available !== true) {
      set({ phase: "uptodate", version: updates.LOCAL_VERSION, reason: "", backup: "" });
      return { ok: true, value: { available: false, version: updates.LOCAL_VERSION } };
    }
    const version = typeof value.version === "string" ? value.version : "";
    set({ phase: "available", version, reason: "", backup: "" });
    return { ok: true, value: { available: true, version } };
  }

  async function download() {
    if (state.phase !== "available") {
      return { ok: false, code: "update.busy", detail: "" };
    }
    if (platform !== "linux") {
      return fail("unsupported");
    }
    const version = state.version;
    set({ phase: "downloading", version, reason: "", backup: "" });
    try {
      const tools = await io.checkTools();
      if (!tools || tools.ok === false || (Array.isArray(tools.value) && tools.value.length > 0)) {
        return fail("deps");
      }
      const prepared = await io.prepareTemp(version);
      if (!prepared || prepared.ok === false) {
        return fail("download");
      }
      const files = prepared.value;

      const zipBytes = await fetchBytes(updates.DOWNLOAD_URL);
      if (!zipBytes || zipBytes.length === 0 || zipBytes.length > MAX_ZIP_BYTES) {
        return fail("download");
      }
      const sumsBytes = await fetchBytes(updates.SUMS_URL);
      if (!sumsBytes || sumsBytes.length === 0 || sumsBytes.length > MAX_SUMS_BYTES) {
        return fail("download");
      }
      const zipWritten = await io.writeBytes(files.zipPath, zipBytes);
      if (!zipWritten || zipWritten.ok === false) {
        return fail("download");
      }
      const sumsWritten = await io.writeBytes(files.sumsPath, sumsBytes);
      if (!sumsWritten || sumsWritten.ok === false) {
        return fail("download");
      }

      set({ phase: "verifying", version, reason: "", backup: "" });
      const hash = await io.sha256(files.zipPath);
      if (!hash || hash.ok === false || !hash.value) {
        return fail("checksum");
      }
      const published = await io.readText(files.sumsPath);
      if (!published || published.ok === false) {
        return fail("checksum");
      }
      const expected = checksumFor(published.value, ZIP_NAME);
      if (expected === "" || expected !== String(hash.value).toLowerCase()) {
        return fail("checksum");
      }

      const entries = await io.listEntries(files.zipPath);
      if (!entries || entries.ok === false || !Array.isArray(entries.value) || entries.value.length === 0) {
        return fail("archive");
      }
      const seen = {};
      let uncompressed = 0;
      for (const entry of entries.value) {
        const name = typeof entry === "string" ? entry : entry && typeof entry.name === "string" ? entry.name : "";
        const size = entry && typeof entry === "object" && typeof entry.size === "number" ? entry.size : 0;
        if (zipEntryProblem(name) !== null) {
          return fail("archive");
        }
        if (Object.prototype.hasOwnProperty.call(seen, name)) {
          return fail("duplicate");
        }
        seen[name] = true;
        uncompressed += size;
        if (uncompressed > MAX_UNCOMPRESSED_BYTES) {
          return fail("tooLarge");
        }
      }
      const links = await io.listSymlinks(files.zipPath);
      if (!links || links.ok === false || !Array.isArray(links.value) || links.value.length > 0) {
        return fail("archive");
      }

      const extracted = await io.extract(files.zipPath, files.stage);
      if (!extracted || extracted.ok === false) {
        return fail("archive");
      }
      const stagedLinks = await io.findSymlinks(files.stage);
      if (!stagedLinks || stagedLinks.ok === false || !Array.isArray(stagedLinks.value) || stagedLinks.value.length > 0) {
        return fail("archive");
      }

      const manifest = await io.readText(joinPath(files.stage, MANIFEST_PATH));
      if (!manifest || manifest.ok === false) {
        return fail("manifest");
      }
      const id = manifestValue(manifest.value, "id");
      const packaged = manifestValue(manifest.value, "version");
      if (id !== PLUGIN_ID || packaged !== version) {
        return fail("manifest");
      }

      for (const name of REQUIRED_FILES) {
        const found = await io.fileExists(joinPath(files.stage, name));
        if (!found || found.ok === false || found.value !== true) {
          return fail("payload");
        }
      }
      for (const name of REQUIRED_DIRS) {
        const found = await io.dirExists(joinPath(files.stage, name));
        if (!found || found.ok === false || found.value !== true) {
          return fail("payload");
        }
      }

      const pluginData = io.pluginDataDir();
      const pluginPath = await io.pluginDir();
      const dataPath = await io.dataDir();
      if (!pluginData || !pluginPath || !dataPath) {
        return fail("notInstalled");
      }
      const installed = await io.dirExists(pluginPath);
      if (!installed || installed.ok === false || installed.value !== true) {
        return fail("notInstalled");
      }
      const backup = await io.uniqueBackupPath(version, now());
      if (!backup || backup.ok === false || !backup.value) {
        return fail("backup");
      }

      work = {
        version,
        stage: files.stage,
        pluginDir: pluginPath,
        dataDir: dataPath,
        backup: backup.value,
      };
      set({ phase: "ready", version, reason: "", backup: backup.value });
      return { ok: true, value: { version } };
    } catch {
      return fail("unexpected");
    }
  }

  async function install() {
    if (state.phase !== "ready" || !work) {
      return { ok: false, code: "update.busy", detail: "" };
    }
    const job = work;
    set({ phase: "installing", version: job.version, reason: "", backup: job.backup });
    // Re-read the staged manifest: another window may have replaced the temp tree.
    const staged = await io.readText(joinPath(job.stage, MANIFEST_PATH));
    if (!staged || staged.ok === false) {
      return fail("manifest");
    }
    const stagedId = manifestValue(staged.value, "id");
    const stagedVersion = manifestValue(staged.value, "version");
    if (stagedId !== PLUGIN_ID || stagedVersion !== job.version) {
      return fail("manifest");
    }
    let backedUp = null;
    try {
      backedUp = await io.backup(job.pluginDir, job.backup);
    } catch {
      backedUp = null;
    }
    if (!backedUp || backedUp.ok === false) {
      return fail("backup");
    }

    let installed = null;
    try {
      installed = await io.install(job.stage, job.dataDir);
    } catch {
      installed = null;
    }
    if (installed && installed.ok !== false) {
      work = null;
      set({ phase: "done", version: job.version, reason: "", backup: "" });
      return { ok: true, value: { version: job.version } };
    }

    let restored = null;
    try {
      restored = await io.restore(job.pluginDir, job.backup);
    } catch {
      restored = null;
    }
    return restored && restored.ok !== false
      ? fail("install", job.backup)
      : fail("restore", job.backup);
  }

  function cancel() {
    if (state.phase !== "ready") {
      return false;
    }
    work = null;
    set({ phase: "available", version: state.version, reason: "", backup: "" });
    return true;
  }

  return {
    state: snapshot,
    check,
    download,
    install,
    cancel,
  };
}

module.exports = {
  createUpdateFlow,
  manifestValue,
  checksumFor,
  zipEntryProblem,
  ZIP_NAME,
  SUMS_NAME,
};
