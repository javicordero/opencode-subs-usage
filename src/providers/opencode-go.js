// OpenCode Go provider: reads the active OpenCode credential inside the server plugin and calls
// the same usage endpoint the server uses, keeping the token in this process.
import { fetchJson } from "../http.js";
import {
  resolveActiveConnection,
  resolveCredentialValue,
  extractGoToken,
  GO_INTEGRATION_IDS,
} from "../credentials.js";
import { makeWindow, okProvider, errorProvider, unavailableProvider } from "../dto.js";
import { PLUGIN_VERSION } from "../constants.js";

export const GO_USAGE_URL = "https://opencode.ai/zen/go/v1/usage";

const WINDOW_MAP = [
  ["rolling", "fiveHour"],
  ["weekly", "weekly"],
  ["monthly", "monthly"],
];

/** Pure parser for the Go usage payload; returns a provider DTO (unsanitised fields are fixed). */
export function parseGoUsage(json, fetchedAtIso) {
  const usage = json && typeof json === "object" && json.usage && typeof json.usage === "object"
    ? json.usage
    : json && typeof json === "object"
      ? json
      : null;
  if (!usage) return errorProvider("opencode-go", "go-invalid-response", fetchedAtIso);
  const windows = [];
  for (const [sourceKey, key] of WINDOW_MAP) {
    const raw = usage[sourceKey];
    if (!raw || typeof raw !== "object") continue;
    const status = typeof raw.status === "string" ? raw.status : "";
    const limited = status === "rate-limited";
    let used = null;
    if (limited) {
      used = 100;
    } else if (typeof raw.percent === "number" && Number.isFinite(raw.percent)) {
      used = raw.percent;
    }
    if (used === null) continue;
    const remaining = Math.min(100, Math.max(0, 100 - used));
    const win = makeWindow({
      key,
      remainingPercent: remaining,
      resetsAt: raw.resetsAt,
      limited: limited || used >= 100,
    });
    if (win) windows.push(win);
  }
  if (windows.length === 0) return errorProvider("opencode-go", "go-no-data", fetchedAtIso);
  return okProvider("opencode-go", { windows, resets: null, fetchedAt: fetchedAtIso });
}

export async function fetchGoProvider({ integration, fetchImpl, nowMs, timeoutMs, maxBytes }) {
  const fetchedAtIso = new Date(nowMs).toISOString();
  const found = await resolveActiveConnection(integration, GO_INTEGRATION_IDS);
  if (!found.found) return unavailableProvider("opencode-go", "not-connected", fetchedAtIso);
  // Go always needs the token to query usage. resolve() may refresh an expired OAuth token; the
  // service TTL (60 s) and single-flight keep this to one resolution per refresh cycle.
  const resolved = await resolveCredentialValue(integration, found.active);
  if (!resolved.ok) return errorProvider("opencode-go", "go-unauthorized", fetchedAtIso);
  const auth = extractGoToken(resolved.credential);
  if (!auth) return errorProvider("opencode-go", "go-unauthorized", fetchedAtIso);

  const headers = {
    Authorization: "Bearer " + auth.token,
    Accept: "application/json",
    "User-Agent": "opencode-subs-usage/" + PLUGIN_VERSION,
  };
  // The console login scopes the token to an organisation. A legacy API key has no orgID.
  if (auth.orgId) headers["x-opencode-org-id"] = auth.orgId;

  const response = await fetchJson(fetchImpl, GO_USAGE_URL, {
    headers,
    timeoutMs,
    maxBytes,
  });
  if (response.ok) {
    return parseGoUsage(response.json, fetchedAtIso);
  }
  if (response.errorKind === "http") {
    if (response.status === 401 || response.status === 403) {
      if (response.status === 403 && response.errorType === "EntitlementError") {
        return unavailableProvider("opencode-go", "go-not-subscribed", fetchedAtIso);
      }
      return errorProvider("opencode-go", "go-unauthorized", fetchedAtIso);
    }
    if (response.status === 429) return errorProvider("opencode-go", "go-rate-limited", fetchedAtIso);
    return errorProvider(
      "opencode-go",
      response.retryable ? "go-http-error" : "go-request-rejected",
      fetchedAtIso
    );
  }
  if (response.errorKind === "timeout") return errorProvider("opencode-go", "go-timeout", fetchedAtIso);
  if (response.errorKind === "network") return errorProvider("opencode-go", "go-network", fetchedAtIso);
  if (response.errorKind === "invalid-json" || response.errorKind === "too-large") {
    return errorProvider("opencode-go", "go-invalid-response", fetchedAtIso);
  }
  return errorProvider("opencode-go", "unknown", fetchedAtIso);
}
