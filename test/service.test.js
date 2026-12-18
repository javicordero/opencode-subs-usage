import test from "node:test";
import assert from "node:assert/strict";
import { createQuotaService } from "../src/service.js";
import { createHandlers } from "../src/handlers.js";
import { GO_FIXTURE, WHAM_FIXTURE, makeClock, makeFetch, makeIntegration, response } from "./support/helpers.js";

const GO_CRED = {
  type: "oauth",
  access: "SECRET-GO-TOKEN",
  metadata: { orgID: "SECRET-ORG-ID", email: "person@example.com" },
};
const OPENAI_TS_CRED = {
  type: "oauth",
  methodID: "chatgpt-token-sharing",
  access: "SECRET-OPENAI-TOKEN",
  metadata: { email: "person@example.com" },
};

function goFetch(handler) {
  return makeFetch((url, options, count) => {
    if (url.includes("chatgpt.com")) throw new Error("OpenAI token-sharing must not call network");
    if (!url.includes("opencode.ai/zen/go/v1/usage")) throw new Error("unexpected url " + url);
    assert.equal(options.headers.Authorization, "Bearer SECRET-GO-TOKEN");
    assert.equal(options.headers["x-opencode-org-id"], "SECRET-ORG-ID");
    return handler ? handler(url, options, count) : response(200, GO_FIXTURE);
  });
}

function baseOptions(overrides = {}) {
  const clock = makeClock();
  return {
    clock,
    options: {
      integration: makeIntegration({ opencode: GO_CRED, openai: OPENAI_TS_CRED }),
      fetchImpl: goFetch(),
      now: clock.now,
      ttlMs: 60_000,
      timeoutMs: 1000,
      readCodexAuth: async () => null,
      env: {},
      ...overrides,
    },
  };
}

test("service returns sanitised snapshot with Go data and OpenAI token-sharing unavailable", async () => {
  const { options } = baseOptions();
  const service = createQuotaService(options);
  const snapshot = await service.get({});
  assert.equal(snapshot.schema, 1);
  assert.equal(snapshot.providers.length, 5);
  assert.equal(snapshot.providers[0].id, "openai");
  assert.equal(snapshot.providers[0].status, "unavailable");
  assert.equal(snapshot.providers[0].reason, "token-sharing-unsupported");
  const go = snapshot.providers[1];
  assert.equal(go.id, "opencode-go");
  assert.equal(go.status, "ok");
  assert.equal(go.windows.length, 3);
  assert.equal(go.windows[0].remainingPercent, 57.5);
  assert.equal(snapshot.providers[2].id, "anthropic");
  assert.equal(snapshot.providers[2].status, "unavailable");
  assert.equal(snapshot.providers[2].reason, "not-connected");
  assert.equal(snapshot.providers[3].id, "gemini");
  assert.equal(snapshot.providers[3].reason, "not-connected");
  assert.equal(snapshot.providers[4].id, "github-copilot");
  assert.equal(snapshot.providers[4].reason, "not-connected");
  assert.equal(snapshot.stale, false);
  const text = JSON.stringify(snapshot);
  for (const sensitive of ["SECRET-GO-TOKEN", "SECRET-OPENAI-TOKEN", "SECRET-ORG-ID", "person@example.com"]) {
    assert.equal(text.includes(sensitive), false);
  }
});

test("cache TTL and single-flight avoid hammering the provider", async () => {
  let release;
  const gate = new Promise((resolve) => {
    release = resolve;
  });
  let fetchStarted;
  const started = new Promise((resolve) => {
    fetchStarted = resolve;
  });
  let count = 0;
  const clock = makeClock();
  const service = createQuotaService({
    integration: makeIntegration({ opencode: GO_CRED, openai: OPENAI_TS_CRED }),
    fetchImpl: makeFetch(async () => {
      count += 1;
      fetchStarted();
      await gate;
      return response(200, GO_FIXTURE);
    }),
    now: clock.now,
    ttlMs: 60_000,
    timeoutMs: 1000,
    readCodexAuth: async () => null,
  });
  const p1 = service.get({});
  const p2 = service.get({});
  const p3 = service.get({ refresh: true });
  await started;
  assert.equal(count, 1);
  release();
  const [s1, s2, s3] = await Promise.all([p1, p2, p3]);
  assert.deepEqual(s1, s2);
  assert.deepEqual(s2, s3);
  assert.equal(count, 1);

  // Inside the TTL: cached, no fetch.
  await service.get({});
  assert.equal(count, 1);

  // Forced refresh bypasses the TTL.
  await service.get({ refresh: true });
  assert.equal(count, 2);

  // TTL expiry refreshes again.
  clock.advance(60_001);
  await service.get({});
  assert.equal(count, 3);
});

