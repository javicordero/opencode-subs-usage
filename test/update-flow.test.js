// The in-app update flow, driven with stubs: no network, no process and no file is real.
// Every test builds a fresh flow, so no state leaks between cases.
import test from "node:test";
import assert from "node:assert/strict";
import { createRequire } from "node:module";

const require = createRequire(import.meta.url);
const updates = require("../gui/src/updates.js");
const { toBase64 } = require("../gui/src/update-io.js");
const {
  checksumFor,
  createUpdateFlow,
  manifestValue,
  zipEntryProblem,
} = require("../gui/src/update-flow.js");

const HASH = "a".repeat(64);
const OTHER_HASH = "b".repeat(64);

function fakeHttp(options) {
  const calls = [];
  const remote = options && options.remote ? options.remote : "1.1.0";
  const http = {
    calls,
    FetchAsync: async function (request) {
      calls.push(request);
      if (request.url === updates.PACKAGE_URL) {
        if (options && options.checkFails) {
          return { ok: false, status: 500, text: "" };
        }
        return { ok: true, status: 200, text: JSON.stringify({ version: remote }) };
      }
      if (request.url === updates.DOWNLOAD_URL) {
        if (options && options.zipFails) {
          return { ok: false, status: 404 };
        }
        return { ok: true, status: 200, bytes: new Uint8Array([1, 2, 3]) };
      }
      if (request.url === updates.SUMS_URL) {
        if (options && options.sumsFails) {
          return { ok: false, status: 404 };
        }
        return { ok: true, status: 200, bytes: new Uint8Array([4, 5, 6]) };
      }
      return { ok: false, status: 404 };
    },
  };
  return http;
}

function fakeIo(overrides) {
  const calls = [];
  const io = {
    pluginDataDir: function () {
      return "/data/plugin-data/opencode-subs-usage";
    },
    dataDir: function () {
      return "/data/config/opencode";
    },
    pluginDir: function () {
      return "/data/config/opencode/plugins/opencode-subs-usage";
    },
    backupPath: function (version, ms) {
      return "/data/plugin-data/opencode-subs-usage/backups/" + version + "-" + ms;
    },
    uniqueBackupPath: async function (version, ms) {
      return { ok: true, value: "/data/plugin-data/opencode-subs-usage/backups/" + version + "-" + ms };
    },
    checkTools: async function () {
      return { ok: true, value: [] };
    },
    prepareTemp: async function (version) {
      calls.push(["prepareTemp", version]);
      return {
        ok: true,
        value: {
          root: "/tmp/update",
          zipPath: "/tmp/update/opencode-subs-usage.zip",
          sumsPath: "/tmp/update/SHA256SUMS",
          stage: "/tmp/update/payload",
        },
      };
    },
    writeBytes: async function (path) {
      calls.push(["write", path]);
      return { ok: true };
    },
    sha256: async function () {
      return { ok: true, value: HASH };
    },
    readText: async function (path) {
      if (path.indexOf("SHA256SUMS") !== -1) {
        return {
          ok: true,
          value: HASH + "  opencode-subs-usage.zip\n" + HASH + "  opencode-subs-usage-1.1.0.zip\n",
        };
      }
      return { ok: true, value: 'id = "opencode-subs-usage"\nversion = "1.1.0"\n' };
    },
    listEntries: async function () {
      return {
        ok: true,
        value: [
          { name: "package.json", size: 100 },
          { name: "gui/plugin.toml", size: 100 },
          { name: "gui/init.js", size: 100 },
          { name: "src/server.js", size: 100 },
          { name: "scripts/install.sh", size: 100 },
          { name: "src/", size: 0 },
          { name: "gui/src/", size: 0 },
          { name: "gui/icons/", size: 0 },
          { name: "gui/locales/", size: 0 },
        ],
      };
    },
    listSymlinks: async function () {
      return { ok: true, value: [] };
    },
    extract: async function () {
      return { ok: true };
    },
    findSymlinks: async function () {
      return { ok: true, value: [] };
    },
    fileExists: async function () {
      return { ok: true, value: true };
    },
    dirExists: async function () {
      return { ok: true, value: true };
    },
    backup: async function (from, to) {
      calls.push(["backup", from, to]);
      return { ok: true };
    },
    install: async function (from, to) {
      calls.push(["install", from, to]);
      return { ok: true };
    },
    restore: async function (from, to) {
      calls.push(["restore", from, to]);
      return { ok: true };
    },
  };
  Object.assign(io, overrides || {});
  io.calls = calls;
  return io;
}

