// Localised formatting for the GUI popover. Every visible string goes through I18n.T;
// numbers and dates use I18n.Number / I18n.Date with an Intl fallback for tests.
"use strict";

function createFormatter(I18n) {
  const safeI18n = I18n || null;

  function localeTag() {
    try {
      const info = safeI18n && typeof safeI18n.Locale === "function" ? safeI18n.Locale() : null;
      if (info && typeof info.tag === "string" && info.tag) return info.tag;
      if (info && typeof info.id === "string" && info.id) return info.id;
    } catch {
      // fall through
    }
    return "en";
  }

  function t(key, params) {
    try {
      if (safeI18n && typeof safeI18n.T === "function") return safeI18n.T(key, params);
    } catch {
      // fall through to key
    }
    return key;
  }

  function number(value, maxFraction) {
    const digits = typeof maxFraction === "number" ? maxFraction : 1;
    try {
      if (safeI18n && typeof safeI18n.Number === "function") {
        return safeI18n.Number(value, { style: "decimal", maxFraction: digits });
      }
    } catch {
      // fall through
    }
    try {
      return new Intl.NumberFormat(localeTag(), { maximumFractionDigits: digits }).format(value);
    } catch {
      return String(value);
    }
  }

  function duration(msLeft) {
    let totalMinutes = Math.ceil(msLeft / 60000);
    if (!Number.isFinite(totalMinutes) || totalMinutes < 1) totalMinutes = 1;
    const days = Math.floor(totalMinutes / 1440);
    const hours = Math.floor((totalMinutes % 1440) / 60);
    const minutes = totalMinutes % 60;
    const parts = [];
    if (days > 0) parts.push(t("duration.days", { value: number(days, 0) }));
    if (hours > 0) parts.push(t("duration.hours", { value: number(hours, 0) }));
    if (minutes > 0 || parts.length === 0) {
      parts.push(t("duration.minutes", { value: number(minutes > 0 ? minutes : 1, 0) }));
    }
    return parts.join(" ");
  }

  function formatRemaining(percent) {
    const value = number(percent, 1);
    return t("popover.remaining", { percent: value });
  }

  function formatResetsIn(resetsAtIso, nowMs) {
    const resetMs = typeof resetsAtIso === "string" ? Date.parse(resetsAtIso) : NaN;
    if (!Number.isFinite(resetMs)) return null;
    const msLeft = resetMs - nowMs;
    if (msLeft <= 0) return t("popover.resetsNow");
    return t("popover.resetsIn", { time: duration(msLeft) });
  }

  function formatExpiresIn(expiresAtIso, nowMs) {
    const expiryMs = typeof expiresAtIso === "string" ? Date.parse(expiresAtIso) : NaN;
    if (!Number.isFinite(expiryMs)) return null;
    const msLeft = expiryMs - nowMs;
    if (msLeft <= 0) return t("popover.expiresNow");
    return t("popover.expiresIn", { time: duration(msLeft) });
  }

  function formatResetsAvailable(count) {
    return t("popover.resetsAvailable", { count });
  }

  function formatUpdated(fetchedAtIso) {
    const ms = typeof fetchedAtIso === "string" ? Date.parse(fetchedAtIso) : NaN;
    if (!Number.isFinite(ms)) return null;
    let time;
    try {
      if (safeI18n && typeof safeI18n.Date === "function") {
        time = safeI18n.Date(ms, "time");
      }
    } catch {
      time = undefined;
    }
    if (!time) {
      try {
        time = new Intl.DateTimeFormat(localeTag(), { timeStyle: "short" }).format(new Date(ms));
      } catch {
        time = new Date(ms).toISOString().slice(11, 19);
      }
    }
    return t("popover.updated", { time });
  }

  function reasonText(reason) {
    const code = typeof reason === "string" && reason ? reason : "unknown";
    const key = "reason." + code;
    const text = t(key);
    if (text !== key) return text;
    return t("reason.unknown");
  }

  function errorText(code) {
    if (code === "rpc-unavailable") return t("error.rpcUnavailable");
    if (code === "invalid-response") return t("error.invalidResponse");
    return t("error.rpcError");
  }

  function scopeLabel(scope) {
    if (typeof scope !== "string") return null;
    const trimmed = scope.trim();
    if (!trimmed) return null;
    const scopeKeys = {
      credit_limit: "scope.creditLimit",
      usage_credits: "scope.usageCredits",
      chat: "scope.chat",
    };
    const scopeKey = scopeKeys[trimmed];
    if (scopeKey) {
      const text = t(scopeKey);
      if (text !== scopeKey) return text;
    }
    return trimmed;
  }

  function windowLabel(key, fallback, scope) {
    const map = {
      fiveHour: "window.fiveHour",
      daily: "window.daily",
      weekly: "window.weekly",
      monthly: "window.monthly",
    };
    let base;
    const localeKey = map[key];
    if (!localeKey) {
      base = typeof fallback === "string" && fallback ? fallback : t("window.other");
    } else {
      const text = t(localeKey);
      base = text !== localeKey
        ? text
        : (typeof fallback === "string" && fallback ? fallback : text);
    }
    const scopeText = scopeLabel(scope);
    if (!scopeText) return base;
    const combined = t("window.withScope", { window: base, scope: scopeText });
    return combined === "window.withScope" ? base + " · " + scopeText : combined;
  }

  function statusLabel(model) {
    if (!model) return t("aria.unavailable");
    if (model.status === "ok") {
      const status = model.noWindows
        ? t("aria.ok")
        : t("aria.remaining", { percent: number(model.percentage, 1) });
      return model.stale ? t("aria.stale", { status }) : status;
    }
    if (model.status === "loading") return t("aria.loading");
    if (model.status === "error") return t("aria.error");
    return t("aria.unavailable");
  }

  return {
    t,
    number,
    duration,
    formatRemaining,
    formatResetsIn,
    formatExpiresIn,
    formatResetsAvailable,
    formatUpdated,
    reasonText,
    errorText,
    windowLabel,
    statusLabel,
  };
}

module.exports = { createFormatter };
