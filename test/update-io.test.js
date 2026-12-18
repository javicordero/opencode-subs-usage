// The Process side of the updater: config root resolution, backup naming/collision, the
// installer's --apply flag and temp isolation. No real file work.
import test from "node:test";
import assert from "node:assert/strict";
import { createRequire } from "node:module";

const require = createRequire(import.meta.url);
const { createUpdateIo, PLUGIN_ID, ZIP_NAME, SUMS_NAME } = require("../gui/src/update-io.js");

const PLUGIN_DATA = "/data/plugin-data/opencode-subs-usage";
const CONFIG_ROOT = "/home/user/.config/opencode";
const PLUGIN_DIR = CONFIG_ROOT + "/plugins/opencode-subs-usage";
const TEMP = "/tmp/plugin-temp";

function makeIo(options) {
  const settings = Object.assign(
    { existing: [], missingTools: "", temp: TEMP, configRoot: CONFIG_ROOT },
    options || {}
  );
  const calls = [];
  const Process = {
    RunAsync: async function (spec) {
      calls.push(spec);
      const args = spec.args || [];
      if (spec.program === "bash" && args[1] === 'test -d "$1"') {
        return { ok: settings.existing.indexOf(args[3]) !== -1, code: 0, stdout: "", stderr: "" };
      }
      if (spec.program === "bash" && args[1] === 'test -f "$1"') {
        return { ok: true, code: 0, stdout: "", stderr: "" };
      }
      if (spec.program === "bash" && typeof args[1] === "string" && args[1].indexOf("XDG_CONFIG_HOME") !== -1) {
        return { ok: true, code: 0, stdout: settings.configRoot, stderr: "" };
      }
      if (spec.program === "bash" && typeof args[1] === "string" && args[1].indexOf("command -v") !== -1) {
        return { ok: true, code: 0, stdout: settings.missingTools, stderr: "" };
      }
      if (spec.program === "mkdir") {
        return { ok: true, code: 0, stdout: "", stderr: "" };
      }
      if (spec.program === "cp") {
        settings.existing.push(args[2]);
        return { ok: true, code: 0, stdout: "", stderr: "" };
      }
      if (spec.program === "chmod") {
        return {
          ok: !settings.chmodFails,
          code: settings.chmodFails ? 1 : 0,
          stdout: "",
          stderr: settings.chmodFails ? "denied" : "",
        };
      }
      if (spec.program === "bash" && args[1] === 'rm -rf "$1"') {
        return { ok: true, code: 0, stdout: "", stderr: "" };
      }
      if (spec.program === "bash" && args[1] === 'base64 -d > "$1"') {
        return { ok: true, code: 0, stdout: "", stderr: "" };
      }
      if (spec.program === "bash" && typeof args[0] === "string" && args[0].indexOf("scripts/install.sh") !== -1) {
        return { ok: true, code: 0, stdout: "", stderr: "" };
      }
      return { ok: false, code: 1, stdout: "", stderr: "unexpected" };
    },
  };
  const App = {
    PluginDataDir: function () {
      return PLUGIN_DATA;
    },
    TempDir: function () {
      return settings.temp;
    },
  };
  return { io: createUpdateIo({ Process, App }), calls };
}

test("constants match the published asset names", () => {
  assert.equal(PLUGIN_ID, "opencode-subs-usage");
  assert.equal(ZIP_NAME, "opencode-subs-usage.zip");
  assert.equal(SUMS_NAME, "SHA256SUMS");
});

test("dataDir mirrors install.sh's config root and pluginDir points at plugins/<id>", async () => {
  const { io } = makeIo();
  assert.equal(await io.dataDir(), CONFIG_ROOT);
  assert.equal(await io.pluginDir(), PLUGIN_DIR);
});

test("dataDir rejects an empty or relative answer from the shell", async () => {
  for (const value of ["", "relative/opencode", "~/opencode"]) {
    const { io } = makeIo({ configRoot: value });
    assert.equal(await io.dataDir(), "", value);
    assert.equal(await io.pluginDir(), "", value);
  }
});

