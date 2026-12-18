// Gemini / Google provider. Offline detection uses only connection.active(); remote quota is an
// explicit opt-in. The Code Assist flow (loadCodeAssist + retrieveUserQuota) returns per-model
// buckets; we group them by quality tier (Pro/Flash/Flash Lite) and expose one Daily row per tier.
// Google AI Ultra (google-ai-plan) is a separate monthly pooled pilot with no public usage
// endpoint, so it returns an honest unavailable reason without resolve() or network.
import { fetchJson } from "../http.js";
import {
  resolveActiveConnection,
  resolveCredentialValue,
  extractOAuthAccessToken,
  isNonOAuthActive,
  GEMINI_INTEGRATION_IDS,
} from "../credentials.js";
import {
  makeWindow,
  okProvider,
  errorProvider,
  unavailableProvider,
  normalizeIsoTime,
} from "../dto.js";
import { PLUGIN_VERSION } from "../constants.js";
import { isRateLimited, noteRateLimit } from "./rate-limit.js";

export const GEMINI_CODE_ASSIST_BASE = "https://cloudcode-pa.googleapis.com/v1internal";

function mapGeminiHttpError(response, fetchedAtIso, rateLimitState, nowMs, unsupportedClient = false) {
  if (response.errorKind === "http") {
    if (response.status === 429) {
      noteRateLimit(rateLimitState, nowMs, response.retryAfterMs);
      return errorProvider("gemini", "gemini-rate-limited", fetchedAtIso);
    }
    if (response.status === 401) {
      return errorProvider("gemini", "gemini-unauthorized", fetchedAtIso);
    }
    if (response.status === 403) {
      if (
        response.errorType === "UNSUPPORTED_CLIENT" ||
        response.errorType === "SUBSCRIPTION_REQUIRED" ||
        unsupportedClient
      ) {
        return errorProvider("gemini", "gemini-not-eligible", fetchedAtIso);
      }
      return errorProvider("gemini", "gemini-unauthorized", fetchedAtIso);
    }
    if (response.status === 404) {
      return errorProvider("gemini", "gemini-not-eligible", fetchedAtIso);
    }
    return errorProvider(
      "gemini",
      response.retryable ? "gemini-http-error" : "gemini-request-rejected",
      fetchedAtIso
    );
  }
  if (response.errorKind === "timeout") return errorProvider("gemini", "gemini-timeout", fetchedAtIso);
  if (response.errorKind === "network") return errorProvider("gemini", "gemini-network", fetchedAtIso);
  if (response.errorKind === "invalid-json" || response.errorKind === "too-large") {
    return errorProvider("gemini", "gemini-invalid-response", fetchedAtIso);
  }
  return errorProvider("gemini", "unknown", fetchedAtIso);
}

function tierForModel(modelId) {
  const normalized = String(modelId).toLowerCase().replace(/_/g, "-");
  const tokens = normalized.split(/[^a-z0-9]+/).filter(Boolean);
  if (normalized.includes("flash-lite") || (tokens.includes("flash") && tokens.includes("lite"))) {
    return "Flash Lite";
  }
  if (tokens.includes("pro")) return "Pro";
  if (tokens.includes("flash")) return "Flash";
  return null;
}

function safeModelScope(modelId) {
  const cleaned = String(modelId)
    .trim()
    .replace(/[^A-Za-z0-9 ._+()-]+/g, "-")
    .replace(/^-+|-+$/g, "")
    .slice(0, 40);
  return /^[A-Za-z0-9][A-Za-z0-9 ._+()-]*$/.test(cleaned) ? cleaned : null;
}

/** Pure parser for retrieveUserQuota buckets: one Daily row per quality tier (worst bucket). */
export function parseGeminiUsage(json, fetchedAtIso) {
  if (!json || typeof json !== "object" || Array.isArray(json)) {
    return errorProvider("gemini", "gemini-invalid-response", fetchedAtIso);
  }
  const buckets = Array.isArray(json.buckets) ? json.buckets : [];
  const byTier = new Map();
  for (const bucket of buckets) {
    if (!bucket || typeof bucket !== "object") continue;
    const modelId = typeof bucket.modelId === "string" ? bucket.modelId.trim() : "";
    if (!modelId) continue;
    const rawFraction = bucket.remainingFraction !== undefined
      ? bucket.remainingFraction
      : bucket.remaining_fraction;
    if (typeof rawFraction !== "number" || !Number.isFinite(rawFraction)) continue;
    if (rawFraction < 0 || rawFraction > 1) continue;
    const remaining = rawFraction * 100;
    const scope = tierForModel(modelId) || safeModelScope(modelId);
    if (!scope) continue;
    const resetsAt = normalizeIsoTime(bucket.resetTime !== undefined ? bucket.resetTime : bucket.reset_time);
    const existing = byTier.get(scope);
    if (!existing || remaining < existing.remainingPercent) {
      byTier.set(scope, {
        scope,
        remainingPercent: remaining,
        resetsAt,
      });
    }
  }
  const windows = [];
  for (const row of byTier.values()) {
    const win = makeWindow({
      key: "daily",
      scope: row.scope,
      remainingPercent: row.remainingPercent,
      resetsAt: row.resetsAt,
      limited: row.remainingPercent <= 0,
    });
    if (win) windows.push(win);
  }
  if (windows.length === 0) return errorProvider("gemini", "gemini-no-data", fetchedAtIso);
  return okProvider("gemini", { windows, resets: null, fetchedAt: fetchedAtIso });
}