test("last good data is retained with stale flag and sanitised reason after failure", async () => {
  const clock = makeClock();
  let mode = "ok";
  const service = createQuotaService({
    integration: makeIntegration({ opencode: GO_CRED, openai: OPENAI_TS_CRED }),
    fetchImpl: goFetch(() => {
      if (mode === "ok") return response(200, GO_FIXTURE);
      return response(500, { error: { message: "SECRET-BODY person@example.com" } });
    }),
    now: clock.now,
    ttlMs: 1000,
    timeoutMs: 500,
    readCodexAuth: async () => null,
  });
  const good = await service.get({});
  assert.equal(good.stale, false);
  assert.equal(good.providers[1].status, "ok");
  clock.advance(2000);
  mode = "fail";
  const stale = await service.get({});
  assert.equal(stale.stale, true);
  assert.equal(stale.providers[1].status, "ok");
  assert.equal(stale.providers[1].stale, true);
  assert.equal(stale.providers[1].reason, "go-http-error");
  assert.deepEqual(stale.providers[1].windows, good.providers[1].windows);
  const staleText = JSON.stringify(stale);
  assert.equal(staleText.includes("SECRET"), false);
  assert.equal(staleText.includes("person@example.com"), false);

  clock.advance(2000);
  mode = "ok";
  const recovered = await service.get({});
  assert.equal(recovered.stale, false);
  assert.equal(recovered.providers[1].stale, false);
  assert.equal(recovered.providers[1].reason, null);
});

test("network error before any good data becomes a sanitised error provider", async () => {
  const service = createQuotaService({
    integration: makeIntegration({ opencode: GO_CRED, openai: OPENAI_TS_CRED }),
    fetchImpl: goFetch(() => {
      throw new Error("socket hang up SECRET-GO-TOKEN");
    }),
    now: makeClock().now,
    ttlMs: 60_000,
    timeoutMs: 500,
    readCodexAuth: async () => null,
  });
  const snapshot = await service.get({});
  assert.equal(snapshot.providers[1].status, "error");
  assert.equal(snapshot.providers[1].reason, "go-network");
  assert.equal(snapshot.providers[1].stale, false);
  assert.equal(snapshot.stale, false);
  assert.equal(JSON.stringify(snapshot).includes("SECRET"), false);
});

test("timeouts and HTTP statuses map to stable reason codes", async () => {
  const { options } = baseOptions({
    fetchImpl: makeFetch((url, fetchOptions) => {
      return new Promise((_, reject) => {
        if (fetchOptions.signal) {
          fetchOptions.signal.addEventListener("abort", () => {
            const error = new Error("aborted");
            error.name = "AbortError";
            reject(error);
          });
        }
      });
    }),
    timeoutMs: 20,
  });
  const service = createQuotaService(options);
  const snapshot = await service.get({});
  assert.equal(snapshot.providers[1].reason, "go-timeout");

  const service403 = createQuotaService({
    integration: makeIntegration({ opencode: GO_CRED, openai: OPENAI_TS_CRED }),
    fetchImpl: goFetch(() => response(403, { type: "error", error: { type: "EntitlementError" } })),
    now: makeClock().now,
    ttlMs: 60_000,
    timeoutMs: 500,
    readCodexAuth: async () => null,
  });
  const notSubscribed = await service403.get({});
  assert.equal(notSubscribed.providers[1].status, "unavailable");
  assert.equal(notSubscribed.providers[1].reason, "go-not-subscribed");

  const service401 = createQuotaService({
    integration: makeIntegration({ opencode: GO_CRED, openai: OPENAI_TS_CRED }),
    fetchImpl: goFetch(() => response(401, { error: { code: "api_key_expired" } })),
    now: makeClock().now,
    ttlMs: 60_000,
    timeoutMs: 500,
    readCodexAuth: async () => null,
  });
  const unauthorized = await service401.get({});
  assert.equal(unauthorized.providers[1].status, "error");
  assert.equal(unauthorized.providers[1].reason, "go-unauthorized");
});

test("handlers sanitise output and contain unexpected service failures", async () => {
  const service = { async get() { throw new Error("internal SECRET"); } };
  const handlers = createHandlers(service, { now: () => Date.parse("2026-12-17T12:00:00.000Z") });
  const out = await handlers.get({});
  assert.equal(out.schema, 1);
  assert.equal(out.providers.length, 5);
  assert.equal(out.providers[0].reason, "unknown");
  assert.equal(out.providers[1].reason, "unknown");
  assert.equal(out.providers[4].id, "github-copilot");
  assert.equal(out.providers[4].reason, "unknown");
  assert.equal(JSON.stringify(out).includes("SECRET"), false);
});

