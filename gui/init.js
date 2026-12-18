// Wiring only: services in, modules out. Every rule lives in gui/src/*.js.
"use strict";
const plugin = require("@opencode/plugin");
const ui = require("@opencode/ui");
const { createFormatter } = require("./src/format");
const { createHeaderRenderer } = require("./src/header");
const { createPopoverRenderer } = require("./src/popover");
const { createController } = require("./src/controller");
const { popoverMemoKey, headerMemoKey } = require("./src/model");
const { PROVIDERS, POPOVER_IDS, POPOVER_WIDTH } = require("./src/constants");

module.exports = plugin.defineWindow((ctx) => {
  const Server = ctx.GetService("Server");
  const Popover = ctx.GetService("Popover");
  const I18n = ctx.GetService("I18n");
  let System = null;
  try {
    System = ctx.GetService("System");
  } catch {
    System = null;
  }

  const changed = ctx.CreateSignal();
  const popoverChanged = ctx.CreateSignal();
  const format = createFormatter(I18n);
  const now = () => {
    try {
      if (System && typeof System.Now === "function") return System.Now();
    } catch {
      // fall back to date clock
    }
    return Date.now();
  };
  const localeVersion = () => {
    try {
      return I18n.Locale().id || "en";
    } catch {
      return "en";
    }
  };

  const controller = createController({
    Server,
    Popover,
    task: typeof task !== "undefined" ? task : null,
    changed,
    popoverChanged,
  });

  const openUrl = (href) => {
    if (href !== "https://chatgpt.com/settings/usage") return;
    try {
      if (System && typeof System.OpenExternal === "function") System.OpenExternal(href);
    } catch {
      // ignore
    }
  };

  const renderHeader = createHeaderRenderer({
    ui,
    format,
    onHover: (providerId, event) => controller.handleHover(providerId, event),
    onPress: (providerId) => controller.handlePress(providerId),
    onKey: (providerId, event) => controller.handleKey(providerId, event),
  });
  const renderPopover = createPopoverRenderer({
    ui,
    format,
    onPopoverHover: (event) => controller.handlePopoverHover(event),
    onPopoverPress: (providerId) => controller.handlePress(providerId),
    openUrl,
    now,
  });

  function registerPopover(providerId) {
    const id = POPOVER_IDS[providerId];
    if (!id) return;
    ctx.AddPopover({
      id,
      title: format.t("popover.title"),
      width: POPOVER_WIDTH,
      render: (view) => {
        const state = controller.getState();
        const progress = controller.getPopoverProgress();
        // Signal versions only trigger the host redraw; the memo version is derived from the
        // drawn state (plus locale/current minute and the quantized animation progress) so ticks
        // or redundant refreshes without a change do not rebuild the popover subtree.
        const version = [
          popoverMemoKey(providerId, state, localeVersion(), now()),
          Math.round(progress * 1000),
        ].join(":");
        return view.Memo(id + "-memo", version, () =>
          renderPopover({ view, providerId, state, progress, reducedMotion: view.reducedMotion })
        );
      },
    });
  }

  for (const provider of PROVIDERS) {
    registerPopover(provider.id);
  }

  ctx.AddSlot({
    id: "header",
    at: "session.header",
    order: 9,
    render: (view, props) => {
      const state = controller.getState();
      const version = headerMemoKey(
        state,
        localeVersion(),
        Boolean(props && props.compact),
        props && props.sessionId
      );
      return view.Memo("subs-usage-header-memo", version, () =>
        renderHeader({ view, props, state })
      );
    },
  });

  try {
    if (I18n && I18n.Changed && typeof I18n.Changed.Connect === "function") {
      I18n.Changed.Connect(() => changed.Fire());
    }
  } catch {
    // Locale changes still redraw the host on their own; the memo key includes the locale id.
  }

  try {
    if (ctx.FocusChanged && typeof ctx.FocusChanged.Connect === "function") {
      ctx.FocusChanged.Connect((isFocused) => controller.handleFocus(isFocused));
    }
  } catch {
    // keep polling as focused
  }

  try {
    if (Server && Server.Connected && typeof Server.Connected.Connect === "function") {
      Server.Connected.Connect((connected) => controller.handleConnected(connected));
    }
  } catch {
    // initial refresh and retry backoff still work
  }

  try {
    if (ctx.Disposing && typeof ctx.Disposing.Connect === "function") {
      ctx.Disposing.Connect(() => controller.dispose());
    }
  } catch {
    // host cancels tasks on dispose
  }

  controller.start();
});