function makeFlow(options) {
  const http = fakeHttp(options && options.http ? options.http : {});
  const io = fakeIo(options && options.io ? options.io : {});
  const flow = createUpdateFlow({
    Http: http,
    io,
    platform: options && options.platform ? options.platform : "linux",
    now: function () {
      return 1000;
    },
  });
  return { flow, http, io };
}

async function makeReady(options) {
  const built = makeFlow(options);
  await built.flow.check();
  const result = await built.flow.download();
  return { flow: built.flow, http: built.http, io: built.io, result };
}

// --- pure helpers ----------------------------------------------------------

test("checksumFor picks the named asset, with one or two spaces", () => {
  const text = OTHER_HASH + "  other.zip\n" + HASH + " *opencode-subs-usage.zip\n";
  assert.equal(checksumFor(text, "opencode-subs-usage.zip"), HASH);
  assert.equal(checksumFor(text, "missing.zip"), "");
  assert.equal(checksumFor("", "opencode-subs-usage.zip"), "");
});

test("zipEntryProblem rejects traversal, absolute paths and backslashes", () => {
  assert.equal(zipEntryProblem("gui/init.js"), null);
  assert.equal(zipEntryProblem("gui/src/"), null);
  assert.equal(zipEntryProblem("../evil"), "traversal");
  assert.equal(zipEntryProblem("gui/../../evil"), "traversal");
  assert.equal(zipEntryProblem("/etc/passwd"), "absolute");
  assert.equal(zipEntryProblem("C:/Windows/x"), "absolute");
  assert.equal(zipEntryProblem("gui\\init.js"), "separator");
  assert.equal(zipEntryProblem(""), "empty");
});

test("manifestValue reads the quoted TOML value", () => {
  const text = 'id = "opencode-subs-usage"\nversion = "1.1.0"\n';
  assert.equal(manifestValue(text, "id"), "opencode-subs-usage");
  assert.equal(manifestValue(text, "version"), "1.1.0");
  assert.equal(manifestValue(text, "missing"), "");
});

test("toBase64 encodes bytes without Buffer", () => {
  assert.equal(toBase64(new Uint8Array([])), "");
  assert.equal(toBase64(new Uint8Array([0x66])), "Zg==");
  assert.equal(toBase64(new Uint8Array([0x66, 0x6f])), "Zm8=");
  assert.equal(toBase64(new Uint8Array([0x66, 0x6f, 0x6f])), "Zm9v");
});

// --- check -----------------------------------------------------------------

test("the flow is idle and makes no request until check", async () => {
  const { flow, http } = makeFlow({});
  assert.deepEqual(flow.state(), { phase: "idle", version: "", reason: "", backup: "" });
  assert.equal(http.calls.length, 0);
  await flow.check();
  assert.equal(http.calls.length, 1);
});

test("check: an equal published version is up to date", async () => {
  const { flow } = makeFlow({ http: { remote: updates.LOCAL_VERSION } });
  const result = await flow.check();
  assert.equal(result.ok, true);
  assert.deepEqual(flow.state(), {
    phase: "uptodate",
    version: updates.LOCAL_VERSION,
    reason: "",
    backup: "",
  });
});

