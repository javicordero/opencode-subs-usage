import test from "node:test";
import assert from "node:assert/strict";
import {
  parseAnthropicUsage,
  fetchAnthropicProvider,
  ANTHROPIC_USAGE_URL,
} from "../src/providers/anthropic.js";
import {
  parseGeminiUsage,
  fetchGeminiProvider,
  GEMINI_CODE_ASSIST_BASE,
} from "../src/providers/gemini.js";
import {
  parseCopilotUsage,
  fetchCopilotProvider,
  COPILOT_USAGE_URL,
} from "../src/providers/copilot.js";
import { sanitizeProvider, sanitizeSnapshot } from "../src/dto.js";
import { checkSnapshotOutput } from "../src/rpc.js";
import { makeFetch, makeIntegration, response } from "./support/helpers.js";

const NOW_ISO = "2026-12-17T12:00:00.000Z";
const NOW_MS = Date.parse(NOW_ISO);

const ANTHROPIC_FIXTURE = {
  five_hour: { utilization: 54, resets_at: "2026-12-17T17:00:00Z" },
  seven_day: { utilization: 31, resets_at: "2026-12-19T03:00:00.248750+00:00" },
  extra_usage: { is_enabled: false },
};
const GEMINI_ASSIST_FIXTURE = { cloudaicompanionProject: "demo-project", currentTier: { id: "standard-tier" } };
const GEMINI_QUOTA_FIXTURE = {
  buckets: [
    { modelId: "gemini-pro", remainingFraction: 0.8, resetTime: "2026-12-18T00:00:00Z" },
    { modelId: "gemini-flash", remainingFraction: 0.25, resetTime: "2026-12-18T00:00:00Z" },
  ],
};
const COPILOT_FIXTURE = {
  copilot_plan: "individual",
  quota_snapshots: {
    premium_interactions: { entitlement: 300, remaining: 174, percent_remaining: 58, unlimited: false },
    chat: { entitlement: 50, percent_remaining: 90 },
  },
};

