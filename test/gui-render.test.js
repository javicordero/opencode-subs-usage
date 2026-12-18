import test from "node:test";
import assert from "node:assert/strict";
import { createRequire } from "node:module";
import { makeI18n } from "./support/helpers.js";

const require = createRequire(import.meta.url);
const { createHeaderRenderer } = require("../gui/src/header.js");
const { createPopoverRenderer } = require("../gui/src/popover.js");
const { createController } = require("../gui/src/controller.js");
const { createFormatter } = require("../gui/src/format.js");
const {
  POPOVER_ANIMATION_FRAME_SECONDS,
  POPOVER_ENTER_STEPS,
  POPOVER_EXIT_STEPS,
} = require("../gui/src/constants.js");

const NOW_ISO = "2026-12-17T12:00:00.000Z";
const NOW_MS = Date.parse(NOW_ISO);
const FUTURE = (hours) => new Date(NOW_MS + hours * 3600 * 1000).toISOString();

function makeUi() {
  const ui = {};
  for (const name of ["box", "row", "col", "frame", "text", "rich", "icon", "progressCircle", "spacer"]) {
    ui[name] = (...args) => {
      if (name === "text" || name === "icon") {
        return { type: name, content: args[0], props: args[1] || {}, children: [] };
      }
      if (name === "rich") {
        return { type: name, content: args[0], props: args[1] || {}, children: [] };
      }
      return { type: name, props: args[0] || {}, children: (args[1] || []).filter(Boolean) };
    };
  }
  return ui;
}

const view = {
  dark: true,
  reducedMotion: false,
  Handler: (fn) => fn,
  Memo: (key, version, build) => build(),
};

function snapshotFixture(overrides = {}) {
  const openai = overrides.openai || {
    id: "openai",
    label: "OpenAI",
    status: "ok",
    available: true,
    severity: "warning",
    reason: null,
    stale: false,
    fetchedAt: NOW_ISO,
    windows: [
      { key: "fiveHour", label: "5h", remainingPercent: 72, usedPercent: 28, resetsAt: FUTURE(2), limited: false, severity: "healthy" },
      { key: "weekly", label: "Weekly", remainingPercent: 22, usedPercent: 78, resetsAt: FUTURE(72), limited: false, severity: "warning" },
      { key: "monthly", label: "Monthly", remainingPercent: 60, usedPercent: 40, resetsAt: FUTURE(480), limited: false, severity: "healthy" },
    ],
    resets: { availableCount: 3, expiresAt: [FUTURE(24), FUTURE(72), FUTURE(120)] },
  };
  const go = overrides.go || {
    id: "opencode-go",
    label: "OpenCode Go",
    status: "ok",
    available: true,
    severity: "critical",
    reason: null,
    stale: false,
    fetchedAt: NOW_ISO,
    windows: [
      { key: "fiveHour", label: "5h", remainingPercent: 8, usedPercent: 92, resetsAt: FUTURE(1), limited: false, severity: "critical" },
      { key: "weekly", label: "Weekly", remainingPercent: 25, usedPercent: 75, resetsAt: FUTURE(96), limited: false, severity: "warning" },
      { key: "monthly", label: "Monthly", remainingPercent: 55, usedPercent: 45, resetsAt: FUTURE(432), limited: false, severity: "healthy" },
    ],
    resets: null,
  };
  return { schema: 1, fetchedAt: NOW_ISO, stale: false, providers: [openai, go] };
}

function allNodes(node, out = []) {
  if (!node) return out;
  if (Array.isArray(node)) {
    for (const item of node) allNodes(item, out);
    return out;
  }
  if (typeof node === "object") {
    out.push(node);
    if (Array.isArray(node.children)) for (const child of node.children) allNodes(child, out);
  }
  return out;
}

