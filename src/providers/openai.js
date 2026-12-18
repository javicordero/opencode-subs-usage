// OpenAI / ChatGPT provider. The current "Sign in with ChatGPT" credential (chatgpt-token-sharing)
// cannot call wham/usage (HTTP 401 no_matching_rule), and OpenAI API keys do not expose ChatGPT
// quota either, so both are reported as unavailable without any network request. A legacy
// ChatGPT/Codex OAuth credential (with an account id) can query wham/usage. An optional read-only
// Codex CLI auth.json fallback exists but is OPT-IN (OPENCODE_SUBS_USAGE_CODEX_CLI=1; legacy alias
// OPENCODE_SUBS_QUOTA_CODEX_CLI is read when the new var is undefined) and off by
// default; those paths are covered by tests with synthetic payloads.
import { fetchJson } from "../http.js";
import {
  resolveActiveConnection,
  resolveCredentialValue,
  classifyOpenAICredential,
  OPENAI_INTEGRATION_IDS,
} from "../credentials.js";
import {
  makeWindow,
  okProvider,
  errorProvider,
  unavailableProvider,
  normalizeIsoTime,
} from "../dto.js";
import { PLUGIN_VERSION, CREDENTIAL_CLASSIFICATION_CACHE_TTL_MS } from "../constants.js";

export const OPENAI_USAGE_URL = "https://chatgpt.com/backend-api/wham/usage";

function classifyWindowKey(seconds) {
  const n = Number(seconds);
  if (!Number.isFinite(n)) return null;
  if (n === 18000) return "fiveHour";
  if (n === 604800) return "weekly";
  if (n === 2592000 || n === 2628000) return "monthly";
  return null;
}

function windowRemaining(raw) {
  if (!raw || typeof raw !== "object") return null;
  if (typeof raw.remaining_percent === "number" && Number.isFinite(raw.remaining_percent)) {
    return raw.remaining_percent;
  }
  if (typeof raw.used_percent === "number" && Number.isFinite(raw.used_percent)) {
    return 100 - raw.used_percent;
  }
  const limit = typeof raw.limit === "number" || typeof raw.limit === "string" ? Number(raw.limit) : NaN;
  if (Number.isFinite(limit) && limit > 0) {
    if (typeof raw.remaining === "number" && Number.isFinite(raw.remaining)) {
      return (raw.remaining / limit) * 100;
    }
    if (typeof raw.used === "number" && Number.isFinite(raw.used)) {
      return 100 - (raw.used / limit) * 100;
    }
  }
  if (typeof raw.utilization === "number" && Number.isFinite(raw.utilization)) {
    return 100 - raw.utilization;
  }
  if (typeof raw.percent === "number" && Number.isFinite(raw.percent)) {
    return 100 - raw.percent;
  }
  return null;
}

function windowReset(raw, nowMs) {
  if (!raw || typeof raw !== "object") return null;
  const direct = [raw.reset_at, raw.resets_at, raw.resetsAt, raw.resetAt];
  for (const value of direct) {
    const iso = normalizeIsoTime(value);
    if (iso) return iso;
  }
  const after = raw.reset_after_seconds;
  if (typeof after === "number" && Number.isFinite(after) && after >= 0) {
    return normalizeIsoTime(nowMs + after * 1000);
  }
  return null;
}

function parseRateWindow(raw, nowMs) {
  if (!raw || typeof raw !== "object") return null;
  const remaining = windowRemaining(raw);
  if (remaining === null) return null;
  const key = classifyWindowKey(raw.limit_window_seconds);
  if (!key) return null;
  const limited = Boolean(
    raw.limit_reached === true ||
    raw.limitReached === true ||
    remaining <= 0
  );
  return makeWindow({
    key,
    remainingPercent: Math.min(100, Math.max(0, remaining)),
    resetsAt: windowReset(raw, nowMs),
    limited,
  });
}

function isUnlimitedLimit(raw) {
  if (!raw || typeof raw !== "object") return false;
  return typeof raw.limit === "string" && raw.limit.trim().toLowerCase() === "unlimited";
}

function parseCreditWindow(spend, nowMs) {
  if (!spend || typeof spend !== "object") return null;
  const candidate = spend.individual_limit && typeof spend.individual_limit === "object"
    ? spend.individual_limit
    : spend;
  if (isUnlimitedLimit(candidate) || isUnlimitedLimit(spend)) return null;
  const remaining = windowRemaining(candidate);
  if (remaining === null) return null;
  const limited = Boolean(
    spend.reached === true ||
    candidate.reached === true ||
    remaining <= 0
  );
  return makeWindow({
    key: "monthly",
    scope: "credit_limit",
    remainingPercent: Math.min(100, Math.max(0, remaining)),
    resetsAt: windowReset(candidate, nowMs) || windowReset(spend, nowMs),
    limited,
  });
}