test("Anthropic parser maps utilization (used percent) to remaining 5h/weekly windows", () => {
  const provider = parseAnthropicUsage(ANTHROPIC_FIXTURE, NOW_ISO);
  assert.equal(provider.id, "anthropic");
  assert.equal(provider.status, "ok");
  assert.deepEqual(provider.windows.map((w) => w.key), ["fiveHour", "weekly"]);
  assert.deepEqual(provider.windows.map((w) => w.remainingPercent), [46, 69]);
  assert.deepEqual(provider.windows.map((w) => w.usedPercent), [54, 31]);
  assert.equal(provider.windows[0].label, "5h");
  assert.equal(provider.windows[1].label, "Weekly");
  assert.equal(provider.windows[0].resetsAt, "2026-12-17T17:00:00.000Z");
  assert.equal(provider.windows[1].resetsAt, "2026-12-19T03:00:00.248Z");
  assert.equal(provider.severity, "healthy");
  assert.equal(parseAnthropicUsage(null, NOW_ISO).reason, "anthropic-invalid-response");
  assert.equal(parseAnthropicUsage([], NOW_ISO).reason, "anthropic-invalid-response");
  assert.equal(parseAnthropicUsage({}, NOW_ISO).reason, "anthropic-no-data");
  const limited = parseAnthropicUsage({ five_hour: { utilization: 100, resets_at: "2026-12-17T17:00:00Z" } }, NOW_ISO);
  assert.equal(limited.windows[0].remainingPercent, 0);
  assert.equal(limited.windows[0].limited, true);
  assert.equal(limited.severity, "critical");

  // Modern limits[]: session, weekly_all and model-scoped weekly rows (is_active ignored).
  const modern = parseAnthropicUsage({
    limits: [
      { kind: "session", percent: 20, resets_at: "2026-12-17T17:00:00Z", is_active: false },
      { kind: "weekly_all", percent: 40, resets_at: "2026-12-24T00:00:00Z", is_active: true },
      { kind: "weekly_scoped", percent: 95, resets_at: "2026-12-24T00:00:00Z", scope: { model: { display_name: "Fable" } }, is_active: false },
      { kind: "weekly_scoped", percent: 10, resets_at: "2026-12-24T00:00:00Z", scope: { model: { display_name: "Sonnet" } }, is_active: false },
    ],
  }, NOW_ISO);
  assert.equal(modern.status, "ok");
  assert.deepEqual(modern.windows.map((w) => [w.key, w.scope || null, w.remainingPercent]), [
    ["fiveHour", null, 80],
    ["weekly", null, 60],
    ["weekly", "Fable", 5],
    ["weekly", "Sonnet", 90],
  ]);
  assert.equal(modern.severity, "critical");

  // Only limits[] (no legacy fields) is accepted; legacy per-model rows dedupe by model family
  // ("Sonnet 4.5" vs "Sonnet", case-insensitive) and limits[] wins.
  const deduped = parseAnthropicUsage({
    limits: [
      { kind: "session", percent: 10 },
      { kind: "weekly_scoped", percent: 50, scope: { model: { display_name: "sonnet 4.5" } } },
    ],
    seven_day_sonnet: { utilization: 90, resets_at: "2026-12-24T00:00:00Z" },
    seven_day_opus: { utilization: 5, resets_at: "2026-12-24T00:00:00Z" },
  }, NOW_ISO);
  assert.deepEqual(deduped.windows.map((w) => [w.key, w.scope || null, w.remainingPercent]), [
    ["fiveHour", null, 90],
    ["weekly", "Opus", 95],
    ["weekly", "sonnet 4.5", 50],
  ]);

  // Scope names are normalised to the DTO whitelist; long names are truncated and unsanitizable
  // scoped rows are skipped rather than becoming a generic Weekly row.
  const normalized = parseAnthropicUsage({
    limits: [
      { kind: "weekly_scoped", percent: 40, scope: { model: { display_name: "Sonnet 4.5 / beta!" } } },
      { kind: "weekly_scoped", percent: 20, scope: { model: { display_name: "A".repeat(60) } } },
      { kind: "weekly_scoped", percent: 10, scope: { model: { display_name: "///" } } },
    ],
  }, NOW_ISO);
  assert.deepEqual(normalized.windows.map((w) => [w.scope, w.remainingPercent]), [
    ["A".repeat(40), 80],
    ["Sonnet 4.5 beta", 60],
  ]);
  const onlyInvalidScope = parseAnthropicUsage({
    limits: [{ kind: "weekly_scoped", percent: 10, scope: { model: { display_name: "///" } } }],
  }, NOW_ISO);
  assert.equal(onlyInvalidScope.reason, "anthropic-no-data");

  // Ultra has no five-hour window; Enterprise may lack the weekly window.
  const ultra = parseAnthropicUsage({
    five_hour: null,
    seven_day: { utilization: 25, resets_at: "2026-12-24T00:00:00Z" },
  }, NOW_ISO);
  assert.deepEqual(ultra.windows.map((w) => w.key), ["weekly"]);
  const enterprise = parseAnthropicUsage({
    five_hour: { utilization: 15 },
    seven_day: null,
  }, NOW_ISO);
  assert.deepEqual(enterprise.windows.map((w) => w.key), ["fiveHour"]);

  // extra_usage is a separate monthly usage-credits window, omitted when disabled/unbounded.
  const credits = parseAnthropicUsage({
    seven_day: { utilization: 20 },
    extra_usage: { is_enabled: true, utilization: 35, monthly_limit: 10000, used_credits: 3500 },
  }, NOW_ISO);
  assert.deepEqual(credits.windows.map((w) => [w.key, w.scope || null, w.remainingPercent]), [
    ["weekly", null, 80],
    ["monthly", "usage_credits", 65],
  ]);
  const creditsRatio = parseAnthropicUsage({
    seven_day: { utilization: 20 },
    extra_usage: { is_enabled: true, utilization: null, monthly_limit: 200, used_credits: 50 },
  }, NOW_ISO);
  assert.equal(creditsRatio.windows.find((w) => w.scope === "usage_credits").remainingPercent, 75);
  const creditsOmitted = parseAnthropicUsage({
    seven_day: { utilization: 20 },
    extra_usage: { is_enabled: true, monthly_limit: null, used_credits: 0, utilization: null },
  }, NOW_ISO);
  assert.equal(creditsOmitted.windows.some((w) => w.scope === "usage_credits"), false);
  const creditsDisabled = parseAnthropicUsage({
    seven_day: { utilization: 20 },
    extra_usage: { is_enabled: false, utilization: 50, monthly_limit: 100, used_credits: 5 },
  }, NOW_ISO);
  assert.equal(creditsDisabled.windows.some((w) => w.scope === "usage_credits"), false);

  // Strict numbers: null/empty/boolean must not become 0 and invent a 100% credit window.
  for (const monthly_limit of [null, undefined, "", "   ", true, false]) {
    const omitted = parseAnthropicUsage({
      seven_day: { utilization: 20 },
      extra_usage: { is_enabled: true, utilization: null, monthly_limit, used_credits: null },
    }, NOW_ISO);
    assert.equal(omitted.windows.some((w) => w.scope === "usage_credits"), false, "limit " + String(monthly_limit));
  }
  for (const used_credits of [null, undefined, "", "  ", true, false]) {
    const omitted = parseAnthropicUsage({
      seven_day: { utilization: 20 },
      extra_usage: { is_enabled: true, utilization: null, monthly_limit: 200, used_credits },
    }, NOW_ISO);
    assert.equal(omitted.windows.some((w) => w.scope === "usage_credits"), false, "used " + String(used_credits));
  }
  const numericStrings = parseAnthropicUsage({
    seven_day: { utilization: 20 },
    extra_usage: { is_enabled: true, utilization: null, monthly_limit: "200", used_credits: "50" },
  }, NOW_ISO);
  assert.equal(numericStrings.windows.find((w) => w.scope === "usage_credits").remainingPercent, 75);
});

