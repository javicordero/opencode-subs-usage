// Credential helpers run only in the server plugin. Nothing returned here is ever copied into a
// DTO. OAuth tokens and account identifiers stay in this module's callers and are never logged.
import { readFile } from "node:fs/promises";
import { homedir } from "node:os";
import { join } from "node:path";
import { isCodexCliOptInEnabled } from "./constants.js";

export const OPENAI_INTEGRATION_IDS = Object.freeze(["openai", "codex", "chatgpt"]);
export const GO_INTEGRATION_IDS = Object.freeze(["opencode", "opencode-go"]);
export const ANTHROPIC_INTEGRATION_IDS = Object.freeze(["anthropic", "claude", "claude-agent"]);
export const GEMINI_INTEGRATION_IDS = Object.freeze([
  "google-ai-plan",
  "google-gemini-cli",
  "google",
  "gemini",
]);
export const COPILOT_INTEGRATION_IDS = Object.freeze(["github-copilot", "copilot"]);
export const TOKEN_SHARING_METHOD_ID = "chatgpt-token-sharing";

/**
 * Find the first active connection among candidate ids WITHOUT calling resolve().
 * active() is cheap and does not refresh OAuth tokens. Returns { found, integrationId, active }.
 */
function isUsableCredentialConnection(active) {
  if (!active || typeof active !== "object") return false;
  // Connection.Info can look like {type:"credential", id, label, method} or an env connection
  // {type:"env", name}. Only stored credential connections can be resolved/classified; env or
  // malformed entries must never be treated as OAuth credentials.
  if (active.type !== "credential") return false;
  if (typeof active.method === "string" && active.method === "env") return false;
  return true;
}

export async function resolveActiveConnection(integration, ids) {
  if (!integration || !integration.connection || typeof integration.connection.active !== "function") {
    return { found: false, integrationId: null, active: null };
  }
  for (const id of ids) {
    let active;
    try {
      active = await integration.connection.active(id);
    } catch {
      continue;
    }
    if (!isUsableCredentialConnection(active)) continue;
    return { found: true, integrationId: id, active };
  }
  return { found: false, integrationId: null, active: null };
}

/** Stable in-memory fingerprint for the active connection identity (never emitted/logged). */
export function activeConnectionKey(active) {
  if (!active || typeof active !== "object") return "none";
  return ["type", "id", "connectionId", "name", "label", "method", "status", "integrationId"]
    .map((key) => (active[key] === undefined || active[key] === null ? "" : String(active[key])))
    .join("|");
}

/**
 * Resolve an already-active connection. The host may refresh an expired OAuth token here and
 * persist it; callers must only resolve when they really need a secret (or to classify an OAuth
 * credential whose methodID is not exposed by active()).
 */
export async function resolveCredentialValue(integration, active) {
  if (!integration || !integration.connection || typeof integration.connection.resolve !== "function") {
    return { ok: false, credential: null };
  }
  try {
    const credential = await integration.connection.resolve(active);
    if (!credential || typeof credential !== "object") return { ok: false, credential: null };
    if (typeof credential.type !== "string") return { ok: false, credential: null };
    if (!["oauth", "key", "api", "external"].includes(credential.type)) {
      return { ok: false, credential: null };
    }
    return { ok: true, credential };
  } catch {
    return { ok: false, credential: null };
  }
}

/** Return the OAuth bearer token from a resolved credential without logging or persisting it. */
export function extractOAuthAccessToken(credential) {
  if (!credential || typeof credential !== "object" || credential.type !== "oauth") return null;
  return typeof credential.access === "string" && credential.access.length > 0 ? credential.access : null;
}

/** True when active() already exposes an API key/env connection that must never be resolved. */
export function isNonOAuthActive(active) {
  if (!active || typeof active !== "object") return false;
  return active.method === "key" || active.method === "api" || active.method === "env";
}

/** Resolve the first active integration among candidate ids. Never throws to the caller. */
export async function resolveActiveCredential(integration, ids) {
  const found = await resolveActiveConnection(integration, ids);
  if (!found.found) return { found: false, credential: null, resolveError: false };
  const resolved = await resolveCredentialValue(integration, found.active);
  if (!resolved.ok) return { found: false, credential: null, resolveError: true };
  return { found: true, credential: resolved.credential, resolveError: false };
}