test("OpenAI token-sharing/API key make no network call by default, even with a Codex auth reader", async () => {
  let readerCalls = 0;
  const { clock, options } = baseOptions({
    readCodexAuth: async () => {
      readerCalls += 1;
      return { accessToken: "codex-secret", accountId: "acct-codex" };
    },
  });
  const service = createQuotaService(options);
  const snapshot = await service.get({});
  assert.equal(snapshot.providers[0].status, "unavailable");
  assert.equal(snapshot.providers[0].reason, "token-sharing-unsupported");
  assert.equal(readerCalls, 0);
  assert.equal(JSON.stringify(snapshot).includes("codex-secret"), false);

  // API key: active() reports method key, so resolve() is never called for OpenAI.
  const resolveCalls = [];
  const integration = {
    connection: {
      async active(id) {
        if (id === "openai") return { type: "credential", id: "openai", label: "OpenAI", method: "key" };
        if (id === "opencode") return { type: "credential", id: "opencode", label: "Default", method: "oauth" };
        return undefined;
      },
      async resolve(connection) {
        resolveCalls.push(connection.id);
        if (connection.id === "openai") throw new Error("resolve must not be called for API key OpenAI");
        return GO_CRED;
      },
    },
  };
  let fetchCount = 0;
  const apiKeyService = createQuotaService({
    integration,
    fetchImpl: makeFetch((url) => {
      fetchCount += 1;
      assert.equal(url.includes("chatgpt.com"), false);
      return response(200, GO_FIXTURE);
    }),
    now: clock.now,
    ttlMs: 60_000,
    timeoutMs: 1000,
    env: {},
    readCodexAuth: async () => {
      readerCalls += 1;
      return { accessToken: "codex-secret", accountId: "acct-codex" };
    },
  });
  const apiSnapshot = await apiKeyService.get({});
  assert.equal(apiSnapshot.providers[0].status, "unavailable");
  assert.equal(apiSnapshot.providers[0].reason, "api-key-unsupported");
  assert.equal(fetchCount, 1);
  assert.equal(resolveCalls.includes("openai"), false);
  assert.equal(readerCalls, 0);
});

test("Codex CLI fallback works only with explicit opt-in (option or env)", async () => {
  const fetchImpl = makeFetch((url, options) => {
    if (url.includes("opencode.ai")) return response(200, GO_FIXTURE);
    if (url.includes("chatgpt.com")) {
      assert.equal(options.headers.Authorization, "Bearer codex-secret-access");
      assert.equal(options.headers["ChatGPT-Account-Id"], "acct-codex");
      return response(200, WHAM_FIXTURE);
    }
    throw new Error("unexpected url");
  });
  let readerCalls = 0;
  const service = createQuotaService({
    integration: makeIntegration({ opencode: GO_CRED, openai: OPENAI_TS_CRED }),
    fetchImpl,
    now: makeClock().now,
    ttlMs: 60_000,
    timeoutMs: 1000,
    env: { OPENCODE_SUBS_USAGE_CODEX_CLI: "1" },
    readCodexAuth: async () => {
      readerCalls += 1;
      return { accessToken: "codex-secret-access", accountId: "acct-codex" };
    },
  });
  const snapshot = await service.get({});
  assert.equal(readerCalls, 1);
  assert.equal(snapshot.providers[0].status, "ok");
  assert.equal(snapshot.providers[0].windows.length, 2);
  const text = JSON.stringify(snapshot);
  assert.equal(text.includes("codex-secret-access"), false);
  assert.equal(text.includes("acct-codex"), false);
});

test("Codex CLI opt-in accepts the legacy env alias and prefers the new env var", async () => {
  const makeService = (env) => {
    let readerCalls = 0;
    const service = createQuotaService({
      integration: makeIntegration({ opencode: GO_CRED, openai: OPENAI_TS_CRED }),
      fetchImpl: makeFetch((url) => {
        if (url.includes("opencode.ai")) return response(200, GO_FIXTURE);
        if (url.includes("chatgpt.com")) return response(200, WHAM_FIXTURE);
        throw new Error("unexpected url");
      }),
      now: makeClock().now,
      ttlMs: 60_000,
      timeoutMs: 1000,
      env,
      readCodexAuth: async () => {
        readerCalls += 1;
        return { accessToken: "codex-secret-access", accountId: "acct-codex" };
      },
    });
    return { service, readerCalls: () => readerCalls };
  };

  const legacy = makeService({ OPENCODE_SUBS_QUOTA_CODEX_CLI: "1" });
  const legacySnapshot = await legacy.service.get({});
  assert.equal(legacy.readerCalls(), 1);
  assert.equal(legacySnapshot.providers[0].status, "ok");

  const primaryDisables = makeService({
    OPENCODE_SUBS_USAGE_CODEX_CLI: "0",
    OPENCODE_SUBS_QUOTA_CODEX_CLI: "1",
  });
  const disabledSnapshot = await primaryDisables.service.get({});
  assert.equal(primaryDisables.readerCalls(), 0);
  assert.equal(disabledSnapshot.providers[0].status, "unavailable");
  assert.equal(disabledSnapshot.providers[0].reason, "token-sharing-unsupported");

  const primaryEnables = makeService({
    OPENCODE_SUBS_USAGE_CODEX_CLI: "1",
    OPENCODE_SUBS_QUOTA_CODEX_CLI: "0",
  });
  const enabledSnapshot = await primaryEnables.service.get({});
  assert.equal(primaryEnables.readerCalls(), 1);
  assert.equal(enabledSnapshot.providers[0].status, "ok");
});

