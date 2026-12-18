// Shared rate-limit backoff state for opt-in remote usage providers. The state lives in the
// server plugin process only and never leaves the machine.
import { RATE_LIMIT_MIN_BACKOFF_MS, RATE_LIMIT_MAX_BACKOFF_MS } from "../constants.js";

export function isRateLimited(state, nowMs) {
  return Boolean(
    state &&
    typeof state.nextAllowedAt === "number" &&
    Number.isFinite(state.nextAllowedAt) &&
    nowMs < state.nextAllowedAt
  );
}

export function noteRateLimit(state, nowMs, retryAfterMs) {
  if (!state) return;
  const requested = typeof retryAfterMs === "number" && Number.isFinite(retryAfterMs) && retryAfterMs > 0
    ? retryAfterMs
    : 0;
  const backoff = Math.min(RATE_LIMIT_MAX_BACKOFF_MS, Math.max(RATE_LIMIT_MIN_BACKOFF_MS, requested));
  state.nextAllowedAt = Math.max(
    typeof state.nextAllowedAt === "number" && Number.isFinite(state.nextAllowedAt) ? state.nextAllowedAt : 0,
    nowMs + backoff
  );
}
