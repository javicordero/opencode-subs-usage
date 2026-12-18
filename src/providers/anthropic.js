// Anthropic / Claude provider. Offline detection uses only connection.active() and never resolves
// a credential or touches the network. Remote OAuth usage is an explicit opt-in; API keys and env
// credentials never call Anthropic, and errors are mapped to stable sanitised reason codes.
import { fetchJson } from "../http.js";
import {
  resolveActiveConnection,
  resolveCredentialValue,
  extractOAuthAccessToken,
  isNonOAuthActive,
  ANTHROPIC_INTEGRATION_IDS,
} from "../credentials.js";
import {
  makeWindow,
  okProvider,
  errorProvider,
  unavailableProvider,
  normalizeIsoTime,
} from "../dto.js";
import { isRateLimited, noteRateLimit } from "./rate-limit.js";

export const ANTHROPIC_USAGE_URL = "https://api.anthropic.com/api/oauth/usage";

function finiteNumber(value) {
  if (typeof value === "number") return Number.isFinite(value) ? value : null;
  if (typeof value === "string") {
    const trimmed = value.trim();
    if (!trimmed) return null;
    const n = Number(trimmed);
    return Number.isFinite(n) ? n : null;
  }
  return null;
}

function parseAnthropicWindow(raw, key, scope) {
  if (!raw || typeof raw !== "object") return null;
  let used = finiteNumber(raw.utilization);
  if (used === null) used = finiteNumber(raw.used_percent);
  if (used === null) used = finiteNumber(raw.percent);
  if (used === null) used = finiteNumber(raw.used_percentage);
  if (used === null) used = finiteNumber(raw.percent_used);
  if (used === null) return null;
  const resetsAt = normalizeIsoTime(
    raw.resets_at !== undefined ? raw.resets_at : raw.resetsAt !== undefined ? raw.resetsAt : raw.reset_at
  );
  return makeWindow({
    key,
    scope,
    remainingPercent: 100 - used,
    resetsAt,
    limited: used >= 100 || raw.limited === true || raw.limit_reached === true,
  });
}

/** Normalise a model display name into the DTO scope whitelist (letters/digits/space ._+()-). */
function normalizeScopeName(value) {
  if (typeof value !== "string") return null;
  let cleaned = value
    .replace(/[^A-Za-z0-9 ._+()-]+/g, " ")
    .replace(/\s+/g, " ")
    .trim()
    .replace(/^[^A-Za-z0-9]+/, "")
    .trim();
  if (!cleaned) return null;
  cleaned = cleaned.slice(0, 40).trim();
  return /^[A-Za-z0-9][A-Za-z0-9 ._+()-]{0,39}$/.test(cleaned) ? cleaned : null;
}

function modelScopeName(value) {
  if (!value || typeof value !== "object") return null;
  const model = value.scope && typeof value.scope === "object" ? value.scope.model : null;
  if (model && typeof model === "object") {
    return normalizeScopeName(model.display_name);
  }
  return null;
}

function parseAnthropicExtraUsage(raw) {
  if (!raw || typeof raw !== "object" || raw.is_enabled !== true) return null;
  let used = null;
  const utilization = finiteNumber(raw.utilization);
  if (utilization !== null && utilization >= 0 && utilization <= 100) {
    used = utilization;
  } else {
    const monthlyLimit = finiteNumber(raw.monthly_limit);
    const usedCredits = finiteNumber(raw.used_credits);
    if (monthlyLimit !== null && monthlyLimit > 0 && usedCredits !== null && usedCredits >= 0) {
      used = (usedCredits / monthlyLimit) * 100;
    }
  }
  if (used === null) return null;
  const resetsAt = normalizeIsoTime(
    raw.resets_at !== undefined ? raw.resets_at : raw.reset_at !== undefined ? raw.reset_at : null
  );
  return makeWindow({
    key: "monthly",
    scope: "usage_credits",
    remainingPercent: 100 - used,
    resetsAt,
    limited: used >= 100 || raw.limit_reached === true,
  });
}