test("header renders OpenAI then OpenCode Go as child-keyed anchors before the context slot", () => {
  const ui = makeUi();
  const format = createFormatter(makeI18n("en"));
  const events = [];
  const renderHeader = createHeaderRenderer({
    ui,
    format,
    onHover: (id, ev) => events.push(["hover", id, ev.entered]),
    onPress: (id) => events.push(["press", id]),
    onKey: (id, ev) => events.push(["key", id, ev.keyName]),
  });
  const root = renderHeader({
    view,
    props: { compact: false },
    state: { snapshot: snapshotFixture(), phase: "ready", errorCode: null },
  });
  assert.equal(root.type, "row");
  assert.equal(root.props.key, undefined); // root key is replaced by the host
  assert.equal(root.props.role, "group");
  assert.equal(root.children.length, 2);
  const [openai, go] = root.children;
  assert.equal(openai.type, "frame");
  assert.equal(openai.props.key, "subs-usage-openai-anchor");
  assert.equal(go.props.key, "subs-usage-go-anchor");
  assert.equal(openai.props.role, "button");
  assert.equal(openai.props.focusable, true);
  assert.match(openai.props.label, /OpenAI quota: 22% remaining/);
  assert.match(go.props.label, /OpenCode Go quota: 8% remaining/);

  const openaiNodes = allNodes(openai);
  const goNodes = allNodes(go);
  const openaiRing = openaiNodes.find((n) => n.type === "progressCircle");
  const goRing = goNodes.find((n) => n.type === "progressCircle");
  assert.equal(openaiRing.props.appearance, "indicator");
  assert.equal(openaiRing.props.overlay, "surface-press");
  assert.equal(openaiRing.props.percentage, 22);
  assert.equal(openaiRing.props.progress, "status-warning");
  assert.equal(goRing.props.percentage, 8);
  assert.equal(goRing.props.progress, "status-danger");
  assert.equal(openaiNodes.find((n) => n.type === "icon").content, "quota-openai");
  assert.equal(goNodes.find((n) => n.type === "icon").content, "quota-go");
  assert.equal(openaiNodes.some((n) => n.props && n.props.fill === "status-danger"), false);
  assert.equal(goNodes.some((n) => n.props && n.props.fill === "status-danger" && n.props.w === 6), true);

  openai.props.onHover({ kind: "hover", entered: true });
  openai.props.onPress();
  openai.props.onKey({ kind: "key-down", keyName: "Enter" });
  assert.deepEqual(events, [
    ["hover", "openai", true],
    ["press", "openai"],
    ["key", "openai", "Enter"],
  ]);
});

test("header keeps unavailable OpenAI neutral and non-critical", () => {
  const ui = makeUi();
  const format = createFormatter(makeI18n("es"));
  const renderHeader = createHeaderRenderer({ ui, format, onHover: () => {}, onPress: () => {}, onKey: () => {} });
  const snapshot = snapshotFixture({
    openai: {
      id: "openai",
      label: "OpenAI",
      status: "unavailable",
      available: false,
      severity: "neutral",
      reason: "token-sharing-unsupported",
      stale: false,
      fetchedAt: NOW_ISO,
      windows: [],
      resets: null,
    },
  });
  const root = renderHeader({ view, props: {}, state: { snapshot, phase: "ready", errorCode: null } });
  const openaiNodes = allNodes(root.children[0]);
  const ring = openaiNodes.find((n) => n.type === "progressCircle");
  assert.equal(ring.props.percentage, 0);
  assert.equal(ring.props.progress, "icon-weaker");
  assert.match(root.children[0].props.label, /no disponible/);
  assert.equal(openaiNodes.some((n) => n.props && n.props.fill === "status-danger"), false);
});

test("header marks stale providers with an aged ring, warning dot and stale aria label", () => {
  const ui = makeUi();
  const format = createFormatter(makeI18n("en"));
  const renderHeader = createHeaderRenderer({ ui, format, onHover: () => {}, onPress: () => {}, onKey: () => {} });
  const snapshot = {
    schema: 1,
    fetchedAt: NOW_ISO,
    stale: true,
    providers: [
      providerFixture("openai", {
        stale: true,
        windows: [{ key: "weekly", label: "Weekly", remainingPercent: 22, usedPercent: 78, resetsAt: FUTURE(72), limited: false, severity: "warning" }],
      }),
      providerFixture("opencode-go", {
        windows: [{ key: "fiveHour", label: "5h", remainingPercent: 8, usedPercent: 92, resetsAt: FUTURE(1), limited: false, severity: "critical" }],
      }),
    ],
  };
  const root = renderHeader({ view, props: {}, state: { snapshot, phase: "ready", errorCode: null } });
  const [staleNode, freshNode] = root.children;
  assert.match(staleNode.props.label, /OpenAI quota: 22% remaining \(last known data\)/);
  assert.doesNotMatch(freshNode.props.label, /last known data/);
  const staleRing = allNodes(staleNode).find((n) => n.type === "progressCircle");
  const freshRing = allNodes(freshNode).find((n) => n.type === "progressCircle");
  assert.equal(staleRing.props.opacity, 0.65);
  assert.equal(freshRing.props.opacity, undefined);
  const staleDot = allNodes(staleNode).find((n) => n.props && n.props.key === "subs-usage-openai-anchor-stale");
  assert.ok(staleDot);
  assert.equal(staleDot.props.fill, "status-warning");
  assert.deepEqual(staleDot.props.pin, { right: 0, bottom: 0 });
  assert.equal(allNodes(freshNode).some((n) => n.props && n.props.fill === "status-warning"), false);

  const esRoot = createHeaderRenderer({
    ui,
    format: createFormatter(makeI18n("es")),
    onHover: () => {},
    onPress: () => {},
    onKey: () => {},
  })({ view, props: {}, state: { snapshot, phase: "ready", errorCode: null } });
  assert.match(esRoot.children[0].props.label, /22% restante \(últimos datos conocidos\)/);
});

