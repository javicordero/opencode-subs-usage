// The on-demand update check: one GET of the published package.json, never on startup.
// The installed version is a constant here because the plugin contract exposes no way to read
// gui/plugin.toml; test/updates.test.js crosses it with gui/plugin.toml and package.json so the
// three cannot drift. Semver is compared on its three numeric parts, and a pre-release never
// counts as newer (the published release feed is what a user can install).
"use strict";

const LOCAL_VERSION = "1.0.0";
const PACKAGE_URL = "https://raw.githubusercontent.com/javicordero/opencode-subs-usage/main/package.json";
// The fixed-name asset every release publishes next to the versioned zip. GitHub resolves
// /releases/latest/download/<asset> against the newest non-prerelease release.
const DOWNLOAD_URL = "https://github.com/javicordero/opencode-subs-usage/releases/latest/download/opencode-subs-usage.zip";
const SUMS_URL = "https://github.com/javicordero/opencode-subs-usage/releases/latest/download/SHA256SUMS";
const RELEASES_URL = "https://github.com/javicordero/opencode-subs-usage/releases/latest";
const RELEASE_TAG_BASE = "https://github.com/javicordero/opencode-subs-usage/releases/tag/v";
const MAX_BODY_BYTES = 4096;
const TIMEOUT_SECONDS = 5;

// "1.0.1" -> {major, minor, patch, prerelease}; null for anything that is not 3 numeric parts
// with an optional pre-release/build suffix. Build metadata never changes the ordering.
function parseVersion(text) {
  if (typeof text !== "string") {
    return null;
  }
  const match = /^(\d+)\.(\d+)\.(\d+)(?:-([0-9A-Za-z.-]+))?(?:\+[0-9A-Za-z.-]+)?$/.exec(text.trim());
  if (!match) {
    return null;
  }
  return {
    major: Number(match[1]),
    minor: Number(match[2]),
    patch: Number(match[3]),
    prerelease: typeof match[4] === "string" && match[4] !== "",
  };
}

// -1, 0 or 1; null when either side is not a version.
function compareVersions(left, right) {
  const a = parseVersion(left);
  const b = parseVersion(right);
  if (!a || !b) {
    return null;
  }
  for (const part of ["major", "minor", "patch"]) {
    if (a[part] !== b[part]) {
      return a[part] < b[part] ? -1 : 1;
    }
  }
  return 0;
}

// The notes for one release, or the latest release page when the version is not readable.
function releaseNotesUrl(version) {
  const text = typeof version === "string" ? version.trim() : "";
  return parseVersion(text) ? RELEASE_TAG_BASE + text : RELEASES_URL;
}

// The links the settings row offers: only while a newer release is on screen. "Up to date" and a
// failed check answer null, so no download or notes button is built for them.
function availableLinks(result) {
  if (!result || typeof result !== "object" || result.kind !== "available") {
    return null;
  }
  return {
    version: typeof result.version === "string" ? result.version.trim() : "",
    download: DOWNLOAD_URL,
    notes: releaseNotesUrl(result.version),
  };
}

// A pre-release on the remote side is ignored: only a published release counts as an update.
function isNewer(remote, local) {
  const parsed = parseVersion(remote);
  if (!parsed || parsed.prerelease) {
    return false;
  }
  const comparison = compareVersions(remote, local);
  return comparison !== null && comparison > 0;
}

// The body cap is in bytes, not UTF-16 code units: a short string of 4-byte characters must not
// slip past it.
function utf8Length(text) {
  let bytes = 0;
  for (let i = 0; i < text.length; i += 1) {
    const code = text.charCodeAt(i);
    if (code < 0x80) {
      bytes += 1;
    } else if (code < 0x800) {
      bytes += 2;
    } else if (code >= 0xd800 && code <= 0xdbff) {
      bytes += 4;
      i += 1;
    } else {
      bytes += 3;
    }
  }
  return bytes;
}

function failed() {
  return { ok: false, code: "update.failed", detail: "" };
}

async function checkLatest(Http) {
  let response = null;
  try {
    response = await Http.FetchAsync({
      url: PACKAGE_URL,
      method: "GET",
      timeout: TIMEOUT_SECONDS,
      responseType: "text",
    });
  } catch {
    return failed();
  }
  if (!response || response.ok !== true) {
    return failed();
  }
  const text = typeof response.text === "string" ? response.text : "";
  // A UTF-16 length never exceeds the UTF-8 bytes, so an oversized string skips the full scan;
  // the byte count still decides a body whose characters fit but whose encoding does not.
  if (text === "" || text.length > MAX_BODY_BYTES || utf8Length(text) > MAX_BODY_BYTES) {
    return failed();
  }
  let data = null;
  try {
    data = JSON.parse(text);
  } catch {
    return failed();
  }
  const version = data && typeof data.version === "string" ? data.version.trim() : "";
  if (!parseVersion(version)) {
    return failed();
  }
  return {
    ok: true,
    value: {
      version,
      available: isNewer(version, LOCAL_VERSION),
    },
  };
}

module.exports = {
  LOCAL_VERSION,
  PACKAGE_URL,
  DOWNLOAD_URL,
  SUMS_URL,
  RELEASES_URL,
  RELEASE_TAG_BASE,
  MAX_BODY_BYTES,
  TIMEOUT_SECONDS,
  parseVersion,
  compareVersions,
  isNewer,
  releaseNotesUrl,
  availableLinks,
  utf8Length,
  checkLatest,
};