test("Anthropic offline detection never resolves or calls network; opt-in uses OAuth headers", async () => {
  const cred = { type: "oauth", access: "SECRET-ANTHROPIC-TOKEN", metadata: { email: "person@example.com" } };
  const integration = makeIntegration({ anthropic: cred });
  const offlineFetch = makeFetch(() => {
    throw new Error("network must not be called");
  });
  const offline = await fetchAnthropicProvider({
    integration,
    fetchImpl: offlineFetch,
    nowMs: NOW_MS,
    timeoutMs: 1000,
    usageOptIn: false,
  });
  assert.equal(offlineFetch.calls.length, 0);
  assert.equal(integration.calls.some(([kind]) => kind === "resolve"), false);
  assert.equal(offline.status, "unavailable");
  assert.equal(offline.reason, "anthropic-usage-opt-in-off");

  const fetchImpl = makeFetch((url, options) => {
    assert.equal(url, ANTHROPIC_USAGE_URL);
    assert.equal(options.headers.Authorization, "Bearer SECRET-ANTHROPIC-TOKEN");
    assert.equal(options.headers["anthropic-beta"], "oauth-2025-04-20");
    assert.match(options.headers["User-Agent"], /^claude-code\//);
    return response(200, ANTHROPIC_FIXTURE);
  });
  const provider = await fetchAnthropicProvider({
    integration,
    fetchImpl,
    nowMs: NOW_MS,
    timeoutMs: 1000,
    usageOptIn: true,
  });
  assert.equal(fetchImpl.calls.length, 1);
  assert.equal(provider.status, "ok");
  assert.equal(provider.windows.length, 2);
  const serialized = JSON.stringify(sanitizeSnapshot({
    schema: 1,
    fetchedAt: NOW_ISO,
    stale: false,
    providers: [provider],
  }));
  for (const secret of ["SECRET-ANTHROPIC-TOKEN", "person@example.com"]) {
    assert.equal(serialized.includes(secret), false);
  }
});

test("API-key active connections are rejected without resolve or network for new providers", async () => {
  for (const [id, expectedReason, fetchFn] of [
    ["anthropic", "anthropic-api-key-unsupported", fetchAnthropicProvider],
    ["google-gemini-cli", "gemini-api-key-unsupported", fetchGeminiProvider],
    ["github-copilot", "copilot-api-key-unsupported", fetchCopilotProvider],
  ]) {
    let resolveCalls = 0;
    let fetchCalls = 0;
    const integration = {
      connection: {
        async active(candidate) {
          if (candidate !== id) return undefined;
          return { type: "credential", id: candidate, label: candidate, method: "key" };
        },
        async resolve() {
          resolveCalls += 1;
          return { type: "key", key: "SECRET" };
        },
      },
    };
    const provider = await fetchFn({
      integration,
      fetchImpl: async () => {
        fetchCalls += 1;
        return response(200, {});
      },
      nowMs: NOW_MS,
      timeoutMs: 1000,
      usageOptIn: true,
    });
    assert.equal(resolveCalls, 0);
    assert.equal(fetchCalls, 0);
    assert.equal(provider.status, "unavailable");
    assert.equal(provider.reason, expectedReason);
    assert.equal(JSON.stringify(provider).includes("SECRET"), false);
  }
});

test("Anthropic HTTP and network errors map to sanitised reasons", async () => {
  const cred = { type: "oauth", access: "TOKEN" };
  const run = (status, body) => fetchAnthropicProvider({
    integration: makeIntegration({ anthropic: cred }),
    fetchImpl: makeFetch(() => response(status, body)),
    nowMs: NOW_MS,
    timeoutMs: 1000,
    usageOptIn: true,
  });
  assert.equal((await run(401, { error: { message: "SECRET" } })).reason, "anthropic-unauthorized");
  assert.equal((await run(403, { error: { message: "SECRET" } })).reason, "anthropic-unauthorized");
  assert.equal((await run(429, { error: { message: "SECRET" } })).reason, "anthropic-rate-limited");
  assert.equal((await run(500, { error: { message: "SECRET" } })).reason, "anthropic-http-error");
  assert.equal((await run(400, { error: { message: "SECRET" } })).reason, "anthropic-request-rejected");
  assert.equal((await run(200, "not json")).reason, "anthropic-invalid-response");
  const network = await fetchAnthropicProvider({
    integration: makeIntegration({ anthropic: cred }),
    fetchImpl: makeFetch(() => {
      throw new Error("socket hang up SECRET");
    }),
    nowMs: NOW_MS,
    timeoutMs: 1000,
    usageOptIn: true,
  });
  assert.equal(network.reason, "anthropic-network");
  assert.equal(JSON.stringify(network).includes("SECRET"), false);
});

test("Gemini parser groups buckets by tier and exposes one Daily row per tier", () => {
  const provider = parseGeminiUsage(GEMINI_QUOTA_FIXTURE, NOW_ISO);
  assert.equal(provider.id, "gemini");
  assert.equal(provider.status, "ok");
  assert.deepEqual(provider.windows.map((w) => w.key), ["daily", "daily"]);
  assert.deepEqual(provider.windows.map((w) => w.scope), ["Flash", "Pro"]);
  assert.deepEqual(provider.windows.map((w) => w.remainingPercent), [25, 80]);
  assert.equal(provider.windows[0].label, "Daily");
  assert.equal(provider.windows[0].resetsAt, "2026-12-18T00:00:00.000Z");
  assert.equal(provider.severity, "warning");

  // Multiple models in the same tier keep the most restrictive bucket + its reset.
  const grouped = parseGeminiUsage({
    buckets: [
      { modelId: "gemini-2.5-pro", tokenType: "REQUESTS", remainingFraction: 0.7, resetTime: "2026-12-18T00:00:00Z" },
      { modelId: "gemini-3-pro-preview", tokenType: "REQUESTS", remainingFraction: 0.4, resetTime: "2026-12-18T01:00:00Z" },
      { modelId: "gemini-2.5-flash", remainingFraction: 0.6, resetTime: "2026-12-18T02:00:00Z" },
      { modelId: "gemini-2.5-flash-lite", remainingFraction: 0.2, resetTime: "2026-12-18T03:00:00Z" },
      { modelId: "custom-model", remainingFraction: 0.55, resetTime: "2026-12-18T04:00:00Z" },
      { remainingFraction: 0.01, resetTime: "2026-12-18T05:00:00Z" },
      { modelId: "gemini-bad", remainingFraction: 2 },
    ],
  }, NOW_ISO);
  assert.deepEqual(grouped.windows.map((w) => [w.scope, w.remainingPercent, w.resetsAt]), [
    ["custom-model", 55, "2026-12-18T04:00:00.000Z"],
    ["Flash", 60, "2026-12-18T02:00:00.000Z"],
    ["Flash Lite", 20, "2026-12-18T03:00:00.000Z"],
    ["Pro", 40, "2026-12-18T01:00:00.000Z"],
  ]);

  const limited = parseGeminiUsage({
    buckets: [
      { modelId: "gemini-pro", remainingFraction: 0.5 },
      { modelId: "gemini-flash", remainingFraction: 0, resetTime: "2026-12-18T00:00:00Z" },
    ],
  }, NOW_ISO);
  assert.equal(limited.windows.find((w) => w.scope === "Flash").limited, true);
  assert.equal(limited.severity, "critical");
  assert.equal(parseGeminiUsage({}, NOW_ISO).reason, "gemini-no-data");
  assert.equal(parseGeminiUsage({ buckets: [{ remainingFraction: 2 }] }, NOW_ISO).reason, "gemini-no-data");
  assert.equal(parseGeminiUsage({ buckets: [{ modelId: "gemini-pro", remainingFraction: 0.5 }] }, NOW_ISO).status, "ok");
  assert.equal(parseGeminiUsage(null, NOW_ISO).reason, "gemini-invalid-response");
});

test("Gemini Code Assist opt-in flow calls loadCodeAssist then retrieveUserQuota and maps errors honestly", async () => {
  const cred = { type: "oauth", access: "SECRET-GEMINI-TOKEN" };
  const integration = makeIntegration({ "google-gemini-cli": cred });
  const fetchImpl = makeFetch((url, options) => {
    if (url === GEMINI_CODE_ASSIST_BASE + ":loadCodeAssist") {
      assert.equal(options.method, "POST");
      assert.equal(options.headers.Authorization, "Bearer SECRET-GEMINI-TOKEN");
      assert.deepEqual(JSON.parse(options.body), { metadata: { ideType: "GEMINI_CLI", pluginType: "GEMINI" } });
      return response(200, GEMINI_ASSIST_FIXTURE);
    }
    if (url === GEMINI_CODE_ASSIST_BASE + ":retrieveUserQuota") {
      assert.equal(options.method, "POST");
      assert.equal(options.headers.Authorization, "Bearer SECRET-GEMINI-TOKEN");
      assert.deepEqual(JSON.parse(options.body), { project: "demo-project" });
      return response(200, GEMINI_QUOTA_FIXTURE);
    }
    throw new Error("unexpected url " + url);
  });
  const provider = await fetchGeminiProvider({
    integration,
    fetchImpl,
    nowMs: NOW_MS,
    timeoutMs: 1000,
    usageOptIn: true,
  });
  assert.equal(fetchImpl.calls.length, 2);
  assert.equal(provider.status, "ok");
  assert.equal(provider.windows[0].key, "daily");
  assert.equal(provider.windows[0].scope, "Flash");
  assert.equal(JSON.stringify(provider).includes("SECRET-GEMINI-TOKEN"), false);
  assert.equal(JSON.stringify(provider).includes("demo-project"), false);

  const noProjectFetch = makeFetch((url, options) => {
    if (url.endsWith(":loadCodeAssist")) return response(200, { currentTier: { id: "free-tier" } });
    if (url.endsWith(":retrieveUserQuota")) {
      assert.deepEqual(JSON.parse(options.body), {});
      return response(403, { error: { status: "UNSUPPORTED_CLIENT", message: "SECRET" } });
    }
    throw new Error("unexpected url " + url);
  });
  const ineligible = await fetchGeminiProvider({
    integration: makeIntegration({ "google-gemini-cli": cred }),
    fetchImpl: noProjectFetch,
    nowMs: NOW_MS,
    timeoutMs: 1000,
    usageOptIn: true,
  });
  assert.equal(ineligible.status, "error");
  assert.equal(ineligible.reason, "gemini-not-eligible");
  assert.equal(JSON.stringify(ineligible).includes("SECRET"), false);

  // Live consumer shape: 200 loadCodeAssist with ineligibleTiers UNSUPPORTED_CLIENT,
  // then 403 SUBSCRIPTION_REQUIRED from retrieveUserQuota. Also accepts project as {id}.
  const unsupportedFetch = makeFetch((url, options) => {
    if (url.endsWith(":loadCodeAssist")) {
      return response(200, {
        cloudaicompanionProject: { id: "nested-project" },
        ineligibleTiers: [{ reasonCode: "UNSUPPORTED_CLIENT" }],
      });
    }
    if (url.endsWith(":retrieveUserQuota")) {
      assert.deepEqual(JSON.parse(options.body), { project: "nested-project" });
      return response(403, { error: { status: "SUBSCRIPTION_REQUIRED", message: "SECRET" } });
    }
    throw new Error("unexpected url " + url);
  });
  const unsupported = await fetchGeminiProvider({
    integration: makeIntegration({ "google-gemini-cli": cred }),
    fetchImpl: unsupportedFetch,
    nowMs: NOW_MS,
    timeoutMs: 1000,
    usageOptIn: true,
  });
  assert.equal(unsupported.reason, "gemini-not-eligible");

  // Google AI Ultra (google-ai-plan) is a separate monthly pilot: no resolve, no network.
  let aiPlanResolveCalls = 0;
  let aiPlanFetchCalls = 0;
  const aiPlan = await fetchGeminiProvider({
    integration: {
      connection: {
        async active(id) {
          if (id === "google-ai-plan") return { type: "credential", id, method: "oauth" };
          return undefined;
        },
        async resolve() {
          aiPlanResolveCalls += 1;
          return cred;
        },
      },
    },
    fetchImpl: async () => {
      aiPlanFetchCalls += 1;
      return response(200, GEMINI_QUOTA_FIXTURE);
    },
    nowMs: NOW_MS,
    timeoutMs: 1000,
    usageOptIn: true,
  });
  assert.equal(aiPlan.status, "unavailable");
  assert.equal(aiPlan.reason, "gemini-ai-plan-usage-unavailable");
  assert.equal(aiPlanResolveCalls, 0);
  assert.equal(aiPlanFetchCalls, 0);

  // AI Ultra reports its own reason even with the opt-in flag off and even for key-like active
  // metadata, without resolve() or network.
  let resolveCalls = 0;
  let offlineFetchCalls = 0;
  const offline = await fetchGeminiProvider({
    integration: {
      connection: {
        async active(id) {
          if (id === "google-ai-plan") return { type: "credential", id, method: "key" };
          return undefined;
        },
        async resolve() {
          resolveCalls += 1;
          return cred;
        },
      },
    },
    fetchImpl: async () => {
      offlineFetchCalls += 1;
      return response(200, GEMINI_QUOTA_FIXTURE);
    },
    nowMs: NOW_MS,
    timeoutMs: 1000,
    usageOptIn: false,
  });
  assert.equal(resolveCalls, 0);
  assert.equal(offlineFetchCalls, 0);
  assert.equal(offline.status, "unavailable");
  assert.equal(offline.reason, "gemini-ai-plan-usage-unavailable");

  // Code Assist with opt-in off still reports the opt-in reason.
  const codeAssistOffline = await fetchGeminiProvider({
    integration: makeIntegration({ "google-gemini-cli": cred }),
    fetchImpl: makeFetch(() => {
      throw new Error("network must not be called");
    }),
    nowMs: NOW_MS,
    timeoutMs: 1000,
    usageOptIn: false,
  });
  assert.equal(codeAssistOffline.reason, "gemini-usage-opt-in-off");
});

test("Copilot parser reads premium interactions as Monthly and scopes chat fallback", () => {
  const provider = parseCopilotUsage(COPILOT_FIXTURE, NOW_ISO);
  assert.equal(provider.id, "github-copilot");
  assert.equal(provider.status, "ok");
  assert.deepEqual(provider.windows.map((w) => w.key), ["monthly"]);
  assert.equal(provider.windows[0].remainingPercent, 58);
  assert.equal(provider.windows[0].label, "Monthly");
  assert.equal(provider.windows[0].scope, undefined);

  const camel = parseCopilotUsage({
    quotaSnapshots: {
      premiumInteractions: { entitlement: 0, percentRemaining: 0 },
      chat: { percentRemaining: 75, resets_at: "2026-12-20T00:00:00Z" },
    },
  }, NOW_ISO);
  assert.equal(camel.status, "ok");
  assert.equal(camel.windows[0].remainingPercent, 75);
  assert.equal(camel.windows[0].scope, "chat");
  assert.equal(camel.windows[0].resetsAt, "2026-12-20T00:00:00.000Z");
  assert.equal(parseCopilotUsage({}, NOW_ISO).reason, "copilot-no-data");
  assert.equal(parseCopilotUsage(null, NOW_ISO).reason, "copilot-invalid-response");
});

test("Copilot parser handles premium_models, token billing, Free chat, Business unlimited and resets", () => {
  // premium_models wins over premium_interactions.
  const preferred = parseCopilotUsage({
    quota_reset_date: "2027-01-01",
    quota_snapshots: {
      premium_models: { entitlement: 1000, remaining: 800 },
      premium_interactions: { entitlement: 300, percent_remaining: 10 },
    },
  }, NOW_ISO);
  assert.equal(preferred.windows[0].remainingPercent, 80);
  assert.equal(preferred.windows[0].resetsAt, "2027-01-01T00:00:00.000Z");

  // Student token-based billing derives % from remaining/entitlement and quota_reset_date_utc.
  const student = parseCopilotUsage({
    copilot_plan: "student",
    token_based_billing: true,
    quota_reset_date_utc: "2027-01-01T00:00:00Z",
    quota_snapshots: {
      premium_interactions: {
        entitlement: 200,
        remaining: 150,
        quota_remaining: 150,
        token_based_billing: true,
        credits_used: 50,
      },
    },
  }, NOW_ISO);
  assert.equal(student.status, "ok");
  assert.equal(student.windows[0].key, "monthly");
  assert.equal(student.windows[0].remainingPercent, 75);
  assert.equal(student.windows[0].resetsAt, "2027-01-01T00:00:00.000Z");

  // Overage (negative remaining) clamps instead of inventing negative percentages.
  const overage = parseCopilotUsage({
    token_based_billing: true,
    quota_snapshots: {
      premium_interactions: {
        entitlement: 200,
        remaining: -10,
        percent_remaining: 0,
        token_based_billing: true,
        credits_used: 210,
      },
    },
  }, NOW_ISO);
  assert.equal(overage.windows[0].remainingPercent, 0);
  assert.equal(overage.windows[0].limited, true);

  // Free plan: placeholder premium -> chat fallback with explicit chat scope.
  const free = parseCopilotUsage({
    quota_reset_date: "2027-01-01",
    quota_snapshots: {
      premium_interactions: { has_quota: false, entitlement: 0, remaining: 0, unlimited: false },
      chat: { entitlement: 200, remaining: 150, percent_remaining: 75, unlimited: false },
      completions: { entitlement: 2000, remaining: 1800, percent_remaining: 90, unlimited: false },
    },
  }, NOW_ISO);
  assert.equal(free.status, "ok");
  assert.deepEqual(free.windows.map((w) => [w.key, w.scope, w.remainingPercent]), [
    ["monthly", "chat", 75],
  ]);

  // Business/Enterprise unlimited snapshot with credits_used is honest, never a fake %.
  const business = parseCopilotUsage({
    copilot_plan: "business",
    token_based_billing: true,
    quota_reset_date: "2027-01-01",
    quota_snapshots: {
      chat: { unlimited: true, token_based_billing: true, credits_used: 0, entitlement: 0, percent_remaining: 100 },
      completions: { unlimited: true, token_based_billing: true, credits_used: 0, entitlement: 0, percent_remaining: 100 },
      premium_interactions: {
        unlimited: true,
        token_based_billing: true,
        credits_used: 2111,
        entitlement: 0,
        percent_remaining: 100,
      },
    },
  }, NOW_ISO);
  assert.equal(business.status, "unavailable");
  assert.equal(business.reason, "copilot-unlimited-credits");
  assert.deepEqual(business.windows, []);

  // Token-based plan with no usable numbers only exposes the honest plan-only reason.
  const planOnly = parseCopilotUsage({
    copilot_plan: "business",
    token_based_billing: true,
    quota_snapshots: {
      premium_interactions: { entitlement: 0, token_based_billing: true, unlimited: false },
    },
  }, NOW_ISO);
  assert.equal(planOnly.status, "unavailable");
  assert.equal(planOnly.reason, "copilot-plan-only");

  // Row-level reset_date wins over the root reset date.
  const rowReset = parseCopilotUsage({
    quota_reset_date_utc: "2027-01-01T00:00:00Z",
    quota_snapshots: {
      premium_interactions: { entitlement: 300, percent_remaining: 50, reset_date: "2026-12-20" },
    },
  }, NOW_ISO);
  assert.equal(rowReset.windows[0].resetsAt, "2026-12-20T00:00:00.000Z");

  // Strict numbers: null remaining must not become 0%, and null entitlement must not block a
  // valid percent_remaining. Empty strings/booleans are rejected too.
  const nullRemaining = parseCopilotUsage({
    quota_snapshots: {
      premium_interactions: { entitlement: 300, remaining: null, percent_remaining: null },
    },
  }, NOW_ISO);
  assert.equal(nullRemaining.reason, "copilot-no-data");
  const nullEntitlement = parseCopilotUsage({
    quota_snapshots: {
      premium_interactions: { entitlement: null, percent_remaining: 58 },
    },
  }, NOW_ISO);
  assert.equal(nullEntitlement.status, "ok");
  assert.equal(nullEntitlement.windows[0].remainingPercent, 58);
  assert.equal(nullEntitlement.windows[0].limited, false);
  for (const remaining of [undefined, "", "  ", true, false]) {
    const invalid = parseCopilotUsage({
      quota_snapshots: {
        premium_interactions: { entitlement: 300, remaining },
      },
    }, NOW_ISO);
    assert.equal(invalid.reason, "copilot-no-data", "remaining " + String(remaining));
  }

  // Only the first premium key present is evaluated: unlimited premium_models wins even if
  // premium_interactions has a usable percentage; a present but invalid premium_models does
  // not fall through to premium_interactions.
  const firstUnlimited = parseCopilotUsage({
    quota_snapshots: {
      premium_models: { unlimited: true, credits_used: 2111 },
      premium_interactions: { entitlement: 300, percent_remaining: 58 },
    },
  }, NOW_ISO);
  assert.equal(firstUnlimited.reason, "copilot-unlimited-credits");
  const firstInvalid = parseCopilotUsage({
    quota_snapshots: {
      premium_models: { entitlement: 300, remaining: null },
      premium_interactions: { entitlement: 300, percent_remaining: 58 },
    },
  }, NOW_ISO);
  assert.equal(firstInvalid.reason, "copilot-no-data");
});

test("Copilot opt-in calls the internal usage endpoint with required headers and maps errors", async () => {
  const cred = { type: "oauth", access: "SECRET-COPILOT-TOKEN" };
  const integration = makeIntegration({ "github-copilot": cred });
  const fetchImpl = makeFetch((url, options) => {
    assert.equal(url, COPILOT_USAGE_URL);
    assert.equal(options.headers.Authorization, "token SECRET-COPILOT-TOKEN");
    assert.equal(options.headers["Editor-Version"], "vscode/1.96.2");
    assert.equal(options.headers["X-Github-Api-Version"], "2025-04-01");
    return response(200, COPILOT_FIXTURE);
  });
  const provider = await fetchCopilotProvider({
    integration,
    fetchImpl,
    nowMs: NOW_MS,
    timeoutMs: 1000,
    usageOptIn: true,
  });
  assert.equal(fetchImpl.calls.length, 1);
  assert.equal(provider.status, "ok");
  assert.equal(JSON.stringify(provider).includes("SECRET-COPILOT-TOKEN"), false);

  const run = (status, body) => fetchCopilotProvider({
    integration: makeIntegration({ "github-copilot": cred }),
    fetchImpl: makeFetch(() => response(status, body)),
    nowMs: NOW_MS,
    timeoutMs: 1000,
    usageOptIn: true,
  });
  assert.equal((await run(401, { message: "SECRET" })).reason, "copilot-unauthorized");
  assert.equal((await run(403, { message: "SECRET" })).reason, "copilot-unauthorized");
  assert.equal((await run(429, { message: "SECRET" })).reason, "copilot-rate-limited");
  assert.equal((await run(500, { message: "SECRET" })).reason, "copilot-http-error");
  assert.equal((await run(400, { message: "SECRET" })).reason, "copilot-request-rejected");
  assert.equal((await run(200, "not json")).reason, "copilot-invalid-response");
});

test("scoped daily/weekly/monthly windows validate through sanitiser and RPC schema", () => {
  const provider = sanitizeProvider(parseGeminiUsage(GEMINI_QUOTA_FIXTURE, NOW_ISO));
  assert.equal(provider.windows[0].key, "daily");
  assert.equal(provider.windows[0].label, "Daily");
  assert.equal(provider.windows[0].scope, "Flash");

  const scoped = sanitizeProvider({
    id: "anthropic",
    status: "ok",
    windows: [
      { key: "weekly", scope: "Fable", remainingPercent: 10 },
      { key: "weekly", scope: "Opus", remainingPercent: 20 },
      { key: "weekly", remainingPercent: 30 },
      { key: "weekly", scope: "Fable", remainingPercent: 99 },
      { key: "monthly", scope: "usage_credits", remainingPercent: 40 },
      { key: "weekly", scope: "bad/scope!", remainingPercent: 50 },
    ],
  });
  assert.deepEqual(scoped.windows.map((w) => [w.key, w.scope || null, w.remainingPercent]), [
    ["weekly", null, 30],
    ["weekly", "Fable", 10],
    ["weekly", "Opus", 20],
    ["monthly", "usage_credits", 40],
  ]);

  const snapshot = sanitizeSnapshot({
    schema: 1,
    fetchedAt: NOW_ISO,
    stale: false,
    providers: [
      sanitizeProvider(parseAnthropicUsage(ANTHROPIC_FIXTURE, NOW_ISO)),
      sanitizeProvider(parseCopilotUsage(COPILOT_FIXTURE, NOW_ISO)),
      provider,
      scoped,
    ],
  });
  assert.deepEqual(snapshot.providers.map((p) => p.id), ["anthropic", "gemini", "github-copilot"]);
  assert.equal(checkSnapshotOutput(snapshot), null);

  const valid = sanitizeSnapshot({
    schema: 1,
    fetchedAt: NOW_ISO,
    stale: false,
    providers: [scoped],
  }).providers[0];
  assert.equal(checkSnapshotOutput(sanitizeSnapshot({ schema: 1, fetchedAt: NOW_ISO, stale: false, providers: [valid] })), null);
  const badScope = { ...valid, windows: [{ ...valid.windows[0], scope: "bad/scope!" }] };
  assert.match(checkSnapshotOutput({ schema: 1, fetchedAt: NOW_ISO, stale: false, providers: [badScope] }), /scope/);
  const longScope = { ...valid, windows: [{ ...valid.windows[0], scope: "x".repeat(41) }] };
  assert.match(checkSnapshotOutput({ schema: 1, fetchedAt: NOW_ISO, stale: false, providers: [longScope] }), /scope/);
});
