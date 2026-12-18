import test from "node:test";
import assert from "node:assert/strict";
import { createRequire } from "node:module";
import { makeI18n } from "./support/helpers.js";

const require = createRequire(import.meta.url);
const { createFormatter: createRealFormatter } = require("../gui/src/format.js");
const model = require("../gui/src/model.js");

test("countdown formatting in English and Spanish", () => {
  const en = createRealFormatter(makeI18n("en"));
  const es = createRealFormatter(makeI18n("es"));
  const ms = ((2 * 24 + 4) * 60 + 18) * 60000;
  assert.equal(en.duration(ms), "2d 4h 18m");
  assert.equal(es.duration(ms), "2d 4h 18 min");
  assert.equal(en.duration((4 * 60 + 18) * 60000), "4h 18m");
  assert.equal(en.duration(18 * 60000), "18m");
  assert.equal(en.duration(30 * 1000), "1m");
  assert.equal(es.duration((4 * 60 + 18) * 60000), "4h 18 min");
});

test("percent and reset/expiry text is localised and uses locale decimals", () => {
  const en = createRealFormatter(makeI18n("en"));
  const es = createRealFormatter(makeI18n("es"));
  assert.equal(en.formatRemaining(80), "80% remaining");
  assert.equal(es.formatRemaining(80), "80% restante");
  assert.equal(en.formatRemaining(57.5), "57.5% remaining");
  assert.equal(es.formatRemaining(57.5), "57,5% restante");

  const now = Date.parse("2026-12-17T12:00:00.000Z");
  const iso = new Date(now + ((2 * 24 + 4) * 60 + 18) * 60000).toISOString();
  assert.equal(en.formatResetsIn(iso, now), "Resets in 2d 4h 18m");
  assert.equal(es.formatResetsIn(iso, now), "Se reinicia en 2d 4h 18 min");
  assert.equal(en.formatResetsIn(new Date(now - 1000).toISOString(), now), "Resets now");
  assert.equal(es.formatResetsIn(new Date(now - 1000).toISOString(), now), "Se reinicia ahora");
  assert.equal(en.formatResetsIn(null, now), null);

  const exp = new Date(now + 3600000).toISOString();
  assert.equal(en.formatExpiresIn(exp, now), "Expires in 1h");
  assert.equal(es.formatExpiresIn(new Date(now - 1000).toISOString(), now), "Caduca ahora");
  assert.equal(en.formatResetsAvailable(1), "1 available");
  assert.equal(es.formatResetsAvailable(1), "1 disponible");
  assert.equal(es.formatResetsAvailable(2), "2 disponibles");
  assert.match(en.formatUpdated("2026-12-17T12:34:00.000Z"), /^Updated /);
  assert.match(es.formatUpdated("2026-12-17T12:34:00.000Z"), /^Actualizado /);
  const fixedI18n = { ...makeI18n("en"), Date: () => "12:34" };
  assert.equal(createRealFormatter(fixedI18n).formatUpdated("2026-12-17T12:34:00.000Z"), "Updated 12:34");
  const fixedEs = { ...makeI18n("es"), Date: () => "12:34" };
  assert.equal(createRealFormatter(fixedEs).formatUpdated("2026-12-17T12:34:00.000Z"), "Actualizado 12:34");
});

test("reason, error and window label helpers fall back safely", () => {
  const en = createRealFormatter(makeI18n("en"));
  const es = createRealFormatter(makeI18n("es"));
  assert.match(en.reasonText("token-sharing-unsupported"), /token-sharing/i);
  assert.match(es.reasonText("token-sharing-unsupported"), /token-sharing/i);
  assert.equal(en.reasonText("not-in-catalog"), en.reasonText("unknown"));
  assert.equal(en.errorText("rpc-unavailable"), "The quota service is not ready yet. Retrying automatically.");
  assert.equal(es.errorText("rpc-error"), "No se pudo leer la cuota del servidor de OpenCode.");
  assert.equal(en.windowLabel("weekly", "Weekly"), "Weekly");
  assert.equal(es.windowLabel("weekly", "Weekly"), "Semanal");
  assert.equal(es.windowLabel("monthly", "Monthly"), "Mensual");
  assert.equal(en.windowLabel("daily", "Daily"), "Daily");
  assert.equal(es.windowLabel("daily", "Daily"), "Diario");
  assert.equal(en.windowLabel("weird", "Custom"), "Custom");
  assert.equal(en.windowLabel("monthly", "Monthly", "credit_limit"), "Monthly · Credit limit");
  assert.equal(es.windowLabel("monthly", "Monthly", "credit_limit"), "Mensual · Límite de crédito");
  assert.equal(en.windowLabel("monthly", "Monthly", "usage_credits"), "Monthly · Usage credits");
  assert.equal(es.windowLabel("monthly", "Monthly", "chat"), "Mensual · Chat");
  assert.equal(en.windowLabel("weekly", "Weekly", "Fable"), "Weekly · Fable");
  assert.equal(es.windowLabel("weekly", "Weekly", "Fable"), "Semanal · Fable");
  assert.equal(en.windowLabel("daily", "Daily", "gemini-pro"), "Daily · gemini-pro");
});