test("check: a newer version is available", async () => {
  const { flow } = makeFlow({});
  const result = await flow.check();
  assert.deepEqual(result, { ok: true, value: { available: true, version: "1.1.0" } });
  assert.equal(flow.state().phase, "available");
  assert.equal(flow.state().version, "1.1.0");
});

test("check: a failed request is a neutral check failure", async () => {
  const { flow } = makeFlow({ http: { checkFails: true } });
  const result = await flow.check();
  assert.equal(result.ok, false);
  assert.equal(flow.state().phase, "failed");
  assert.equal(flow.state().reason, "check");
});

// --- download and verification ---------------------------------------------

test("download: fetches the fixed zip and sums, then reaches ready", async () => {
  const { flow, http, io } = await makeReady({});
  assert.equal(flow.state().phase, "ready");
  assert.equal(flow.state().version, "1.1.0");
  assert.equal(flow.state().backup, "/data/plugin-data/opencode-subs-usage/backups/1.1.0-1000");
  assert.deepEqual(
    http.calls.map(function (call) {
      return call.url;
    }),
    [updates.PACKAGE_URL, updates.DOWNLOAD_URL, updates.SUMS_URL]
  );
  assert.ok(io.calls.some((call) => call[0] === "write"));
});

test("download: a failed zip request fails the download", async () => {
  const built = makeFlow({ http: { zipFails: true } });
  await built.flow.check();
  const result = await built.flow.download();
  assert.equal(result.ok, false);
  assert.equal(built.flow.state().phase, "failed");
  assert.equal(built.flow.state().reason, "download");
});

test("download: a missing sums answer fails the download", async () => {
  const built = makeFlow({ http: { sumsFails: true } });
  await built.flow.check();
  await built.flow.download();
  assert.equal(built.flow.state().reason, "download");
});

test("verification: a checksum mismatch aborts before install", async () => {
  const built = await makeReady({
    io: {
      sha256: async function () {
        return { ok: true, value: OTHER_HASH };
      },
    },
  });
  assert.equal(built.result.ok, false);
  assert.equal(built.flow.state().phase, "failed");
  assert.equal(built.flow.state().reason, "checksum");
  assert.ok(!built.io.calls.some((call) => call[0] === "install"));
});

test("verification: a dangerous entry aborts the archive", async () => {
  const built = await makeReady({
    io: {
      listEntries: async function () {
        return { ok: true, value: ["gui/plugin.toml", "../evil"] };
      },
    },
  });
  assert.equal(built.flow.state().reason, "archive");
});

test("verification: a symlink entry aborts the archive", async () => {
  const built = await makeReady({
    io: {
      listSymlinks: async function () {
        return { ok: true, value: ["lrwxrwxrwx link"] };
      },
    },
  });
  assert.equal(built.flow.state().reason, "archive");
});

test("verification: a corrupt zip that cannot be extracted aborts the archive", async () => {
  const built = await makeReady({
    io: {
      extract: async function () {
        return { ok: false, error: "bad central directory" };
      },
    },
  });
  assert.equal(built.flow.state().reason, "archive");
});

test("verification: duplicate entries abort with their own reason", async () => {
  const built = await makeReady({
    io: {
      listEntries: async function () {
        return {
          ok: true,
          value: [
            { name: "gui/init.js", size: 10 },
            { name: "gui/init.js", size: 10 },
          ],
        };
      },
    },
  });
  assert.equal(built.flow.state().reason, "duplicate");
});

test("verification: an oversized uncompressed tree aborts with its own reason", async () => {
  const built = await makeReady({
    io: {
      listEntries: async function () {
        return { ok: true, value: [{ name: "huge.bin", size: 256 * 1024 * 1024 + 1 }] };
      },
    },
  });
  assert.equal(built.flow.state().reason, "tooLarge");
});

test("verification: a failed write is a download failure", async () => {
  const built = makeFlow({
    io: {
      writeBytes: async function () {
        return { ok: false, error: "disk" };
      },
    },
  });
  await built.flow.check();
  await built.flow.download();
  assert.equal(built.flow.state().reason, "download");
});