test("uniqueBackupPath skips an existing destination with -2", async () => {
  const { io } = makeIo();
  const base = io.backupPath("0.3.0", 1000);
  assert.equal(base, PLUGIN_DATA + "/backups/0.3.0-" + new Date(1000).toISOString().replace(/[:.]/g, "-"));
  const built = makeIo({ existing: [base] });
  const found = await built.io.uniqueBackupPath("0.3.0", 1000);
  assert.equal(found.ok, true);
  assert.equal(found.value, base + "-2");
});

test("backup refuses an existing destination and never runs cp", async () => {
  const base = PLUGIN_DATA + "/backups/0.3.0-1000";
  const { io, calls } = makeIo({ existing: [base] });
  const result = await io.backup(PLUGIN_DIR, base);
  assert.equal(result.ok, false);
  assert.ok(!calls.some((spec) => spec.program === "cp"));
});

test("backup copies into a free destination without nesting", async () => {
  const target = PLUGIN_DATA + "/backups/0.3.0-1000";
  const { io, calls } = makeIo();
  const result = await io.backup(PLUGIN_DIR, target);
  assert.equal(result.ok, true);
  const cp = calls.find((spec) => spec.program === "cp");
  assert.ok(cp);
  assert.deepEqual(cp.args, ["-a", PLUGIN_DIR, target]);
});

test("prepareTemp uses one versioned subfolder per run", async () => {
  const { io } = makeIo();
  const first = await io.prepareTemp("0.3.0");
  const second = await io.prepareTemp("0.3.0");
  assert.equal(first.ok, true);
  assert.equal(second.ok, true);
  assert.ok(first.value.root.indexOf("/tmp/plugin-temp/update/0.3.0-") === 0);
  assert.ok(second.value.root.indexOf("/tmp/plugin-temp/update/0.3.0-") === 0);
  assert.notEqual(first.value.root, second.value.root);
  assert.equal(first.value.zipPath, first.value.root + "/opencode-subs-usage.zip");
  assert.equal(first.value.sumsPath, first.value.root + "/SHA256SUMS");
});

test("checkTools reports the missing tools, including python3", async () => {
  const { io } = makeIo({ missingTools: "unzip\nfind\npython3\n" });
  const result = await io.checkTools();
  assert.deepEqual(result, { ok: true, value: ["unzip", "find", "python3"] });
});

test("writeBytes pipes base64 into the target file through $1", async () => {
  const { io, calls } = makeIo();
  const result = await io.writeBytes("/tmp/update/opencode-subs-usage.zip", new Uint8Array([1, 2, 3]));
  assert.equal(result.ok, true);
  const write = calls.find((spec) => spec.program === "bash" && spec.args[1] === 'base64 -d > "$1"');
  assert.ok(write);
  assert.deepEqual(write.args, ["-c", 'base64 -d > "$1"', "sh", "/tmp/update/opencode-subs-usage.zip"]);
  assert.equal(write.stdin, "AQID");
});

test("install runs scripts/install.sh with --force and --apply", async () => {
  const payload = "/tmp/update/payload";
  const { io, calls } = makeIo();
  const result = await io.install(payload, CONFIG_ROOT);
  assert.equal(result.ok, true);
  const run = calls.find((spec) => spec.program === "bash");
  assert.ok(run);
  assert.deepEqual(run.args, [
    payload + "/scripts/install.sh",
    "--source",
    payload,
    "--data",
    CONFIG_ROOT,
    "--force",
    "--apply",
  ]);
  assert.equal(run.timeout, 120);
});

test("restore aborts before rm -rf when the tree cannot be made writable", async () => {
  const target = PLUGIN_DATA + "/backups/0.3.0-1000";
  const { io, calls } = makeIo({ chmodFails: true });
  const result = await io.restore(PLUGIN_DIR, target);
  assert.equal(result.ok, false);
  assert.ok(!calls.some((spec) => spec.program === "bash" && spec.args[1] === 'rm -rf "$1"'));
  assert.ok(!calls.some((spec) => spec.program === "cp"));
});