function codeAssistPost(fetchImpl, method, token, payload, { timeoutMs, maxBytes }) {
  return fetchJson(fetchImpl, `${GEMINI_CODE_ASSIST_BASE}:${method}`, {
    method: "POST",
    body: JSON.stringify(payload),
    headers: {
      Authorization: "Bearer " + token,
      "Content-Type": "application/json",
      "User-Agent": "opencode-subs-usage/" + PLUGIN_VERSION,
    },
    timeoutMs,
    maxBytes,
  });
}

export async function fetchGeminiProvider({
  integration,
  fetchImpl,
  nowMs,
  timeoutMs,
  maxBytes,
  usageOptIn = false,
  rateLimitState = null,
}) {
  const fetchedAtIso = new Date(nowMs).toISOString();
  const found = await resolveActiveConnection(integration, GEMINI_INTEGRATION_IDS);
  if (!found.found) return unavailableProvider("gemini", "not-connected", fetchedAtIso);
  if (found.integrationId === "google-ai-plan") {
    // Google AI Ultra's third-party pilot has a shared monthly allowance and no public usage API.
    // Checked before opt-in/credential classification: there is no resolve() or network either way.
    return unavailableProvider("gemini", "gemini-ai-plan-usage-unavailable", fetchedAtIso);
  }
  if (isNonOAuthActive(found.active)) {
    return unavailableProvider("gemini", "gemini-api-key-unsupported", fetchedAtIso);
  }
  if (!usageOptIn) {
    return unavailableProvider("gemini", "gemini-usage-opt-in-off", fetchedAtIso);
  }
  if (isRateLimited(rateLimitState, nowMs)) {
    return errorProvider("gemini", "gemini-rate-limited", fetchedAtIso);
  }

  const resolved = await resolveCredentialValue(integration, found.active);
  if (!resolved.ok) return errorProvider("gemini", "gemini-unauthorized", fetchedAtIso);
  if (resolved.credential.type === "key" || resolved.credential.type === "api") {
    return unavailableProvider("gemini", "gemini-api-key-unsupported", fetchedAtIso);
  }
  const token = extractOAuthAccessToken(resolved.credential);
  if (!token) {
    return unavailableProvider("gemini", "gemini-usage-unavailable", fetchedAtIso);
  }

  const assist = await codeAssistPost(
    fetchImpl,
    "loadCodeAssist",
    token,
    { metadata: { ideType: "GEMINI_CLI", pluginType: "GEMINI" } },
    { timeoutMs, maxBytes }
  );
  if (!assist.ok) return mapGeminiHttpError(assist, fetchedAtIso, rateLimitState, nowMs);
  if (!assist.json || typeof assist.json !== "object" || Array.isArray(assist.json)) {
    return errorProvider("gemini", "gemini-invalid-response", fetchedAtIso);
  }
  const rawProject = assist.json.cloudaicompanionProject;
  const project = typeof rawProject === "string" && rawProject.trim().length > 0
    ? rawProject.trim()
    : rawProject && typeof rawProject === "object" &&
        typeof rawProject.id === "string" && rawProject.id.trim().length > 0
      ? rawProject.id.trim()
      : null;
  const hasPaidTier = Boolean(
    assist.json.paidTier &&
    typeof assist.json.paidTier === "object" &&
    typeof assist.json.paidTier.name === "string" &&
    assist.json.paidTier.name.trim().length > 0
  );
  const unsupportedClient = !hasPaidTier && Array.isArray(assist.json.ineligibleTiers) &&
    assist.json.ineligibleTiers.some((tier) =>
      tier && typeof tier === "object" && tier.reasonCode === "UNSUPPORTED_CLIENT"
    );
  const quota = await codeAssistPost(
    fetchImpl,
    "retrieveUserQuota",
    token,
    project ? { project } : {},
    { timeoutMs, maxBytes }
  );
  if (!quota.ok) {
    return mapGeminiHttpError(quota, fetchedAtIso, rateLimitState, nowMs, unsupportedClient);
  }
  return parseGeminiUsage(quota.json, fetchedAtIso);
}
