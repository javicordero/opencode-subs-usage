import test from "node:test";
import assert from "node:assert/strict";
import { fetchJson } from "../src/http.js";

const enc = (text) => new TextEncoder().encode(text);

function streamResponse(chunks, extra = {}) {
  let pulled = 0;
  let canceled = false;
  const body = new ReadableStream({
    pull(controller) {
      if (pulled < chunks.length) {
        controller.enqueue(chunks[pulled]);
        pulled += 1;
      } else {
        controller.close();
      }
    },
    cancel() {
      canceled = true;
    },
  });
  return {
    response: {
      ok: true,
      status: 200,
      headers: new Headers(),
      body,
      ...extra,
    },
    get pulled() { return pulled; },
    get canceled() { return canceled; },
  };
}

test("fetchJson reads a streamed JSON body within the size cap", async () => {
  const streamed = streamResponse([enc('{"usage":'), enc('{"rolling":'), enc('{"percent":42}}}')]);
  let seenUrl;
  let seenOptions;
  const result = await fetchJson(async (url, options) => {
    seenUrl = url;
    seenOptions = options;
    return streamed.response;
  }, "https://example.test/usage", {
    headers: { Authorization: "Bearer secret" },
    timeoutMs: 1000,
    maxBytes: 1024,
  });
  assert.equal(result.ok, true);
  assert.equal(result.status, 200);
  assert.deepEqual(result.json, { usage: { rolling: { percent: 42 } } });
  assert.equal(seenUrl, "https://example.test/usage");
  assert.equal(seenOptions.method, "GET");
  assert.equal(seenOptions.redirect, "error");
  assert.equal(seenOptions.headers.Accept, "application/json");
  assert.equal(seenOptions.headers.Authorization, "Bearer secret");
  assert.equal(streamed.pulled, 3);
  assert.equal(streamed.canceled, false);
});

test("fetchJson rejects Content-Length over the cap before reading the body", async () => {
  let readerRequested = false;
  let bodyCanceled = false;
  const response = {
    ok: true,
    status: 200,
    headers: new Headers({ "content-length": "300000" }),
    body: {
      getReader() {
        readerRequested = true;
        return { read: async () => ({ done: true }) };
      },
      async cancel() {
        bodyCanceled = true;
      },
    },
  };
  let signal;
  const result = await fetchJson(async (url, options) => {
    signal = options.signal;
    return response;
  }, "https://example.test/huge", { maxBytes: 100, timeoutMs: 1000 });
  assert.equal(result.ok, false);
  assert.equal(result.errorKind, "too-large");
  assert.equal(result.retryable, false);
  assert.equal(readerRequested, false);
  assert.equal(bodyCanceled, true);
  assert.equal(signal.aborted, true);
});

test("fetchJson aborts a streamed response as soon as it exceeds the cap", async () => {
  const chunks = Array.from({ length: 6 }, () => enc("x".repeat(32)));
  const streamed = streamResponse(chunks);
  let signal;
  const result = await fetchJson(async (url, options) => {
    signal = options.signal;
    return streamed.response;
  }, "https://example.test/huge-stream", { maxBytes: 40, timeoutMs: 1000 });
  assert.equal(result.ok, false);
  assert.equal(result.errorKind, "too-large");
  assert.equal(result.retryable, false);
  assert.equal(streamed.canceled, true);
  assert.equal(streamed.pulled < chunks.length, true);
  assert.equal(signal.aborted, true);
});

test("fetchJson bounds Response-like objects without a stream too", async () => {
  const big = JSON.stringify({ data: "y".repeat(500) });
  const result = await fetchJson(async () => ({
    ok: true,
    status: 200,
    headers: {},
    text: async () => big,
  }), "https://example.test/text", { maxBytes: 50, timeoutMs: 1000 });
  assert.equal(result.ok, false);
  assert.equal(result.errorKind, "too-large");
  assert.equal(result.retryable, false);
});

test("fetchJson classifies timeout, network and HTTP/invalid-json errors", async () => {
  let aborted = false;
  const timeout = await fetchJson((url, options) => new Promise((_, reject) => {
    options.signal.addEventListener("abort", () => {
      aborted = true;
      const error = new Error("aborted");
      error.name = "AbortError";
      reject(error);
    });
  }), "https://example.test/slow", { timeoutMs: 20 });
  assert.equal(timeout.ok, false);
  assert.equal(timeout.errorKind, "timeout");
  assert.equal(timeout.retryable, true);
  assert.equal(aborted, true);

  const network = await fetchJson(async () => {
    throw new Error("socket hang up SECRET");
  }, "https://example.test/down", { timeoutMs: 1000 });
  assert.equal(network.errorKind, "network");
  assert.equal(network.retryable, true);
  assert.equal(JSON.stringify(network).includes("SECRET"), false);

  const makeHttp = (status, body) => fetchJson(async () => ({
    ok: false,
    status,
    headers: {},
    text: async () => body,
  }), "https://example.test/http", { timeoutMs: 1000 });

  const r500 = await makeHttp(500, JSON.stringify({ error: { code: "backend_error", message: "SECRET" } }));
  assert.equal(r500.errorKind, "http");
  assert.equal(r500.retryable, true);
  assert.equal(r500.errorType, "backend_error");
  assert.equal(JSON.stringify(r500).includes("SECRET"), false);

  const r400 = await makeHttp(400, JSON.stringify({ error: { type: "invalid_request" } }));
  assert.equal(r400.retryable, false);
  assert.equal(r400.errorType, "invalid_request");

  const r429 = await makeHttp(429, "rate limited");
  assert.equal(r429.retryable, true);
  assert.equal(r429.errorType, null);

  const invalid = await fetchJson(async () => ({
    ok: true,
    status: 200,
    headers: {},
    text: async () => "not json",
  }), "https://example.test/bad", { timeoutMs: 1000 });
  assert.equal(invalid.errorKind, "invalid-json");
  assert.equal(invalid.retryable, false);
});

test("fetchJson supports POST JSON bodies and parses Retry-After plus error.status", async () => {
  let seen;
  const ok = await fetchJson(async (url, options) => {
    seen = options;
    return {
      ok: true,
      status: 200,
      headers: new Headers(),
      text: async () => '{"buckets":[]}',
    };
  }, "https://example.test/post", {
    method: "POST",
    body: JSON.stringify({ project: "demo" }),
    headers: { Authorization: "Bearer secret", "Content-Type": "application/json" },
    timeoutMs: 1000,
  });
  assert.equal(ok.ok, true);
  assert.deepEqual(ok.json, { buckets: [] });
  assert.equal(seen.method, "POST");
  assert.equal(seen.body, '{"project":"demo"}');
  assert.equal(seen.headers["Content-Type"], "application/json");

  const limited = await fetchJson(async () => ({
    ok: false,
    status: 429,
    headers: new Headers({ "retry-after": "600" }),
    text: async () => "rate limited",
  }), "https://example.test/limited", { timeoutMs: 1000 });
  assert.equal(limited.ok, false);
  assert.equal(limited.retryable, true);
  assert.equal(limited.retryAfterMs, 600000);

  const ineligible = await fetchJson(async () => ({
    ok: false,
    status: 403,
    headers: new Headers(),
    text: async () => JSON.stringify({ error: { status: "UNSUPPORTED_CLIENT", message: "SECRET" } }),
  }), "https://example.test/ineligible", { timeoutMs: 1000 });
  assert.equal(ineligible.ok, false);
  assert.equal(ineligible.errorType, "UNSUPPORTED_CLIENT");
  assert.equal(JSON.stringify(ineligible).includes("SECRET"), false);
});
