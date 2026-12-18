// Static contract checks: manifest/package consistency, host declarations for services and
// ui.* nodes, RPC/plugin ids and icon files. Catches typos without needing the host.
import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync, existsSync, readdirSync } from "node:fs";
import { join } from "node:path";
import { ROOT } from "./support/helpers.js";
import {
  PACKAGE_NAME,
  SERVER_PLUGIN_ID,
  PLUGIN_VERSION,
  RPC_ID,
} from "../src/constants.js";

function read(rel) {
  return readFileSync(join(ROOT, rel), "utf8");
}

function manifestValue(text, key) {
  const match = text.match(new RegExp("^\\s*" + key + "\\s*=\\s*\"([^\"]+)\"", "m"));
  return match ? match[1] : null;
}

test("package.json, plugin.toml and constants agree", () => {
  const pkg = JSON.parse(read("package.json"));
  assert.equal(pkg.name, PACKAGE_NAME);
  assert.equal(pkg.name, "opencode-subs-usage");
  assert.equal(pkg.type, "module");
  assert.equal(pkg.version, PLUGIN_VERSION);
  assert.equal(pkg.exports["."], "./src/server.js");
  assert.equal(pkg.exports["./gui-experimental"], "./gui/plugin.toml");
  assert.equal(SERVER_PLUGIN_ID, pkg.name);
  assert.equal(RPC_ID, "subs-usage");

  const toml = read("gui/plugin.toml");
  assert.equal(manifestValue(toml, "id"), pkg.name);
  assert.equal(manifestValue(toml, "version"), pkg.version);
  assert.equal(manifestValue(toml, "contract"), "1.21");
  assert.equal(manifestValue(toml, "entry"), "init.js");
  assert.match(toml, /capabilities\s*=\s*\[\s*"server-write"\s*,\s*"network"\s*,\s*"process"\s*\]/);
  const guiPkg = JSON.parse(read("gui/package.json"));
  assert.equal(guiPkg.type, "commonjs");
});

