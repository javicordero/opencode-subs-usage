// Provider popover renderer: title, rows with % remaining + bar + resets countdown, banked
// reset segments, unavailable/error explanations and a safe informational link.
"use strict";

const { selectProvider, buildRingModel, phaseOf, severityColor } = require("./model");
const {
  ANCHOR_SIZE,
  POPOVER_WIDTH,
  POPOVER_HOVER_BRIDGE_HEIGHT,
  POPOVER_SLIDE_OFFSET,
  iconFor,
  isOptionalProvider,
} = require("./constants");

const WINDOW_ORDER = ["fiveHour", "daily", "weekly", "monthly"];

function createPopoverRenderer({ ui, format, onPopoverHover, onPopoverPress, openUrl, now }) {
  function row(value, extra = {}) {
    return ui.row({ align: "center", justify: "between", gap: 8, ...extra }, value);
  }

  function title(providerId) {
    return ui.row({ align: "center", gap: 6 }, [
      ui.icon(iconFor(providerId), { size: 16, color: "text-chrome" }),
      ui.text(format.t("provider." + providerId), { size: 13, weight: "semibold", color: "text-chrome" }),
    ]);
  }

  function progressBar(severity, remaining) {
    const width = Math.min(100, Math.max(0, Number(remaining) || 0));
    return ui.box(
      {
        w: "full",
        h: 6,
        radius: 999,
        fill: "surface-3",
        clip: 999,
      },
      [
        ui.box({
          h: 6,
          radius: 999,
          w: width + "%",
          fill: severityColor(severity),
        }),
      ]
    );
  }

  function windowRow(win, nowMs) {
    const resetText = format.formatResetsIn(win.resetsAt, nowMs);
    const remainingText = format.formatRemaining(win.remainingPercent);
    const valueColor = win.severity === "critical"
      ? "status-danger"
      : win.severity === "warning"
        ? "status-warning"
        : "text-base";
    return ui.col({ gap: 4 }, [
      row([
        ui.text(format.windowLabel(win.key, win.label, win.scope), { size: 12, color: "text-chrome", weight: "medium" }),
        ui.text(remainingText, { size: 12, color: valueColor, weight: "medium", tabular: true }),
      ]),
      progressBar(win.severity, win.remainingPercent),
      ui.row({ align: "center", justify: "between", gap: 8 }, [
        resetText
          ? ui.text(resetText, { size: 11, color: "text-weak" })
          : ui.spacer(),
        win.limited
          ? ui.text(format.t("popover.limited"), { size: 11, color: "status-danger", weight: "medium" })
          : null,
      ]),
    ]);
  }

  function resetsRow(resets, nowMs) {
    if (!resets || !resets.availableCount || resets.availableCount <= 0) return null;
    const expiries = Array.isArray(resets.expiresAt) ? resets.expiresAt : [];
    const children = [
      row([
        ui.text(format.t("popover.resets"), { size: 12, color: "text-chrome", weight: "medium" }),
        ui.text(format.formatResetsAvailable(resets.availableCount), { size: 12, color: "text-base", tabular: true }),
      ]),
    ];
    if (expiries.length > 0) {
      const shown = expiries.slice(0, 4);
      const segments = shown.map((iso, index) => {
        const text = format.formatExpiresIn(iso, nowMs);
        if (!text) return null;
        return ui.row({ key: "subs-usage-reset-seg-" + index, align: "center", gap: 4 }, [
          ui.box({ w: 4, h: 10, radius: 2, fill: "status-info" }),
          ui.text(text, { size: 10, color: "text-weak", tabular: true }),
        ]);
      }).filter(Boolean);
      if (expiries.length > shown.length) {
        segments.push(ui.text("+" + (expiries.length - shown.length), { size: 10, color: "text-weak" }));
      }
      if (segments.length > 0) {
        children.push(ui.row({ align: "center", gap: 6, wrap: true }, segments));
      }
    }
    return ui.col({ gap: 4 }, children);
  }

  function footer(provider) {
    const parts = [];
    if (provider.stale) {
      parts.push(ui.text(format.t("popover.stale"), { size: 10, color: "status-warning" }));
    }
    const updated = format.formatUpdated(provider.fetchedAt);
    if (updated) {
      parts.push(ui.text(updated, { size: 10, color: "text-faint" }));
    }
    if (parts.length === 0) return null;
    return ui.col({ gap: 2 }, parts);
  }

  function renderBody(providerId, state, nowMs) {
    const provider = selectProvider(state && state.snapshot, providerId);
    const phase = phaseOf(state);
    const body = [];
    body.push(title(providerId));
    if (provider && state && state.errorCode) {
      body.push(ui.text(format.errorText(state.errorCode), {
        size: 11,
        color: "status-warning",
        wrap: true,
      }));
    }

    if (!provider) {
      if (phase === "error") {
        body.push(ui.text(format.errorText(state.errorCode), {
          size: 12,
          color: "status-danger",
          wrap: true,
        }));
      } else if (phase === "loading") {
        body.push(ui.text(format.t("popover.loading"), { size: 12, color: "text-weak", wrap: true }));
      } else if (state && state.snapshot) {
        if (isOptionalProvider(providerId)) {
          body.push(ui.text(format.reasonText("not-connected"), {
            size: 12,
            color: "text-weak",
            wrap: true,
          }));
        } else {
          body.push(ui.text(format.errorText("invalid-response"), {
            size: 12,
            color: "status-danger",
            wrap: true,
          }));
        }
      } else {
        body.push(ui.text(format.reasonText("not-connected"), { size: 12, color: "text-weak", wrap: true }));
      }
      return body;
    }

    if (provider.status === "unavailable") {
      body.push(ui.text(format.reasonText(provider.reason), {
        size: 12,
        color: "text-weak",
        wrap: true,
      }));
      if (providerId === "openai") {
        body.push(ui.rich([
          {
            text: "https://chatgpt.com/settings/usage",
            href: "https://chatgpt.com/settings/usage",
            color: "text-interactive",
            underline: true,
            size: 11,
          },
        ], {
          size: 11,
          wrap: true,
          onLink: (event) => {
            if (event && event.href === "https://chatgpt.com/settings/usage") openUrl(event.href);
          },
        }));
      }
      return body;
    }

    if (provider.status === "error") {
      body.push(ui.text(format.reasonText(provider.reason), {
        size: 12,
        color: "status-danger",
        wrap: true,
      }));
      return body;
    }

    // status === "ok"
    if (provider.reason) {
      body.push(ui.text(format.reasonText(provider.reason), {
        size: 11,
        color: provider.stale ? "status-warning" : "text-weak",
        wrap: true,
      }));
    }
    const windows = Array.isArray(provider.windows) ? provider.windows.slice() : [];
    windows.sort((a, b) => {
      const byKey = WINDOW_ORDER.indexOf(a.key) - WINDOW_ORDER.indexOf(b.key);
      if (byKey !== 0) return byKey;
      return String(a.scope || "").localeCompare(String(b.scope || ""));
    });
    for (const win of windows) {
      body.push(windowRow(win, nowMs));
    }
    const resetRow = resetsRow(provider.resets, nowMs);
    if (resetRow) body.push(resetRow);
    body.push(footer(provider));
    return body;
  }

  return function renderPopover({ view, providerId, state, progress = 1, reducedMotion = false }) {
    const body = renderBody(providerId, state, now());
    const raw = Math.min(1, Math.max(0, Number(progress) || 0));
    const shown = Math.max(0.01, raw);
    // The host draws plugin popovers in a transparent wrapper with a full-window scrim. The
    // plugin's own container must paint an opaque theme surface so chat text behind stays
    // readable, and a transparent hover bridge over the anchor keeps hover tracking alive while
    // the scrim covers the header ring (otherwise hover leave would close/reopen the popover).
    const bridge = ui.box({
      key: "subs-usage-hover-bridge",
      pin: { top: -POPOVER_HOVER_BRIDGE_HEIGHT, right: 0 },
      w: ANCHOR_SIZE,
      h: POPOVER_HOVER_BRIDGE_HEIGHT,
      // Registers the bridge as a hover hit target so the root card (its ancestor) stays hovered
      // while the pointer is on the ring; the root's onHover owns close scheduling so moving
      // from the bridge into the card does not schedule a spurious close.
      onHover: view.Handler(() => {}),
      onPress: view.Handler(() => {
        if (typeof onPopoverPress === "function") onPopoverPress(providerId);
      }),
    });
    return ui.col({
      pad: 12,
      gap: 10,
      w: POPOVER_WIDTH,
      fill: "surface-1",
      border: "border-weak",
      borderWidth: 1,
      radius: 8,
      shadow: "floating",
      opacity: shown,
      offset: {
        x: 0,
        y: reducedMotion || raw >= 1 ? 0 : -(1 - raw) * POPOVER_SLIDE_OFFSET,
      },
      onHover: view.Handler((event) => onPopoverHover(event)),
    }, body.concat([bridge]));
  };
}

module.exports = { createPopoverRenderer };