test("popover renders window rows, bars, resets segments and the OpenAI unavailable link", () => {
  const ui = makeUi();
  const format = createFormatter(makeI18n("en"));
  let opened = null;
  let hovered = 0;
  const renderPopover = createPopoverRenderer({
    ui,
    format,
    onPopoverHover: () => { hovered += 1; },
    openUrl: (url) => { opened = url; },
    now: () => NOW_MS,
  });
  const state = { snapshot: snapshotFixture(), phase: "ready", errorCode: null };
  const openaiBody = renderPopover({ view, providerId: "openai", state });
  // The popover's own container paints an opaque semantic surface, not a transparent or literal
  // colour, so content underneath cannot show through.
  assert.equal(openaiBody.type, "col");
  assert.equal(openaiBody.props.fill, "surface-1");
  assert.equal(String(openaiBody.props.fill).startsWith("#"), false);
  assert.equal(openaiBody.props.opacity, 1);
  assert.deepEqual(openaiBody.props.offset, { x: 0, y: 0 });
  assert.equal(openaiBody.props.border, "border-weak");
  const mid = renderPopover({ view, providerId: "openai", state, progress: 0.5 });
  assert.equal(mid.props.opacity, 0.5);
  assert.deepEqual(mid.props.offset, { x: 0, y: -2 });
  const hidden = renderPopover({ view, providerId: "openai", state, progress: 0 });
  assert.equal(hidden.props.opacity, 0.01);
  assert.deepEqual(hidden.props.offset, { x: 0, y: -4 });
  const reduced = renderPopover({ view, providerId: "openai", state, progress: 0.5, reducedMotion: true });
  assert.equal(reduced.props.opacity, 0.5);
  assert.deepEqual(reduced.props.offset, { x: 0, y: 0 });
  const bridge = openaiBody.children.find((n) => n && n.props && n.props.key === "subs-usage-hover-bridge");
  assert.ok(bridge, "popover must render the hover bridge over its anchor");
  assert.deepEqual(bridge.props.pin, { top: -30, right: 0 });
  assert.equal(bridge.props.w, 24);
  assert.equal(bridge.props.h, 30);
  assert.equal(typeof bridge.props.onHover, "function");
  assert.equal(typeof bridge.props.onPress, "function");
  const texts = allNodes(openaiBody).filter((n) => n.type === "text").map((n) => n.content);
  assert.ok(texts.includes("OpenAI"));
  assert.ok(texts.includes("5h"));
  assert.ok(texts.includes("Weekly"));
  assert.ok(texts.includes("Monthly"));
  assert.ok(texts.includes("72% remaining"));
  assert.ok(texts.includes("22% remaining"));
  assert.ok(texts.includes("Resets in 2h"));
  assert.ok(texts.includes("Resets"));
  assert.ok(texts.includes("3 available"));
  assert.equal(texts.filter((t) => t.startsWith("Expires in ")).length, 3);
  const fills = allNodes(openaiBody).filter((n) => n.type === "box" && typeof n.props.w === "string" && n.props.w.endsWith("%"));
  assert.deepEqual(fills.map((n) => [n.props.w, n.props.fill]), [
    ["72%", "status-success"],
    ["22%", "status-warning"],
    ["60%", "status-success"],
  ]);
  openaiBody.props.onHover({ kind: "hover", entered: true });
  assert.equal(hovered, 1);

  const goBody = renderPopover({ view, providerId: "opencode-go", state });
  const goTexts = allNodes(goBody).filter((n) => n.type === "text").map((n) => n.content);
  assert.ok(goTexts.includes("8% remaining"));
  assert.ok(goTexts.includes("Resets in 1h"));
  const goFills = allNodes(goBody).filter((n) => n.type === "box" && typeof n.props.w === "string" && n.props.w.endsWith("%"));
  assert.deepEqual(goFills.map((n) => [n.props.w, n.props.fill]), [
    ["8%", "status-danger"],
    ["25%", "status-warning"],
    ["55%", "status-success"],
  ]);

  const unavailableState = {
    snapshot: snapshotFixture({
      openai: {
        id: "openai",
        label: "OpenAI",
        status: "unavailable",
        available: false,
        severity: "neutral",
        reason: "token-sharing-unsupported",
        stale: false,
        fetchedAt: NOW_ISO,
        windows: [],
        resets: null,
      },
    }),
    phase: "ready",
    errorCode: null,
  };
  const unavailable = renderPopover({ view, providerId: "openai", state: unavailableState });
  const rich = allNodes(unavailable).find((n) => n.type === "rich");
  assert.ok(rich);
  const link = rich.content[0];
  assert.equal(link.href, "https://chatgpt.com/settings/usage");
  rich.props.onLink({ href: link.href });
  assert.equal(opened, link.href);
  const unavailableTexts = allNodes(unavailable).filter((n) => n.type === "text").map((n) => n.content);
  assert.ok(unavailableTexts.some((t) => t.includes("Signed in with ChatGPT (token-sharing)")));

  // Missing provider in a snapshot is reported as an invalid response, not "not connected".
  const missing = renderPopover({
    view,
    providerId: "openai",
    state: { snapshot: { schema: 1, fetchedAt: NOW_ISO, stale: false, providers: [] }, phase: "ready", errorCode: null },
  });
  assert.ok(allNodes(missing).some((n) => n.type === "text" && n.content === "The quota service returned an unexpected response."));

  // A snapshot with a previous state still shows an RPC error line.
  const withError = renderPopover({
    view,
    providerId: "opencode-go",
    state: { snapshot: snapshotFixture(), phase: "ready", errorCode: "rpc-unavailable" },
  });
  assert.ok(allNodes(withError).some((n) => n.type === "text" && n.content.includes("not ready yet")));
});

