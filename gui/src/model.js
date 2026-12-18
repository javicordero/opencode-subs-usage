// Pure state helpers for the GUI half (CommonJS, loaded by Psychoscript in the window half).
"use strict";

function parseRpcResponse(response) {
  if (!response || response.ok !== true) {
    return { ok: false, error: classifyRpcFailure(response) };
  }
  let output = response.json && typeof response.json === "object" && response.json.output !== undefined
    ? response.json.output
    : response.json;
  if (typeof output === "string") {
    try {
      output = JSON.parse(output);
    } catch {
      return { ok: false, error: "invalid-response" };
    }
  }
  if (!output || typeof output !== "object" || output.schema !== 1 || !Array.isArray(output.providers)) {
    return { ok: false, error: "invalid-response" };
  }
  return { ok: true, snapshot: output };
}

function classifyRpcFailure(response) {
  if (response && typeof response === "object") {
    const status = typeof response.status === "number" ? response.status : 0;
    if (status === 0 || status === 404) return "rpc-unavailable";
    const text = String(response.error || response.text || "").toLowerCase();
    if (text.includes("no server") || text.includes("unavailable") || text.includes("not connected")) {
      return "rpc-unavailable";
    }
  }
  return "rpc-error";
}

function nextRetryDelay(failures) {
  const table = [1, 2, 4, 8, 15, 30];
  const index = Math.max(0, Math.min(table.length - 1, (Number(failures) || 1) - 1));
  return table[index];
}

function selectProvider(snapshot, id) {
  if (!snapshot || !Array.isArray(snapshot.providers)) return null;
  for (const provider of snapshot.providers) {
    if (provider && provider.id === id) return provider;
  }
  return null;
}

function isProviderVisible(provider) {
  if (!provider || typeof provider !== "object") return false;
  // Hide providers that are not connected. Connected providers with usage unavailable (opt-in
  // off, token-sharing, API key, errors) remain visible so the popover can explain the state.
  if (provider.status === "unavailable" && provider.reason === "not-connected") return false;
  return true;
}

function providerIsCritical(provider) {
  if (!provider || provider.status !== "ok") return false;
  if (provider.severity === "critical") return true;
  if (Array.isArray(provider.windows)) {
    for (const win of provider.windows) {
      if (win && (win.limited === true || win.severity === "critical")) return true;
    }
  }
  return false;
}

function anyCritical(snapshot) {
  if (!snapshot || !Array.isArray(snapshot.providers)) return false;
  return snapshot.providers.some(providerIsCritical);
}

function providerSeverity(provider) {
  if (!provider || provider.status !== "ok") return "neutral";
  const windows = Array.isArray(provider.windows) ? provider.windows : [];
  if (windows.length === 0) return "neutral";
  let severity = "healthy";
  for (const win of windows) {
    if (!win) continue;
    if (win.limited === true || win.severity === "critical") return "critical";
    if (win.severity === "warning") severity = "warning";
  }
  return severity;
}

function worstWindow(provider) {
  if (!provider || !Array.isArray(provider.windows) || provider.windows.length === 0) return null;
  let worst = null;
  for (const win of provider.windows) {
    if (!win || typeof win.remainingPercent !== "number" || !Number.isFinite(win.remainingPercent)) continue;
    if (worst === null || win.remainingPercent < worst.remainingPercent) worst = win;
  }
  return worst;
}

function buildRingModel(provider, phase) {
  if (!provider) {
    const loading = phase === "loading";
    const error = phase === "error";
    return {
      percentage: 0,
      severity: "neutral",
      color: "icon-weaker",
      iconColor: error ? "icon-weak" : "icon-weaker",
      critical: false,
      status: loading ? "loading" : error ? "error" : "unavailable",
    };
  }
  if (provider.status === "ok") {
    const stale = provider.stale === true;
    const worst = worstWindow(provider);
    if (!worst) {
      return {
        percentage: 0,
        severity: providerSeverity(provider),
        color: "icon-weaker",
        iconColor: "text-chrome",
        critical: false,
        status: "ok",
        noWindows: true,
        stale,
      };
    }
    const severity = providerSeverity(provider);
    return {
      percentage: Math.min(100, Math.max(0, worst.remainingPercent)),
      severity,
      color: severityColor(severity),
      iconColor: "text-chrome",
      critical: severity === "critical",
      status: "ok",
      worstKey: worst.key,
      stale,
    };
  }
  return {
    percentage: 0,
    severity: "neutral",
    color: "icon-weaker",
    iconColor: provider.status === "error" ? "icon-weak" : "icon-weaker",
    critical: false,
    status: provider.status || "unavailable",
    stale: false,
  };
}

function severityColor(severity) {
  switch (severity) {
    case "healthy":
      return "status-success";
    case "warning":
      return "status-warning";
    case "critical":
      return "status-danger";
    default:
      return "icon-weaker";
  }
}

function phaseOf(state) {
  if (!state) return "loading";
  if (state.snapshot) return "ready";
  return state.phase === "error" ? "error" : "loading";
}

function snapshotMemoKey(state) {
  if (!state) return "none";
  const snapshot = state.snapshot;
  if (!snapshot) return "none:" + (state.phase || "loading") + ":" + (state.errorCode || "");
  const parts = snapshot.providers.map((p) => {
    if (!p) return "";
    const wins = Array.isArray(p.windows)
      ? p.windows.map((w) => w.key + (w.scope ? ":" + w.scope : "") + "=" + w.remainingPercent + (w.limited ? "!" : "") + "@" + (w.resetsAt || "")).join(",")
      : "";
    const resets = p.resets ? "r" + p.resets.availableCount + ":" + (p.resets.expiresAt || []).join(",") : "";
    return [p.id, p.status, p.reason || "", p.stale ? "1" : "0", wins, resets].join("|");
  });
  return snapshot.fetchedAt + "|" + (snapshot.stale ? "stale" : "fresh") + "|" + parts.join(";");
}

function stateMemoKey(state) {
  if (!state) return "none";
  return snapshotMemoKey(state) + "|" + (state.phase || "") + "|" + (state.errorCode || "");
}

function popoverMemoKey(providerId, state, localeId, nowMs) {
  return [
    "subs-usage-popover",
    providerId,
    stateMemoKey(state),
    localeId || "en",
    Math.floor(nowMs / 60000),
  ].join(":");
}

function headerMemoKey(state, localeId, compact, sessionId) {
  return [
    "subs-usage-header",
    stateMemoKey(state),
    localeId || "en",
    compact ? "1" : "0",
    sessionId || "",
  ].join(":");
}

module.exports = {
  parseRpcResponse,
  classifyRpcFailure,
  nextRetryDelay,
  selectProvider,
  isProviderVisible,
  providerIsCritical,
  anyCritical,
  providerSeverity,
  worstWindow,
  buildRingModel,
  severityColor,
  phaseOf,
  snapshotMemoKey,
  stateMemoKey,
  popoverMemoKey,
  headerMemoKey,
};
