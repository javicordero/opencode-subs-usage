import test from "node:test";
import assert from "node:assert/strict";
import { mkdtemp, readFile, rm, stat, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { parseGoUsage } from "../src/providers/opencode-go.js";
import { parseWhamUsage, fetchOpenAiProvider, OPENAI_USAGE_URL } from "../src/providers/openai.js";
import {
  classifyOpenAICredential,
  createCodexAuthReader,
  extractAccountId,
  extractAccountIdFromToken,
} from "../src/credentials.js";
import {
  sanitizeProvider,
  sanitizeSnapshot,
  makeWindow,
  normalizeIsoTime,
  severityForRemaining,
  roundPercent,
} from "../src/dto.js";
import { checkSnapshotOutput, checkGetInput } from "../src/rpc.js";
import { GO_FIXTURE, WHAM_FIXTURE, makeFetch, makeIntegration, response } from "./support/helpers.js";

const NOW_ISO = "2026-12-17T12:00:00.000Z";
const NOW_MS = Date.parse(NOW_ISO);

function fakeJwt(payload) {
  const enc = (obj) => Buffer.from(JSON.stringify(obj)).toString("base64url");
  return enc({ alg: "none" }) + "." + enc(payload) + ".sig";
}

test("Go parser converts used percent to remaining and detects limited windows", () => {
  const provider = parseGoUsage(GO_FIXTURE, NOW_ISO);
  assert.equal(provider.id, "opencode-go");
  assert.equal(provider.status, "ok");
  assert.deepEqual(provider.windows.map((w) => w.key), ["fiveHour", "weekly", "monthly"]);
  assert.deepEqual(provider.windows.map((w) => w.remainingPercent), [57.5, 0, 90]);
  assert.equal(provider.windows[1].limited, true);
  assert.equal(provider.windows[1].severity, "critical");
  assert.equal(provider.windows[0].resetsAt, "2026-12-17T20:00:00.000Z");
  assert.equal(provider.windows[2].resetsAt, "2027-01-01T00:00:00.000Z");
  assert.equal(provider.windows[0].label, "5h");
});

test("Go parser degrades invalid payloads without throwing", () => {
  assert.equal(parseGoUsage(null, NOW_ISO).reason, "go-invalid-response");
  assert.equal(parseGoUsage({ usage: {} }, NOW_ISO).reason, "go-no-data");
  assert.equal(parseGoUsage({ usage: { rolling: { status: "ok", percent: "bad" } } }, NOW_ISO).reason, "go-no-data");
});

test("wham parser extracts 5h/weekly windows, resets and banked reset credits", () => {
  const provider = parseWhamUsage(WHAM_FIXTURE, NOW_ISO, NOW_MS);
  assert.equal(provider.status, "ok");
  assert.deepEqual(provider.windows.map((w) => w.key), ["fiveHour", "weekly"]);
  assert.deepEqual(provider.windows.map((w) => w.remainingPercent), [80, 75]);
  assert.equal(provider.windows[0].resetsAt, new Date(1797530000 * 1000).toISOString());
  assert.equal(provider.windows[1].resetsAt, new Date(NOW_MS + 3600 * 1000).toISOString());
  assert.deepEqual(provider.resets, {
    availableCount: 2,
    expiresAt: ["2026-12-22T00:00:00.000Z", "2026-12-24T00:00:00.000Z"],
  });
  assert.equal(provider.severity, "healthy");
});

test("wham parser handles duplicate durations, unknown durations and per-window limit_reached", () => {
  const duplicate = parseWhamUsage({
    rate_limit: {
      limit_reached: true,
      primary_window: { used_percent: 5, limit_window_seconds: 18000 },
      secondary_window: { used_percent: 90, limit_window_seconds: 18000 },
    },
  }, NOW_ISO, NOW_MS);
  assert.equal(duplicate.windows.length, 1);
  assert.equal(duplicate.windows[0].key, "fiveHour");
  assert.equal(duplicate.windows[0].limited, false);
  assert.equal(duplicate.windows[0].severity, "healthy");
  assert.equal(duplicate.windows[0].remainingPercent, 95);
  assert.equal(duplicate.severity, "healthy");

  const limited = parseWhamUsage({
    rate_limit: {
      primary_window: { used_percent: 50, limit_window_seconds: 18000, limit_reached: true },
    },
  }, NOW_ISO, NOW_MS);
  assert.equal(limited.windows[0].limited, true);
  assert.equal(limited.windows[0].severity, "critical");

  // Missing/unknown durations are discarded instead of guessed positionally.
  const unknown = parseWhamUsage({
    rate_limit: {
      primary_window: { used_percent: 10 },
      secondary_window: { used_percent: 70, limit_window_seconds: 604800 },
    },
  }, NOW_ISO, NOW_MS);
  assert.deepEqual(unknown.windows.map((w) => w.key), ["weekly"]);
  assert.equal(unknown.windows[0].remainingPercent, 30);
  assert.equal(unknown.windows[0].severity, "warning");

  const discarded = parseWhamUsage({
    rate_limit: {
      primary_window: { used_percent: 10, limit_window_seconds: 12345 },
    },
  }, NOW_ISO, NOW_MS);
  assert.equal(discarded.reason, "openai-no-data");
});

test("wham parser supports Pro weekly-only, real 30-day windows and credit-metered spend_control", () => {
  const pro = parseWhamUsage({
    rate_limit: {
      primary_window: null,
      secondary_window: { used_percent: 25, limit_window_seconds: 604800 },
    },
  }, NOW_ISO, NOW_MS);
  assert.deepEqual(pro.windows.map((w) => w.key), ["weekly"]);
  assert.equal(pro.windows[0].remainingPercent, 75);

  // A real 30-day rate window (seconds 2592000 or 2628000) maps to Monthly.
  const thirtyDay = parseWhamUsage({
    rate_limit: {
      primary_window: { used_percent: 30, limit_window_seconds: 2628000 },
    },
  }, NOW_ISO, NOW_MS);
  assert.deepEqual(thirtyDay.windows.map((w) => w.key), ["monthly"]);
  assert.equal(thirtyDay.windows[0].scope, undefined);

  // Credit-metered plans use rate_limit: null + spend_control.individual_limit.
  const credit = parseWhamUsage({
    rate_limit: null,
    spend_control: {
      individual_limit: {
        source: "ai_credits",
        unit: "credit",
        limit: 100,
        used: 40,
        reset_at: "2027-01-01T00:00:00Z",
      },
    },
  }, NOW_ISO, NOW_MS);
  assert.equal(credit.status, "ok");
  assert.deepEqual(credit.windows.map((w) => w.key), ["monthly"]);
  assert.equal(credit.windows[0].scope, "credit_limit");
  assert.equal(credit.windows[0].remainingPercent, 60);
  assert.equal(credit.windows[0].resetsAt, "2027-01-01T00:00:00.000Z");
  assert.equal(credit.windows[0].limited, false);

  const reached = parseWhamUsage({
    rate_limit: null,
    spend_control: {
      reached: true,
      individual_limit: { limit: 100, remaining: 80, reset_at: "2027-01-01T00:00:00Z" },
    },
  }, NOW_ISO, NOW_MS);
  assert.equal(reached.windows[0].remainingPercent, 80);
  assert.equal(reached.windows[0].limited, true);
  assert.equal(reached.windows[0].severity, "critical");

  const unlimited = parseWhamUsage({
    rate_limit: null,
    spend_control: {
      individual_limit: { limit: "unlimited", used_percent: 0 },
    },
  }, NOW_ISO, NOW_MS);
  assert.equal(unlimited.reason, "openai-no-data");

  const derived = parseWhamUsage({
    rate_limit: null,
    spend_control: { individual_limit: { limit: 100, used: 40 } },
  }, NOW_ISO, NOW_MS);
  assert.equal(derived.windows[0].remainingPercent, 60);

  // Without any percentage/ratio there is no honest window to show.
  const noRatio = parseWhamUsage({
    rate_limit: null,
    spend_control: { individual_limit: { limit: 100 } },
  }, NOW_ISO, NOW_MS);
  assert.equal(noRatio.reason, "openai-no-data");
});

test("wham parser errors on malformed and empty payloads", () => {
  assert.equal(parseWhamUsage(null, NOW_ISO, NOW_MS).reason, "openai-invalid-response");
  assert.equal(parseWhamUsage({}, NOW_ISO, NOW_MS).reason, "openai-invalid-response");
  assert.equal(parseWhamUsage({ rate_limit: {} }, NOW_ISO, NOW_MS).reason, "openai-no-data");
});

test("severity thresholds, rounding and timestamp normalisation", () => {
  assert.equal(severityForRemaining(80), "healthy");
  assert.equal(severityForRemaining(30), "warning");
  assert.equal(severityForRemaining(10), "critical");
  assert.equal(severityForRemaining(80, true), "critical");
  assert.equal(roundPercent(140), 100);
  assert.equal(roundPercent(-3), 0);
  assert.equal(roundPercent(12.345), 12.3);
  assert.equal(normalizeIsoTime(1797530000), new Date(1797530000 * 1000).toISOString());
  assert.equal(normalizeIsoTime(1797530000000), new Date(1797530000000).toISOString());
  assert.equal(normalizeIsoTime("not a date"), null);
  assert.equal(normalizeIsoTime("1990-01-01T00:00:00Z"), null);
  assert.equal(makeWindow({ key: "weekly", usedPercent: 85, resetsAt: "2026-12-20T00:00:00Z" }).remainingPercent, 15);
});

test("OpenAI token-sharing credential is classified and never calls the network", async () => {
  const secretToken = "SECRET-OPENAI-ACCESS-TOKEN";
  const secretRefresh = "SECRET-OPENAI-REFRESH-TOKEN";
  const email = "private-person@example.com";
  const cred = {
    type: "oauth",
    methodID: "chatgpt-token-sharing",
    access: secretToken,
    refresh: secretRefresh,
    metadata: { email, clientID: "cid", scopes: ["chatgpt.tokens.use.direct"] },
  };
  assert.equal(classifyOpenAICredential(cred).kind, "token-sharing");
  const integration = makeIntegration({ openai: cred });
  const fetchImpl = makeFetch(() => {
    throw new Error("network must not be called");
  });
  const provider = await fetchOpenAiProvider({
    integration,
    fetchImpl,
    nowMs: NOW_MS,
    timeoutMs: 1000,
    readCodexAuth: async () => null,
  });
  assert.equal(fetchImpl.calls.length, 0);
  assert.equal(provider.status, "unavailable");
  assert.equal(provider.reason, "token-sharing-unsupported");
  const snapshot = sanitizeSnapshot({
    schema: 1,
    fetchedAt: NOW_ISO,
    stale: false,
    providers: [
      sanitizeProvider(provider),
      sanitizeProvider(parseGoUsage(GO_FIXTURE, NOW_ISO)),
    ],
  });
  const serialized = JSON.stringify(snapshot);
  for (const sensitive of [secretToken, secretRefresh, email, "cid"]) {
    assert.equal(serialized.includes(sensitive), false);
  }
  assert.equal(checkSnapshotOutput(snapshot), null);
});

test("OpenAI API key and missing account id are unavailable without network calls", async () => {
  for (const [cred, reason] of [
    [{ type: "key", key: "sk-secret" }, "api-key-unsupported"],
    [{ type: "oauth", methodID: "chatgpt-browser", access: fakeJwt({ aud: "api" }) }, "missing-account-id"],
  ]) {
    const fetchImpl = makeFetch(() => {
      throw new Error("network must not be called");
    });
    const provider = await fetchOpenAiProvider({
      integration: makeIntegration({ openai: cred }),
      fetchImpl,
      nowMs: NOW_MS,
      timeoutMs: 1000,
      readCodexAuth: async () => null,
    });
    assert.equal(fetchImpl.calls.length, 0);
    assert.equal(provider.status, "unavailable");
    assert.equal(provider.reason, reason);
  }
});

test("legacy Codex OAuth resolves account id from metadata or JWT and calls wham/usage", async () => {
  const access = fakeJwt({
    "https://api.openai.com/auth": { chatgpt_account_id: "acct-from-jwt" },
  });
  const cred = { type: "oauth", methodID: "chatgpt-browser", access, metadata: {} };
  assert.equal(extractAccountIdFromToken(access), "acct-from-jwt");
  assert.equal(extractAccountId({ type: "oauth", access, metadata: { accountID: "acct-meta" } }), "acct-meta");

  const fetchImpl = makeFetch((url, options) => {
    assert.equal(url, OPENAI_USAGE_URL);
    assert.equal(options.headers.Authorization, "Bearer " + access);
    assert.equal(options.headers["ChatGPT-Account-Id"], "acct-from-jwt");
    assert.equal(options.redirect, "error");
    return response(200, WHAM_FIXTURE);
  });
  const provider = await fetchOpenAiProvider({
    integration: makeIntegration({ openai: cred }),
    fetchImpl,
    nowMs: NOW_MS,
    timeoutMs: 1000,
    readCodexAuth: async () => null,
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
  assert.equal(serialized.includes(access), false);
  assert.equal(serialized.includes("acct-from-jwt"), false);
});

test("Codex CLI fallback is opt-in, read-only and used only when explicitly enabled", async () => {
  // Default: disabled, and the file reader is not even touched.
  let touched = 0;
  const disabled = createCodexAuthReader({
    env: { CODEX_HOME: "/tmp/fake-codex" },
    readTextFile: async () => {
      touched += 1;
      return JSON.stringify({ tokens: { access_token: "codex-secret-access", account_id: "acct-codex" } });
    },
  });
  assert.equal(await disabled(), null);
  assert.equal(touched, 0);

  // Env var absent: still disabled by default and the reader is not touched.
  const envAbsent = createCodexAuthReader({
    env: {},
    homedir: () => "/tmp/no-home",
    readTextFile: async () => {
      touched += 1;
      return JSON.stringify({ tokens: { access_token: "codex-secret-access", account_id: "acct-codex" } });
    },
  });
  assert.equal(await envAbsent(), null);
  assert.equal(touched, 0);

  const seen = [];
  const reader = createCodexAuthReader({
    env: { CODEX_HOME: "/tmp/fake-codex", OPENCODE_SUBS_USAGE_CODEX_CLI: "1" },
    readTextFile: async (path) => {
      seen.push(path);
      return JSON.stringify({ tokens: { access_token: "codex-secret-access", account_id: "acct-codex" } });
    },
  });
  const auth = await reader();
  assert.equal(seen[0], "/tmp/fake-codex/auth.json");
  assert.equal(auth.accessToken, "codex-secret-access");
  assert.equal(auth.accountId, "acct-codex");

  // Deprecated legacy env alias remains accepted while the new variable is undefined.
  const legacySeen = [];
  const legacyReader = createCodexAuthReader({
    env: { CODEX_HOME: "/tmp/fake-codex", OPENCODE_SUBS_QUOTA_CODEX_CLI: "1" },
    readTextFile: async (path) => {
      legacySeen.push(path);
      return JSON.stringify({ tokens: { access_token: "codex-secret-access", account_id: "acct-codex" } });
    },
  });
  const legacyAuth = await legacyReader();
  assert.equal(legacySeen[0], "/tmp/fake-codex/auth.json");
  assert.equal(legacyAuth.accountId, "acct-codex");

  // Precedence: when both are defined, the new variable wins in both directions.
  let precedenceTouched = 0;
  const precedenceDisable = createCodexAuthReader({
    env: {
      CODEX_HOME: "/tmp/fake-codex",
      OPENCODE_SUBS_USAGE_CODEX_CLI: "0",
      OPENCODE_SUBS_QUOTA_CODEX_CLI: "1",
    },
    readTextFile: async () => {
      precedenceTouched += 1;
      return JSON.stringify({ tokens: { access_token: "codex-secret-access", account_id: "acct-codex" } });
    },
  });
  assert.equal(await precedenceDisable(), null);
  assert.equal(precedenceTouched, 0);

  const precedenceEnable = createCodexAuthReader({
    env: {
      CODEX_HOME: "/tmp/fake-codex",
      OPENCODE_SUBS_USAGE_CODEX_CLI: "1",
      OPENCODE_SUBS_QUOTA_CODEX_CLI: "0",
    },
    readTextFile: async () => JSON.stringify({ tokens: { access_token: "codex-secret-access", account_id: "acct-codex" } }),
  });
  assert.equal((await precedenceEnable()).accountId, "acct-codex");

  const missing = createCodexAuthReader({
    env: { OPENCODE_SUBS_USAGE_CODEX_CLI: "1" },
    homedir: () => "/tmp/no-home",
    readTextFile: async () => {
      throw new Error("ENOENT");
    },
  });
  assert.equal(await missing(), null);

  // Opt-in on but no auth.json: provider remains unavailable with a reason and no network.
  const missingFetch = makeFetch(() => {
    throw new Error("network must not be called");
  });
  const missingProvider = await fetchOpenAiProvider({
    integration: makeIntegration({ openai: { type: "oauth", methodID: "chatgpt-token-sharing", access: "x" } }),
    fetchImpl: missingFetch,
    nowMs: NOW_MS,
    timeoutMs: 1000,
    readCodexAuth: missing,
    codexCliOptIn: true,
  });
  assert.equal(missingFetch.calls.length, 0);
  assert.equal(missingProvider.status, "unavailable");
  assert.equal(missingProvider.reason, "token-sharing-unsupported");

  const noneIntegration = {
    connection: {
      async active() {
        return undefined;
      },
      async resolve() {
        throw new Error("resolve must not be called without an active connection");
      },
    },
  };
  const noneProvider = await fetchOpenAiProvider({
    integration: noneIntegration,
    fetchImpl: missingFetch,
    nowMs: NOW_MS,
    timeoutMs: 1000,
    readCodexAuth: missing,
    codexCliOptIn: true,
  });
  assert.equal(missingFetch.calls.length, 0);
  assert.equal(noneProvider.status, "unavailable");
  assert.equal(noneProvider.reason, "not-connected");

  // Default provider path: token-sharing with a reader available still makes no network call
  // unless codexCliOptIn is true, and never calls the reader.
  let readerCalls = 0;
  const noNet = makeFetch(() => {
    throw new Error("network must not be called");
  });
  const defaultProvider = await fetchOpenAiProvider({
    integration: makeIntegration({ openai: { type: "oauth", methodID: "chatgpt-token-sharing", access: "x" } }),
    fetchImpl: noNet,
    nowMs: NOW_MS,
    timeoutMs: 1000,
    readCodexAuth: async () => {
      readerCalls += 1;
      return { accessToken: "codex-secret-access", accountId: "acct-codex" };
    },
  });
  assert.equal(noNet.calls.length, 0);
  assert.equal(readerCalls, 0);
  assert.equal(defaultProvider.status, "unavailable");
  assert.equal(defaultProvider.reason, "token-sharing-unsupported");

  // Explicit opt-in: uses the read-only Codex auth file (documented account-mixing risk).
  const fetchImpl = makeFetch((url, options) => {
    assert.equal(options.headers["ChatGPT-Account-Id"], "acct-codex");
    return response(200, WHAM_FIXTURE);
  });
  const provider = await fetchOpenAiProvider({
    integration: makeIntegration({ openai: { type: "oauth", methodID: "chatgpt-token-sharing", access: "x" } }),
    fetchImpl,
    nowMs: NOW_MS,
    timeoutMs: 1000,
    readCodexAuth: async () => ({ accessToken: "codex-secret-access", accountId: "acct-codex" }),
    codexCliOptIn: true,
  });
  assert.equal(fetchImpl.calls.length, 1);
  assert.equal(provider.status, "ok");
  assert.equal(JSON.stringify(provider).includes("codex-secret-access"), false);
  assert.equal(JSON.stringify(provider).includes("acct-codex"), false);
});

test("OpenAI HTTP/error mapping is sanitised and distinguishes retryable failures", async () => {
  async function run(status, body, fetchImplOverride) {
    const fetchImpl = fetchImplOverride || makeFetch(() => response(status, body));
    return fetchOpenAiProvider({
      integration: makeIntegration({
        openai: { type: "oauth", methodID: "chatgpt-browser", access: "tok", metadata: { accountID: "acct" } },
      }),
      fetchImpl,
      nowMs: NOW_MS,
      timeoutMs: 1000,
      readCodexAuth: async () => null,
    });
  }
  assert.equal((await run(401, { error: { message: "SECRET" } })).reason, "openai-unauthorized");
  assert.equal((await run(403, { error: { message: "SECRET" } })).reason, "openai-unauthorized");
  assert.equal((await run(429, { error: { message: "SECRET" } })).reason, "openai-rate-limited");
  assert.equal((await run(500, { error: { message: "SECRET" } })).reason, "openai-http-error");
  assert.equal((await run(400, { error: { message: "SECRET" } })).reason, "openai-request-rejected");
  assert.equal((await run(200, "not json")).reason, "openai-invalid-response");
  const network = await run(0, "", makeFetch(() => {
    throw new Error("socket hang up SECRET");
  }));
  assert.equal(network.reason, "openai-network");
  const timeout = await run(0, "", makeFetch((url, options) => new Promise((_, reject) => {
    options.signal.addEventListener("abort", () => {
      const error = new Error("aborted");
      error.name = "AbortError";
      reject(error);
    });
  })));
  assert.equal(timeout.reason, "openai-timeout");
  for (const p of [network, timeout]) {
    assert.equal(JSON.stringify(p).includes("SECRET"), false);
  }
});

test("Codex CLI auth.json resolves account id from tokens.id_token and checks expiry", async () => {
  const claims = (exp, account) => {
    const payload = {};
    if (exp !== undefined) payload.exp = exp;
    if (account) payload["https://api.openai.com/auth"] = { chatgpt_account_id: account };
    return fakeJwt(payload);
  };
  // tokens.account_id absent: the account claim is only in tokens.id_token.
  const idTokenReader = createCodexAuthReader({
    enabled: true,
    env: { CODEX_HOME: "/tmp/fake-codex" },
    readTextFile: async () => JSON.stringify({
      tokens: {
        id_token: claims(Math.floor(NOW_MS / 1000) + 3600, "acct-from-id-token"),
        access_token: claims(Math.floor(NOW_MS / 1000) + 3600, null),
      },
    }),
  });
  const parsed = await idTokenReader();
  assert.equal(parsed.accountId, "acct-from-id-token");
  assert.equal(parsed.expiresAt, (Math.floor(NOW_MS / 1000) + 3600) * 1000);

  // Expired access token: reader returns expiresAt; provider answers without network.
  const expiredReader = createCodexAuthReader({
    enabled: true,
    env: { CODEX_HOME: "/tmp/fake-codex" },
    readTextFile: async () => JSON.stringify({
      tokens: {
        account_id: "acct-codex",
        access_token: claims(Math.floor(NOW_MS / 1000) - 60, "acct-codex"),
      },
    }),
  });
  let fetchCalls = 0;
  const expiredProvider = await fetchOpenAiProvider({
    integration: makeIntegration({ openai: { type: "oauth", methodID: "chatgpt-token-sharing", access: "x" } }),
    fetchImpl: async () => {
      fetchCalls += 1;
      return response(200, WHAM_FIXTURE);
    },
    nowMs: NOW_MS,
    timeoutMs: 1000,
    readCodexAuth: expiredReader,
    codexCliOptIn: true,
  });
  assert.equal(fetchCalls, 0);
  assert.equal(expiredProvider.status, "error");
  assert.equal(expiredProvider.reason, "codex-cli-token-expired");
  assert.equal(JSON.stringify(expiredProvider).includes("acct-codex"), false);

  // Valid (non-expired) token calls wham/usage.
  const validReader = createCodexAuthReader({
    enabled: true,
    env: { CODEX_HOME: "/tmp/fake-codex" },
    readTextFile: async () => JSON.stringify({
      tokens: {
        account_id: "acct-codex",
        access_token: claims(Math.floor(NOW_MS / 1000) + 3600, "acct-codex"),
      },
    }),
  });
  let validCalls = 0;
  const validProvider = await fetchOpenAiProvider({
    integration: makeIntegration({ openai: { type: "oauth", methodID: "chatgpt-token-sharing", access: "x" } }),
    fetchImpl: async (url, options) => {
      validCalls += 1;
      assert.equal(options.headers["ChatGPT-Account-Id"], "acct-codex");
      return response(200, WHAM_FIXTURE);
    },
    nowMs: NOW_MS,
    timeoutMs: 1000,
    readCodexAuth: validReader,
    codexCliOptIn: true,
  });
  assert.equal(validCalls, 1);
  assert.equal(validProvider.status, "ok");
  assert.equal(validProvider.windows.length, 2);

  // Read-only: reading auth.json never writes, refreshes, renames or creates the file.
  const exp = Math.floor(NOW_MS / 1000) + 3600;
  const idToken = claims(exp, "acct-readonly");
  const accessToken = claims(exp, null);
  const dir = await mkdtemp(join(tmpdir(), "subs-usage-codex-"));
  try {
    const authPath = join(dir, "auth.json");
    const original = JSON.stringify({
      tokens: {
        account_id: "acct-readonly",
        id_token: idToken,
        access_token: accessToken,
      },
    });
    await writeFile(authPath, original, { mode: 0o600 });
    const before = await stat(authPath);
    const fileReader = createCodexAuthReader({
      env: { CODEX_HOME: dir, OPENCODE_SUBS_USAGE_CODEX_CLI: "1" },
    });
    const read = await fileReader();
    assert.equal(read.accountId, "acct-readonly");
    assert.equal(read.accessToken, accessToken);
    assert.equal(read.expiresAt, exp * 1000);
    assert.equal(await readFile(authPath, "utf8"), original);
    const after = await stat(authPath);
    assert.equal(after.mtimeMs, before.mtimeMs);
    assert.equal(after.mode & 0o777, before.mode & 0o777);

    // Missing auth.json is ignored and no file is created in CODEX_HOME.
    const absentDir = join(dir, "absent");
    const absentReader = createCodexAuthReader({
      env: { CODEX_HOME: absentDir, OPENCODE_SUBS_USAGE_CODEX_CLI: "1" },
    });
    assert.equal(await absentReader(), null);
    await assert.rejects(readFile(join(absentDir, "auth.json"), "utf8"));
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
});

test("env/non-credential active connections are filtered and never resolved as OAuth", async () => {
  let resolveCalls = 0;
  let fetchCalls = 0;
  const envIntegration = {
    connection: {
      async active(id) {
        if (id === "openai") return { type: "env", name: "OPENAI_API_KEY" };
        return undefined;
      },
      async resolve() {
        resolveCalls += 1;
        return { type: "env" };
      },
    },
  };
  const provider = await fetchOpenAiProvider({
    integration: envIntegration,
    fetchImpl: async () => {
      fetchCalls += 1;
      return response(200, WHAM_FIXTURE);
    },
    nowMs: NOW_MS,
    timeoutMs: 1000,
    readCodexAuth: async () => null,
  });
  assert.equal(resolveCalls, 0);
  assert.equal(fetchCalls, 0);
  assert.equal(provider.status, "unavailable");
  assert.equal(provider.reason, "not-connected");

  // Invalid resolved credential (missing/unknown type) is sanitised as resolve error.
  const invalidResolveIntegration = {
    connection: {
      async active(id) {
        if (id === "openai") return { type: "credential", id: "openai", method: "oauth" };
        return undefined;
      },
      async resolve() {
        return { access: "x" };
      },
    },
  };
  fetchCalls = 0;
  const invalid = await fetchOpenAiProvider({
    integration: invalidResolveIntegration,
    fetchImpl: async () => {
      fetchCalls += 1;
      return response(200, WHAM_FIXTURE);
    },
    nowMs: NOW_MS,
    timeoutMs: 1000,
    readCodexAuth: async () => null,
  });
  assert.equal(fetchCalls, 0);
  assert.equal(invalid.status, "error");
  assert.equal(invalid.reason, "openai-unauthorized");
});

test("wham parser accepts reset-only payloads and relative expiry fields", () => {
  const resetOnly = parseWhamUsage({
    rate_limit_reset_credits: {
      available_count: 2,
      credits: [
        { status: "available", expires_in_seconds: 3600 },
        { status: "available", expires_at: "2026-12-24T00:00:00Z" },
      ],
    },
  }, NOW_ISO, NOW_MS);
  assert.equal(resetOnly.status, "ok");
  assert.deepEqual(resetOnly.windows, []);
  assert.equal(resetOnly.resets.availableCount, 2);
  assert.equal(resetOnly.resets.expiresAt.includes(new Date(NOW_MS + 3600 * 1000).toISOString()), true);
  assert.equal(resetOnly.resets.expiresAt.includes("2026-12-24T00:00:00.000Z"), true);

  assert.equal(parseWhamUsage({ credits: { balance: "1.00" } }, NOW_ISO, NOW_MS).reason, "openai-invalid-response");
});

test("legacy OAuth methods chatgpt-browser and chatgpt-headless both query wham/usage", async () => {
  for (const methodID of ["chatgpt-browser", "chatgpt-headless"]) {
    const cred = { type: "oauth", methodID, access: "legacy-token-" + methodID, metadata: { accountID: "acct-legacy" } };
    const fetchImpl = makeFetch((url, options) => {
      assert.equal(url, OPENAI_USAGE_URL);
      assert.equal(options.headers.Authorization, "Bearer " + cred.access);
      assert.equal(options.headers["ChatGPT-Account-Id"], "acct-legacy");
      return response(200, WHAM_FIXTURE);
    });
    const provider = await fetchOpenAiProvider({
      integration: makeIntegration({ openai: cred }),
      fetchImpl,
      nowMs: NOW_MS,
      timeoutMs: 1000,
      readCodexAuth: async () => null,
    });
    assert.equal(fetchImpl.calls.length, 1);
    assert.equal(provider.status, "ok");
    assert.equal(provider.windows.length, 2);
  }

  // Only the active OpenAI connection is resolved: no probing of other integration ids or
  // inactive legacy connections.
  const activeIds = [];
  const activeCred = {
    type: "oauth",
    methodID: "chatgpt-headless",
    access: "legacy-token-active",
    metadata: { accountID: "acct-active" },
  };
  const activeIntegration = {
    connection: {
      async active(id) {
        activeIds.push(id);
        return { type: "credential", id, label: id, method: "oauth" };
      },
      async resolve(connection) {
        assert.equal(connection.id, "openai");
        return activeCred;
      },
    },
  };
  const activeFetch = makeFetch((url, options) => {
    assert.equal(url, OPENAI_USAGE_URL);
    assert.equal(options.headers.Authorization, "Bearer legacy-token-active");
    assert.equal(options.headers["ChatGPT-Account-Id"], "acct-active");
    return response(200, WHAM_FIXTURE);
  });
  const activeProvider = await fetchOpenAiProvider({
    integration: activeIntegration,
    fetchImpl: activeFetch,
    nowMs: NOW_MS,
    timeoutMs: 1000,
    readCodexAuth: async () => null,
  });
  assert.deepEqual(activeIds, ["openai"]);
  assert.equal(activeFetch.calls.length, 1);
  assert.equal(activeProvider.status, "ok");
});

test("sanitizer drops extra fields and RPC schemas validate input/output", () => {
  const dirty = {
    schema: 1,
    fetchedAt: NOW_ISO,
    stale: false,
    token: "leak",
    providers: [
      {
        id: "opencode-go",
        label: "OpenCode Go",
        status: "ok",
        available: true,
        reason: null,
        stale: false,
        fetchedAt: NOW_ISO,
        email: "leak@example.com",
        windows: [
          {
            key: "fiveHour",
            label: "5h",
            remainingPercent: 60,
            usedPercent: 40,
            resetsAt: "2026-12-17T20:00:00.000Z",
            limited: false,
            severity: "healthy",
            access: "leak-token",
          },
        ],
        resets: null,
      },
      {
        id: "openai",
        label: "OpenAI",
        status: "unavailable",
        available: false,
        reason: "token-sharing-unsupported",
        stale: false,
        fetchedAt: NOW_ISO,
        windows: [],
        resets: null,
        access_token: "leak",
      },
    ],
  };
  const clean = sanitizeSnapshot(dirty);
  assert.deepEqual(clean.providers.map((p) => p.id), ["openai", "opencode-go"]);
  const text = JSON.stringify(clean);
  assert.equal(text.includes("leak"), false);
  assert.equal(text.includes("email"), false);
  assert.equal(checkSnapshotOutput(clean), null);
  assert.match(checkSnapshotOutput({ ...clean, token: "x" }), /unexpected field/);
  assert.match(checkSnapshotOutput({ ...clean, providers: [{ ...clean.providers[0], extra: 1 }] }), /unexpected field/);
  // Duplicate providers collapse, missing providers are omitted, resets are bounded.
  const withDupes = sanitizeSnapshot({
    schema: 1,
    fetchedAt: NOW_ISO,
    stale: false,
    providers: [
      { ...clean.providers[1], resets: { availableCount: 5000, expiresAt: Array.from({ length: 20 }, (_, i) => "2026-12-" + String(i + 1).padStart(2, "0") + "T00:00:00.000Z") } },
      { ...clean.providers[0] },
      { ...clean.providers[1], status: "error" },
    ],
  });
  assert.equal(withDupes.providers.length, 2);
  const goOut = withDupes.providers.find((p) => p.id === "opencode-go");
  assert.equal(goOut.resets.availableCount, 1000);
  assert.equal(goOut.resets.expiresAt.length, 10);
  const missing = sanitizeSnapshot({ schema: 1, fetchedAt: NOW_ISO, stale: false, providers: [clean.providers[1]] });
  assert.equal(missing.providers.length, 1);
  assert.equal(missing.providers[0].id, "opencode-go");
  assert.match(checkSnapshotOutput({ ...clean, providers: [{ ...clean.providers[0], windows: [{ ...clean.providers[1].windows[0], remainingPercent: 101 }] }] }), /remainingPercent/);
  assert.match(checkSnapshotOutput({ ...clean, providers: [{ ...clean.providers[0], resets: { availableCount: 1, expiresAt: ["bad"] } }] }), /expiresAt/);
  assert.equal(checkGetInput({}), null);
  assert.equal(checkGetInput({ refresh: true }), null);
  assert.equal(checkGetInput(null), null);
  assert.match(checkGetInput({ refresh: "yes" }), /boolean/);
  assert.match(checkGetInput({ extra: 1 }), /unexpected field/);
});