test("OpenAI no-network classification is cached across TTL refreshes and expires", async () => {
  const clock = makeClock();
  const integration = makeIntegration({ opencode: GO_CRED, openai: OPENAI_TS_CRED });
  let fetches = 0;
  const service = createQuotaService({
    integration,
    fetchImpl: makeFetch((url) => {
      fetches += 1;
      assert.equal(url.includes("chatgpt.com"), false);
      return response(200, GO_FIXTURE);
    }),
    now: clock.now,
    ttlMs: 1000,
    timeoutMs: 500,
    readCodexAuth: async () => null,
  });
  const openaiResolves = () => integration.calls.filter(([kind, id]) => kind === "resolve" && id === "openai").length;
  await service.get({});
  assert.equal(openaiResolves(), 1);
  clock.advance(2000);
  await service.get({});
  assert.equal(fetches, 2);
  assert.equal(openaiResolves(), 1); // cached token-sharing classification: no resolve() again
  clock.advance(5 * 60_000 + 1);
  await service.get({});
  assert.equal(openaiResolves(), 2); // bounded cache refreshes eventually
});

test("authentication errors are not served as stale last-good data", async () => {
  const clock = makeClock();
  let mode = "ok";
  const service = createQuotaService({
    integration: makeIntegration({ opencode: GO_CRED, openai: OPENAI_TS_CRED }),
    fetchImpl: goFetch(() => {
      if (mode === "ok") return response(200, GO_FIXTURE);
      if (mode === "401") return response(401, { error: { code: "api_key_expired", message: "SECRET" } });
      return response(429, { error: { message: "SECRET" } });
    }),
    now: clock.now,
    ttlMs: 1000,
    timeoutMs: 500,
    readCodexAuth: async () => null,
  });
  await service.get({});
  clock.advance(2000);
  mode = "401";
  const authError = await service.get({});
  assert.equal(authError.providers[1].status, "error");
  assert.equal(authError.providers[1].reason, "go-unauthorized");
  assert.equal(authError.providers[1].stale, false);
  assert.deepEqual(authError.providers[1].windows, []);
  assert.equal(authError.stale, false);

  clock.advance(2000);
  mode = "ok";
  await service.get({});
  clock.advance(2000);
  mode = "429";
  const transient = await service.get({});
  assert.equal(transient.providers[1].status, "ok");
  assert.equal(transient.providers[1].stale, true);
  assert.equal(transient.providers[1].reason, "go-rate-limited");
  assert.equal(transient.stale, true);
});

test("OpenAI 401/403 clears last good; transient OpenAI errors keep stale data", async () => {
  const clock = makeClock();
  let mode = "ok";
  const legacyCred = { type: "oauth", methodID: "chatgpt-browser", access: "openai-access", metadata: { accountID: "acct" } };
  const service = createQuotaService({
    integration: makeIntegration({ opencode: GO_CRED, openai: legacyCred }),
    fetchImpl: makeFetch((url) => {
      if (url.includes("opencode.ai")) return response(200, GO_FIXTURE);
      if (mode === "ok") return response(200, WHAM_FIXTURE);
      if (mode === "401") return response(401, { error: { message: "SECRET" } });
      return response(503, { error: { message: "SECRET" } });
    }),
    now: clock.now,
    ttlMs: 1000,
    timeoutMs: 500,
    readCodexAuth: async () => null,
  });
  const good = await service.get({});
  assert.equal(good.providers[0].status, "ok");
  clock.advance(2000);
  mode = "401";
  const authError = await service.get({});
  assert.equal(authError.providers[0].status, "error");
  assert.equal(authError.providers[0].reason, "openai-unauthorized");
  assert.equal(authError.providers[0].stale, false);
  assert.deepEqual(authError.providers[0].windows, []);
  assert.equal(authError.stale, false);

  clock.advance(2000);
  mode = "ok";
  await service.get({});
  clock.advance(2000);
  mode = "503";
  const stale = await service.get({});
  assert.equal(stale.providers[0].status, "ok");
  assert.equal(stale.providers[0].stale, true);
  assert.equal(stale.providers[0].reason, "openai-http-error");
  assert.equal(stale.stale, true);
});

test("explicit unavailable clears last good and resolve/active failures are sanitised", async () => {
  const clock = makeClock();
  let mode = "ok";
  const service = createQuotaService({
    integration: makeIntegration({ opencode: GO_CRED, openai: OPENAI_TS_CRED }),
    fetchImpl: goFetch(() => {
      if (mode === "ok") return response(200, GO_FIXTURE);
      if (mode === "entitlement") return response(403, { type: "error", error: { type: "EntitlementError" } });
      return response(500, { error: { message: "SECRET" } });
    }),
    now: clock.now,
    ttlMs: 1000,
    timeoutMs: 500,
    readCodexAuth: async () => null,
  });
  await service.get({});
  clock.advance(2000);
  mode = "entitlement";
  const unavailable = await service.get({});
  assert.equal(unavailable.providers[1].status, "unavailable");
  assert.equal(unavailable.providers[1].reason, "go-not-subscribed");
  clock.advance(2000);
  mode = "500";
  const after = await service.get({});
  assert.equal(after.providers[1].status, "error");
  assert.equal(after.providers[1].reason, "go-http-error");
  assert.equal(after.providers[1].stale, false);
  assert.deepEqual(after.providers[1].windows, []);

  const failingIntegration = {
    connection: {
      async active(id) { return { type: "credential", id, method: "oauth" }; },
      async resolve() { throw new Error("SECRET resolve failure"); },
    },
  };
  const failing = createQuotaService({
    integration: failingIntegration,
    fetchImpl: makeFetch(() => { throw new Error("network must not be called"); }),
    now: clock.now,
    ttlMs: 60_000,
    timeoutMs: 500,
    readCodexAuth: async () => null,
  });
  const failed = await failing.get({});
  assert.equal(failed.providers[0].reason, "openai-unauthorized");
  assert.equal(failed.providers[1].reason, "go-unauthorized");
  assert.equal(JSON.stringify(failed).includes("SECRET"), false);

  const noIntegration = createQuotaService({
    integration: null,
    fetchImpl: makeFetch(() => { throw new Error("network must not be called"); }),
    now: clock.now,
    ttlMs: 60_000,
    timeoutMs: 500,
    env: {},
    readCodexAuth: async () => null,
  });
  const none = await noIntegration.get({});
  assert.equal(none.providers[0].status, "unavailable");
  assert.equal(none.providers[0].reason, "not-connected");
  assert.equal(none.providers[1].reason, "not-connected");
});