function makeSignal() {
  let version = 0;
  let fires = 0;
  return {
    get fires() { return fires; },
    Fire() { version += 1; fires += 1; },
    Version() { return version; },
  };
}

function makeScheduler() {
  const delays = [];
  const spawned = [];
  return {
    delays,
    spawned,
    spawn(fn) {
      const promise = Promise.resolve().then(fn);
      spawned.push(promise);
      return promise;
    },
    delay(seconds, callback) {
      const handle = {
        seconds,
        callback,
        canceled: false,
        fired: false,
        cancel() { this.canceled = true; },
      };
      delays.push(handle);
      return handle;
    },
    fire(handle) {
      handle.fired = true;
      handle.callback();
    },
    live() { return delays.filter((d) => !d.canceled && !d.fired); },
    findLive(seconds) { return delays.find((d) => d.seconds === seconds && !d.canceled && !d.fired); },
  };
}

function advancePopoverAnimation(scheduler, steps) {
  for (let i = 0; i < steps; i += 1) {
    const timer = scheduler.findLive(POPOVER_ANIMATION_FRAME_SECONDS);
    assert.ok(timer, "missing popover animation frame " + (i + 1));
    scheduler.fire(timer);
  }
}

function makeFakePopover() {
  const calls = [];
  let openId = null;
  return {
    calls,
    get openId() { return openId; },
    setOpen(id) { openId = id; },
    clear() { calls.length = 0; },
    Open(spec) {
      calls.push({ op: "open", ...spec });
      openId = spec.id;
    },
    Close() {
      calls.push({ op: "close" });
      openId = null;
    },
    IsOpen(id) { return openId === id; },
  };
}

const SNAPSHOT = snapshotFixture();

function rpcOk() {
  return { ok: true, status: 200, json: { output: SNAPSHOT } };
}

test("controller loads, polls, retries with backoff and pauses on blur", async () => {
  const scheduler = makeScheduler();
  const changed = makeSignal();
  const popoverChanged = makeSignal();
  let responses = [{ ok: false, status: 400, error: "RPC is unavailable" }, rpcOk(), rpcOk()];
  const calls = [];
  const Server = {
    async RpcAsync(id, method, input) {
      calls.push({ id, method, input });
      const next = responses.shift() || rpcOk();
      if (next instanceof Error) throw next;
      return next;
    },
  };
  const controller = createController({
    Server,
    Popover: makeFakePopover(),
    task: scheduler,
    changed,
    popoverChanged,
  });
  controller.start();
  await scheduler.spawned[0];
  assert.equal(calls[0].id, "subs-usage");
  assert.equal(calls[0].method, "get");
  assert.deepEqual(calls[0].input, { refresh: false });
  assert.equal(controller.getState().phase, "error");
  assert.equal(controller.getState().errorCode, "rpc-unavailable");
  const retry = scheduler.findLive(1);
  assert.ok(retry);

  scheduler.fire(retry);
  await scheduler.spawned[1];
  assert.equal(controller.getState().phase, "ready");
  assert.equal(changed.fires >= 2, true);
  const poll = scheduler.findLive(60);
  assert.ok(poll);
  assert.equal(calls.length, 2);

  // Focus loss cancels scheduled work; focus gain refreshes and schedules again.
  controller.handleFocus(false);
  assert.equal(scheduler.live().length, 0);
  controller.handleFocus(true);
  await scheduler.spawned[2];
  assert.equal(calls.length, 3);
  assert.ok(scheduler.findLive(60));

  // Concurrent refresh calls are single-flight at the GUI layer.
  controller.refresh(false, "test");
  const before = calls.length;
  controller.refresh(false, "test");
  await Promise.all(scheduler.spawned.slice(-1));
  assert.equal(calls.length, before + 1);

  controller.dispose();
  assert.equal(scheduler.live().length, 0);
});