function digitsOnlyOrNull(value) {
  if (value === null || value === undefined) return null;
  if (typeof value === "string" && !/^\d+$/.test(value.trim())) return null;
  const n = Number(value);
  if (!Number.isFinite(n)) return null;
  return Math.min(1000, Math.max(0, Math.floor(n)));
}

function parseResetCredits(raw, nowMs) {
  if (!raw || typeof raw !== "object") return null;
  const available = digitsOnlyOrNull(
    raw.available_count !== undefined
      ? raw.available_count
      : raw.availableCount !== undefined
        ? raw.availableCount
        : raw.count
  );
  const entries = Array.isArray(raw.credits)
    ? raw.credits
    : Array.isArray(raw.resets)
      ? raw.resets
      : Array.isArray(raw.items)
        ? raw.items
        : [];
  const expiresAt = [];
  for (const entry of entries) {
    if (!entry || typeof entry !== "object") continue;
    if (typeof entry.status === "string" && entry.status !== "available") continue;
    const expiry = normalizeIsoTime(
      entry.expires_at !== undefined
        ? entry.expires_at
        : entry.expiresAt !== undefined
          ? entry.expiresAt
          : entry.expiry !== undefined
            ? entry.expiry
            : entry.reset_at !== undefined
              ? entry.reset_at
              : entry.expires_in_seconds !== undefined
                ? nowMs + Number(entry.expires_in_seconds) * 1000
                : null
    );
    if (expiry && !expiresAt.includes(expiry)) expiresAt.push(expiry);
  }
  const count = available !== null ? available : expiresAt.length;
  if (count <= 0) return null;
  expiresAt.sort();
  return { availableCount: count, expiresAt: expiresAt.slice(0, 10) };
}

