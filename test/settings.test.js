// The settings page renderer: one "Check for updates" row mirrored from the flow state.
// No host: a fake ui factory, a stub flow and a manual task scheduler.
import test from "node:test";
import assert from "node:assert/strict";
import { createRequire } from "node:module";
import { makeI18n } from "./support/helpers.js";

const require = createRequire(import.meta.url);
const { createSettingsRenderer } = require("../gui/src/settings.js");
const { createFormatter } = require("../gui/src/format.js");

function makeUi() {
  const ui = {};
  ui.row = (props, children) => ({ type: "row", props: props || {}, children: (children || []).filter(Boolean) });
  ui.button = (props) => ({ type: "button", props: props || {}, children: [] });
  ui.settingsRow = (props, control) => ({
    type: "settingsRow",
    props: props || {},
    children: control ? [control] : [],
  });
  ui.settingsList = (props, rows) => ({ type: "settingsList", props: props || {}, children: rows || [] });
  return ui;
}

function allNodes(node, out = []) {
  if (!node) return out;
  if (Array.isArray(node)) {
    for (const item of node) allNodes(item, out);
    return out;
  }
  if (typeof node === "object") {
    out.push(node);
    if (Array.isArray(node.children)) for (const child of node.children) allNodes(child, out);
  }
  return out;
}

function makeScheduler() {
  const spawned = [];
  return {
    spawned,
    spawn(fn) {
      const promise = Promise.resolve().then(fn);
      spawned.push(promise);
      return promise;
    },
  };
}

function makeFlow(initial) {
  const state = Object.assign({ phase: "idle", version: "", reason: "", backup: "" }, initial || {});
  const calls = [];
  return {
    calls,
    state() {
      return Object.assign({}, state);
    },
    async check() {
      calls.push("check");
    },
    async download() {
      calls.push("download");
    },
    async install() {
      calls.push("install");
    },
    cancel() {
      calls.push("cancel");
      state.phase = "available";
      return true;
    },
  };
}

function render(options = {}) {
  const ui = makeUi();
  const format = createFormatter(makeI18n(options.lang || "en"));
  const flow = options.flow || makeFlow(options.state || {});
  const scheduler = makeScheduler();
  const opened = [];
  let refreshed = 0;
  const renderer = createSettingsRenderer({
    ui,
    format,
    updateFlow: flow,
    platform: options.platform || "linux",
    openUrl: (url) => opened.push(url),
    onRefresh: () => {
      refreshed += 1;
    },
    spawn: scheduler,
  });
  const tree = renderer.renderSettings();
  return {
    ui,
    flow,
    scheduler,
    opened,
    renderer,
    tree,
    get refreshed() {
      return refreshed;
    },
    buttons() {
      return allNodes(tree).filter((n) => n.type === "button");
    },
    row() {
      return allNodes(tree).find((n) => n.type === "settingsRow");
    },
  };
}

const flush = async (scheduler) => {
  await Promise.all(scheduler.spawned);
};

test("idle row shows only Check, runs the flow on press and never at render", async () => {
  const built = render();
  assert.equal(built.flow.calls.length, 0);
  assert.equal(built.tree.type, "settingsList");
  const row = built.row();
  assert.equal(row.props.key, "subs-usage-settings-updates");
  assert.equal(row.props.id, "subs-usage-settings-updates");
  assert.equal(row.props.title, "Check for updates");
  assert.equal(row.props.description, "Compares the installed version with the latest published release.");
  assert.equal(row.props.role, "none");
  const buttons = built.buttons();
  assert.equal(buttons.length, 1);
  assert.equal(buttons[0].props.key, "subs-usage-settings-updates-check");
  assert.equal(buttons[0].props.text, "Check");
  buttons[0].props.onPress();
  assert.equal(built.flow.calls.length, 0, "press schedules a task, it does not run synchronously");
  await flush(built.scheduler);
  assert.deepEqual(built.flow.calls, ["check"]);
  assert.ok(built.refreshed >= 1);
});

test("checking disables the button with a spinner", () => {
  const built = render({ state: { phase: "checking" } });
  assert.equal(built.row().props.description, "Checking…");
  const buttons = built.buttons();
  assert.equal(buttons.length, 1);
  assert.equal(buttons[0].props.disabled, true);
  assert.equal(buttons[0].props.loading, true);
  assert.equal(buttons[0].props.text, "Check");
});

test("uptodate shows the local version and offers only Check", () => {
  const built = render({ state: { phase: "uptodate", version: "1.0.0" } });
  assert.equal(built.row().props.description, "You have the latest version (1.0.0).");
  const buttons = built.buttons();
  assert.equal(buttons.length, 1);
  assert.equal(buttons[0].props.key, "subs-usage-settings-updates-check");
});

test("available on Linux offers Check, Download and Release notes", async () => {
  const built = render({ state: { phase: "available", version: "0.3.0" } });
  assert.equal(built.row().props.description, "Available 0.3.0");
  const buttons = built.buttons();
  assert.deepEqual(
    buttons.map((b) => b.props.key),
    [
      "subs-usage-settings-updates-check",
      "subs-usage-settings-updates-download",
      "subs-usage-settings-updates-notes",
    ]
  );
  assert.equal(buttons[1].props.text, "Download 0.3.0");
  assert.equal(buttons[2].props.text, "Release notes");
  buttons[2].props.onPress();
  assert.deepEqual(built.opened, ["https://github.com/javicordero/opencode-subs-usage/releases/tag/v0.3.0"]);
  buttons[1].props.onPress();
  await flush(built.scheduler);
  assert.deepEqual(built.flow.calls, ["download"]);
});