test("controller hover opens the right popover and deferred close is cancelled inside it", async () => {
  const scheduler = makeScheduler();
  const popover = makeFakePopover();
  const controller = createController({
    Server: { async RpcAsync() { return rpcOk(); } },
    Popover: popover,
    task: scheduler,
    changed: makeSignal(),
    popoverChanged: makeSignal(),
  });
  controller.start();
  await scheduler.spawned[0];
  popover.clear();

  controller.handleHover("opencode-go", { kind: "hover", entered: true });
  assert.equal(popover.calls.length, 1);
  assert.deepEqual(popover.calls[0], {
    op: "open",
    id: "subs-usage-go",
    anchorKey: "subs-usage-go-anchor",
    triggerKey: "subs-usage-go-anchor",
    side: "bottom",
    align: "end",
    gap: 6,
    data: { provider: "opencode-go" },
  });
  assert.equal(controller.getOpenProviderId(), "opencode-go");
  assert.ok(scheduler.findLive(30));
  assert.equal(controller.getPopoverProgress(), 0);
  assert.ok(scheduler.findLive(POPOVER_ANIMATION_FRAME_SECONDS));

  // Re-entering the ring while the popover is open must not call Popover.Open again.
  controller.handleHover("opencode-go", { kind: "hover", entered: true });
  assert.equal(popover.calls.length, 1);
  assert.equal(scheduler.findLive(30).canceled, false);

  // The entrance tween steps opacity/offset over frames and then becomes visible.
  advancePopoverAnimation(scheduler, POPOVER_ENTER_STEPS);
  assert.equal(controller.getPopoverProgress(), 1);
  assert.equal(controller.isPopoverContentVisible(), true);
  assert.equal(scheduler.findLive(POPOVER_ANIMATION_FRAME_SECONDS), undefined);

  // The host scrim covers the ring once the popover opens, so a ring hover leave while open is
  // not a real pointer leave: it must not schedule a close (which would flicker open/closed).
  controller.handleHover("opencode-go", { kind: "hover", entered: false });
  assert.equal(scheduler.findLive(0.25), undefined);
  assert.equal(controller.getOpenProviderId(), "opencode-go");

  // Hovering the popover keeps it open; leaving it schedules the deferred close.
  controller.handlePopoverHover({ kind: "hover", entered: true });
  assert.equal(scheduler.findLive(0.25), undefined);
  controller.handlePopoverHover({ kind: "hover", entered: false });
  const closeDelay = scheduler.findLive(0.25);
  assert.ok(closeDelay);
  controller.handlePopoverHover({ kind: "hover", entered: true });
  assert.equal(closeDelay.canceled, true);

  // A tick while the same state is shown fires the countdown signal but never reopens/closes.
  popover.clear();
  const tick = scheduler.findLive(30);
  scheduler.fire(tick);
  assert.equal(popover.calls.length, 0);
  assert.equal(controller.getOpenProviderId(), "opencode-go");
  assert.ok(scheduler.findLive(30));

  // Leaving starts a frame tween; Popover.Close waits for the exit frames and keeps cleanup tight.
  controller.handlePopoverHover({ kind: "hover", entered: false });
  const closeDelay2 = scheduler.findLive(0.25);
  assert.ok(closeDelay2);
  scheduler.fire(closeDelay2);
  assert.equal(popover.calls.length, 0);
  assert.equal(controller.getOpenProviderId(), "opencode-go");
  assert.ok(scheduler.findLive(POPOVER_ANIMATION_FRAME_SECONDS));

  // The exit tween is bounded and finally calls Popover.Close and clears the tick.
  advancePopoverAnimation(scheduler, POPOVER_EXIT_STEPS);
  assert.equal(popover.calls.at(-1).op, "close");
  assert.equal(controller.getOpenProviderId(), null);
  assert.equal(controller.getPopoverProgress(), 0);
  assert.equal(scheduler.findLive(30), undefined);
  assert.equal(scheduler.findLive(0.25), undefined);
  assert.equal(scheduler.findLive(POPOVER_ANIMATION_FRAME_SECONDS), undefined);

  // Press and keyboard toggle / Escape.
  popover.clear();
  controller.handlePress("openai");
  assert.equal(popover.calls.at(-1).op, "open");
  assert.equal(popover.calls.at(-1).id, "subs-usage-openai");
  controller.handleKey("openai", { kind: "key-down", keyName: "Escape" });
  assert.equal(popover.calls.at(-1).op, "close");
  controller.handleKey("openai", { kind: "key-down", keyName: "Enter" });
  assert.equal(popover.calls.at(-1).op, "open");
  controller.handleKey("openai", { kind: "key-down", keyName: "Enter" });
  assert.equal(popover.calls.at(-1).op, "close");
});