test("restore makes the tree writable before removing it", async () => {
  const target = PLUGIN_DATA + "/backups/0.3.0-1000";
  const { io, calls } = makeIo();
  const result = await io.restore(PLUGIN_DIR, target);
  assert.equal(result.ok, true);
  const chmod = calls.findIndex((spec) => spec.program === "chmod");
  const remove = calls.findIndex((spec) => spec.program === "bash" && spec.args[1] === 'rm -rf "$1"');
  const copy = calls.findIndex((spec) => spec.program === "cp");
  assert.ok(chmod !== -1);
  assert.ok(chmod < remove);
  assert.ok(remove < copy);
  assert.deepEqual(calls[chmod].args, ["-R", "u+rwX", PLUGIN_DIR]);
});

// A real 555 folder with a 444 plugin.toml: rm -rf deletes the writable subtrees and then fails,
// leaving the plugin unusable. restore must chmod first and still restore every file and mode.
test(
  "restore recovers a read-only plugin folder (real filesystem, linux)",
  { skip: process.platform !== "linux" },
  async () => {
    const fs = await import("node:fs");
    const os = await import("node:os");
    const path = await import("node:path");
    const { execFile } = await import("node:child_process");

    const root = fs.mkdtempSync(path.join(os.tmpdir(), "subs-usage-update-io-"));
    const plugin = path.join(root, "plugins", "opencode-subs-usage");
    const backup = path.join(root, "backups", "0.3.0-1000");
    const toml = 'id = "opencode-subs-usage"\nversion = "0.2.0"\n';
    const source = "module.exports = 1;\n";
    const locale = '{"a":"b"}\n';

    function writeTree(target) {
      fs.mkdirSync(path.join(target, "src"), { recursive: true });
      fs.mkdirSync(path.join(target, "gui", "locales"), { recursive: true });
      fs.writeFileSync(path.join(target, "src", "a.js"), source);
      fs.writeFileSync(path.join(target, "gui", "locales", "en.json"), locale);
      fs.writeFileSync(path.join(target, "gui", "plugin.toml"), toml);
    }
    writeTree(plugin);
    fs.cpSync(plugin, backup, { recursive: true });
    fs.chmodSync(path.join(plugin, "gui", "plugin.toml"), 0o444);
    fs.chmodSync(plugin, 0o555);
    fs.chmodSync(path.join(backup, "gui", "plugin.toml"), 0o444);
    fs.chmodSync(backup, 0o555);

    const Process = {
      RunAsync: async function (spec) {
        const options = { encoding: "utf8", timeout: (spec.timeout || 30) * 1000 };
        if (spec.cwd) options.cwd = spec.cwd;
        try {
          const result = await new Promise((resolve, reject) => {
            const child = execFile(spec.program, spec.args || [], options, (error, stdout, stderr) => {
              if (error) reject(Object.assign(error, { stdout, stderr }));
              else resolve({ stdout, stderr });
            });
            if (typeof spec.stdin === "string") child.stdin.end(spec.stdin);
          });
          return { ok: true, code: 0, stdout: result.stdout, stderr: result.stderr, timedOut: false };
        } catch (e) {
          return {
            ok: false,
            code: typeof e.code === "number" ? e.code : 1,
            stdout: e.stdout || "",
            stderr: e.stderr || "",
            timedOut: Boolean(e.killed),
          };
        }
      },
    };
    const App = {
      PluginDataDir: () => root,
      TempDir: () => root,
    };
    const io = createUpdateIo({ Process, App });
    try {
      const result = await io.restore(plugin, backup);
      assert.equal(result.ok, true);
      assert.equal(fs.readFileSync(path.join(plugin, "src", "a.js"), "utf8"), source);
      assert.equal(fs.readFileSync(path.join(plugin, "gui", "locales", "en.json"), "utf8"), locale);
      assert.equal(fs.readFileSync(path.join(plugin, "gui", "plugin.toml"), "utf8"), toml);
      assert.equal(fs.statSync(path.join(plugin, "gui", "plugin.toml")).mode & 0o777, 0o444);
      assert.equal(fs.statSync(plugin).mode & 0o777, 0o555);
    } finally {
      try {
        await Process.RunAsync({ program: "chmod", args: ["-R", "u+rwX", root], timeout: 30 });
      } catch {
        // The cleanup still tries to remove the tree below.
      }
      fs.rmSync(root, { recursive: true, force: true });
    }
  }
);
