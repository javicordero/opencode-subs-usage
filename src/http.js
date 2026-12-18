// Minimal JSON fetch with timeout, no redirects with credentials and a response-size cap
// enforced while reading (Content-Length check + streaming reader that cancels on overflow).
// Errors are classified into a few codes; response bodies are never returned or logged.
const TOO_LARGE = Symbol("too-large");

function extractErrorType(text) {
  if (typeof text !== "string" || text.length === 0 || text.length > 65536) return null;
  try {
    const json = JSON.parse(text);
    const candidates = [
      json && json.error && json.error.type,
      json && json.error && json.error.code,
      json && json.error && json.error.status,
      json && json.type,
      json && json.code,
    ];
    for (const value of candidates) {
      if (typeof value === "string" && /^[A-Za-z0-9_.-]{1,64}$/.test(value)) return value;
    }
  } catch {
    // Non-JSON error bodies are ignored.
  }
  return null;
}

function headerValue(response, name) {
  try {
    if (response && response.headers && typeof response.headers.get === "function") {
      const value = response.headers.get(name);
      if (value !== null && value !== undefined) return value;
    }
    if (response && response.headers && typeof response.headers === "object") {
      for (const key of Object.keys(response.headers)) {
        if (key.toLowerCase() === name) return response.headers[key];
      }
    }
  } catch {
    // Headers are optional.
  }
  return null;
}

function parseRetryAfterMs(response) {
  const raw = headerValue(response, "retry-after");
  if (raw === null || raw === undefined) return null;
  const text = String(raw).trim();
  if (text === "") return null;
  let ms = null;
  if (/^\d+(?:\.\d+)?$/.test(text)) {
    ms = Number(text) * 1000;
  } else {
    const parsed = Date.parse(text);
    if (Number.isFinite(parsed)) ms = parsed - Date.now();
  }
  if (!Number.isFinite(ms)) return null;
  return Math.min(24 * 60 * 60 * 1000, Math.max(0, Math.round(ms)));
}

async function cancelBody(body) {
  try {
    if (body && typeof body.cancel === "function") await body.cancel();
  } catch {
    // best effort
  }
}

async function readBodyLimited(response, maxBytes) {
  // Reject early when the server declares a length over the cap, without reading the body.
  const declared = headerValue(response, "content-length");
  if (declared !== null && declared !== undefined && declared !== "") {
    const length = Number(declared);
    if (Number.isFinite(length) && length > maxBytes) {
      await cancelBody(response && response.body);
      return TOO_LARGE;
    }
  }

  const body = response && response.body;
  if (body && typeof body.getReader === "function") {
    const reader = body.getReader();
    const decoder = new TextDecoder();
    let total = 0;
    let text = "";
    try {
      while (true) {
        const chunkResult = await reader.read();
        if (chunkResult.done) break;
        const value = chunkResult.value;
        if (!value) continue;
        const bytes = value instanceof Uint8Array ? value : new Uint8Array(value);
        total += bytes.byteLength;
        if (total > maxBytes) {
          try {
            await reader.cancel();
          } catch {
            // ignore
          }
          return TOO_LARGE;
        }
        text += decoder.decode(bytes, { stream: true });
      }
      text += decoder.decode();
      return text;
    } finally {
      try {
        if (typeof reader.releaseLock === "function") reader.releaseLock();
      } catch {
        // ignore
      }
    }
  }

  // Fallback for Response-like test doubles without a stream. Real fetch responses expose body.
  if (!response || typeof response.text !== "function") return TOO_LARGE;
  const text = await response.text();
  if (typeof text !== "string") return "";
  const bytes = new TextEncoder().encode(text).length;
  if (bytes > maxBytes) return TOO_LARGE;
  return text;
}

/**
 * GET/POST a JSON document. Returns one of:
 *   { ok: true, status, json }
 *   { ok: false, status, errorKind, retryable, errorType?, retryAfterMs? }
 * errorKind: "http" | "timeout" | "network" | "too-large" | "invalid-json".
 */
export async function fetchJson(fetchImpl, url, options = {}) {
  const {
    headers = {},
    timeoutMs = 10_000,
    maxBytes = 256 * 1024,
    method = "GET",
    body,
  } = options;
  const fetchFn = fetchImpl || globalThis.fetch;
  if (typeof fetchFn !== "function") {
    return { ok: false, status: null, errorKind: "network", retryable: true };
  }
  const controller = new AbortController();
  let timedOut = false;
  const timer = setTimeout(() => {
    timedOut = true;
    try {
      controller.abort();
    } catch {
      // ignore
    }
  }, Math.max(1, Number(timeoutMs) || 10_000));
  try {
    const init = {
      method,
      headers: { Accept: "application/json", ...headers },
      redirect: "error",
      signal: controller.signal,
    };
    if (body !== undefined && body !== null) init.body = body;
    const response = await fetchFn(url, init);
    const status = response && typeof response.status === "number" ? response.status : 0;
    const text = await readBodyLimited(response, maxBytes);
    if (text === TOO_LARGE) {
      try {
        controller.abort();
      } catch {
        // ignore
      }
      return { ok: false, status, errorKind: "too-large", retryable: false };
    }
    if (!response || !response.ok) {
      const retryAfterMs = parseRetryAfterMs(response);
      const result = {
        ok: false,
        status,
        errorKind: "http",
        retryable: status === 408 || status === 425 || status === 429 || status >= 500,
        errorType: extractErrorType(text),
      };
      if (retryAfterMs !== null) result.retryAfterMs = retryAfterMs;
      return result;
    }
    try {
      return { ok: true, status, json: JSON.parse(text) };
    } catch {
      return { ok: false, status, errorKind: "invalid-json", retryable: false };
    }
  } catch (error) {
    if (timedOut || (error && (error.name === "AbortError" || error.code === "ABORT_ERR"))) {
      return { ok: false, status: null, errorKind: "timeout", retryable: true };
    }
    return { ok: false, status: null, errorKind: "network", retryable: true };
  } finally {
    clearTimeout(timer);
  }
}
