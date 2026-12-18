// GitHub Copilot provider. Offline detection uses only connection.active(); the Copilot usage
// endpoint is an internal, undocumented GitHub API and is an explicit opt-in. When GitHub does not
// expose usable snapshot numbers, the provider returns an honest empty/unavailable state.
import { fetchJson } from "../http.js";
import {
  resolveActiveConnection,
  resolveCredentialValue,
  extractOAuthAccessToken,
  isNonOAuthActive,
  COPILOT_INTEGRATION_IDS,
} from "../credentials.js";
import {
  makeWindow,
  okProvider,
  errorProvider,
  unavailableProvider,
  normalizeIsoTime,
} from "../dto.js";
import { isRateLimited, noteRateLimit } from "./rate-limit.js";

export const COPILOT_USAGE_URL = "https://api.github.com/copilot_internal/user";

function copilotResetAt(row, root) {
  const rowReset = row && typeof row === "object"
    ? [row.reset_date, row.reset_at, row.resets_at, row.resetAt, row.resetDate]
    : [];
  for (const value of rowReset) {
    const iso = normalizeIsoTime(value);
    if (iso) return iso;
  }
  for (const value of [
    root.quota_reset_date_utc,
    root.quota_reset_date,
    root.quotaResetDateUtc,
    root.quotaResetDate,
  ]) {
    const iso = normalizeIsoTime(value);
    if (iso) return iso;
  }
  return null;
}

function isTokenBilling(value) {
  return value && typeof value === "object" &&
    (value.token_based_billing === true || value.tokenBasedBilling === true);
}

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

function copilotCreditsUsed(row) {
  if (!row || typeof row !== "object") return null;
  const raw = row.credits_used !== undefined ? row.credits_used : row.creditsUsed;
  const credits = finiteNumber(raw);
  return credits !== null && credits >= 0 ? credits : null;
}

function copilotWindow(row, root, scope) {
  if (!row || typeof row !== "object") return null;
  if (row.unlimited === true) {
    return copilotCreditsUsed(row) !== null ? { unlimitedCredits: true } : null;
  }
  const entitlement = finiteNumber(row.entitlement);
  if (entitlement !== null && entitlement <= 0) return null;
  if (row.has_quota === false || row.hasQuota === false) return null;
  const reported = row.percent_remaining !== undefined ? row.percent_remaining : row.percentRemaining;
  let remainingPercent = finiteNumber(reported);
  if (remainingPercent === null) {
    const remainingRaw = row.quota_remaining !== undefined
      ? row.quota_remaining
      : row.remaining !== undefined
        ? row.remaining
        : row.quotaRemaining;
    const remaining = finiteNumber(remainingRaw);
    if (entitlement !== null && entitlement > 0 && remaining !== null) {
      remainingPercent = (remaining / entitlement) * 100;
    }
  }
  if (remainingPercent === null) return null;
  if (remainingPercent < 0) remainingPercent = 0;
  const limited = Boolean(
    row.limit_reached === true ||
    row.limitReached === true ||
    row.limited === true ||
    remainingPercent <= 0
  );
  const win = makeWindow({
    key: "monthly",
    scope,
    remainingPercent,
    resetsAt: copilotResetAt(row, root),
    limited,
  });
  return win ? { window: win } : null;
}

function evaluatePremium(snapshots, root) {
  const keys = ["premium_models", "premiumModels", "premium_interactions", "premiumInteractions"];
  let row = null;
  let found = false;
  for (const key of keys) {
    if (Object.prototype.hasOwnProperty.call(snapshots, key)) {
      row = snapshots[key];
      found = true;
      break;
    }
  }
  if (!found) return { window: null, unlimitedCredits: false };
  const result = copilotWindow(row, root, null);
  if (!result) return { window: null, unlimitedCredits: false };
  if (result.unlimitedCredits) return { window: null, unlimitedCredits: true };
  return { window: result.window || null, unlimitedCredits: false };
}