const ANTHROPIC_CRED = {
  type: "oauth",
  access: "SECRET-ANTHROPIC-TOKEN",
  metadata: { email: "person@example.com" },
};
const GEMINI_CRED = { type: "oauth", access: "SECRET-GEMINI-TOKEN" };
const COPILOT_CRED = { type: "oauth", access: "SECRET-COPILOT-TOKEN" };
const ANTHROPIC_FIXTURE = {
  five_hour: { utilization: 54, resets_at: "2026-12-17T17:00:00Z" },
  seven_day: { utilization: 31, resets_at: "2026-12-24T00:00:00+00:00" },
};
const GEMINI_ASSIST_FIXTURE = { cloudaicompanionProject: "demo-project" };
const GEMINI_QUOTA_FIXTURE = {
  buckets: [
    { modelId: "gemini-pro", remainingFraction: 0.8, resetTime: "2026-12-18T00:00:00Z" },
    { modelId: "gemini-flash", remainingFraction: 0.25, resetTime: "2026-12-18T00:00:00Z" },
  ],
};
const COPILOT_FIXTURE = {
  quota_snapshots: {
    premium_interactions: { entitlement: 300, percent_remaining: 58 },
  },
};

test("new providers detect active connections offline and require opt-in before resolve/network", async () => {
  const clock = makeClock();
  const integration = makeIntegration({
    opencode: GO_CRED,
    openai: OPENAI_TS_CRED,
    anthropic: ANTHROPIC_CRED,
    gemini: GEMINI_CRED,
    "github-copilot": COPILOT_CRED,
  });
  const fetchImpl = makeFetch((url) => {
    if (url.includes("opencode.ai/zen/go/v1/usage")) return response(200, GO_FIXTURE);
    throw new Error("offline detection must not call network: " + url);
  });
  const service = createQuotaService({
    integration,
    fetchImpl,
    now: clock.now,
    ttlMs: 60_000,
    timeoutMs: 1000,
    readCodexAuth: async () => null,
    env: {},
  });
  const snapshot = await service.get({});
  assert.equal(fetchImpl.calls.length, 1);
  for (const id of ["anthropic", "gemini", "github-copilot"]) {
    assert.equal(
      integration.calls.some(([kind, calledId]) => kind === "resolve" && calledId === id),
      false,
      "offline detection must not resolve " + id
    );
  }
  const byId = Object.fromEntries(snapshot.providers.map((p) => [p.id, p]));
  assert.equal(byId.anthropic.status, "unavailable");
  assert.equal(byId.anthropic.reason, "anthropic-usage-opt-in-off");
  assert.equal(byId.gemini.status, "unavailable");
  assert.equal(byId.gemini.reason, "gemini-usage-opt-in-off");
  assert.equal(byId["github-copilot"].status, "unavailable");
  assert.equal(byId["github-copilot"].reason, "copilot-usage-opt-in-off");
  assert.deepEqual(byId.anthropic.windows, []);
  const text = JSON.stringify(snapshot);
  for (const secret of ["SECRET-ANTHROPIC-TOKEN", "SECRET-GEMINI-TOKEN", "SECRET-COPILOT-TOKEN", "person@example.com"]) {
    assert.equal(text.includes(secret), false);
  }
});