test("available on another platform is gated to the release notes", () => {
  const built = render({ state: { phase: "available", version: "0.3.0" }, platform: "windows" });
  assert.match(built.row().props.description, /Open the release page and install it manually/);
  const keys = built.buttons().map((b) => b.props.key);
  assert.deepEqual(keys, ["subs-usage-settings-updates-check", "subs-usage-settings-updates-notes"]);
});

test("busy phases show one disabled progress button", () => {
  const downloading = render({ state: { phase: "downloading", version: "0.3.0" } });
  assert.equal(downloading.row().props.description, "Downloading 0.3.0…");
  assert.equal(downloading.buttons().length, 1);
  assert.equal(downloading.buttons()[0].props.disabled, true);
  assert.equal(downloading.buttons()[0].props.loading, true);
  assert.equal(downloading.buttons()[0].props.text, "Downloading 0.3.0…");

  const verifying = render({ state: { phase: "verifying", version: "0.3.0" } });
  assert.equal(verifying.row().props.description, "Verifying the download…");
  assert.equal(verifying.buttons()[0].props.text, "Verifying the download…");

  const installing = render({ state: { phase: "installing", version: "0.3.0" } });
  assert.equal(installing.row().props.description, "Installing 0.3.0…");
  assert.equal(installing.buttons()[0].props.text, "Installing 0.3.0…");
});

test("ready asks for confirmation, shows the backup path and offers Install and Cancel", async () => {
  const backup = "/data/plugin-data/opencode-subs-usage/backups/0.3.0-1000";
  const built = render({ state: { phase: "ready", version: "0.3.0", backup } });
  const row = built.row();
  assert.equal(row.props.role, "alert");
  assert.match(row.props.description, /Ready to install 0\.3\.0/);
  assert.ok(row.props.description.includes(backup));
  assert.match(row.props.description, /restart OpenCode/i);
  const buttons = built.buttons();
  assert.deepEqual(
    buttons.map((b) => b.props.key),
    ["subs-usage-settings-updates-install", "subs-usage-settings-updates-cancel"]
  );
  assert.equal(buttons[0].props.text, "Install 0.3.0");
  assert.equal(buttons[1].props.text, "Cancel");
  buttons[1].props.onPress();
  assert.deepEqual(built.flow.calls, ["cancel"]);
  assert.ok(built.refreshed >= 1);
  buttons[0].props.onPress();
  await flush(built.scheduler);
  assert.deepEqual(built.flow.calls, ["cancel", "install"]);
});

test("done shows the installed notice and restart instructions, with no actions", () => {
  const built = render({ state: { phase: "done", version: "0.3.0" } });
  assert.equal(built.row().props.role, "alert");
  assert.match(built.row().props.description, /Installed 0\.3\.0/);
  assert.match(built.row().props.description, /restart OpenCode/i);
  assert.equal(built.buttons().length, 0);
});

test("failures stay neutral text and surface a retained backup for recovery", () => {
  const backup = "/data/plugin-data/opencode-subs-usage/backups/0.3.0-1000";
  const generic = render({ state: { phase: "failed", version: "0.3.0", reason: "checksum" } });
  assert.equal(generic.row().props.role, "alert");
  assert.equal(generic.row().props.description, "Update failed: the SHA-256 checksum did not match");
  assert.deepEqual(
    generic.buttons().map((b) => b.props.key),
    ["subs-usage-settings-updates-check"]
  );

  const install = render({ state: { phase: "failed", reason: "install", backup } });
  assert.match(install.row().props.description, /previous files were restored/);
  assert.ok(install.row().props.description.includes(backup));

  const restore = render({ state: { phase: "failed", reason: "restore", backup } });
  assert.match(restore.row().props.description, /could not be restored/);
  assert.ok(restore.row().props.description.includes(backup));

  const unknown = render({ state: { phase: "failed", reason: "brand-new" } });
  assert.equal(unknown.row().props.description, "Update failed: an unexpected error occurred");
});

test("Spanish copy and reason fallback render from the same state", () => {
  const built = render({
    lang: "es",
    state: { phase: "failed", reason: "archive" },
  });
  assert.equal(built.row().props.title, "Buscar actualizaciones");
  assert.equal(built.row().props.description, "No se pudo actualizar: el archivo es inseguro o está dañado");
  assert.equal(built.buttons()[0].props.text, "Comprobar");
});

test("updateLinks only offers links while an update is available", () => {
  const available = render({ state: { phase: "available", version: "0.3.0" } });
  assert.deepEqual(available.renderer.updateLinks(), {
    version: "0.3.0",
    download:
      "https://github.com/javicordero/opencode-subs-usage/releases/latest/download/opencode-subs-usage.zip",
    notes: "https://github.com/javicordero/opencode-subs-usage/releases/tag/v0.3.0",
  });
  const idle = render();
  assert.equal(idle.renderer.updateLinks(), null);
});