test("controller requests a non-forced refresh whenever the popover opens", async () => {
  const scheduler = makeScheduler();
  const popover = makeFakePopover();
  const calls = [];
  const controller = createController({
    Server: {
      async RpcAsync(id, method, input) {
        calls.push({ id, method, input });
        return rpcOk();
      },
    },
    Popover: popover,
    task: scheduler,
    changed: makeSignal(),
    popoverChanged: makeSignal(),
  });
  controller.start();
  await scheduler.spawned[0];
  assert.deepEqual(calls, [{ id: "subs-usage", method: "get", input: { refresh: false } }]);

  controller.handleHover("opencode-go", { kind: "hover", entered: true });
  await scheduler.spawned.at(-1);
  assert.equal(calls.length, 2);
  assert.deepEqual(calls[1].input, { refresh: false });

  // Re-entering the ring while the popover is already open does not re-request.
  controller.handleHover("opencode-go", { kind: "hover", entered: true });
  await Promise.resolve();
  assert.equal(calls.length, 2);

  // Closing and reopening by click requests another non-forced refresh.
  controller.handlePress("opencode-go");
  assert.equal(controller.getOpenProviderId(), null);
  controller.handlePress("opencode-go");
  await scheduler.spawned.at(-1);
  assert.equal(calls.length, 3);
  assert.deepEqual(calls[2].input, { refresh: false });
  controller.dispose();
});

test("controller handles host-side popover close without orphan ticks or closing foreign popovers", async () => {
  const scheduler = makeScheduler();
  const popover = makeFakePopover();
  const popoverChanged = makeSignal();
  const controller = createController({
    Server: { async RpcAsync() { return rpcOk(); } },
    Popover: popover,
    task: scheduler,
    changed: makeSignal(),
    popoverChanged,
  });
  controller.start();
  await scheduler.spawned[0];

  // Host closes our popover via Escape/scrim. The tick must notice, fire nothing and stop.
  controller.handleHover("opencode-go", { kind: "hover", entered: true });
  popover.setOpen(null);
  const tick = scheduler.findLive(30);
  const firesBefore = popoverChanged.fires;
  scheduler.fire(tick);
  assert.equal(popoverChanged.fires, firesBefore);
  assert.equal(controller.getOpenProviderId(), null);
  assert.equal(controller.getPopoverProgress(), 0);
  assert.equal(scheduler.findLive(30), undefined);
  assert.equal(scheduler.findLive(POPOVER_ANIMATION_FRAME_SECONDS), undefined);

  // A stale local id must not cause Popover.Close() to close an unrelated host popover.
  controller.handleHover("opencode-go", { kind: "hover", entered: true });
  popover.clear();
  popover.setOpen("foreign-popover");
  popover.IsOpen = (id) => id === "foreign-popover";
  controller.handleHover("openai", { kind: "hover", entered: true });
  const firstCall = popover.calls[0];
  assert.equal(firstCall.op, "open");
  assert.equal(firstCall.id, "subs-usage-openai");
  assert.equal(popover.calls.some((c) => c.op === "close"), false);

  // Disposing closes only our open popover and clears every timer.
  popover.IsOpen = (id) => popover.openId === id;
  popover.clear();
  controller.handleHover("opencode-go", { kind: "hover", entered: true });
  popover.clear();
  controller.dispose();
  assert.equal(popover.calls.some((c) => c.op === "close"), true);
  assert.equal(controller.getOpenProviderId(), null);
  assert.equal(scheduler.live().length, 0);
  // Calls after dispose are ignored.
  popover.clear();
  controller.handlePress("openai");
  controller.handleFocus(true);
  controller.handleConnected(true);
  assert.equal(popover.calls.length, 0);
});

test("controller closes only its own popover when switching providers", async () => {
  const scheduler = makeScheduler();
  const popover = makeFakePopover();
  const controller = createController({
    Server: { async RpcAsync() { return rpcOk(); } },
    Popover: popover,
    task: scheduler,
    changed: makeSignal(),
    popoverChanged: makeSignal(),
  });
  controller.start();
  await scheduler.spawned[0];
  controller.handleHover("opencode-go", { kind: "hover", entered: true });
  popover.clear();
  controller.handleHover("openai", { kind: "hover", entered: true });
  assert.equal(popover.calls[0].op, "close");
  assert.equal(popover.calls[1].op, "open");
  assert.equal(popover.calls[1].id, "subs-usage-openai");
  assert.equal(controller.getOpenProviderId(), "openai");
  controller.dispose();
});

function providerFixture(id, overrides = {}) {
  return {
    id,
    label: id,
    status: "ok",
    available: true,
    severity: "healthy",
    reason: null,
    stale: false,
    fetchedAt: NOW_ISO,
    windows: [],
    resets: null,
    ...overrides,
  };
}