test("opt-in providers fetch usage on network, and cache results for at least five minutes", async () => {
  const clock = makeClock();
  const calls = { go: 0, anthropic: 0, geminiLoad: 0, geminiQuota: 0, copilot: 0 };
  const integration = makeIntegration({
    opencode: GO_CRED,
    openai: OPENAI_TS_CRED,
    anthropic: ANTHROPIC_CRED,
    gemini: GEMINI_CRED,
    "github-copilot": COPILOT_CRED,
  });
  const fetchImpl = makeFetch((url, options) => {
    if (url.includes("opencode.ai/zen/go/v1/usage")) {
      calls.go += 1;
      return response(200, GO_FIXTURE);
    }
    if (url.includes("api.anthropic.com/api/oauth/usage")) {
      calls.anthropic += 1;
      assert.equal(options.headers.Authorization, "Bearer SECRET-ANTHROPIC-TOKEN");
      assert.equal(options.headers["anthropic-beta"], "oauth-2025-04-20");
      return response(200, ANTHROPIC_FIXTURE);
    }
    if (url.includes("cloudcode-pa.googleapis.com/v1internal:loadCodeAssist")) {
      calls.geminiLoad += 1;
      assert.equal(options.method, "POST");
      assert.equal(options.headers.Authorization, "Bearer SECRET-GEMINI-TOKEN");
      assert.deepEqual(JSON.parse(options.body), { metadata: { ideType: "GEMINI_CLI", pluginType: "GEMINI" } });
      return response(200, GEMINI_ASSIST_FIXTURE);
    }
    if (url.includes("cloudcode-pa.googleapis.com/v1internal:retrieveUserQuota")) {
      calls.geminiQuota += 1;
      assert.equal(options.method, "POST");
      assert.equal(options.headers.Authorization, "Bearer SECRET-GEMINI-TOKEN");
      assert.deepEqual(JSON.parse(options.body), { project: "demo-project" });
      return response(200, GEMINI_QUOTA_FIXTURE);
    }
    if (url === "https://api.github.com/copilot_internal/user") {
      calls.copilot += 1;
      assert.equal(options.headers.Authorization, "token SECRET-COPILOT-TOKEN");
      return response(200, COPILOT_FIXTURE);
    }
    throw new Error("unexpected url " + url);
  });
  const service = createQuotaService({
    integration,
    fetchImpl,
    now: clock.now,
    ttlMs: 60_000,
    timeoutMs: 1000,
    readCodexAuth: async () => null,
    env: {
      OPENCODE_SUBS_USAGE_ANTHROPIC_USAGE: "1",
      OPENCODE_SUBS_USAGE_GEMINI_USAGE: "1",
      OPENCODE_SUBS_USAGE_COPILOT_USAGE: "1",
    },
  });
  const snapshot = await service.get({});
  const byId = Object.fromEntries(snapshot.providers.map((p) => [p.id, p]));
  assert.equal(byId.anthropic.status, "ok");
  assert.deepEqual(byId.anthropic.windows.map((w) => w.key), ["fiveHour", "weekly"]);
  assert.deepEqual(byId.anthropic.windows.map((w) => w.remainingPercent), [46, 69]);
  assert.equal(byId.anthropic.windows[1].resetsAt, "2026-12-24T00:00:00.000Z");
  assert.equal(byId.gemini.status, "ok");
  assert.deepEqual(byId.gemini.windows.map((w) => w.key), ["daily", "daily"]);
  assert.deepEqual(byId.gemini.windows.map((w) => w.scope), ["Flash", "Pro"]);
  assert.equal(byId.gemini.windows[0].remainingPercent, 25);
  assert.equal(byId.gemini.windows[0].label, "Daily");
  assert.equal(byId.gemini.windows[0].resetsAt, "2026-12-18T00:00:00.000Z");
  assert.equal(byId["github-copilot"].status, "ok");
  assert.deepEqual(byId["github-copilot"].windows.map((w) => w.key), ["monthly"]);
  assert.equal(byId["github-copilot"].windows[0].remainingPercent, 58);
  assert.deepEqual(calls, { go: 1, anthropic: 1, geminiLoad: 1, geminiQuota: 1, copilot: 1 });
  const text = JSON.stringify(snapshot);
  for (const secret of ["SECRET-ANTHROPIC-TOKEN", "SECRET-GEMINI-TOKEN", "SECRET-COPILOT-TOKEN", "demo-project"]) {
    assert.equal(text.includes(secret), false);
  }

  // Blind 60 s refresh refreshes Go/OpenAI but reuses the opt-in providers' cached results.
  clock.advance(60_001);
  await service.get({});
  assert.equal(calls.go, 2);
  assert.equal(calls.anthropic, 1);
  assert.equal(calls.geminiLoad, 1);
  assert.equal(calls.geminiQuota, 1);
  assert.equal(calls.copilot, 1);

  // After five minutes the opt-in providers are queried again.
  clock.advance(240_001);
  await service.get({});
  assert.equal(calls.go, 3);
  assert.equal(calls.anthropic, 2);
  assert.equal(calls.geminiLoad, 2);
  assert.equal(calls.geminiQuota, 2);
  assert.equal(calls.copilot, 2);
});