test("GUI only calls host services and ui.* nodes present in the contract declarations", () => {
  const dts = read("types/opencode.d.ts");
  const services = new Set();
  for (const match of dts.matchAll(/GetService\(name: "([A-Za-z0-9]+)"\)/g)) services.add(match[1]);
  for (const name of ["Server", "Popover", "I18n", "System", "App", "Http", "Process", "Layout"]) {
    assert.ok(services.has(name), "contract missing GetService(" + name + ")");
  }

  const libStart = dts.indexOf("interface UiLibrary");
  const libEnd = dts.indexOf("\n}", libStart);
  assert.ok(libStart > 0 && libEnd > libStart);
  const lib = dts.slice(libStart, libEnd);
  const nodes = new Set();
  for (const match of lib.matchAll(/^ {4}([a-zA-Z]+)\(/gm)) nodes.add(match[1]);
  assert.ok(nodes.size >= 40);
  for (const required of ["box", "row", "col", "frame", "text", "rich", "icon", "progressCircle", "spacer"]) {
    assert.ok(nodes.has(required), "contract missing ui." + required);
  }

  const files = ["gui/init.js"].concat(
    readdirSync(join(ROOT, "gui", "src")).filter((f) => f.endsWith(".js")).map((f) => "gui/src/" + f)
  );
  for (const rel of files) {
    const text = read(rel);
    for (const match of text.matchAll(/GetService\("([^"]+)"\)/g)) {
      assert.ok(services.has(match[1]), rel + " uses unknown service " + match[1]);
    }
    if (text.includes('require("@opencode/ui")')) {
      for (const match of text.matchAll(/\bui\.([a-zA-Z]+)\(/g)) {
        assert.ok(nodes.has(match[1]), rel + " uses unknown ui." + match[1]);
      }
    }
  }
  // settings.js receives the ui library as a parameter, so check its nodes too.
  const settingsUi = read("gui/src/settings.js");
  for (const match of settingsUi.matchAll(/\bui\.([a-zA-Z]+)\(/g)) {
    assert.ok(nodes.has(match[1]), "gui/src/settings.js uses unknown ui." + match[1]);
  }
  for (const required of ["settingsRow", "settingsList", "button"]) {
    assert.ok(nodes.has(required), "contract missing ui." + required);
  }
});

test("GUI does not read credentials, secrets or raw server responses", () => {
  const files = ["gui/init.js"].concat(
    readdirSync(join(ROOT, "gui", "src")).filter((f) => f.endsWith(".js")).map((f) => "gui/src/" + f)
  );
  // Only the on-demand updater may use Http, and only the two hardcoded GitHub URLs for the
  // version check and the fixed release assets.
  const updaters = new Set(["gui/src/updates.js", "gui/src/update-flow.js"]);
  for (const rel of files) {
    const text = read(rel);
    assert.equal(text.includes("/api/credential"), false, rel + " must not call credential API");
    assert.equal(text.includes("GetService(\"Secrets\")"), false, rel + " must not use Secrets");
    if (!updaters.has(rel)) {
      assert.equal(text.includes("Http.FetchAsync"), false, rel + " must not fetch directly");
    }
    assert.equal(text.includes("RequestAsync("), false, rel + " must use RpcAsync only");
  }
  const updater = read("gui/src/updates.js");
  assert.match(
    updater,
    /const PACKAGE_URL = "https:\/\/raw\.githubusercontent\.com\/javicordero\/opencode-subs-usage\/main\/package\.json"/
  );
  assert.match(
    updater,
    /const DOWNLOAD_URL = "https:\/\/github\.com\/javicordero\/opencode-subs-usage\/releases\/latest\/download\/opencode-subs-usage\.zip"/
  );
  assert.match(
    updater,
    /const SUMS_URL = "https:\/\/github\.com\/javicordero\/opencode-subs-usage\/releases\/latest\/download\/SHA256SUMS"/
  );
  const flow = read("gui/src/update-flow.js");
  assert.match(flow, /updates\.DOWNLOAD_URL/);
  assert.match(flow, /updates\.SUMS_URL/);
  const init = read("gui/init.js");
  assert.match(init, /AddSettingsPage/);
  assert.match(init, /Layout\.OpenSettings\("subs-usage-settings"\)/);
  assert.match(init, /startsWith\("https:\/\/github\.com\/javicordero\/opencode-subs-usage\/releases\/"\)/);
  const controller = read("gui/src/controller.js");
  const constants = read("gui/src/constants.js");
  const header = read("gui/src/header.js");
  assert.match(controller, /Server\.RpcAsync\(RPC_ID, RPC_METHOD, \{ refresh: Boolean\(force\) \}\)/);
  assert.match(controller, /RPC_ID = "subs-usage"/);
  assert.match(init, /AddPopover/);
  assert.match(init, /AddSlot/);
  assert.match(init, /at: "session\.header"/);
  assert.match(init, /order: 9/);
  assert.match(controller, /side: "bottom"/);
  assert.match(controller, /anchorKey/);
  assert.match(controller, /POPOVER_IDS\[providerId\]/);
  assert.match(controller, /CLOSE_DELAY_SECONDS = 0\.25/);
  assert.match(controller, /Popover\.IsOpen/);
  assert.match(controller, /dispose\(\)/);
  assert.match(constants, /subs-usage-openai-anchor/);
  assert.match(constants, /subs-usage-go-anchor/);
  assert.match(constants, /subs-usage-anthropic-anchor/);
  assert.match(constants, /subs-usage-gemini-anchor/);
  assert.match(constants, /subs-usage-copilot-anchor/);
  assert.match(constants, /const PROVIDERS = Object\.freeze\(\[/);
  assert.match(constants, /iconFor/);
  assert.match(header, /key: provider\.anchorKey/);
});

test("plugin icons exist, are sanitised-looking SVGs and use currentColor", () => {
  for (const name of ["quota-openai", "quota-go", "quota-anthropic", "quota-gemini", "quota-copilot"]) {
    const rel = "gui/icons/" + name + ".svg";
    assert.ok(existsSync(join(ROOT, rel)), rel + " missing");
    const svg = read(rel);
    assert.match(svg, /<svg[^>]*viewBox="0 0 24 24"/);
    assert.match(svg, /currentColor/);
    assert.equal(/<script|<foreignObject|href=/i.test(svg), false);
    assert.equal(svg.length < 5000, true, rel + " should stay compact");
  }
});

test("server entry has no secrets and server service wires integration + RPC", () => {
  const server = read("src/server.js");
  assert.match(server, /ctx\.integration/);
  assert.match(server, /ctx\.rpc\.register/);
  assert.equal(server.includes("console.log"), false);
  assert.equal(server.includes("/api/credential"), false);
});

test("gitignore excludes local databases and credentials material", () => {
  const ignore = read(".gitignore");
  for (const pattern of ["*.db", "*.sqlite*", "auth.json", "opencode.db*"]) {
    assert.equal(ignore.includes(pattern), true, "missing gitignore pattern " + pattern);
  }
});
