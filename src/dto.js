// DTO types, normalisation and the single sanitising boundary for everything the renderer sees.
// The server may read credentials, but no field below is copied from a credential: every emitted
// object is rebuilt from a whitelist. Never add a passthrough field here.
import {
  DTO_SCHEMA_VERSION,
  PROVIDER_IDS,
  PROVIDER_LABELS,
  WINDOW_LABELS,
  WINDOW_KEYS,
  WINDOW_SCOPE_PATTERN,
  STATUS_VALUES,
  SEVERITY_VALUES,
  REASON_SET,
  THRESHOLD_WARNING_REMAINING,
  THRESHOLD_CRITICAL_REMAINING,
} from "./constants.js";

const STATUS_SET = new Set(STATUS_VALUES);
const SEVERITY_SET = new Set(SEVERITY_VALUES);
const WINDOW_KEY_SET = new Set(WINDOW_KEYS);
const MAX_RESET_EXPIRIES = 10;
const MAX_AVAILABLE_RESETS = 1000;

/** Clamp and round a percentage to one decimal; non-finite input becomes 0. */
export function roundPercent(value) {
  const n = typeof value === "number" ? value : Number(value);
  if (!Number.isFinite(n)) return 0;
  const clamped = Math.min(100, Math.max(0, n));
  return Math.round(clamped * 10) / 10;
}

/** Severity from remaining percentage (using the limits documented in ARCH.md). */
export function severityForRemaining(remaining, limited = false) {
  const r = Number.isFinite(remaining) ? remaining : 0;
  if (limited || r <= THRESHOLD_CRITICAL_REMAINING) return "critical";
  if (r <= THRESHOLD_WARNING_REMAINING) return "warning";
  return "healthy";
}

/** Normalise a timestamp to ISO-8601 UTC, or return null when it cannot be understood. */
export function normalizeIsoTime(value) {
  if (value === null || value === undefined || value === "") return null;
  let ms;
  if (typeof value === "number" && Number.isFinite(value)) {
    // Epoch seconds are common in provider payloads; epoch milliseconds are 1e12 and above.
    ms = Math.abs(value) < 1e12 ? value * 1000 : value;
  } else if (typeof value === "string") {
    const trimmed = value.trim();
    if (trimmed === "") return null;
    if (/^\d+(?:\.\d+)?$/.test(trimmed)) {
      const numeric = Number(trimmed);
      if (!Number.isFinite(numeric)) return null;
      ms = Math.abs(numeric) < 1e12 ? numeric * 1000 : numeric;
    } else {
      ms = Date.parse(trimmed);
    }
  } else {
    return null;
  }
  if (!Number.isFinite(ms)) return null;
  const date = new Date(ms);
  if (Number.isNaN(date.getTime())) return null;
  // Reject absurd years so a malformed provider value cannot overflow display formatting.
  const year = date.getUTCFullYear();
  if (year < 2020 || year > 2200) return null;
  return date.toISOString();
}

/** Whitelist-sanitise an optional window scope (model tier, chat, credit limit...). */
export function sanitizeScope(value) {
  if (typeof value !== "string") return null;
  const trimmed = value.trim();
  if (!trimmed || !WINDOW_SCOPE_PATTERN.test(trimmed)) return null;
  return trimmed;
}

/** Build one sanitised quota window. */
export function makeWindow(input) {
  const key = WINDOW_KEY_SET.has(input && input.key) ? input.key : null;
  if (!key) return null;

  const hasRemaining = typeof input.remainingPercent === "number" && Number.isFinite(input.remainingPercent);
  const hasUsed = typeof input.usedPercent === "number" && Number.isFinite(input.usedPercent);
  if (!hasRemaining && !hasUsed) return null;

  const remaining = roundPercent(hasRemaining ? input.remainingPercent : 100 - input.usedPercent);
  const used = roundPercent(100 - remaining);
  const resetsAt = normalizeIsoTime(input.resetsAt);
  const isLimited = Boolean(input.limited) || remaining <= 0;
  const scope = sanitizeScope(input.scope);
  const window = {
    key,
    label: WINDOW_LABELS[key],
    remainingPercent: remaining,
    usedPercent: used,
    resetsAt,
    limited: isLimited,
    severity: severityForRemaining(remaining, isLimited),
  };
  if (scope) window.scope = scope;
  return window;
}