test("opt-in providers honor 429 Retry-After backoff and keep stale last-good data", async () => {
  const clock = makeClock();
  let mode = "ok";
  const integration = makeIntegration({
    opencode: GO_CRED,
    openai: OPENAI_TS_CRED,
    anthropic: ANTHROPIC_CRED,
  });
  const fetchImpl = makeFetch((url) => {
    if (url.includes("opencode.ai/zen/go/v1/usage")) return response(200, GO_FIXTURE);
    if (url.includes("api.anthropic.com/api/oauth/usage")) {
      if (mode === "ok") return response(200, ANTHROPIC_FIXTURE);
      return response(429, { error: { message: "SECRET-BODY" } }, { "retry-after": "600" });
    }
    throw new Error("unexpected url " + url);
  });
  const service = createQuotaService({
    integration,
    fetchImpl,
    now: clock.now,
    ttlMs: 60_000,
    timeoutMs: 1000,
    readCodexAuth: async () => null,
    env: { OPENCODE_SUBS_USAGE_ANTHROPIC_USAGE: "1" },
  });
  const anthropicCallCount = () => fetchImpl.calls.filter((c) => c.url.includes("api.anthropic.com")).length;
  let snapshot = await service.get({});
  let anthropic = snapshot.providers.find((p) => p.id === "anthropic");
  assert.equal(anthropic.status, "ok");
  assert.equal(anthropicCallCount(), 1);

  clock.advance(5 * 60_000 + 1000);
  mode = "429";
  snapshot = await service.get({});
  anthropic = snapshot.providers.find((p) => p.id === "anthropic");
  assert.equal(anthropic.status, "ok");
  assert.equal(anthropic.stale, true);
  assert.equal(anthropic.reason, "anthropic-rate-limited");
  assert.equal(snapshot.stale, true);
  assert.equal(anthropicCallCount(), 2);
  assert.equal(JSON.stringify(snapshot).includes("SECRET-BODY"), false);

  // Five minutes later the provider cache expires, but Retry-After asked for 600 s: no network.
  clock.advance(5 * 60_000 + 1000);
  snapshot = await service.get({});
  anthropic = snapshot.providers.find((p) => p.id === "anthropic");
  assert.equal(anthropicCallCount(), 2);
  assert.equal(anthropic.status, "ok");
  assert.equal(anthropic.stale, true);
  assert.equal(anthropic.reason, "anthropic-rate-limited");

  // After the 600 s Retry-After window, the provider recovers and clears stale.
  clock.advance(5 * 60_000 + 1000);
  mode = "ok";
  snapshot = await service.get({});
  anthropic = snapshot.providers.find((p) => p.id === "anthropic");
  assert.equal(anthropicCallCount(), 3);
  assert.equal(anthropic.status, "ok");
  assert.equal(anthropic.stale, false);
  assert.equal(anthropic.reason, null);
});

test("opt-in provider cache is invalidated when the active connection identity changes", async () => {
  const clock = makeClock();
  let activeInfo = { type: "credential", id: "anthropic-a", label: "Claude A", method: "oauth" };
  let mode = "ok";
  const resolvedIds = [];
  const integration = {
    calls: [],
    connection: {
      async active(id) {
        if (id === "anthropic") return activeInfo;
        return undefined;
      },
      async resolve(connection) {
        resolvedIds.push(connection && connection.id);
        if (connection.id === "anthropic-a") return { type: "oauth", access: "SECRET-OLD" };
        if (connection.id === "anthropic-b") return { type: "oauth", access: "SECRET-NEW" };
        return undefined;
      },
    },
  };
  const fetchImpl = makeFetch((url, options) => {
    assert.ok(url.includes("api.anthropic.com/api/oauth/usage"));
    if (resolvedIds.at(-1) === "anthropic-a") {
      assert.equal(options.headers.Authorization, "Bearer SECRET-OLD");
    } else {
      assert.equal(options.headers.Authorization, "Bearer SECRET-NEW");
    }
    if (mode === "ok") return response(200, ANTHROPIC_FIXTURE);
    return response(500, { error: { message: "SECRET-BODY" } });
  });
  const service = createQuotaService({
    integration,
    fetchImpl,
    now: clock.now,
    ttlMs: 60_000,
    timeoutMs: 1000,
    readCodexAuth: async () => null,
    env: { OPENCODE_SUBS_USAGE_ANTHROPIC_USAGE: "1" },
  });
  let snapshot = await service.get({});
  let anthropic = snapshot.providers.find((p) => p.id === "anthropic");
  assert.equal(anthropic.status, "ok");
  assert.equal(anthropic.windows[0].remainingPercent, 46);
  assert.deepEqual(resolvedIds, ["anthropic-a"]);
  assert.equal(fetchImpl.calls.length, 1);

  // Switch the active connection within the 5-minute cache window. The old cached quota must not
  // leak, and a transient failure on the new connection must not revive the previous lastGood.
  clock.advance(60_001);
  activeInfo = { type: "credential", id: "anthropic-b", label: "Claude B", method: "oauth" };
  mode = "fail";
  snapshot = await service.get({});
  anthropic = snapshot.providers.find((p) => p.id === "anthropic");
  assert.equal(fetchImpl.calls.length, 2);
  assert.deepEqual(resolvedIds, ["anthropic-a", "anthropic-b"]);
  assert.equal(anthropic.status, "error");
  assert.equal(anthropic.reason, "anthropic-http-error");
  assert.equal(anthropic.stale, false);
  assert.deepEqual(anthropic.windows, []);
  assert.equal(JSON.stringify(snapshot).includes("SECRET"), false);
});