/** Pure parser for the ChatGPT wham/usage payload (synthetic fixtures exercise it in tests). */
export function parseWhamUsage(json, fetchedAtIso, nowMs = Date.parse(fetchedAtIso) || Date.now()) {
  if (!json || typeof json !== "object" || Array.isArray(json)) {
    return errorProvider("openai", "openai-invalid-response", fetchedAtIso);
  }
  const rateLimit = json.rate_limit && typeof json.rate_limit === "object" ? json.rate_limit : null;
  const spend = json.spend_control && typeof json.spend_control === "object"
    ? json.spend_control
    : null;
  const resetsSource = json.rate_limit_reset_credits && typeof json.rate_limit_reset_credits === "object"
    ? json.rate_limit_reset_credits
    : null;
  if (!rateLimit && !spend && !resetsSource) {
    return errorProvider("openai", "openai-invalid-response", fetchedAtIso);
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

  if (rateLimit) {
    add(parseRateWindow(rateLimit.primary_window, nowMs));
    add(parseRateWindow(rateLimit.secondary_window, nowMs));
  }

  // Credit-metered plans expose a separate monthly spending/credit limit via spend_control.
  if (spend) add(parseCreditWindow(spend, nowMs));

  const resets = parseResetCredits(json.rate_limit_reset_credits, nowMs);
  windows.sort((a, b) => {
    const order = { fiveHour: 0, weekly: 1, monthly: 2 };
    return (order[a.key] ?? 9) - (order[b.key] ?? 9);
  });
  if (windows.length === 0 && !resets) {
    return errorProvider("openai", "openai-no-data", fetchedAtIso);
  }
  return okProvider("openai", { windows, resets, fetchedAt: fetchedAtIso });
}

function whamError(status, response) {
  if (response.errorKind === "http") {
    if (status === 401 || status === 403) return "openai-unauthorized";
    if (status === 429) return "openai-rate-limited";
    return response.retryable ? "openai-http-error" : "openai-request-rejected";
  }
  if (response.errorKind === "timeout") return "openai-timeout";
  if (response.errorKind === "network") return "openai-network";
  if (response.errorKind === "invalid-json" || response.errorKind === "too-large") {
    return "openai-invalid-response";
  }
  return "openai-http-error";
}

async function queryWham({ accessToken, accountId, fetchImpl, nowMs, timeoutMs, maxBytes }) {
  const fetchedAtIso = new Date(nowMs).toISOString();
  const response = await fetchJson(fetchImpl, OPENAI_USAGE_URL, {
    headers: {
      Authorization: "Bearer " + accessToken,
      "ChatGPT-Account-Id": accountId,
      Accept: "application/json",
      "User-Agent": "opencode-subs-usage/" + PLUGIN_VERSION,
    },
    timeoutMs,
    maxBytes,
  });
  if (!response.ok) return errorProvider("openai", whamError(response.status, response), fetchedAtIso);
  return parseWhamUsage(response.json, fetchedAtIso, nowMs);
}

function activeCacheKey(active) {
  if (!active || typeof active !== "object") return "active";
  return ["type", "id", "name", "method", "label", "status"]
    .map((key) => (active[key] === undefined || active[key] === null ? "" : String(active[key])))
    .join("|");
}

function cacheGet(cache, key, nowMs) {
  if (!cache || typeof cache.get !== "function") return null;
  const entry = cache.get(key);
  if (!entry) return null;
  if (!Number.isFinite(entry.at) || nowMs - entry.at > CREDENTIAL_CLASSIFICATION_CACHE_TTL_MS) {
    try {
      cache.delete(key);
    } catch {
      // ignore
    }
    return null;
  }
  return typeof entry.kind === "string" ? entry.kind : null;
}

function cacheSet(cache, key, kind, nowMs) {
  if (!cache || typeof cache.set !== "function") return;
  try {
    cache.set(key, { kind, at: nowMs });
  } catch {
    // ignore
  }
}

export async function fetchOpenAiProvider({
  integration,
  fetchImpl,
  nowMs,
  timeoutMs,
  maxBytes,
  readCodexAuth,
  codexCliOptIn = false,
  classificationCache = null,
}) {
  const fetchedAtIso = new Date(nowMs).toISOString();
  const found = await resolveActiveConnection(integration, OPENAI_INTEGRATION_IDS);
  let classified = { kind: "none" };

  if (found.found) {
    const active = found.active;
    const method = active && typeof active === "object" && typeof active.method === "string"
      ? active.method
      : null;
    if (method === "key" || method === "env") {
      // active() exposes method "key"/"env": no OAuth resolve is needed for an API key or env
      // credential, which never queries ChatGPT quota.
      classified = { kind: "api-key" };
    } else if (method === "external") {
      classified = { kind: "unsupported" };
    } else {
      // active() does not expose methodID for OAuth connections, so a first resolve() is needed to
      // tell token-sharing from legacy OAuth. No-network classifications are cached briefly by
      // the active connection identity so later TTL refreshes do not resolve OAuth again.
      const cacheKey = activeCacheKey(active);
      const cachedKind = cacheGet(classificationCache, cacheKey, nowMs);
      if (cachedKind) {
        classified = { kind: cachedKind };
      } else {
        const resolved = await resolveCredentialValue(integration, active);
        if (!resolved.ok) {
          classified = { kind: "resolve-error" };
        } else {
          classified = classifyOpenAICredential(resolved.credential);
          if (
            classified.kind === "token-sharing" ||
            classified.kind === "api-key" ||
            classified.kind === "missing-account" ||
            classified.kind === "unsupported"
          ) {
            cacheSet(classificationCache, cacheKey, classified.kind, nowMs);
          }
        }
      }
    }
  }

  if (classified.kind === "legacy-oauth") {
    return queryWham({
      accessToken: classified.accessToken,
      accountId: classified.accountId,
      fetchImpl,
      nowMs,
      timeoutMs,
      maxBytes,
    });
  }

  // Optional, opt-in read-only Codex CLI fallback. Disabled by default; when enabled it may read
  // an auth.json from another Codex CLI account (documented in docs/SECURITY.md).
  const fallbackKinds = new Set(["none", "token-sharing", "missing-account", "api-key", "unsupported"]);
  if (codexCliOptIn === true && typeof readCodexAuth === "function" && fallbackKinds.has(classified.kind)) {
    let codex = null;
    try {
      codex = await readCodexAuth();
    } catch {
      codex = null;
    }
    if (codex && typeof codex.accessToken === "string" && typeof codex.accountId === "string") {
      const expired = codex.expired === true
        || (typeof codex.expiresAt === "number" && Number.isFinite(codex.expiresAt) && codex.expiresAt <= nowMs);
      if (expired) {
        return errorProvider("openai", "codex-cli-token-expired", fetchedAtIso);
      }
      return queryWham({
        accessToken: codex.accessToken,
        accountId: codex.accountId,
        fetchImpl,
        nowMs,
        timeoutMs,
        maxBytes,
      });
    }
  }

  if (classified.kind === "resolve-error") {
    return errorProvider("openai", "openai-unauthorized", fetchedAtIso);
  }
  switch (classified.kind) {
    case "token-sharing":
      return unavailableProvider("openai", "token-sharing-unsupported", fetchedAtIso);
    case "api-key":
      return unavailableProvider("openai", "api-key-unsupported", fetchedAtIso);
    case "missing-account":
      return unavailableProvider("openai", "missing-account-id", fetchedAtIso);
    case "none":
      return unavailableProvider("openai", "not-connected", fetchedAtIso);
    default:
      return unavailableProvider("openai", "not-connected", fetchedAtIso);
  }
}
