import { readFileSync } from "node:fs";
import { join, dirname } from "node:path";
import { fileURLToPath } from "node:url";

export const ROOT = join(dirname(fileURLToPath(import.meta.url)), "..", "..");

export function makeIntegration(credentials = {}) {
  const calls = [];
  return {
    calls,
    connection: {
      async active(id) {
        calls.push(["active", id]);
        if (!(id in credentials)) return undefined;
        return { type: "credential", id, label: id, method: "oauth" };
      },
      async resolve(connection) {
        calls.push(["resolve", connection && connection.id]);
        const entry = credentials[connection.id];
        if (typeof entry === "function") return entry();
        if (entry instanceof Error) throw entry;
        return entry;
      },
    },
  };
}

export function response(status, body, headers = {}) {
  const text = typeof body === "string" ? body : JSON.stringify(body);
  return {
    ok: status >= 200 && status < 300,
    status,
    headers,
    text: async () => text,
  };
}

export function makeClock(start = Date.parse("2026-12-17T12:00:00.000Z")) {
  let current = start;
  return {
    now: () => current,
    advance(ms) {
      current += ms;
    },
    set(ms) {
      current = ms;
    },
  };
}

export function makeFetch(handler) {
  const calls = [];
  const fetchImpl = async (url, options) => {
    calls.push({ url, options });
    return handler(url, options, calls.length);
  };
  fetchImpl.calls = calls;
  return fetchImpl;
}

export function readLocale(lang) {
  return JSON.parse(readFileSync(join(ROOT, "gui", "locales", lang + ".json"), "utf8"));
}

export function makeI18n(lang) {
  const catalog = readLocale(lang === "es" ? "es" : "en");
  const fallback = readLocale("en");
  const tag = lang === "es" ? "es-ES" : "en-US";
  return {
    Locale() {
      return { id: lang === "es" ? "es" : "en", tag };
    },
    T(key, args = {}) {
      let lookup = key;
      if (args && typeof args.count === "number") {
        let category;
        try {
          category = new Intl.PluralRules(tag).select(args.count);
        } catch {
          category = args.count === 1 ? "one" : "other";
        }
        if ((key + "." + category) in catalog || (key + "." + category) in fallback) {
          lookup = key + "." + category;
        }
      }
      let text = catalog[lookup];
      if (text === undefined) text = fallback[lookup];
      if (text === undefined) return key;
      for (const [name, value] of Object.entries(args)) {
        text = text.replaceAll("{{" + name + "}}", String(value));
      }
      return text;
    },
    Has(key) {
      return key in catalog || key in fallback;
    },
    Number(value, fmt = {}) {
      const max = fmt.maxFraction === undefined ? 3 : fmt.maxFraction;
      return new Intl.NumberFormat(tag, { maximumFractionDigits: max }).format(value);
    },
    Date(ms, style) {
      try {
        return new Intl.DateTimeFormat(tag, { timeStyle: "short" }).format(new Date(ms));
      } catch {
        return new Date(ms).toISOString().slice(11, 16);
      }
    },
  };
}

export const GO_FIXTURE = {
  usage: {
    rolling: { status: "ok", percent: 42.5, resetsAt: "2026-12-17T20:00:00.000Z" },
    weekly: { status: "rate-limited", percent: 100, resetsAt: "2026-12-21T00:00:00Z" },
    monthly: { status: "ok", percent: 10, resetsAt: "2027-01-01T00:00:00+00:00" },
  },
};

export const WHAM_FIXTURE = {
  rate_limit: {
    limit_reached: false,
    primary_window: {
      used_percent: 20,
      limit_window_seconds: 18000,
      reset_at: 1797530000,
    },
    secondary_window: {
      remaining_percent: 75,
      limit_window_seconds: 604800,
      reset_after_seconds: 3600,
    },
  },
  rate_limit_reset_credits: {
    available_count: 2,
    credits: [
      { status: "available", expires_at: "2026-12-24T00:00:00Z" },
      { status: "used", expires_at: "2026-12-20T00:00:00Z" },
      { status: "available", expires_at: "2026-12-22T00:00:00Z" },
    ],
  },
};