export function decodeJwtPayload(token) {
  if (typeof token !== "string") return null;
  const parts = token.split(".");
  if (parts.length < 2) return null;
  try {
    const payload = parts[1].replace(/-/g, "+").replace(/_/g, "/");
    const padded = payload + "=".repeat((4 - (payload.length % 4)) % 4);
    let text;
    if (typeof Buffer !== "undefined") {
      text = Buffer.from(padded, "base64").toString("utf8");
    } else {
      text = atob(padded);
    }
    const parsed = JSON.parse(text);
    return parsed && typeof parsed === "object" ? parsed : null;
  } catch {
    return null;
  }
}

function cleanAccountId(value) {
  if (typeof value !== "string") return null;
  const trimmed = value.trim();
  if (trimmed.length === 0 || trimmed.length > 256) return null;
  return trimmed;
}

export function extractAccountIdFromToken(token) {
  const claims = decodeJwtPayload(token);
  if (!claims) return null;
  const direct = [
    claims.chatgpt_account_id,
    claims.account_id,
    claims.accountId,
    claims.chatgptAccountId,
  ];
  for (const value of direct) {
    const clean = cleanAccountId(value);
    if (clean) return clean;
  }
  const auth = claims["https://api.openai.com/auth"];
  if (auth && typeof auth === "object") {
    const nested = [
      auth.chatgpt_account_id,
      auth.account_id,
      auth.accountId,
      auth.chatgptAccountId,
    ];
    for (const value of nested) {
      const clean = cleanAccountId(value);
      if (clean) return clean;
    }
  }
  if (Array.isArray(claims.organizations)) {
    const first = claims.organizations[0];
    const clean = cleanAccountId(first && first.id);
    if (clean) return clean;
  }
  return null;
}

export function extractAccountId(credential) {
  if (!credential || typeof credential !== "object") return null;
  const meta = credential.metadata && typeof credential.metadata === "object" ? credential.metadata : {};
  const candidates = [
    meta.accountID,
    meta.accountId,
    meta.chatgpt_account_id,
    meta.chatgptAccountId,
    meta.chatgptAccountID,
    credential.accountID,
    credential.accountId,
    credential.chatgpt_account_id,
  ];
  for (const value of candidates) {
    const clean = cleanAccountId(value);
    if (clean) return clean;
  }
  for (const token of [credential.id_token, credential.idToken, credential.access]) {
    const clean = extractAccountIdFromToken(token);
    if (clean) return clean;
  }
  return null;
}

/**
 * Classify an OpenAI credential without making network calls.
 * Returns one of:
 *   { kind: "none" | "token-sharing" | "api-key" | "missing-account" | "unsupported" }
 *   { kind: "legacy-oauth", accessToken, accountId }
 */
export function classifyOpenAICredential(credential) {
  if (!credential || typeof credential !== "object") return { kind: "none" };
  const meta = credential.metadata && typeof credential.metadata === "object" ? credential.metadata : {};
  const methodId = typeof credential.methodID === "string"
    ? credential.methodID
    : typeof meta.methodID === "string"
      ? meta.methodID
      : typeof meta.methodId === "string"
        ? meta.methodId
        : null;
  if (methodId === TOKEN_SHARING_METHOD_ID) return { kind: "token-sharing" };
  if (credential.type === "key" || credential.type === "api") return { kind: "api-key" };
  if (credential.type !== "oauth") return { kind: "unsupported" };
  const accessToken = typeof credential.access === "string" && credential.access.length > 0
    ? credential.access
    : null;
  if (!accessToken) return { kind: "unsupported" };
  const accountId = extractAccountId(credential);
  if (!accountId) return { kind: "missing-account" };
  return { kind: "legacy-oauth", accessToken, accountId };
}

export function extractGoToken(credential) {
  if (!credential || typeof credential !== "object") return null;
  let token = null;
  if (credential.type === "oauth") {
    token = typeof credential.access === "string" ? credential.access : null;
  } else if (credential.type === "key" || credential.type === "api") {
    token = typeof credential.key === "string"
      ? credential.key
      : typeof credential.apiKey === "string"
        ? credential.apiKey
        : typeof credential.token === "string"
          ? credential.token
          : null;
  } else if (typeof credential.key === "string") {
    token = credential.key;
  }
  if (typeof token !== "string" || token.length === 0) return null;
  const meta = credential.metadata && typeof credential.metadata === "object" ? credential.metadata : {};
  const orgId = typeof meta.orgID === "string" && meta.orgID.length > 0
    ? meta.orgID
    : typeof meta.orgId === "string" && meta.orgId.length > 0
      ? meta.orgId
      : null;
  return { token, orgId };
}

