// Locale consistency: en/es must carry the same keys in the same order, no empty values,
// matching placeholders, and copy for every server reason code and GUI error code.
import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { ROOT, readLocale } from "./support/helpers.js";
import { REASON_CODES } from "../src/constants.js";

const en = readLocale("en");
const es = readLocale("es");

test("en and es have the same keys in the same order and no empty values", () => {
  assert.deepEqual(Object.keys(es), Object.keys(en));
  for (const [key, value] of Object.entries(en)) {
    assert.equal(typeof value, "string", "en." + key);
    assert.notEqual(value.trim(), "", "en." + key + " is empty");
    assert.equal(typeof es[key], "string", "es." + key);
    assert.notEqual(es[key].trim(), "", "es." + key + " is empty");
  }
});

test("placeholders match between languages", () => {
  const placeholders = (text) => [...text.matchAll(/\{\{([a-zA-Z0-9_]+)\}\}/g)].map((m) => m[1]).sort();
  for (const key of Object.keys(en)) {
    assert.deepEqual(placeholders(es[key]), placeholders(en[key]), "placeholders differ: " + key);
  }
});

test("every server reason code and GUI error code has copy", () => {
  for (const code of REASON_CODES) {
    assert.ok("reason." + code in en, "missing en reason." + code);
    assert.ok("reason." + code in es, "missing es reason." + code);
  }
  for (const code of ["rpc-unavailable", "rpc-error", "invalid-response"]) {
    const key = code === "rpc-unavailable"
      ? "error.rpcUnavailable"
      : code === "rpc-error"
        ? "error.rpcError"
        : "error.invalidResponse";
    assert.ok(key in en, "missing en " + key);
    assert.ok(key in es, "missing es " + key);
  }
});

test("static translation keys used in the GUI exist in both catalogs", () => {
  const files = [
    "gui/init.js",
    "gui/src/format.js",
    "gui/src/header.js",
    "gui/src/popover.js",
    "gui/src/settings.js",
  ];
  const used = new Set();
  for (const rel of files) {
    const text = readFileSync(join(ROOT, rel), "utf8");
    for (const match of text.matchAll(/\bt\("([a-zA-Z0-9_.-]+)"/g)) used.add(match[1]);
    for (const match of text.matchAll(/format\.t\("([a-zA-Z0-9_.-]+)"/g)) used.add(match[1]);
    for (const match of text.matchAll(/\bt\("([a-zA-Z0-9_.-]+)"/g)) used.add(match[1]);
  }
  for (const key of used) {
    if (key.endsWith(".")) continue; // dynamic prefix checked below
    assert.ok(key in en, "used key missing in en: " + key);
    assert.ok(key in es, "used key missing in es: " + key);
  }
  const reasons = [
    "check", "download", "deps", "checksum", "archive", "duplicate", "tooLarge",
    "manifest", "payload", "unsupported", "notInstalled", "backup", "install",
    "restore", "unexpected", "unknown",
  ];
  for (const reason of reasons) {
    assert.ok("settings.updates.reason." + reason in en, "missing en update reason " + reason);
    assert.ok("settings.updates.reason." + reason in es, "missing es update reason " + reason);
  }
  for (const key of [
    "aria.openai",
    "aria.opencode-go",
    "aria.anthropic",
    "aria.gemini",
    "aria.github-copilot",
    "provider.openai",
    "provider.opencode-go",
    "provider.anthropic",
    "provider.gemini",
    "provider.github-copilot",
    "window.daily",
    "window.withScope",
    "scope.creditLimit",
    "scope.usageCredits",
    "scope.chat",
  ]) {
    assert.ok(key in en, "dynamic key missing in en: " + key);
    assert.ok(key in es, "dynamic key missing in es: " + key);
  }
});
