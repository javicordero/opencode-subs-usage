// Quota service: TTL cache, single-flight, timeout and stale-last-good per provider.
// Pure enough to test with injected integration, fetch, clock and Codex auth reader.
import { sanitizeSnapshot, errorProvider } from "./dto.js";
import { fetchGoProvider } from "./providers/opencode-go.js";
import { fetchOpenAiProvider } from "./providers/openai.js";
import { fetchAnthropicProvider } from "./providers/anthropic.js";
import { fetchGeminiProvider } from "./providers/gemini.js";
import { fetchCopilotProvider } from "./providers/copilot.js";
import {
  createCodexAuthReader,
  resolveActiveConnection,
  activeConnectionKey,
  ANTHROPIC_INTEGRATION_IDS,
  GEMINI_INTEGRATION_IDS,
  COPILOT_INTEGRATION_IDS,
} from "./credentials.js";
import {
  DTO_SCHEMA_VERSION,
  DEFAULT_TTL_MS,
  DEFAULT_TIMEOUT_MS,
  MAX_RESPONSE_BYTES,
  TRANSIENT_REASONS,
  isCodexCliOptInEnabled,
  ANTHROPIC_USAGE_OPT_IN_ENV,
  GEMINI_USAGE_OPT_IN_ENV,
  COPILOT_USAGE_OPT_IN_ENV,
  OPT_IN_USAGE_MIN_INTERVAL_MS,
  PROVIDER_IDS,
} from "./constants.js";

const UNEXPECTED_PREFIX = Object.freeze({
  openai: "openai-",
  "opencode-go": "go-",
  anthropic: "anthropic-",
  gemini: "gemini-",
  "github-copilot": "copilot-",
});

function cloneProvider(provider) {
  return JSON.parse(JSON.stringify(provider));
}

function classifyUnexpected(id, error) {
  const prefix = UNEXPECTED_PREFIX[id] || "";
  if (!prefix) return "unknown";
  const name = error && typeof error.name === "string" ? error.name : "";
  if (name === "AbortError" || name === "TimeoutError") return prefix + "timeout";
  return "unknown";
}

function envOptIn(env, name) {
  return Boolean(env && env[name] === "1");
}