test("401/403/invalid responses clear lastGood for Anthropic, Gemini and Copilot", async () => {
  const cases = [
    {
      id: "anthropic",
      flag: "OPENCODE_SUBS_USAGE_ANTHROPIC_USAGE",
      credKey: "anthropic",
      cred: ANTHROPIC_CRED,
      okBody: ANTHROPIC_FIXTURE,
      unauthorized: "anthropic-unauthorized",
      invalid: "anthropic-invalid-response",
      handle(url, mode) {
        if (mode === "ok") return response(200, ANTHROPIC_FIXTURE);
        if (mode === "401") return response(401, { error: { message: "SECRET" } });
        if (mode === "403") return response(403, { error: { message: "SECRET" } });
        return response(200, "not json");
      },
    },
    {
      id: "gemini",
      flag: "OPENCODE_SUBS_USAGE_GEMINI_USAGE",
      credKey: "gemini",
      cred: GEMINI_CRED,
      unauthorized: "gemini-unauthorized",
      invalid: "gemini-invalid-response",
      handle(url, mode) {
        if (url.includes(":loadCodeAssist")) {
          if (mode === "ok") return response(200, GEMINI_ASSIST_FIXTURE);
          if (mode === "401") return response(401, { error: { message: "SECRET" } });
          if (mode === "403") return response(403, { error: { status: "PERMISSION_DENIED", message: "SECRET" } });
          return response(200, "not json");
        }
        return response(200, GEMINI_QUOTA_FIXTURE);
      },
    },
    {
      id: "github-copilot",
      flag: "OPENCODE_SUBS_USAGE_COPILOT_USAGE",
      credKey: "github-copilot",
      cred: COPILOT_CRED,
      unauthorized: "copilot-unauthorized",
      invalid: "copilot-invalid-response",
      handle(url, mode) {
        if (mode === "ok") return response(200, COPILOT_FIXTURE);
        if (mode === "401") return response(401, { message: "SECRET" });
        if (mode === "403") return response(403, { message: "SECRET" });
        return response(200, "not json");
      },
    },
  ];
  for (const item of cases) {
    const clock = makeClock();
    let mode = "ok";
    const service = createQuotaService({
      integration: makeIntegration({ [item.credKey]: item.cred }),
      fetchImpl: makeFetch((url) => item.handle(url, mode)),
      now: clock.now,
      ttlMs: 60_000,
      timeoutMs: 1000,
      readCodexAuth: async () => null,
      env: { [item.flag]: "1" },
    });
    const read = async () => (await service.get({})).providers.find((p) => p.id === item.id);
    let provider = await read();
    assert.equal(provider.status, "ok", item.id + " initial ok");

    for (const [nextMode, expectedReason] of [
      ["401", item.unauthorized],
      ["403", item.unauthorized],
      ["invalid", item.invalid],
    ]) {
      clock.advance(5 * 60_000 + 1000);
      mode = nextMode;
      provider = await read();
      assert.equal(provider.status, "error", item.id + " " + nextMode + " status");
      assert.equal(provider.reason, expectedReason, item.id + " " + nextMode + " reason");
      assert.equal(provider.stale, false, item.id + " " + nextMode + " stale");
      assert.deepEqual(provider.windows, [], item.id + " " + nextMode + " windows");
      // Recover to a good value before the next failure mode.
      clock.advance(5 * 60_000 + 1000);
      mode = "ok";
      provider = await read();
      assert.equal(provider.status, "ok", item.id + " recover before next mode");
    }
  }
});

test("repeated blind refreshes keep new providers offline when opt-in is off", async () => {
  const clock = makeClock();
  const integration = makeIntegration({
    opencode: GO_CRED,
    openai: OPENAI_TS_CRED,
    anthropic: ANTHROPIC_CRED,
    gemini: GEMINI_CRED,
    "github-copilot": COPILOT_CRED,
  });
  const fetchImpl = makeFetch((url) => {
    if (url.includes("opencode.ai/zen/go/v1/usage")) return response(200, GO_FIXTURE);
    throw new Error("offline opt-out must not call network: " + url);
  });
  const service = createQuotaService({
    integration,
    fetchImpl,
    now: clock.now,
    ttlMs: 60_000,
    timeoutMs: 1000,
    readCodexAuth: async () => null,
    env: {},
  });
  for (let cycle = 0; cycle < 4; cycle += 1) {
    if (cycle > 0) clock.advance(60_001);
    const snapshot = await service.get({});
    for (const [id, prefix] of [
      ["anthropic", "anthropic"],
      ["gemini", "gemini"],
      ["github-copilot", "copilot"],
    ]) {
      assert.equal(
        integration.calls.some(([kind, calledId]) => kind === "resolve" && calledId === id),
        false,
        "cycle " + cycle + " must not resolve " + id
      );
      const provider = snapshot.providers.find((p) => p.id === id);
      assert.equal(provider.status, "unavailable");
      assert.equal(provider.reason, prefix + "-usage-opt-in-off");
      assert.deepEqual(provider.windows, []);
    }
  }
  assert.equal(fetchImpl.calls.length, 4);
  assert.equal(fetchImpl.calls.every((call) => call.url.includes("opencode.ai/zen/go/v1/usage")), true);
});