test("header shows only connected providers, hides not-connected and renders new providers", () => {
  const ui = makeUi();
  const format = createFormatter(makeI18n("en"));
  const renderHeader = createHeaderRenderer({ ui, format, onHover: () => {}, onPress: () => {}, onKey: () => {} });
  const snapshot = {
    schema: 1,
    fetchedAt: NOW_ISO,
    stale: false,
    providers: [
      providerFixture("openai", { status: "unavailable", available: false, severity: "neutral", reason: "not-connected" }),
      providerFixture("opencode-go", {
        severity: "warning",
        windows: [{ key: "fiveHour", label: "5h", remainingPercent: 20, usedPercent: 80, resetsAt: FUTURE(1), limited: false, severity: "warning" }],
      }),
      providerFixture("anthropic", {
        windows: [
          { key: "fiveHour", label: "5h", remainingPercent: 46, usedPercent: 54, resetsAt: FUTURE(2), limited: false, severity: "healthy" },
          { key: "weekly", label: "Weekly", remainingPercent: 69, usedPercent: 31, resetsAt: FUTURE(72), limited: false, severity: "healthy" },
        ],
      }),
      providerFixture("gemini", {
        status: "unavailable",
        available: false,
        severity: "neutral",
        reason: "gemini-usage-opt-in-off",
      }),
      providerFixture("github-copilot", { status: "unavailable", available: false, severity: "neutral", reason: "not-connected" }),
    ],
  };
  const root = renderHeader({ view, props: {}, state: { snapshot, phase: "ready", errorCode: null } });
  assert.deepEqual(root.children.map((c) => c.props.key), [
    "subs-usage-go-anchor",
    "subs-usage-anthropic-anchor",
    "subs-usage-gemini-anchor",
  ]);
  assert.equal(allNodes(root.children[0]).find((n) => n.type === "icon").content, "quota-go");
  assert.equal(allNodes(root.children[1]).find((n) => n.type === "icon").content, "quota-anthropic");
  assert.equal(allNodes(root.children[2]).find((n) => n.type === "icon").content, "quota-gemini");
  assert.match(root.children[1].props.label, /Claude quota: 46% remaining/);
  assert.match(root.children[2].props.label, /Gemini quota: unavailable/);
});

test("header shows a discreet neutral idle state when no provider is connected", () => {
  const ui = makeUi();
  const format = createFormatter(makeI18n("es"));
  const renderHeader = createHeaderRenderer({ ui, format, onHover: () => {}, onPress: () => {}, onKey: () => {} });
  const snapshot = {
    schema: 1,
    fetchedAt: NOW_ISO,
    stale: false,
    providers: ["openai", "opencode-go", "anthropic", "gemini", "github-copilot"].map((id) =>
      providerFixture(id, { status: "unavailable", available: false, severity: "neutral", reason: "not-connected" })
    ),
  };
  const root = renderHeader({ view, props: {}, state: { snapshot, phase: "ready", errorCode: null } });
  assert.equal(root.children.length, 1);
  const idle = root.children[0];
  assert.equal(idle.props.key, "subs-usage-idle-anchor");
  assert.equal(idle.props.label, "Sin suscripciones activas");
  assert.equal(idle.props.focusable, undefined);
  const ring = allNodes(idle).find((n) => n.type === "progressCircle");
  assert.equal(ring.props.percentage, 0);
  assert.equal(ring.props.progress, "icon-weaker");
});

