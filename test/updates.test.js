// The update check: the version constant must match the manifest and the package, the GET is
// exactly one bounded request, and every failure stays a neutral code. No host: a fake Http.
import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { createRequire } from "node:module";
import { ROOT } from "./support/helpers.js";

const require = createRequire(import.meta.url);
const {
  DOWNLOAD_URL,
  LOCAL_VERSION,
  MAX_BODY_BYTES,
  PACKAGE_URL,
  RELEASES_URL,
  RELEASE_TAG_BASE,
  SUMS_URL,
  TIMEOUT_SECONDS,
  availableLinks,
  checkLatest,
  compareVersions,
  isNewer,
  parseVersion,
  releaseNotesUrl,
  utf8Length,
} = require("../gui/src/updates.js");

function httpWith(answer, calls) {
  return {
    FetchAsync: async function (request) {
      if (calls) calls.push(request);
      if (answer instanceof Error) throw answer;
      return answer;
    },
  };
}

function body(version) {
  return JSON.stringify({ name: "opencode-subs-usage", version, private: true });
}

// --- the version constant --------------------------------------------------

test("the local version matches gui/plugin.toml and package.json", () => {
  const manifest = readFileSync(join(ROOT, "gui", "plugin.toml"), "utf8");
  const declared = /^\s*version\s*=\s*"([^"]+)"/m.exec(manifest);
  assert.ok(declared, "gui/plugin.toml declares a version");
  assert.equal(LOCAL_VERSION, declared[1]);

  const packageJson = JSON.parse(readFileSync(join(ROOT, "package.json"), "utf8"));
  assert.equal(LOCAL_VERSION, packageJson.version);
});

test("gui/plugin.toml declares the capabilities the updater requires", () => {
  const manifest = readFileSync(join(ROOT, "gui", "plugin.toml"), "utf8");
  const declared = /^\s*capabilities\s*=\s*\[([^\]]*)\]/m.exec(manifest);
  assert.ok(declared, "gui/plugin.toml declares capabilities");
  assert.match(declared[1], /"network"/);
  assert.match(declared[1], /"process"/);
  assert.match(declared[1], /"server-write"/);
});

// --- semver ----------------------------------------------------------------

test("parseVersion reads the three numeric parts", () => {
  assert.deepEqual(parseVersion("0.2.0"), { major: 0, minor: 2, patch: 0, prerelease: false });
  assert.deepEqual(parseVersion(" 10.20.30 "), { major: 10, minor: 20, patch: 30, prerelease: false });
  assert.equal(parseVersion("0.2.0-beta.1").prerelease, true);
  assert.equal(parseVersion("0.2.0+build.7").prerelease, false);
});

test("parseVersion rejects anything that is not three numeric parts", () => {
  for (const text of ["", "2", "2.1", "2.1.0.4", "two.one.zero", "v2.1.0", "2.1.x", null, undefined, 210]) {
    assert.equal(parseVersion(text), null, String(text));
  }
});

test("compareVersions orders major, then minor, then patch", () => {
  assert.equal(compareVersions("0.2.0", "0.2.0"), 0);
  assert.equal(compareVersions("0.2.1", "0.2.0"), 1);
  assert.equal(compareVersions("0.1.9", "0.2.0"), -1);
  assert.equal(compareVersions("1.0.0", "0.9.9"), 1);
  assert.equal(compareVersions("0.10.0", "0.9.0"), 1);
  assert.equal(compareVersions("nope", "0.2.0"), null);
});

test("isNewer ignores a remote pre-release and any unreadable version", () => {
  assert.equal(isNewer("0.2.1", "0.2.0"), true);
  assert.equal(isNewer("0.2.0", "0.2.0"), false);
  assert.equal(isNewer("0.1.0", "0.2.0"), false);
  assert.equal(isNewer("0.3.0-beta.1", "0.2.0"), false);
  assert.equal(isNewer("0.3.0-rc.1+build", "0.2.0"), false);
  assert.equal(isNewer("", "0.2.0"), false);
  assert.equal(isNewer("0.2.0", "not-a-version"), false);
});

test("utf8Length counts bytes, not UTF-16 code units", () => {
  assert.equal(utf8Length("abc"), 3);
  assert.equal(utf8Length("\u00f1"), 2);
  assert.equal(utf8Length("\u20ac"), 3);
  assert.equal(utf8Length("\ud83d\ude00"), 4);
  assert.equal(utf8Length(""), 0);
});

// --- the request -----------------------------------------------------------

test("checkLatest sends exactly one bounded text GET", async () => {
  const calls = [];
  const res = await checkLatest(httpWith({ ok: true, status: 200, text: body("1.1.0") }, calls));
  assert.deepEqual(calls, [
    {
      url: PACKAGE_URL,
      method: "GET",
      timeout: TIMEOUT_SECONDS,
      responseType: "text",
    },
  ]);
  assert.equal(TIMEOUT_SECONDS, 5);
  assert.equal(
    PACKAGE_URL,
    "https://raw.githubusercontent.com/javicordero/opencode-subs-usage/main/package.json"
  );
  assert.equal(RELEASES_URL, "https://github.com/javicordero/opencode-subs-usage/releases/latest");
  assert.deepEqual(res, { ok: true, value: { version: "1.1.0", available: true } });
});

// --- the links the settings row offers -------------------------------------

