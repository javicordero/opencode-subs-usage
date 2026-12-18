// Shared constants for the server half. Keep in sync with gui/plugin.toml and package.json
// (test/contract.test.js checks the version and ids).
export const PACKAGE_NAME = "opencode-subs-usage";
export const SERVER_PLUGIN_ID = "opencode-subs-usage";
export const PLUGIN_VERSION = "1.0.0";
export const RPC_ID = "subs-usage";
export const DTO_SCHEMA_VERSION = 1;

export const DEFAULT_TTL_MS = 60_000;
export const DEFAULT_TIMEOUT_MS = 10_000;
export const MAX_RESPONSE_BYTES = 256 * 1024;
export const CODEX_CLI_OPT_IN_ENV = "OPENCODE_SUBS_USAGE_CODEX_CLI";
export const LEGACY_CODEX_CLI_OPT_IN_ENV = "OPENCODE_SUBS_QUOTA_CODEX_CLI";
export const ANTHROPIC_USAGE_OPT_IN_ENV = "OPENCODE_SUBS_USAGE_ANTHROPIC_USAGE";
export const GEMINI_USAGE_OPT_IN_ENV = "OPENCODE_SUBS_USAGE_GEMINI_USAGE";
export const COPILOT_USAGE_OPT_IN_ENV = "OPENCODE_SUBS_USAGE_COPILOT_USAGE";
export const CREDENTIAL_CLASSIFICATION_CACHE_TTL_MS = 5 * 60_000;

// The new CODEX_CLI env var wins when defined; the old name stays as a deprecated alias.
export function isCodexCliOptInEnabled(env) {
  if (!env || typeof env !== "object") return false;
  if (env[CODEX_CLI_OPT_IN_ENV] !== undefined) return env[CODEX_CLI_OPT_IN_ENV] === "1";
  return env[LEGACY_CODEX_CLI_OPT_IN_ENV] === "1";
}

// Opt-in remote usage checks are cached per provider and backed off on 429 so a blind 60 s
// snapshot refresh never hammers external quota endpoints.
export const OPT_IN_USAGE_MIN_INTERVAL_MS = 5 * 60_000;
export const RATE_LIMIT_MIN_BACKOFF_MS = 5 * 60_000;
export const RATE_LIMIT_MAX_BACKOFF_MS = 60 * 60_000;

export const PROVIDER_IDS = Object.freeze([
  "openai",
  "opencode-go",
  "anthropic",
  "gemini",
  "github-copilot",
]);
export const PROVIDER_LABELS = Object.freeze({
  openai: "OpenAI",
  "opencode-go": "OpenCode Go",
  anthropic: "Claude",
  gemini: "Gemini",
  "github-copilot": "GitHub Copilot",
});

export const WINDOW_KEYS = Object.freeze(["fiveHour", "daily", "weekly", "monthly"]);
export const WINDOW_LABELS = Object.freeze({
  fiveHour: "5h",
  daily: "Daily",
  weekly: "Weekly",
  monthly: "Monthly",
});
export const WINDOW_SCOPE_MAX_LENGTH = 40;
export const WINDOW_SCOPE_PATTERN = /^[A-Za-z0-9][A-Za-z0-9 ._+()-]{0,39}$/;

export const STATUS_VALUES = Object.freeze(["ok", "unavailable", "error"]);
export const SEVERITY_VALUES = Object.freeze(["healthy", "warning", "critical", "neutral"]);

export const REASON_CODES = Object.freeze([
  "not-connected",
  "token-sharing-unsupported",
  "api-key-unsupported",
  "missing-account-id",
  "openai-unauthorized",
  "openai-rate-limited",
  "openai-timeout",
  "openai-network",
  "openai-http-error",
  "openai-invalid-response",
  "openai-no-data",
  "openai-request-rejected",
  "codex-cli-token-expired",
  "go-not-subscribed",
  "go-unauthorized",
  "go-rate-limited",
  "go-timeout",
  "go-network",
  "go-http-error",
  "go-invalid-response",
  "go-no-data",
  "go-request-rejected",
  "anthropic-usage-opt-in-off",
  "anthropic-api-key-unsupported",
  "anthropic-usage-unavailable",
  "anthropic-unauthorized",
  "anthropic-rate-limited",
  "anthropic-timeout",
  "anthropic-network",
  "anthropic-http-error",
  "anthropic-invalid-response",
  "anthropic-no-data",
  "anthropic-request-rejected",
  "gemini-usage-opt-in-off",
  "gemini-api-key-unsupported",
  "gemini-usage-unavailable",
  "gemini-ai-plan-usage-unavailable",
  "gemini-not-eligible",
  "gemini-unauthorized",
  "gemini-rate-limited",
  "gemini-timeout",
  "gemini-network",
  "gemini-http-error",
  "gemini-invalid-response",
  "gemini-no-data",
  "gemini-request-rejected",
  "copilot-usage-opt-in-off",
  "copilot-api-key-unsupported",
  "copilot-usage-unavailable",
  "copilot-unlimited-credits",
  "copilot-plan-only",
  "copilot-unauthorized",
  "copilot-rate-limited",
  "copilot-timeout",
  "copilot-network",
  "copilot-http-error",
  "copilot-invalid-response",
  "copilot-no-data",
  "copilot-request-rejected",
  "unknown",
]);

export const REASON_SET = new Set(REASON_CODES);

// Only transient failures keep the last known good data as stale. Authentication/permission
// failures and malformed/rejected requests clear it so a revoked session cannot look healthy.
export const TRANSIENT_REASONS = new Set([
  "openai-rate-limited",
  "openai-timeout",
  "openai-network",
  "openai-http-error",
  "go-rate-limited",
  "go-timeout",
  "go-network",
  "go-http-error",
  "anthropic-rate-limited",
  "anthropic-timeout",
  "anthropic-network",
  "anthropic-http-error",
  "gemini-rate-limited",
  "gemini-timeout",
  "gemini-network",
  "gemini-http-error",
  "copilot-rate-limited",
  "copilot-timeout",
  "copilot-network",
  "copilot-http-error",
]);

export const THRESHOLD_WARNING_REMAINING = 30;
export const THRESHOLD_CRITICAL_REMAINING = 10;