test("verification: a failed hash is a checksum failure", async () => {
  const built = await makeReady({
    io: {
      sha256: async function () {
        return { ok: false, error: "no sha256sum" };
      },
    },
  });
  assert.equal(built.flow.state().reason, "checksum");
});

test("preflight: a missing system tool fails with deps before any download", async () => {
  const built = makeFlow({
    io: {
      checkTools: async function () {
        return { ok: true, value: ["unzip"] };
      },
    },
  });
  await built.flow.check();
  await built.flow.download();
  assert.equal(built.flow.state().reason, "deps");
  assert.ok(!built.http.calls.some((call) => call.url === updates.DOWNLOAD_URL));
});

test("verification: a staged symlink aborts the archive", async () => {
  const built = await makeReady({
    io: {
      findSymlinks: async function () {
        return { ok: true, value: ["payload/link"] };
      },
    },
  });
  assert.equal(built.flow.state().reason, "archive");
});

test("verification: a package version that differs aborts", async () => {
  const built = await makeReady({
    io: {
      readText: async function (path) {
        if (path.indexOf("SHA256SUMS") !== -1) {
          return { ok: true, value: HASH + "  opencode-subs-usage.zip\n" };
        }
        return { ok: true, value: 'id = "opencode-subs-usage"\nversion = "0.2.0"\n' };
      },
    },
  });
  assert.equal(built.flow.state().reason, "manifest");
});

test("verification: a package without an essential file aborts", async () => {
  const built = await makeReady({
    io: {
      fileExists: async function () {
        return { ok: true, value: false };
      },
    },
  });
  assert.equal(built.flow.state().reason, "payload");
});

test("verification: a package without the plugin manifest aborts", async () => {
  const built = await makeReady({
    io: {
      readText: async function (path) {
        if (path.indexOf("SHA256SUMS") !== -1) {
          return { ok: true, value: HASH + "  opencode-subs-usage.zip\n" };
        }
        return { ok: false, error: "missing" };
      },
    },
  });
  assert.equal(built.flow.state().reason, "manifest");
});

// --- install, cancel, retry -------------------------------------------------

test("install: backup then installer, then done", async () => {
  const built = await makeReady({});
  const result = await built.flow.install();
  assert.deepEqual(result, { ok: true, value: { version: "1.1.0" } });
  assert.equal(built.flow.state().phase, "done");
  const kinds = built.io.calls.map((call) => call[0]);
  assert.ok(kinds.indexOf("backup") !== -1);
  assert.ok(kinds.indexOf("install") !== -1);
  assert.ok(kinds.indexOf("backup") < kinds.indexOf("install"));
});

test("ready: the shown backup path is exactly the one install receives", async () => {
  const built = await makeReady({});
  const shown = built.flow.state().backup;
  assert.equal(shown, "/data/plugin-data/opencode-subs-usage/backups/1.1.0-1000");
  await built.flow.install();
  const backupCall = built.io.calls.find((call) => call[0] === "backup");
  assert.ok(backupCall);
  assert.equal(backupCall[2], shown);
});

test("install: a failed installer restores the backup", async () => {
  const built = await makeReady({
    io: {
      install: async function () {
        return { ok: false, error: "boom" };
      },
    },
  });
  const shown = built.flow.state().backup;
  assert.equal(shown, "/data/plugin-data/opencode-subs-usage/backups/1.1.0-1000");
  const result = await built.flow.install();
  assert.equal(result.ok, false);
  assert.equal(built.flow.state().reason, "install");
  assert.equal(built.flow.state().backup, shown);
  assert.ok(built.io.calls.some((call) => call[0] === "restore"));
});

