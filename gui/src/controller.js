// State, polling, retry and popover lifecycle for the GUI half. Extracted from init.js so the
// hover/close/cleanup rules can be tested with mock services and a fake task scheduler.
"use strict";

const { parseRpcResponse, nextRetryDelay } = require("./model");
const {
  POPOVER_IDS,
  POPOVER_GAP,
  POPOVER_ANIMATION_FRAME_SECONDS,
  POPOVER_ENTER_STEPS,
  POPOVER_EXIT_STEPS,
  anchorKeyFor,
} = require("./constants");

const RPC_ID = "subs-usage";
const RPC_METHOD = "get";
const POLL_SECONDS = 60;
const CLOSE_DELAY_SECONDS = 0.25;
const TICK_SECONDS = 30;

function createController(options) {
  const Server = options.Server;
  const Popover = options.Popover;
  const task = options.task || null;
  const changed = options.changed;
  const popoverChanged = options.popoverChanged || changed;

  let state = { snapshot: null, phase: "loading", errorCode: null };
  let failures = 0;
  let focused = true;
  let disposed = false;
  let inFlight = false;
  let pollTimer = null;
  let retryTimer = null;
  let closeTimer = null;
  let tickTimer = null;
  let animTimer = null;
  let animToken = 0;
  let openProviderId = null;
  // closed -> entering (opacity/offset tweening open) -> visible -> exiting (tweening out while
  // the host overlay stays until the final step calls Popover.Close()).
  let popoverPhase = "closed";
  let popoverProgress = 0;

  function cancelHandle(handle) {
    if (!handle) return;
    try {
      if (typeof handle.cancel === "function") handle.cancel();
    } catch {
      // already finished
    }
  }

  function clearSchedule() {
    cancelHandle(pollTimer);
    pollTimer = null;
    cancelHandle(retryTimer);
    retryTimer = null;
  }

  function cancelClose() {
    cancelHandle(closeTimer);
    closeTimer = null;
  }

  function stopTick() {
    cancelHandle(tickTimer);
    tickTimer = null;
  }

  function cancelAnimation() {
    cancelHandle(animTimer);
    animTimer = null;
    animToken += 1;
  }

  function smoothstep(t) {
    const x = Math.min(1, Math.max(0, t));
    return x * x * (3 - 2 * x);
  }

  function firePopoverChanged() {
    try {
      popoverChanged.Fire();
    } catch {
      // signal unavailable
    }
  }

  function hostIsOpen(providerId) {
    const id = POPOVER_IDS[providerId];
    if (!id) return false;
    try {
      if (Popover && typeof Popover.IsOpen === "function") {
        return Boolean(Popover.IsOpen(id));
      }
    } catch {
      return false;
    }
    return openProviderId === providerId;
  }

  function clearHostClosedState() {
    openProviderId = null;
    popoverPhase = "closed";
    popoverProgress = 0;
    cancelAnimation();
    stopTick();
  }

  function syncOpenState() {
    if (openProviderId && !hostIsOpen(openProviderId)) {
      // The host closed our popover on its own (Escape, scrim or surface change). There is no
      // overlay left to animate out, so drop every pending animation/tick cleanly.
      clearHostClosedState();
    }
  }

  function getState() {
    syncOpenState();
    return state;
  }

  function getOpenProviderId() {
    syncOpenState();
    return openProviderId;
  }

  function getPopoverProgress() {
    syncOpenState();
    return openProviderId ? popoverProgress : 0;
  }

  function isPopoverContentVisible() {
    syncOpenState();
    return Boolean(openProviderId) && popoverPhase === "visible";
  }

  function isOpen(providerId) {
    syncOpenState();
    return hostIsOpen(providerId);
  }

  function closePopoverNow() {
    cancelClose();
    cancelAnimation();
    stopTick();
    popoverPhase = "closed";
    popoverProgress = 0;
    const had = openProviderId;
    openProviderId = null;
    if (had && hostIsOpen(had)) {
      try {
        if (Popover && typeof Popover.Close === "function") Popover.Close();
      } catch {
        // no popover open
      }
    }
  }

  function animatePopover(from, to, steps, phase, onDone) {
    cancelHandle(animTimer);
    animTimer = null;
    const token = ++animToken;
    popoverPhase = phase;
    popoverProgress = from;
    if (!task || typeof task.delay !== "function") {
      popoverProgress = to;
      if (onDone) onDone();
      else firePopoverChanged();
      return;
    }
    let step = 0;
    const total = Math.max(1, steps);
    const tick = () => {
      animTimer = null;
      if (disposed || token !== animToken) return;
      if (!openProviderId) {
        popoverPhase = "closed";
        popoverProgress = 0;
        return;
      }
      if (!hostIsOpen(openProviderId)) {
        clearHostClosedState();
        return;
      }
      step += 1;
      const t = Math.min(1, step / total);
      popoverProgress = from + (to - from) * smoothstep(t);
      if (step >= total) {
        popoverProgress = to;
        if (onDone) onDone();
        else firePopoverChanged();
        return;
      }
      firePopoverChanged();
      animTimer = task.delay(POPOVER_ANIMATION_FRAME_SECONDS, tick);
    };
    animTimer = task.delay(POPOVER_ANIMATION_FRAME_SECONDS, tick);
  }

  function startEnter(from = 0) {
    animatePopover(from, 1, POPOVER_ENTER_STEPS, "entering", () => {
      if (disposed || !openProviderId) return;
      popoverPhase = "visible";
      popoverProgress = 1;
      firePopoverChanged();
    });
  }

  function startExit() {
    stopTick();
    const from = popoverProgress;
    animatePopover(from, 0, POPOVER_EXIT_STEPS, "exiting", () => {
      closePopoverNow();
    });
  }

  function closePopover() {
    cancelClose();
    const provider = openProviderId;
    if (!provider) {
      popoverPhase = "closed";
      popoverProgress = 0;
      cancelAnimation();
      return;
    }
    if (!hostIsOpen(provider)) {
      clearHostClosedState();
      return;
    }
    if (popoverPhase === "exiting") return;
    // Nothing visible yet or no scheduler: close immediately.
    if (popoverProgress <= 0 || !task || typeof task.delay !== "function") {
      closePopoverNow();
      return;
    }
    stopTick();
    startExit();
  }

  function scheduleClose() {
    cancelClose();
    if (!openProviderId || popoverPhase === "exiting") return;
    if (!task || typeof task.delay !== "function") return;
    closeTimer = task.delay(CLOSE_DELAY_SECONDS, () => {
      closeTimer = null;
      if (disposed || !openProviderId) return;
      if (!hostIsOpen(openProviderId)) {
        clearHostClosedState();
        return;
      }
      closePopover();
    });
  }

  function startTick() {
    stopTick();
    if (!task || typeof task.delay !== "function") return;
    tickTimer = task.delay(TICK_SECONDS, () => {
      tickTimer = null;
      if (disposed || !openProviderId) return;
      if (!hostIsOpen(openProviderId)) {
        // Host closed the popover externally (Escape/scrim): clean up and stop the orphan tick.
        clearHostClosedState();
        return;
      }
      if (popoverPhase === "exiting" || popoverPhase === "entering") return;
      firePopoverChanged();
      startTick();
    });
  }

  function openPopover(providerId) {
    cancelClose();
    const id = POPOVER_IDS[providerId];
    if (!id) return;
    syncOpenState();
    if (hostIsOpen(providerId)) {
      // Already open: never call Popover.Open again (the host would restart its transition and
      // flash the popover). Keep the existing tick if one is already running.
      openProviderId = providerId;
      if (popoverPhase === "exiting") {
        // Re-hovered/triggered while fading out: tween back open instead of reopening.
        startEnter(popoverProgress);
        if (!tickTimer) startTick();
        refresh(false, "open");
      } else if (popoverPhase === "closed") {
        startEnter(0);
        if (!tickTimer) startTick();
        refresh(false, "open");
      } else if (!tickTimer) startTick();
      return;
    }
    // Only close a popover we know is still ours; a stale id must not close an unrelated one.
    if (openProviderId && openProviderId !== providerId && hostIsOpen(openProviderId)) {
      closePopoverNow();
    }
    openProviderId = null;
    popoverPhase = "closed";
    popoverProgress = 0;
    cancelAnimation();
    const anchorKey = anchorKeyFor(providerId);
    try {
      if (!Popover || typeof Popover.Open !== "function") return;
      popoverPhase = "entering";
      popoverProgress = 0;
      Popover.Open({
        id,
        anchorKey,
        triggerKey: anchorKey,
        side: "bottom",
        align: "end",
        gap: POPOVER_GAP,
        data: { provider: providerId },
      });
      openProviderId = providerId;
      startEnter(0);
      startTick();
      // Opening the popover asks for a non-forced refresh: the server TTL cache and single-flight
      // absorb it when data is still fresh, and opt-in providers keep their own 5 min interval.
      refresh(false, "open");
    } catch {
      openProviderId = null;
      popoverPhase = "closed";
      popoverProgress = 0;
      cancelAnimation();
    }
  }

  function togglePopover(providerId) {
    cancelClose();
    syncOpenState();
    if (hostIsOpen(providerId)) {
      openProviderId = providerId;
      if (popoverPhase === "exiting") {
        startEnter(popoverProgress);
        if (!tickTimer) startTick();
      } else {
        closePopover();
      }
    } else {
      openPopover(providerId);
    }
  }

  function handleHover(providerId, event) {
    if (disposed || !event || event.kind !== "hover") return;
    if (event.entered) {
      cancelClose();
      openPopover(providerId);
      return;
    }
    // While our popover is open the host's full-window scrim covers the header ring, so a
    // pointer move over the ring makes the ring emit hover leave even though the pointer is still
    // on it. Ignore that leave here; the popover's hover bridge/content tracks real hover-out and
    // schedules the close instead (otherwise hover would close/reopen the popover in a loop).
    syncOpenState();
    if (!openProviderId || openProviderId === providerId) return;
    scheduleClose();
  }

  function handlePress(providerId) {
    if (disposed) return;
    cancelClose();
    togglePopover(providerId);
  }

  function handleKey(providerId, event) {
    if (disposed || !event || event.kind !== "key-down") return;
    const name = event.keyName || event.key || "";
    if (name === "Enter") {
      togglePopover(providerId);
    } else if (name === "Escape") {
      syncOpenState();
      closePopover();
    }
  }

  function handlePopoverHover(event) {
    if (disposed || !event || event.kind !== "hover") return;
    if (event.entered) cancelClose();
    else scheduleClose();
  }

  function scheduleNext() {
    clearSchedule();
    if (disposed || !focused) return;
    if (!task || typeof task.delay !== "function") return;
    if (failures > 0) {
      retryTimer = task.delay(nextRetryDelay(failures), () => {
        retryTimer = null;
        refresh(false, "retry");
      });
    } else {
      pollTimer = task.delay(POLL_SECONDS, () => {
        pollTimer = null;
        refresh(false, "poll");
      });
    }
  }

  function refresh(force = false, reason = "poll") {
    if (disposed || inFlight || !focused) return;
    if (!state.snapshot) {
      state = { snapshot: null, phase: "loading", errorCode: null };
      try {
        changed.Fire();
      } catch {
        // ignore
      }
    }
    inFlight = true;
    if (!task || typeof task.spawn !== "function") {
      inFlight = false;
      return;
    }
    task.spawn(async () => {
      let next = null;
      try {
        const response = await Server.RpcAsync(RPC_ID, RPC_METHOD, { refresh: Boolean(force) });
        const parsed = parseRpcResponse(response);
        if (parsed.ok) {
          failures = 0;
          next = { snapshot: parsed.snapshot, phase: "ready", errorCode: null };
        } else {
          failures += 1;
          next = {
            snapshot: state.snapshot,
            phase: state.snapshot ? "ready" : "error",
            errorCode: parsed.error,
          };
        }
      } catch (error) {
        failures += 1;
        const message = String((error && error.message) || error || "");
        const code = /no server|unavailable|not connected/i.test(message) ? "rpc-unavailable" : "rpc-error";
        next = {
          snapshot: state.snapshot,
          phase: state.snapshot ? "ready" : "error",
          errorCode: code,
        };
      }
      inFlight = false;
      if (disposed) return;
      state = next;
      try {
        changed.Fire();
      } catch {
        // ignore
      }
      scheduleNext();
    });
  }

  function handleFocus(isFocused) {
    focused = Boolean(isFocused);
    if (disposed) return;
    if (focused) {
      if (!inFlight) refresh(false, "focus");
      scheduleNext();
    } else {
      clearSchedule();
    }
  }

  function handleConnected(connected) {
    if (disposed) return;
    if (connected) {
      failures = 0;
      clearSchedule();
      if (!inFlight) refresh(false, "connected");
    }
  }

  function dispose() {
    if (disposed) return;
    disposed = true;
    clearSchedule();
    // Disposal closes at once: no exit animation delay or timers may survive.
    closePopoverNow();
  }

  function start() {
    refresh(false, "init");
  }

  return {
    start,
    refresh,
    getState,
    getOpenProviderId,
    getPopoverProgress,
    isPopoverContentVisible,
    isOpen,
    openPopover,
    closePopover,
    togglePopover,
    handleHover,
    handlePress,
    handleKey,
    handlePopoverHover,
    handleFocus,
    handleConnected,
    dispose,
  };
}

module.exports = { createController };