export function createQuotaService(options = {}) {
  const integration = options.integration || null;
  const fetchImpl = options.fetchImpl || (typeof globalThis.fetch === "function" ? globalThis.fetch.bind(globalThis) : null);
  const now = typeof options.now === "function" ? options.now : () => Date.now();
  const ttlMs = Number.isFinite(options.ttlMs) && options.ttlMs > 0 ? options.ttlMs : DEFAULT_TTL_MS;
  const timeoutMs = Number.isFinite(options.timeoutMs) && options.timeoutMs > 0 ? options.timeoutMs : DEFAULT_TIMEOUT_MS;
  const maxBytes = Number.isFinite(options.maxBytes) && options.maxBytes > 0 ? options.maxBytes : MAX_RESPONSE_BYTES;
  const env = options.env || process.env;
  const codexCliOptIn = options.codexCliOptIn === true || isCodexCliOptInEnabled(env);
  const anthropicUsageOptIn = options.anthropicUsageOptIn === true || envOptIn(env, ANTHROPIC_USAGE_OPT_IN_ENV);
  const geminiUsageOptIn = options.geminiUsageOptIn === true || envOptIn(env, GEMINI_USAGE_OPT_IN_ENV);
  const copilotUsageOptIn = options.copilotUsageOptIn === true || envOptIn(env, COPILOT_USAGE_OPT_IN_ENV);
  const configuredCodexReader = options.readCodexAuth !== undefined
    ? options.readCodexAuth
    : createCodexAuthReader({ env });
  // Disabled by default: without explicit opt-in the provider must not even receive a reader.
  const readCodexAuth = codexCliOptIn ? configuredCodexReader : async () => null;

  let cached = null;
  let cacheAt = 0;
  let inflight = null;
  const lastGood = Object.fromEntries(PROVIDER_IDS.map((id) => [id, null]));
  // Per-provider cache for opt-in remote usage. Snapshot TTL is 60 s, but external providers
  // must not be hit on every blind refresh: raw results are reused for at least 5 minutes.
  const providerCache = new Map();
  const providerCacheAt = new Map();
  const providerIdentity = new Map();
  const anthropicRateLimit = { nextAllowedAt: 0 };
  const geminiRateLimit = { nextAllowedAt: 0 };
  const copilotRateLimit = { nextAllowedAt: 0 };
  // Classification cache for OpenAI no-network kinds (token-sharing/API key/...): avoids calling
  // connection.resolve() on every 60 s refresh while active() keeps returning the same connection.
  const openaiClassificationCache = new Map();

  const providerConfigs = [
    {
      id: "openai",
      minIntervalMs: 0,
      fetch: () => fetchOpenAiProvider({
        integration,
        fetchImpl,
        nowMs: startedNow(),
        timeoutMs,
        maxBytes,
        readCodexAuth,
        codexCliOptIn,
        classificationCache: openaiClassificationCache,
      }),
    },
    {
      id: "opencode-go",
      minIntervalMs: 0,
      fetch: () => fetchGoProvider({
        integration,
        fetchImpl,
        nowMs: startedNow(),
        timeoutMs,
        maxBytes,
      }),
    },
    {
      id: "anthropic",
      minIntervalMs: anthropicUsageOptIn ? OPT_IN_USAGE_MIN_INTERVAL_MS : 0,
      identityIds: ANTHROPIC_INTEGRATION_IDS,
      rateLimitState: anthropicRateLimit,
      fetch: () => fetchAnthropicProvider({
        integration,
        fetchImpl,
        nowMs: startedNow(),
        timeoutMs,
        maxBytes,
        usageOptIn: anthropicUsageOptIn,
        rateLimitState: anthropicRateLimit,
      }),
    },
    {
      id: "gemini",
      minIntervalMs: geminiUsageOptIn ? OPT_IN_USAGE_MIN_INTERVAL_MS : 0,
      identityIds: GEMINI_INTEGRATION_IDS,
      rateLimitState: geminiRateLimit,
      fetch: () => fetchGeminiProvider({
        integration,
        fetchImpl,
        nowMs: startedNow(),
        timeoutMs,
        maxBytes,
        usageOptIn: geminiUsageOptIn,
        rateLimitState: geminiRateLimit,
      }),
    },
    {
      id: "github-copilot",
      minIntervalMs: copilotUsageOptIn ? OPT_IN_USAGE_MIN_INTERVAL_MS : 0,
      identityIds: COPILOT_INTEGRATION_IDS,
      rateLimitState: copilotRateLimit,
      fetch: () => fetchCopilotProvider({
        integration,
        fetchImpl,
        nowMs: startedNow(),
        timeoutMs,
        maxBytes,
        usageOptIn: copilotUsageOptIn,
        rateLimitState: copilotRateLimit,
      }),
    },
  ];

  let activeRefreshStart = 0;
  function startedNow() {
    return activeRefreshStart;
  }

  function mergeProvider(id, next) {
    if (next && next.status === "ok") {
      lastGood[id] = cloneProvider(next);
      return next;
    }
    if (next && next.status === "unavailable") {
      // An explicit unavailable state (signed out, token-sharing, not subscribed) must not show
      // old data from a different credential.
      lastGood[id] = null;
      return next;
    }
    if (next && next.status === "error") {
      const reason = next.reason || "unknown";
      if (TRANSIENT_REASONS.has(reason) && lastGood[id]) {
        return {
          ...cloneProvider(lastGood[id]),
          status: "ok",
          stale: true,
          reason,
        };
      }
      // Auth/permission failures, rejected requests and invalid data must not keep looking healthy.
      lastGood[id] = null;
      return next;
    }
    return next;
  }

  async function refreshAll(force = false) {
    const startedAt = now();
    activeRefreshStart = startedAt;
    const fetchedAtIso = new Date(startedAt).toISOString();
    const safeProvider = async (id, task) => {
      try {
        const value = await (typeof task === "function" ? task() : task);
        if (value && typeof value === "object") return value;
        return errorProvider(id, "unknown", fetchedAtIso);
      } catch (error) {
        return errorProvider(id, classifyUnexpected(id, error), fetchedAtIso);
      }
    };
    const results = await Promise.all(providerConfigs.map(async (config) => {
      const id = config.id;
      if (config.identityIds) {
        // Revalidate the active connection cheaply (active() only: no resolve, no network) so an
        // account/connection switch never serves cached quota from the previous credential.
        const found = await resolveActiveConnection(integration, config.identityIds);
        const identity = found.found
          ? found.integrationId + "|" + activeConnectionKey(found.active)
          : "none";
        const previous = providerIdentity.get(id);
        if (previous !== undefined && previous !== identity) {
          providerCache.delete(id);
          providerCacheAt.delete(id);
          lastGood[id] = null;
          if (config.rateLimitState) config.rateLimitState.nextAllowedAt = 0;
        }
        providerIdentity.set(id, identity);
      }
      const cachedRaw = providerCache.get(id);
      const cachedAt = providerCacheAt.get(id);
      if (
        !force &&
        config.minIntervalMs > 0 &&
        cachedRaw &&
        Number.isFinite(cachedAt) &&
        startedAt - cachedAt < config.minIntervalMs
      ) {
        return { id, value: cachedRaw };
      }
      const value = await safeProvider(id, config.fetch());
      providerCache.set(id, value);
      providerCacheAt.set(id, startedAt);
      return { id, value };
    }));
    const providers = results.map(({ id, value }) => mergeProvider(id, value));
    let latest = null;
    for (const p of providers) {
      const ms = p && p.fetchedAt ? Date.parse(p.fetchedAt) : NaN;
      if (Number.isFinite(ms) && (latest === null || ms > latest)) latest = ms;
    }
    const snapshot = sanitizeSnapshot({
      schema: DTO_SCHEMA_VERSION,
      fetchedAt: latest !== null ? new Date(latest).toISOString() : fetchedAtIso,
      stale: providers.some((p) => p && p.stale === true),
      providers,
    });
    return snapshot || sanitizeSnapshot({
      schema: DTO_SCHEMA_VERSION,
      fetchedAt: fetchedAtIso,
      stale: false,
      providers: PROVIDER_IDS.map((id) => errorProvider(id, "unknown", fetchedAtIso)),
    });
  }

  async function get(input) {
    const request = input && typeof input === "object" ? input : {};
    const force = request.refresh === true;
    const currentTime = now();
    if (!force && cached && currentTime - cacheAt < ttlMs) {
      return cached;
    }
    if (inflight) return inflight;
    inflight = refreshAll(force)
      .then((snapshot) => {
        cached = snapshot;
        cacheAt = now();
        return snapshot;
      })
      .finally(() => {
        inflight = null;
      });
    return inflight;
  }

  return {
    get,
    // Test hooks (not exposed over RPC).
    _lastGood() {
      return lastGood;
    },
  };
}