/** Minimum remaining percentage across the windows, or null when there are none. */
export function worstRemaining(windows) {
  const list = Array.isArray(windows) ? windows : [];
  let worst = null;
  for (const w of list) {
    if (!w || typeof w.remainingPercent !== "number" || !Number.isFinite(w.remainingPercent)) continue;
    if (worst === null || w.remainingPercent < worst) worst = w.remainingPercent;
  }
  return worst;
}

function providerSeverity(status, windows) {
  if (status !== "ok") return "neutral";
  const list = Array.isArray(windows) ? windows : [];
  if (list.length === 0) return "neutral";
  let severity = "healthy";
  for (const w of list) {
    if (w.severity === "critical" || w.limited) return "critical";
    if (w.severity === "warning") severity = "warning";
  }
  return severity;
}

function sanitizeResets(raw) {
  if (!raw || typeof raw !== "object") return null;
  const countRaw = Number(raw.availableCount);
  if (!Number.isFinite(countRaw)) return null;
  const availableCount = Math.min(MAX_AVAILABLE_RESETS, Math.max(0, Math.floor(countRaw)));
  if (availableCount <= 0) return null;
  const expiries = [];
  for (const value of Array.isArray(raw.expiresAt) ? raw.expiresAt : []) {
    const iso = normalizeIsoTime(value);
    if (iso && !expiries.includes(iso)) expiries.push(iso);
    if (expiries.length >= MAX_RESET_EXPIRIES) break;
  }
  expiries.sort();
  return { availableCount, expiresAt: expiries };
}

export function sanitizeProvider(raw) {
  if (!raw || typeof raw !== "object") return null;
  const id = PROVIDER_IDS.includes(raw.id) ? raw.id : null;
  if (!id) return null;
  let status = STATUS_SET.has(raw.status) ? raw.status : "error";
  const reason = typeof raw.reason === "string" && REASON_SET.has(raw.reason) ? raw.reason : null;
  const windows = [];
  const seen = new Set();
  for (const item of Array.isArray(raw.windows) ? raw.windows : []) {
    const win = makeWindow(item);
    if (!win) continue;
    const dedupeKey = win.key + "|" + (win.scope || "");
    if (seen.has(dedupeKey)) continue;
    seen.add(dedupeKey);
    windows.push(win);
  }
  windows.sort((a, b) => {
    const byKey = WINDOW_KEYS.indexOf(a.key) - WINDOW_KEYS.indexOf(b.key);
    if (byKey !== 0) return byKey;
    return (a.scope || "").localeCompare(b.scope || "");
  });
  const resets = sanitizeResets(raw.resets);
  if (status === "ok" && windows.length === 0 && !resets) status = "error";
  if (status === "ok" && raw.reason && reason === null) status = "error";
  const stale = Boolean(raw.stale);
  const fetchedAt = normalizeIsoTime(raw.fetchedAt);
  return {
    id,
    label: PROVIDER_LABELS[id],
    status,
    available: status === "ok",
    severity: providerSeverity(status, windows),
    reason,
    stale,
    fetchedAt,
    windows,
    resets,
  };
}

/** Final whitelist boundary for the RPC payload. */
export function sanitizeSnapshot(raw) {
  if (!raw || typeof raw !== "object") return null;
  const order = PROVIDER_IDS;
  const providers = [];
  const list = Array.isArray(raw.providers) ? raw.providers : [];
  for (const id of order) {
    const found = list.find((p) => p && p.id === id);
    const clean = sanitizeProvider(found);
    if (clean) providers.push(clean);
  }
  return {
    schema: DTO_SCHEMA_VERSION,
    fetchedAt: normalizeIsoTime(raw.fetchedAt) || new Date(0).toISOString(),
    stale: Boolean(raw.stale),
    providers,
  };
}

export function unavailableProvider(id, reason, fetchedAt) {
  return sanitizeProvider({
    id,
    status: "unavailable",
    reason,
    stale: false,
    fetchedAt,
    windows: [],
    resets: null,
  });
}

export function errorProvider(id, reason, fetchedAt) {
  return sanitizeProvider({
    id,
    status: "error",
    reason: reason && REASON_SET.has(reason) ? reason : "unknown",
    stale: false,
    fetchedAt,
    windows: [],
    resets: null,
  });
}

export function okProvider(id, { windows = [], resets = null, fetchedAt, reason = null } = {}) {
  return sanitizeProvider({
    id,
    status: "ok",
    reason,
    stale: false,
    fetchedAt,
    windows,
    resets,
  });
}