test("the download link is the fixed latest asset, never a versioned path", () => {
  assert.equal(
    DOWNLOAD_URL,
    "https://github.com/javicordero/opencode-subs-usage/releases/latest/download/opencode-subs-usage.zip"
  );
  assert.ok(!/\/download\/v?\d/.test(DOWNLOAD_URL), "no version after /download/");
  assert.ok(!/opencode-subs-usage-\d/.test(DOWNLOAD_URL), "no version in the file name");
  assert.equal(
    SUMS_URL,
    "https://github.com/javicordero/opencode-subs-usage/releases/latest/download/SHA256SUMS"
  );
  assert.ok(!/\/download\/v?\d/.test(SUMS_URL), "no version after /download/");
});

test("releaseNotesUrl points at the version tag when it is known", () => {
  assert.equal(RELEASE_TAG_BASE, "https://github.com/javicordero/opencode-subs-usage/releases/tag/v");
  assert.equal(releaseNotesUrl("0.3.0"), RELEASE_TAG_BASE + "0.3.0");
  assert.equal(releaseNotesUrl(" 0.3.0 "), RELEASE_TAG_BASE + "0.3.0");
  assert.equal(releaseNotesUrl("0.3.0-beta.1"), RELEASE_TAG_BASE + "0.3.0-beta.1");
  assert.equal(releaseNotesUrl(""), RELEASES_URL);
  assert.equal(releaseNotesUrl("main"), RELEASES_URL);
  assert.equal(releaseNotesUrl(null), RELEASES_URL);
});

test("availableLinks offers download and notes only for an available result", () => {
  assert.deepEqual(availableLinks({ kind: "available", version: "0.3.0" }), {
    version: "0.3.0",
    download: DOWNLOAD_URL,
    notes: RELEASE_TAG_BASE + "0.3.0",
  });
  for (const result of [
    { kind: "latest", version: "0.2.0" },
    { kind: "failed" },
    { kind: "idle" },
    null,
    undefined,
    "available",
    { version: "0.3.0" },
  ]) {
    assert.equal(availableLinks(result), null, String(result));
  }
});

test("availableLinks falls back to the latest release page without a readable version", () => {
  assert.deepEqual(availableLinks({ kind: "available", version: "" }), {
    version: "",
    download: DOWNLOAD_URL,
    notes: RELEASES_URL,
  });
  assert.deepEqual(availableLinks({ kind: "available", version: "main" }), {
    version: "main",
    download: DOWNLOAD_URL,
    notes: RELEASES_URL,
  });
});

test("checkLatest answers the same version as not available", async () => {
  const res = await checkLatest(httpWith({ ok: true, status: 200, text: body("1.0.0") }));
  assert.deepEqual(res, { ok: true, value: { version: "1.0.0", available: false } });
});

test("checkLatest answers an older published version as not available", async () => {
  const res = await checkLatest(httpWith({ ok: true, status: 200, text: body("0.1.9") }));
  assert.deepEqual(res, { ok: true, value: { version: "0.1.9", available: false } });
});

test("checkLatest never offers a pre-release", async () => {
  const res = await checkLatest(httpWith({ ok: true, status: 200, text: body("0.3.0-beta.1") }));
  assert.deepEqual(res, { ok: true, value: { version: "0.3.0-beta.1", available: false } });
});

// --- every failure is the same neutral code --------------------------------

test("checkLatest fails on a non-2xx answer", async () => {
  const res = await checkLatest(httpWith({ ok: false, status: 404, text: body("0.3.0") }));
  assert.deepEqual(res, { ok: false, code: "update.failed", detail: "" });
});

test("checkLatest fails when no response arrives", async () => {
  const res = await checkLatest(httpWith(undefined));
  assert.equal(res.ok, false);
  assert.equal(res.code, "update.failed");
});

test("checkLatest fails when the request throws (offline, timeout)", async () => {
  const res = await checkLatest(httpWith(new Error("network")));
  assert.equal(res.ok, false);
  assert.equal(res.code, "update.failed");
});

test("checkLatest fails on an empty or oversized body", async () => {
  let res = await checkLatest(httpWith({ ok: true, status: 200, text: "" }));
  assert.equal(res.ok, false);

  res = await checkLatest(httpWith({ ok: true, status: 200, text: "x".repeat(MAX_BODY_BYTES + 1) }));
  assert.equal(res.ok, false);

  // Fewer characters than the cap, more bytes: the cap is in bytes.
  const multibyte = "\u00f1".repeat(Math.ceil(MAX_BODY_BYTES / 2) + 1);
  assert.ok(multibyte.length <= MAX_BODY_BYTES);
  assert.ok(utf8Length(multibyte) > MAX_BODY_BYTES);
  res = await checkLatest(httpWith({ ok: true, status: 200, text: multibyte }));
  assert.equal(res.ok, false);
});

test("checkLatest fails on a body that is not JSON", async () => {
  const res = await checkLatest(httpWith({ ok: true, status: 200, text: "not json" }));
  assert.equal(res.ok, false);
  assert.equal(res.code, "update.failed");
});

test("checkLatest fails when the JSON carries no usable version", async () => {
  for (const text of ["{}", '{"version":210}', '{"version":"main"}', "[]", "null"]) {
    const res = await checkLatest(httpWith({ ok: true, status: 200, text }));
    assert.equal(res.ok, false, text);
  }
});