test("popover uses centralized icons, daily window, localized reasons and optional missing state", () => {
  const ui = makeUi();
  const format = createFormatter(makeI18n("en"));
  const renderPopover = createPopoverRenderer({
    ui,
    format,
    onPopoverHover: () => {},
    openUrl: () => {},
    now: () => NOW_MS,
  });
  const snapshot = {
    schema: 1,
    fetchedAt: NOW_ISO,
    stale: false,
    providers: [
      providerFixture("anthropic", {
        windows: [{ key: "fiveHour", label: "5h", remainingPercent: 46, usedPercent: 54, resetsAt: FUTURE(2), limited: false, severity: "healthy" }],
      }),
      providerFixture("gemini", {
        windows: [{ key: "daily", label: "Daily", remainingPercent: 25, usedPercent: 75, resetsAt: FUTURE(12), limited: false, severity: "warning" }],
      }),
      providerFixture("github-copilot", {
        windows: [{ key: "monthly", label: "Monthly", remainingPercent: 58, usedPercent: 42, resetsAt: FUTURE(120), limited: false, severity: "healthy" }],
      }),
    ],
  };
  const state = { snapshot, phase: "ready", errorCode: null };
  const expectedIcons = {
    anthropic: "quota-anthropic",
    gemini: "quota-gemini",
    "github-copilot": "quota-copilot",
  };
  for (const [providerId, iconName] of Object.entries(expectedIcons)) {
    const body = renderPopover({ view, providerId, state });
    const icon = allNodes(body).find((n) => n.type === "icon");
    assert.equal(icon.content, iconName);
  }
  const geminiBody = renderPopover({ view, providerId: "gemini", state });
  const geminiTexts = allNodes(geminiBody).filter((n) => n.type === "text").map((n) => n.content);
  assert.ok(geminiTexts.includes("Gemini"));
  assert.ok(geminiTexts.includes("Daily"));
  assert.ok(geminiTexts.includes("25% remaining"));
  assert.ok(geminiTexts.some((t) => t.startsWith("Resets in ")));
  const esBody = createPopoverRenderer({
    ui,
    format: createFormatter(makeI18n("es")),
    onPopoverHover: () => {},
    openUrl: () => {},
    now: () => NOW_MS,
  })({ view, providerId: "gemini", state });
  assert.ok(allNodes(esBody).some((n) => n.type === "text" && n.content === "Diario"));

  const unavailableState = {
    snapshot: {
      schema: 1,
      fetchedAt: NOW_ISO,
      stale: false,
      providers: [
        providerFixture("anthropic", {
          status: "unavailable",
          available: false,
          severity: "neutral",
          reason: "anthropic-usage-opt-in-off",
        }),
      ],
    },
    phase: "ready",
    errorCode: null,
  };
  const unavailable = renderPopover({ view, providerId: "anthropic", state: unavailableState });
  assert.ok(allNodes(unavailable).some((n) =>
    n.type === "text" && n.content.includes("OPENCODE_SUBS_USAGE_ANTHROPIC_USAGE=1")
  ));

  const optionalMissing = renderPopover({
    view,
    providerId: "gemini",
    state: { snapshot: snapshotFixture(), phase: "ready", errorCode: null },
  });
  assert.ok(allNodes(optionalMissing).some((n) =>
    n.type === "text" && n.content.includes("No active account")
  ));
  assert.equal(allNodes(optionalMissing).some((n) =>
    n.type === "text" && n.content === "The quota service returned an unexpected response."
  ), false);
});

test("popover renders scoped windows with combined localized labels", () => {
  const ui = makeUi();
  const format = createFormatter(makeI18n("en"));
  const renderPopover = createPopoverRenderer({
    ui,
    format,
    onPopoverHover: () => {},
    openUrl: () => {},
    now: () => NOW_MS,
  });
  const provider = providerFixture("anthropic", {
    windows: [
      { key: "weekly", label: "Weekly", remainingPercent: 80, usedPercent: 20, resetsAt: FUTURE(72), limited: false, severity: "healthy" },
      { key: "weekly", label: "Weekly", scope: "Fable", remainingPercent: 5, usedPercent: 95, resetsAt: FUTURE(72), limited: false, severity: "critical" },
      { key: "monthly", label: "Monthly", scope: "usage_credits", remainingPercent: 60, usedPercent: 40, resetsAt: FUTURE(240), limited: false, severity: "healthy" },
    ],
  });
  const state = {
    snapshot: { schema: 1, fetchedAt: NOW_ISO, stale: false, providers: [provider] },
    phase: "ready",
    errorCode: null,
  };
  const body = renderPopover({ view, providerId: "anthropic", state });
  const texts = allNodes(body).filter((n) => n.type === "text").map((n) => n.content);
  assert.ok(texts.includes("Weekly"));
  assert.ok(texts.includes("Weekly · Fable"));
  assert.ok(texts.includes("Monthly · Usage credits"));
  assert.equal(texts.indexOf("Weekly") < texts.indexOf("Weekly · Fable"), true);

  const esBody = createPopoverRenderer({
    ui,
    format: createFormatter(makeI18n("es")),
    onPopoverHover: () => {},
    openUrl: () => {},
    now: () => NOW_MS,
  })({ view, providerId: "anthropic", state });
  const esTexts = allNodes(esBody).filter((n) => n.type === "text").map((n) => n.content);
  assert.ok(esTexts.includes("Semanal"));
  assert.ok(esTexts.includes("Semanal · Fable"));
  assert.ok(esTexts.includes("Mensual · Créditos de uso"));
});

test("controller opens and cleans up popovers for newly added providers", async () => {
  const scheduler = makeScheduler();
  const popover = makeFakePopover();
  const controller = createController({
    Server: { async RpcAsync() { return rpcOk(); } },
    Popover: popover,
    task: scheduler,
    changed: makeSignal(),
    popoverChanged: makeSignal(),
  });
  controller.start();
  await scheduler.spawned[0];
  popover.clear();
  controller.handleHover("anthropic", { kind: "hover", entered: true });
  assert.equal(popover.calls[0].op, "open");
  assert.equal(popover.calls[0].id, "subs-usage-anthropic");
  assert.equal(popover.calls[0].anchorKey, "subs-usage-anthropic-anchor");
  assert.equal(controller.getOpenProviderId(), "anthropic");
  controller.dispose();
  assert.equal(popover.calls.at(-1).op, "close");
  assert.equal(scheduler.live().length, 0);
});
