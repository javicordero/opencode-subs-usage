// Stable GUI ids, icons and anchors shared by header, popovers and the controller.
"use strict";

const PROVIDERS = Object.freeze([
  Object.freeze({ id: "openai", icon: "quota-openai", anchorKey: "subs-usage-openai-anchor" }),
  Object.freeze({ id: "opencode-go", icon: "quota-go", anchorKey: "subs-usage-go-anchor" }),
  Object.freeze({ id: "anthropic", icon: "quota-anthropic", anchorKey: "subs-usage-anthropic-anchor" }),
  Object.freeze({ id: "gemini", icon: "quota-gemini", anchorKey: "subs-usage-gemini-anchor" }),
  Object.freeze({ id: "github-copilot", icon: "quota-copilot", anchorKey: "subs-usage-copilot-anchor" }),
]);

const POPOVER_IDS = Object.freeze({
  openai: "subs-usage-openai",
  "opencode-go": "subs-usage-go",
  anthropic: "subs-usage-anthropic",
  gemini: "subs-usage-gemini",
  "github-copilot": "subs-usage-copilot",
});

const OPTIONAL_PROVIDER_IDS = Object.freeze(["anthropic", "gemini", "github-copilot"]);

// Shared geometry: the header ring is 24x24 and popovers open 6 pt below it, aligned to its end
// edge. The hover bridge inside the popover uses these to stay over the ring while the host scrim
// covers the header.
const ANCHOR_SIZE = 24;
const POPOVER_WIDTH = 300;
const POPOVER_GAP = 6;
const POPOVER_HOVER_BRIDGE_HEIGHT = ANCHOR_SIZE + POPOVER_GAP;

// Contract 1.21 nodes expose opacity/offset props but the host opens/closes its popover overlay
// with tx.instant() (and Rune lands unprompted timer commits whole), so presence enter/exit props
// are cut. The controller tweens opacity/offset over frames instead and defers Popover.Close()
// until the exit frames finish.
const POPOVER_ENTER_SECONDS = 0.16;
const POPOVER_EXIT_SECONDS = 0.14;
const POPOVER_ANIMATION_FRAME_SECONDS = 0.016;
const POPOVER_ENTER_STEPS = Math.max(1, Math.round(POPOVER_ENTER_SECONDS / POPOVER_ANIMATION_FRAME_SECONDS));
const POPOVER_EXIT_STEPS = Math.max(1, Math.round(POPOVER_EXIT_SECONDS / POPOVER_ANIMATION_FRAME_SECONDS));
const POPOVER_SLIDE_OFFSET = 4;

function anchorKeyFor(providerId) {
  for (const provider of PROVIDERS) {
    if (provider.id === providerId) return provider.anchorKey;
  }
  return PROVIDERS[0].anchorKey;
}

function iconFor(providerId) {
  for (const provider of PROVIDERS) {
    if (provider.id === providerId) return provider.icon;
  }
  return PROVIDERS[0].icon;
}

function isOptionalProvider(providerId) {
  return OPTIONAL_PROVIDER_IDS.includes(providerId);
}

module.exports = {
  PROVIDERS,
  POPOVER_IDS,
  OPTIONAL_PROVIDER_IDS,
  ANCHOR_SIZE,
  POPOVER_WIDTH,
  POPOVER_GAP,
  POPOVER_HOVER_BRIDGE_HEIGHT,
  POPOVER_ENTER_SECONDS,
  POPOVER_EXIT_SECONDS,
  POPOVER_ANIMATION_FRAME_SECONDS,
  POPOVER_ENTER_STEPS,
  POPOVER_EXIT_STEPS,
  POPOVER_SLIDE_OFFSET,
  anchorKeyFor,
  iconFor,
  isOptionalProvider,
};
