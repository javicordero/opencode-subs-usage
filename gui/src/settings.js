// Settings page renderer: the single "Check for updates" row that mirrors the in-app update
// state machine. Idle, up to date and failed show only Check; available adds Download and
// Release notes; ready asks for Install or Cancel; busy phases show one disabled progress
// button. Nothing runs at render time.
"use strict";

const updatesModule = require("./updates");

function createSettingsRenderer({ ui, format, updateFlow, platform, openUrl, onRefresh, spawn }) {
  const t = format.t;

  function reasonText(code) {
    const key = "settings.updates.reason." + (typeof code === "string" && code ? code : "unknown");
    const text = t(key);
    return text === key ? t("settings.updates.reason.unknown") : text;
  }

  function updateDescription() {
    const current = updateFlow.state();
    if (current.phase === "checking") {
      return t("settings.updates.checking");
    }
    if (current.phase === "uptodate") {
      return t("settings.updates.latest", { version: current.version || updatesModule.LOCAL_VERSION });
    }
    if (current.phase === "available") {
      return platform === "linux"
        ? t("settings.updates.available", { version: current.version })
        : t("settings.updates.platformGate");
    }
    if (current.phase === "downloading") {
      return t("settings.updates.downloading", { version: current.version });
    }
    if (current.phase === "verifying") {
      return t("settings.updates.verifying");
    }
    if (current.phase === "ready") {
      return t("settings.updates.ready", { version: current.version, backup: current.backup });
    }
    if (current.phase === "installing") {
      return t("settings.updates.installing", { version: current.version });
    }
    if (current.phase === "done") {
      return t("settings.updates.done", { version: current.version });
    }
    if (current.phase === "failed") {
      if (current.reason === "restore" && current.backup) {
        return t("settings.updates.failedRestore", { backup: current.backup });
      }
      if (current.reason === "install" && current.backup) {
        return t("settings.updates.failedInstall", { backup: current.backup });
      }
      return t("settings.updates.failed", { reason: reasonText(current.reason) });
    }
    return t("settings.updates.description");
  }

  function updateLinks() {
    const current = updateFlow.state();
    return updatesModule.availableLinks({
      kind: current.phase === "available" ? "available" : "",
      version: current.version,
    });
  }

  function refresh() {
    if (typeof onRefresh === "function") {
      try {
        onRefresh();
      } catch {
        // A redraw that cannot run leaves the row as it is.
      }
    }
  }

  // Every action is a task; a synchronous task.spawn refusal leaves the row as it was.
  function runUpdate(action) {
    try {
      if (!spawn || typeof spawn.spawn !== "function") {
        refresh();
        return;
      }
      spawn.spawn(async () => {
        try {
          await action();
        } catch {
          // The flow records its own neutral failure before answering.
        }
        refresh();
      });
    } catch {
      refresh();
    }
  }

  function updateActions() {
    const current = updateFlow.state();
    const links = updateLinks();
    const phase = current.phase;
    const children = [];

    if (phase === "idle" || phase === "uptodate" || phase === "available" || phase === "failed") {
      children.push(
        ui.button({
          key: "subs-usage-settings-updates-check",
          text: t("settings.updates.check"),
          variant: "outline",
          size: "small",
          onPress: () => {
            runUpdate(() => updateFlow.check());
          },
        })
      );
    }
    if (phase === "checking") {
      children.push(
        ui.button({
          key: "subs-usage-settings-updates-check",
          text: t("settings.updates.check"),
          variant: "outline",
          size: "small",
          disabled: true,
          loading: true,
          onPress: () => {},
        })
      );
    }
    if (phase === "available" && links) {
      if (platform === "linux") {
        children.push(
          ui.button({
            key: "subs-usage-settings-updates-download",
            text: t("settings.updates.download", { version: current.version }),
            variant: "contrast",
            size: "small",
            onPress: () => {
              runUpdate(() => updateFlow.download());
            },
          })
        );
      }
      children.push(
        ui.button({
          key: "subs-usage-settings-updates-notes",
          text: t("settings.updates.notes"),
          variant: "ghost",
          size: "small",
          onPress: () => {
            if (typeof openUrl === "function") openUrl(links.notes);
          },
        })
      );
    }
    if (phase === "ready") {
      children.push(
        ui.button({
          key: "subs-usage-settings-updates-install",
          text: t("settings.updates.install", { version: current.version }),
          variant: "contrast",
          size: "small",
          onPress: () => {
            runUpdate(() => updateFlow.install());
          },
        }),
        ui.button({
          key: "subs-usage-settings-updates-cancel",
          text: t("common.cancel"),
          variant: "neutral",
          size: "small",
          onPress: () => {
            updateFlow.cancel();
            refresh();
          },
        })
      );
    }
    if (phase === "downloading" || phase === "verifying" || phase === "installing") {
      const label =
        phase === "downloading"
          ? t("settings.updates.downloading", { version: current.version })
          : phase === "verifying"
            ? t("settings.updates.verifying")
            : t("settings.updates.installing", { version: current.version });
      children.push(
        ui.button({
          key: "subs-usage-settings-updates-working",
          text: label,
          variant: "outline",
          size: "small",
          disabled: true,
          loading: true,
          onPress: () => {},
        })
      );
    }

    return ui.row({ key: "subs-usage-settings-updates-actions", gap: 8, align: "center", wrap: true }, children);
  }

  function renderSettings() {
    const current = updateFlow.state();
    const rows = [
      ui.settingsRow(
        {
          key: "subs-usage-settings-updates",
          id: "subs-usage-settings-updates",
          title: t("settings.updates"),
          description: updateDescription(),
          // Announce a ready confirmation or an outcome; the description stays neutral even on
          // failure, so an update never paints a red error line.
          role:
            current.phase === "failed" || current.phase === "ready" || current.phase === "done"
              ? "alert"
              : "none",
        },
        updateActions()
      ),
    ];
    return ui.settingsList({ key: "subs-usage-settings-list", title: t("settings.title") }, rows);
  }

  return { renderSettings, updateActions, updateDescription, updateLinks };
}

module.exports = { createSettingsRenderer };