/** Pure parser for Anthropic's OAuth usage payload. `utilization` is used percent (0..100). */
export function parseAnthropicUsage(json, fetchedAtIso) {
  if (!json || typeof json !== "object" || Array.isArray(json)) {
    return errorProvider("anthropic", "anthropic-invalid-response", fetchedAtIso);
  }
  const windows = [];
  const seen = new Set();
  const add = (win) => {
    if (!win) return;
    const dedupeKey = win.key + "|" + (win.scope || "");
    if (seen.has(dedupeKey)) return;
    seen.add(dedupeKey);
    windows.push(win);
  };

  // Modern limits[] is authoritative; legacy per-model fields remain as fallback only.
  const limitsScopes = [];
  if (Array.isArray(json.limits)) {
    for (const entry of json.limits) {
      if (!entry || typeof entry !== "object") continue;
      if (entry.kind === "session") {
        add(parseAnthropicWindow(entry, "fiveHour"));
      } else if (entry.kind === "weekly_all") {
        add(parseAnthropicWindow(entry, "weekly"));
      } else if (entry.kind === "weekly_scoped") {
        const scope = modelScopeName(entry);
        if (scope) {
          limitsScopes.push(scope);
          add(parseAnthropicWindow(entry, "weekly", scope));
        }
      }
    }
  }
  const hasScopedFamily = (family) =>
    limitsScopes.some((scope) => scope.toLowerCase().includes(family));

  add(parseAnthropicWindow(json.five_hour, "fiveHour"));
  add(parseAnthropicWindow(json.seven_day, "weekly"));
  if (!hasScopedFamily("sonnet")) {
    add(parseAnthropicWindow(json.seven_day_sonnet, "weekly", "Sonnet"));
  }
  if (!hasScopedFamily("opus")) {
    add(parseAnthropicWindow(json.seven_day_opus, "weekly", "Opus"));
  }
  add(parseAnthropicExtraUsage(json.extra_usage));

  if (windows.length === 0) {
    return errorProvider("anthropic", "anthropic-no-data", fetchedAtIso);
  }
  return okProvider("anthropic", { windows, resets: null, fetchedAt: fetchedAtIso });
}

function mapAnthropicHttpError(response, fetchedAtIso, rateLimitState, nowMs) {
  if (response.errorKind === "http") {
    if (response.status === 401 || response.status === 403) {
      return errorProvider("anthropic", "anthropic-unauthorized", fetchedAtIso);
    }
    if (response.status === 429) {
      noteRateLimit(rateLimitState, nowMs, response.retryAfterMs);
      return errorProvider("anthropic", "anthropic-rate-limited", fetchedAtIso);
    }
    return errorProvider(
      "anthropic",
      response.retryable ? "anthropic-http-error" : "anthropic-request-rejected",
      fetchedAtIso
    );
  }
  if (response.errorKind === "timeout") return errorProvider("anthropic", "anthropic-timeout", fetchedAtIso);
  if (response.errorKind === "network") return errorProvider("anthropic", "anthropic-network", fetchedAtIso);
  if (response.errorKind === "invalid-json" || response.errorKind === "too-large") {
    return errorProvider("anthropic", "anthropic-invalid-response", fetchedAtIso);
  }
  return errorProvider("anthropic", "unknown", fetchedAtIso);
}

export async function fetchAnthropicProvider({
  integration,
  fetchImpl,
  nowMs,
  timeoutMs,
  maxBytes,
  usageOptIn = false,
  rateLimitState = null,
}) {
  const fetchedAtIso = new Date(nowMs).toISOString();
  const found = await resolveActiveConnection(integration, ANTHROPIC_INTEGRATION_IDS);
  if (!found.found) return unavailableProvider("anthropic", "not-connected", fetchedAtIso);
  if (isNonOAuthActive(found.active)) {
    return unavailableProvider("anthropic", "anthropic-api-key-unsupported", fetchedAtIso);
  }
  if (!usageOptIn) {
    // Offline detection only: no resolve() and no network.
    return unavailableProvider("anthropic", "anthropic-usage-opt-in-off", fetchedAtIso);
  }
  if (isRateLimited(rateLimitState, nowMs)) {
    return errorProvider("anthropic", "anthropic-rate-limited", fetchedAtIso);
  }

  const resolved = await resolveCredentialValue(integration, found.active);
  if (!resolved.ok) return errorProvider("anthropic", "anthropic-unauthorized", fetchedAtIso);
  if (resolved.credential.type === "key" || resolved.credential.type === "api") {
    return unavailableProvider("anthropic", "anthropic-api-key-unsupported", fetchedAtIso);
  }
  const token = extractOAuthAccessToken(resolved.credential);
  if (!token) {
    return unavailableProvider("anthropic", "anthropic-usage-unavailable", fetchedAtIso);
  }

  const response = await fetchJson(fetchImpl, ANTHROPIC_USAGE_URL, {
    headers: {
      Authorization: "Bearer " + token,
      "anthropic-beta": "oauth-2025-04-20",
      "User-Agent": "claude-code/2.1.0",
    },
    timeoutMs,
    maxBytes,
  });
  if (response.ok) return parseAnthropicUsage(response.json, fetchedAtIso);
  return mapAnthropicHttpError(response, fetchedAtIso, rateLimitState, nowMs);
}
