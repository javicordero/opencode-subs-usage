// RPC contract (Standard Schema) for POST /api/rpc/subs-usage/get.
// Rpc.define comes from the host at runtime; this module stays free of host imports for tests.
import {
  RPC_ID,
  PROVIDER_IDS,
  STATUS_VALUES,
  SEVERITY_VALUES,
  WINDOW_KEYS,
  WINDOW_SCOPE_PATTERN,
  REASON_SET,
} from "./constants.js";

function standardSchema(check) {
  return {
    "~standard": {
      version: 1,
      vendor: "opencode-subs-usage",
      validate(value) {
        const issue = check(value);
        return issue ? { issues: [{ message: issue }] } : { value };
      },
    },
  };
}

export function checkGetInput(value) {
  if (value === undefined || value === null) return null;
  if (typeof value !== "object" || Array.isArray(value)) return "input must be an object";
  for (const key of Object.keys(value)) {
    if (key !== "refresh") return "unexpected field: " + key;
  }
  if ("refresh" in value && typeof value.refresh !== "boolean") {
    return "refresh must be a boolean";
  }
  return null;
}

const ISO_PATTERN = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:\.\d{1,3})?Z$/;
const STATUS_SET = new Set(STATUS_VALUES);
const SEVERITY_SET = new Set(SEVERITY_VALUES);
const WINDOW_SET = new Set(WINDOW_KEYS);

function isPlainObject(value) {
  return Boolean(value) && typeof value === "object" && !Array.isArray(value);
}

function checkOnlyKeys(obj, allowed, where) {
  for (const key of Object.keys(obj)) {
    if (!allowed.includes(key)) return where + " has unexpected field: " + key;
  }
  return null;
}

function checkWindow(win, index) {
  if (!isPlainObject(win)) return "window " + index + " must be an object";
  const keysError = checkOnlyKeys(
    win,
    ["key", "label", "scope", "remainingPercent", "usedPercent", "resetsAt", "limited", "severity"],
    "window"
  );
  if (keysError) return keysError;
  if (!WINDOW_SET.has(win.key)) return "window.key is invalid";
  if (typeof win.label !== "string") return "window.label must be a string";
  if ("scope" in win && !(typeof win.scope === "string" && WINDOW_SCOPE_PATTERN.test(win.scope))) {
    return "window.scope is invalid";
  }
  if (typeof win.remainingPercent !== "number" || !Number.isFinite(win.remainingPercent) || win.remainingPercent < 0 || win.remainingPercent > 100) {
    return "window.remainingPercent is invalid";
  }
  if (typeof win.usedPercent !== "number" || !Number.isFinite(win.usedPercent) || win.usedPercent < 0 || win.usedPercent > 100) {
    return "window.usedPercent is invalid";
  }
  if (win.resetsAt !== null && !(typeof win.resetsAt === "string" && ISO_PATTERN.test(win.resetsAt))) {
    return "window.resetsAt is invalid";
  }
  if (typeof win.limited !== "boolean") return "window.limited must be a boolean";
  if (!SEVERITY_SET.has(win.severity)) return "window.severity is invalid";
  return null;
}

function checkProvider(provider, index) {
  if (!isPlainObject(provider)) return "provider " + index + " must be an object";
  const keysError = checkOnlyKeys(
    provider,
    ["id", "label", "status", "available", "severity", "reason", "stale", "fetchedAt", "windows", "resets"],
    "provider"
  );
  if (keysError) return keysError;
  if (!PROVIDER_IDS.includes(provider.id)) return "provider.id is invalid";
  if (typeof provider.label !== "string") return "provider.label must be a string";
  if (!STATUS_SET.has(provider.status)) return "provider.status is invalid";
  if (typeof provider.available !== "boolean") return "provider.available must be a boolean";
  if (!SEVERITY_SET.has(provider.severity)) return "provider.severity is invalid";
  if (provider.reason !== null && !(typeof provider.reason === "string" && REASON_SET.has(provider.reason))) {
    return "provider.reason is invalid";
  }
  if (typeof provider.stale !== "boolean") return "provider.stale must be a boolean";
  if (provider.fetchedAt !== null && !(typeof provider.fetchedAt === "string" && ISO_PATTERN.test(provider.fetchedAt))) {
    return "provider.fetchedAt is invalid";
  }
  if (!Array.isArray(provider.windows)) return "provider.windows must be an array";
  for (let i = 0; i < provider.windows.length; i += 1) {
    const issue = checkWindow(provider.windows[i], i);
    if (issue) return issue;
  }
  if (provider.resets !== null) {
    if (!isPlainObject(provider.resets)) return "provider.resets is invalid";
    const resetKeysError = checkOnlyKeys(provider.resets, ["availableCount", "expiresAt"], "resets");
    if (resetKeysError) return resetKeysError;
    if (!Number.isInteger(provider.resets.availableCount) || provider.resets.availableCount < 0) {
      return "resets.availableCount is invalid";
    }
    if (!Array.isArray(provider.resets.expiresAt)) return "resets.expiresAt must be an array";
    for (const expiry of provider.resets.expiresAt) {
      if (!(typeof expiry === "string" && ISO_PATTERN.test(expiry))) return "resets.expiresAt is invalid";
    }
  }
  return null;
}

export function checkSnapshotOutput(value) {
  if (!isPlainObject(value)) return "output must be an object";
  const keysError = checkOnlyKeys(value, ["schema", "fetchedAt", "stale", "providers"], "snapshot");
  if (keysError) return keysError;
  if (value.schema !== 1) return "schema is invalid";
  if (!(typeof value.fetchedAt === "string" && ISO_PATTERN.test(value.fetchedAt))) return "fetchedAt is invalid";
  if (typeof value.stale !== "boolean") return "stale must be a boolean";
  if (!Array.isArray(value.providers)) return "providers must be an array";
  for (let i = 0; i < value.providers.length; i += 1) {
    const issue = checkProvider(value.providers[i], i);
    if (issue) return issue;
  }
  return null;
}

export const getInputSchema = standardSchema(checkGetInput);
export const snapshotOutputSchema = standardSchema(checkSnapshotOutput);

/** Build the Rpc definition using the host-provided Rpc namespace. */
export function createQuotaRpc(Rpc) {
  return Rpc.define({
    id: RPC_ID,
    methods: {
      get: {
        input: getInputSchema,
        output: snapshotOutputSchema,
      },
    },
    // Required by the dev-1481 host: Rpc.define iterates this object during plugin load.
    events: {},
  });
}