test("install: a failed restore is reported as restore", async () => {
  const built = await makeReady({
    io: {
      install: async function () {
        return { ok: false, error: "boom" };
      },
      restore: async function () {
        return { ok: false, error: "no" };
      },
    },
  });
  await built.flow.install();
  assert.equal(built.flow.state().reason, "restore");
  assert.equal(built.flow.state().backup, "/data/plugin-data/opencode-subs-usage/backups/1.1.0-1000");
});

test("install: a failed backup never runs the installer", async () => {
  const built = await makeReady({
    io: {
      backup: async function () {
        return { ok: false, error: "no" };
      },
    },
  });
  await built.flow.install();
  assert.equal(built.flow.state().reason, "backup");
  assert.ok(!built.io.calls.some((call) => call[0] === "install"));
});

test("cancel: ready returns to available and keeps the version", async () => {
  const built = await makeReady({});
  assert.equal(built.flow.cancel(), true);
  assert.equal(built.flow.state().phase, "available");
  assert.equal(built.flow.state().version, "1.1.0");
  assert.ok(!built.io.calls.some((call) => call[0] === "install"));
});

test("cancel: only ready is cancelable", async () => {
  const { flow } = makeFlow({});
  assert.equal(flow.cancel(), false);
  await flow.check();
  assert.equal(flow.cancel(), false);
});

test("double fire: a second download while busy is refused and makes no request", async () => {
  const built = makeFlow({});
  await built.flow.check();
  const first = built.flow.download();
  const second = await built.flow.download();
  assert.equal(second.ok, false);
  assert.equal(second.code, "update.busy");
  await first;
  assert.equal(built.http.calls.filter((call) => call.url === updates.DOWNLOAD_URL).length, 1);
  assert.equal(built.http.calls.filter((call) => call.url === updates.SUMS_URL).length, 1);
});

test("double fire: a second check while checking is refused", async () => {
  const built = makeFlow({});
  const first = built.flow.check();
  const second = await built.flow.check();
  assert.equal(second.ok, false);
  assert.equal(second.code, "update.busy");
  await first;
  assert.equal(built.http.calls.filter((call) => call.url === updates.PACKAGE_URL).length, 1);
});

test("double fire: a second install while installing is refused", async () => {
  const built = await makeReady({});
  const first = built.flow.install();
  const second = await built.flow.install();
  assert.equal(second.ok, false);
  assert.equal(second.code, "update.busy");
  await first;
  assert.equal(built.io.calls.filter((call) => call[0] === "install").length, 1);
});

test("install: a staged manifest changed after ready aborts before backup", async () => {
  const ready = await makeReady({});
  ready.io.readText = async function (path) {
    if (path.indexOf("SHA256SUMS") !== -1) {
      return { ok: true, value: HASH + "  opencode-subs-usage.zip\n" };
    }
    return { ok: true, value: 'id = "opencode-subs-usage"\nversion = "0.2.0"\n' };
  };
  const result = await ready.flow.install();
  assert.equal(result.ok, false);
  assert.equal(ready.flow.state().reason, "manifest");
  assert.ok(!ready.io.calls.some((call) => call[0] === "backup"));
});

test("platform gate: a non-Linux flow refuses to download", async () => {
  const built = makeFlow({ platform: "windows" });
  await built.flow.check();
  assert.equal(built.flow.state().phase, "available");
  const result = await built.flow.download();
  assert.equal(result.ok, false);
  assert.equal(built.flow.state().reason, "unsupported");
  assert.ok(!built.http.calls.some((call) => call.url === updates.DOWNLOAD_URL));
});

test("download: a missing plugin install reports notInstalled before backup", async () => {
  const built = makeFlow({
    io: {
      dirExists: async function (path) {
        return { ok: true, value: path.indexOf("/plugins/opencode-subs-usage") === -1 };
      },
    },
  });
  await built.flow.check();
  const result = await built.flow.download();
  assert.equal(result.ok, false);
  assert.equal(built.flow.state().reason, "notInstalled");
  assert.ok(!built.io.calls.some((call) => call[0] === "install"));
});