function tokenExpiryMs(token) {
  const claims = decodeJwtPayload(token);
  if (!claims || typeof claims.exp !== "number" || !Number.isFinite(claims.exp)) return null;
  const ms = claims.exp > 1e12 ? claims.exp : claims.exp * 1000;
  return Number.isFinite(ms) ? ms : null;
}

/**
 * Optional, opt-in, read-only Codex CLI auth fallback ($CODEX_HOME/auth.json or
 * ~/.codex/auth.json). Disabled unless OPENCODE_SUBS_USAGE_CODEX_CLI=1 (deprecated alias
 * OPENCODE_SUBS_QUOTA_CODEX_CLI is still read; the new name wins when both are defined) or
 * deps.enabled. It never writes, refreshes or logs anything from the file. The path and account id stay out of
 * the DTO; only the returned provider data is exposed through the sanitiser. Enabling it may mix
 * a different Codex CLI account with the active OpenCode OpenAI session; see docs/SECURITY.md.
 */
export function createCodexAuthReader(deps = {}) {
  const read = deps.readTextFile || ((path) => readFile(path, "utf8"));
  const home = deps.homedir || homedir;
  return async function readCodexAuth() {
    // Opt-in only: by default this reader never touches ~/.codex/auth.json or CODEX_HOME.
    const env = deps.env || process.env;
    const enabled = deps.enabled === true || isCodexCliOptInEnabled(env);
    if (!enabled) return null;
    let filePath;
    try {
      const codexHome = env && typeof env.CODEX_HOME === "string" && env.CODEX_HOME.trim() !== ""
        ? env.CODEX_HOME.trim()
        : null;
      filePath = codexHome ? join(codexHome, "auth.json") : join(home(), ".codex", "auth.json");
    } catch {
      return null;
    }
    let text;
    try {
      text = await read(filePath, "utf8");
    } catch {
      return null;
    }
    if (typeof text !== "string" || text.length === 0 || text.length > 1024 * 1024) return null;
    let parsed;
    try {
      parsed = JSON.parse(text);
    } catch {
      return null;
    }
    const tokens = parsed && typeof parsed === "object" ? parsed.tokens : null;
    if (!tokens || typeof tokens !== "object") return null;
    const accessToken = typeof tokens.access_token === "string" && tokens.access_token.length > 0
      ? tokens.access_token
      : typeof tokens.accessToken === "string" && tokens.accessToken.length > 0
        ? tokens.accessToken
        : null;
    if (!accessToken) return null;
    const idToken = typeof tokens.id_token === "string" && tokens.id_token.length > 0
      ? tokens.id_token
      : typeof tokens.idToken === "string" && tokens.idToken.length > 0
        ? tokens.idToken
        : typeof parsed.id_token === "string"
          ? parsed.id_token
          : null;
    const accountId = cleanAccountId(tokens.account_id)
      || cleanAccountId(tokens.accountId)
      || extractAccountIdFromToken(idToken)
      || extractAccountIdFromToken(accessToken);
    if (!accountId) return null;
    // Expiry comes from the access token JWT exp claim; tokens.expires_at is accepted as a
    // fallback for synthetic/alternate formats. Never refresh or rewrite auth.json here.
    let expiresAt = tokenExpiryMs(accessToken);
    if (expiresAt === null) {
      const fallbackExpiry = tokens.expires_at !== undefined ? tokens.expires_at : tokens.expiresAt;
      if (typeof fallbackExpiry === "number" && Number.isFinite(fallbackExpiry)) {
        expiresAt = fallbackExpiry > 1e12 ? fallbackExpiry : fallbackExpiry * 1000;
      } else if (typeof fallbackExpiry === "string" && fallbackExpiry.trim() !== "") {
        const parsedTime = Date.parse(fallbackExpiry);
        if (Number.isFinite(parsedTime)) expiresAt = parsedTime;
      }
    }
    return { accessToken, accountId, expiresAt };
  };
}