/** Pure parser for Copilot's internal usage payload. Monthly AI credits/premium requests. */
export function parseCopilotUsage(json, fetchedAtIso) {
  if (!json || typeof json !== "object" || Array.isArray(json)) {
    return errorProvider("github-copilot", "copilot-invalid-response", fetchedAtIso);
  }
  const snapshots = json.quota_snapshots !== undefined ? json.quota_snapshots : json.quotaSnapshots;
  const rootTokenBased = isTokenBilling(json);
  if (!snapshots || typeof snapshots !== "object" || Array.isArray(snapshots)) {
    if (rootTokenBased) return unavailableProvider("github-copilot", "copilot-plan-only", fetchedAtIso);
    return errorProvider("github-copilot", "copilot-no-data", fetchedAtIso);
  }
  const premium = evaluatePremium(snapshots, json);
  if (premium.window) {
    return okProvider("github-copilot", { windows: [premium.window], resets: null, fetchedAt: fetchedAtIso });
  }
  if (premium.unlimitedCredits) {
    return unavailableProvider("github-copilot", "copilot-unlimited-credits", fetchedAtIso);
  }

  // Free/limited plans expose their own chat quota; keep the scope explicit.
  const chat = copilotWindow(snapshots.chat, json, "chat");
  if (chat && chat.window) {
    return okProvider("github-copilot", { windows: [chat.window], resets: null, fetchedAt: fetchedAtIso });
  }
  if (chat && chat.unlimitedCredits) {
    return unavailableProvider("github-copilot", "copilot-unlimited-credits", fetchedAtIso);
  }
  const tokenBased = rootTokenBased ||
    Object.values(snapshots).some((row) => isTokenBilling(row));
  if (tokenBased) return unavailableProvider("github-copilot", "copilot-plan-only", fetchedAtIso);
  return errorProvider("github-copilot", "copilot-no-data", fetchedAtIso);
}

function mapCopilotHttpError(response, fetchedAtIso, rateLimitState, nowMs) {
  if (response.errorKind === "http") {
    if (response.status === 401 || response.status === 403) {
      return errorProvider("github-copilot", "copilot-unauthorized", fetchedAtIso);
    }
    if (response.status === 429) {
      noteRateLimit(rateLimitState, nowMs, response.retryAfterMs);
      return errorProvider("github-copilot", "copilot-rate-limited", fetchedAtIso);
    }
    return errorProvider(
      "github-copilot",
      response.retryable ? "copilot-http-error" : "copilot-request-rejected",
      fetchedAtIso
    );
  }
  if (response.errorKind === "timeout") return errorProvider("github-copilot", "copilot-timeout", fetchedAtIso);
  if (response.errorKind === "network") return errorProvider("github-copilot", "copilot-network", fetchedAtIso);
  if (response.errorKind === "invalid-json" || response.errorKind === "too-large") {
    return errorProvider("github-copilot", "copilot-invalid-response", fetchedAtIso);
  }
  return errorProvider("github-copilot", "unknown", fetchedAtIso);
}

export async function fetchCopilotProvider({
  integration,
  fetchImpl,
  nowMs,
  timeoutMs,
  maxBytes,
  usageOptIn = false,
  rateLimitState = null,
}) {
  const fetchedAtIso = new Date(nowMs).toISOString();
  const found = await resolveActiveConnection(integration, COPILOT_INTEGRATION_IDS);
  if (!found.found) return unavailableProvider("github-copilot", "not-connected", fetchedAtIso);
  if (isNonOAuthActive(found.active)) {
    return unavailableProvider("github-copilot", "copilot-api-key-unsupported", fetchedAtIso);
  }
  if (!usageOptIn) {
    return unavailableProvider("github-copilot", "copilot-usage-opt-in-off", fetchedAtIso);
  }
  if (isRateLimited(rateLimitState, nowMs)) {
    return errorProvider("github-copilot", "copilot-rate-limited", fetchedAtIso);
  }

  const resolved = await resolveCredentialValue(integration, found.active);
  if (!resolved.ok) return errorProvider("github-copilot", "copilot-unauthorized", fetchedAtIso);
  if (resolved.credential.type === "key" || resolved.credential.type === "api") {
    return unavailableProvider("github-copilot", "copilot-api-key-unsupported", fetchedAtIso);
  }
  const token = extractOAuthAccessToken(resolved.credential);
  if (!token) {
    return unavailableProvider("github-copilot", "copilot-usage-unavailable", fetchedAtIso);
  }

  const response = await fetchJson(fetchImpl, COPILOT_USAGE_URL, {
    headers: {
      Authorization: "token " + token,
      "Editor-Version": "vscode/1.96.2",
      "Editor-Plugin-Version": "copilot-chat/0.26.7",
      "User-Agent": "GitHubCopilotChat/0.26.7",
      "X-Github-Api-Version": "2025-04-01",
    },
    timeoutMs,
    maxBytes,
  });
  if (response.ok) return parseCopilotUsage(response.json, fetchedAtIso);
  return mapCopilotHttpError(response, fetchedAtIso, rateLimitState, nowMs);
}