test("ring model chooses the worst window, severity colour and alert state", () => {
  const provider = {
    id: "opencode-go",
    status: "ok",
    severity: "critical",
    windows: [
      { key: "fiveHour", remainingPercent: 80, limited: false, severity: "healthy" },
      { key: "weekly", remainingPercent: 25, limited: false, severity: "warning" },
      { key: "monthly", remainingPercent: 5, limited: true, severity: "critical" },
    ],
  };
  const ring = model.buildRingModel(provider, "ready");
  assert.equal(ring.percentage, 5);
  assert.equal(ring.severity, "critical");
  assert.equal(ring.color, "status-danger");
  assert.equal(ring.critical, true);
  assert.equal(model.anyCritical({ providers: [provider] }), true);

  const healthy = model.buildRingModel({
    id: "opencode-go",
    status: "ok",
    windows: [{ key: "fiveHour", remainingPercent: 80, limited: false, severity: "healthy" }],
  }, "ready");
  assert.equal(healthy.color, "status-success");
  assert.equal(healthy.critical, false);

  const warning = model.buildRingModel({
    id: "opencode-go",
    status: "ok",
    windows: [{ key: "weekly", remainingPercent: 25, limited: false, severity: "warning" }],
  }, "ready");
  assert.equal(warning.color, "status-warning");
  assert.equal(warning.critical, false);
  assert.equal(warning.severity, "warning");

  // Scoped windows participate in the ring/worst window and in the memo key.
  const scoped = {
    id: "anthropic",
    status: "ok",
    windows: [
      { key: "weekly", remainingPercent: 80, limited: false, severity: "healthy" },
      { key: "weekly", scope: "Fable", remainingPercent: 5, limited: false, severity: "critical" },
    ],
  };
  const scopedRing = model.buildRingModel(scoped, "ready");
  assert.equal(scopedRing.percentage, 5);
  assert.equal(scopedRing.critical, true);
  assert.equal(scopedRing.severity, "critical");

  const unavailable = model.buildRingModel({
    id: "openai",
    status: "unavailable",
    reason: "token-sharing-unsupported",
    windows: [],
  }, "ready");
  assert.equal(unavailable.percentage, 0);
  assert.equal(unavailable.critical, false);
  assert.equal(unavailable.color, "icon-weaker");
  assert.equal(unavailable.iconColor, "icon-weaker");
  assert.equal(unavailable.status, "unavailable");

  const loading = model.buildRingModel(null, "loading");
  assert.equal(loading.status, "loading");
  assert.equal(loading.color, "icon-weaker");
  const error = model.buildRingModel(null, "error");
  assert.equal(error.status, "error");
  assert.equal(error.iconColor, "icon-weak");
});

test("RPC response parsing, retry delays and memo keys are defensive", () => {
  const snapshot = {
    schema: 1,
    fetchedAt: "2026-12-17T12:00:00.000Z",
    stale: false,
    providers: [
      { id: "openai", status: "unavailable", windows: [] },
      { id: "opencode-go", status: "ok", windows: [{ key: "fiveHour", remainingPercent: 80 }] },
    ],
  };
  const ok = model.parseRpcResponse({ ok: true, json: { output: snapshot } });
  assert.equal(ok.ok, true);
  assert.equal(ok.snapshot, snapshot);
  const wrong = model.parseRpcResponse({ ok: true, json: { output: { schema: 2 } } });
  assert.equal(wrong.ok, false);
  assert.equal(wrong.error, "invalid-response");
  assert.equal(model.parseRpcResponse({ ok: false, status: 400, error: "RPC is unavailable" }).error, "rpc-unavailable");
  assert.equal(model.parseRpcResponse({ ok: false, status: 500 }).error, "rpc-error");
  assert.deepEqual([1, 2, 3, 4, 5, 6, 7].map(model.nextRetryDelay), [1, 2, 4, 8, 15, 30, 30]);
  const key1 = model.snapshotMemoKey({ snapshot });
  snapshot.providers[1].windows[0].remainingPercent = 79;
  const key2 = model.snapshotMemoKey({ snapshot });
  assert.notEqual(key1, key2);
  snapshot.providers[1].windows[0].scope = "Pro";
  const key3 = model.snapshotMemoKey({ snapshot });
  assert.notEqual(key2, key3);

  // Popover/header memo keys derive only from drawn state/locale/time, so tick or repeated
  // refresh signals that do not change state cannot rebuild the subtree.
  const now = Date.parse("2026-12-17T12:00:05.000Z");
  const state = { snapshot, phase: "ready", errorCode: null };
  assert.equal(model.popoverMemoKey("openai", state, "en", now), model.popoverMemoKey("openai", state, "en", now + 1000));
  assert.notEqual(model.popoverMemoKey("openai", state, "en", now), model.popoverMemoKey("openai", state, "en", now + 60000));
  assert.notEqual(model.popoverMemoKey("openai", state, "en", now), model.popoverMemoKey("openai", state, "es", now));
  assert.notEqual(
    model.popoverMemoKey("openai", state, "en", now),
    model.popoverMemoKey("openai", { ...state, errorCode: "rpc-error" }, "en", now)
  );
  assert.notEqual(
    model.headerMemoKey(state, "en", false, "s1"),
    model.headerMemoKey(state, "en", true, "s1")
  );
  assert.notEqual(
    model.headerMemoKey(state, "en", false, "s1"),
    model.headerMemoKey(state, "en", false, "s2")
  );
  assert.equal(model.headerMemoKey(state, "en", false, "s1"), model.headerMemoKey(state, "en", false, "s1"));
});
