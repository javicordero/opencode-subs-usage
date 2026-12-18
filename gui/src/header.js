// Session-header slot renderer: one ring per connected provider (order from constants.js),
// before the host's context indicator (slot order 9 vs the host's 10 in dev-1481). Not-connected
// providers are hidden; an idle neutral ring is shown when none are visible.
"use strict";

const { selectProvider, isProviderVisible, buildRingModel, phaseOf } = require("./model");
const { PROVIDERS, ANCHOR_SIZE } = require("./constants");

const RING_SIZE = 18;
const BOX_SIZE = ANCHOR_SIZE;
const ICON_SIZE = 10;
const ICON_OFFSET = Math.round((BOX_SIZE - ICON_SIZE) / 2);
const RING_OFFSET = Math.round((BOX_SIZE - RING_SIZE) / 2);

function createHeaderRenderer({ ui, format, onHover, onPress, onKey }) {
  function renderRing(view, state, provider, model) {
    const label = format.t("aria." + provider.id, { status: format.statusLabel(model) });
    const ringProps = {
      key: provider.anchorKey + "-ring",
      percentage: model.percentage,
      appearance: "indicator",
      size: RING_SIZE,
      strokeWidth: 2,
      track: "surface-4",
      overlay: "surface-press",
      progress: model.color,
      pin: { left: RING_OFFSET, top: RING_OFFSET },
    };
    // Stale data keeps the last known percentage but looks visibly aged and carries an amber dot.
    if (model.stale) ringProps.opacity = 0.65;
    const children = [
      ui.progressCircle(ringProps),
      ui.icon(provider.icon, {
        key: provider.anchorKey + "-icon",
        size: ICON_SIZE,
        color: model.iconColor,
        pin: { left: ICON_OFFSET, top: ICON_OFFSET },
      }),
    ];
    if (model.critical) {
      children.push(ui.box({
        key: provider.anchorKey + "-alert",
        w: 6,
        h: 6,
        radius: 999,
        fill: "status-danger",
        border: "bg-base",
        borderWidth: 1,
        pin: { right: 0, top: 0 },
      }));
    }
    if (model.stale) {
      children.push(ui.box({
        key: provider.anchorKey + "-stale",
        w: 5,
        h: 5,
        radius: 999,
        fill: "status-warning",
        border: "bg-base",
        borderWidth: 1,
        pin: { right: 0, bottom: 0 },
      }));
    }
    return ui.frame({
      key: provider.anchorKey,
      w: BOX_SIZE,
      h: BOX_SIZE,
      radius: 999,
      focusable: true,
      role: "button",
      label,
      hover: "surface-hover",
      press: "surface-press",
      align: "center",
      justify: "center",
      onHover: view.Handler((event) => onHover(provider.id, event)),
      onPress: view.Handler(() => onPress(provider.id)),
      keys: ["Enter", "Escape"],
      onKey: view.Handler((event) => onKey(provider.id, event)),
    }, children);
  }

  return function renderHeader({ view, props, state }) {
    const phase = phaseOf(state);
    const snapshot = state && state.snapshot;
    const children = [];
    if (snapshot) {
      for (const provider of PROVIDERS) {
        const data = selectProvider(snapshot, provider.id);
        if (!isProviderVisible(data)) continue;
        const model = buildRingModel(data, phase);
        children.push(renderRing(view, state, provider, model));
      }
    } else {
      // Before the first snapshot keep the existing neutral placeholder rings for the core
      // providers; once providers are known, not-connected ones are hidden.
      for (const provider of PROVIDERS.slice(0, 2)) {
        const model = buildRingModel(null, phase);
        children.push(renderRing(view, state, provider, model));
      }
    }
    if (children.length === 0) {
      children.push(ui.frame({
        key: "subs-usage-idle-anchor",
        w: BOX_SIZE,
        h: BOX_SIZE,
        radius: 999,
        align: "center",
        justify: "center",
        label: format.t("aria.noProviders"),
      }, [
        ui.progressCircle({
          key: "subs-usage-idle-ring",
          percentage: 0,
          appearance: "indicator",
          size: RING_SIZE,
          strokeWidth: 2,
          track: "surface-4",
          overlay: "surface-press",
          progress: "icon-weaker",
          pin: { left: RING_OFFSET, top: RING_OFFSET },
        }),
      ]));
    }
    return ui.row({ align: "center", gap: 2, role: "group", label: format.t("aria.group") }, children);
  };
}

module.exports = { createHeaderRenderer, PROVIDERS };
