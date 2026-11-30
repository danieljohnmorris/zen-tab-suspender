"use strict";

const test = require("node:test");
const assert = require("node:assert/strict");

require("../logic.js");
require("../background.js");
const { createSuspender } = globalThis.TabSuspender;

const NOW = Date.now();
const MIN = 60_000;

function makeTabs() {
  const state = () => ({ pageScriptInjected: true });
  return [
    { id: 1, active: true, lastAccessed: NOW, url: "https://a.test/", _protectionState: state() },
    { id: 2, pinned: true, lastAccessed: NOW - 120 * MIN, url: "https://b.test/", _protectionState: state() },
    { id: 3, audible: true, lastAccessed: NOW - 120 * MIN, url: "https://c.test/", _protectionState: state() },
    { id: 4, lastAccessed: NOW - 120 * MIN, url: "https://d.test/", _protectionState: state() },
    { id: 5, lastAccessed: NOW - 60 * MIN, url: "https://e.test/", _protectionState: state() },
    { id: 6, lastAccessed: NOW - 5 * MIN, url: "https://f.test/", _protectionState: state() },
  ];
}

function makeApi(tabs, settings) {
  const discarded = [];
  const listeners = {};
  const api = {
    storage: {
      local: {
        get: async () => ({ settings }),
        set: async () => {},
      },
    },
    tabs: {
      query: async () => tabs.map((t) => ({ ...t })),
      discard: async (id) => {
        discarded.push(id);
        const target = tabs.find((t) => t.id === id);
        if (target) target.discarded = true;
      },
    },
    browserAction: {
      setBadgeText: async () => {},
      setBadgeBackgroundColor: async () => {},
      setTitle: async () => {},
    },
    alarms: { create: () => {}, onAlarm: { addListener: () => {} } },
    downloads: { search: async () => [] },
    runtime: {
      onMessage: { addListener: (fn) => { listeners.onMessage = fn; } },
      onInstalled: { addListener: (fn) => { listeners.onInstalled = fn; } },
    },
  };
  return { api, discarded, listeners };
}

test("runOnce discards idle tabs and reports the summary", async () => {
  const tabs = makeTabs();
  const { api, discarded } = makeApi(tabs, {
    idleMinutes: 30,
    minLoadedTabs: 0,
  });
  const suspender = createSuspender(api);
  await suspender.loadSettings();

  const result = await suspender.runOnce();

  assert.deepEqual(discarded, [4, 5]);
  assert.equal(result.discarded, 2);
  assert.equal(result.summary.loaded, 4);
  assert.equal(result.summary.discarded, 2);
});

test("runOnce protects tabs with no protection state when page-script protections are enabled", async () => {
  const tabs = [{ id: 1, lastAccessed: NOW - 120 * MIN, url: "https://a.test/" }];
  const { api, discarded } = makeApi(tabs, {
    idleMinutes: 30,
    minLoadedTabs: 0,
  });
  const suspender = createSuspender(api);
  await suspender.loadSettings();

  await suspender.runOnce();

  assert.deepEqual(discarded, []);
});

test("runOnce discards tabs with no protection state when page-script protections are disabled", async () => {
  const tabs = [{ id: 1, lastAccessed: NOW - 120 * MIN, url: "https://a.test/" }];
  const { api, discarded } = makeApi(tabs, {
    idleMinutes: 30,
    minLoadedTabs: 0,
    protectScreenShare: false,
    protectNotifications: false,
    protectDevices: false,
  });
  const suspender = createSuspender(api);
  await suspender.loadSettings();

  await suspender.runOnce();

  assert.deepEqual(discarded, [1]);
});

test("runOnce retries failed content-script injections", async () => {
  const tabs = [{ id: 1, lastAccessed: NOW - 120 * MIN, url: "https://a.test/" }];
  const { api } = makeApi(tabs, { idleMinutes: 30, minLoadedTabs: 0 });
  let attempts = 0;
  api.tabs.executeScript = async () => {
    attempts += 1;
    if (attempts === 1) throw new Error("restricted");
  };
  const suspender = createSuspender(api);
  await suspender.loadSettings();

  await suspender.injectIntoExistingTabs();
  assert.equal(attempts, 1);

  await suspender.runOnce();
  assert.equal(attempts, 2);
});

test("runOnce does nothing when disabled", async () => {
  const tabs = makeTabs();
  const { api, discarded } = makeApi(tabs, { enabled: false });
  const suspender = createSuspender(api);
  await suspender.loadSettings();

  const result = await suspender.runOnce();

  assert.equal(result.skipped, "disabled");
  assert.deepEqual(discarded, []);
});

test("runOnce force mode ignores idle age but keeps protections", async () => {
  const tabs = makeTabs();
  const { api, discarded } = makeApi(tabs, {
    idleMinutes: 30,
    minLoadedTabs: 0,
  });
  const suspender = createSuspender(api);
  await suspender.loadSettings();

  suspender.updateTabState(6, 0, { media: true });
  await suspender.runOnce({ force: true });

  assert.deepEqual(discarded, [4, 5]);
});

test("runOnce respects maxLoadedTabs", async () => {
  const tabs = makeTabs();
  const { api, discarded } = makeApi(tabs, {
    idleMinutes: 30,
    maxLoadedTabs: 4,
    minLoadedTabs: 0,
  });
  const suspender = createSuspender(api);
  await suspender.loadSettings();

  await suspender.runOnce();

  assert.deepEqual(discarded, [4, 5]);
});

test("runOnce skips tabs with runtime protection state", async () => {
  const tabs = makeTabs();
  const { api, discarded } = makeApi(tabs, {
    idleMinutes: 30,
    minLoadedTabs: 0,
  });
  const suspender = createSuspender(api);
  await suspender.loadSettings();

  suspender.updateTabState(4, 0, { media: true });
  await suspender.runOnce();

  assert.deepEqual(discarded, [5]);
});

test("aggregateTabState merges frames and clears on demand", () => {
  const tabs = makeTabs();
  const { api } = makeApi(tabs, { idleMinutes: 30 });
  const suspender = createSuspender(api);

  suspender.updateTabState(4, 0, { media: true });
  suspender.updateTabState(4, 1, { dirtyForm: true });
  const state = suspender.aggregateTabState(4, Date.now());
  assert.equal(state.media, true);
  assert.equal(state.dirtyForm, true);

  suspender.clearTabState(4);
  assert.equal(suspender.aggregateTabState(4, Date.now()), null);
});

test("runOnce pauses while a download is active", async () => {
  const tabs = makeTabs();
  const { api, discarded } = makeApi(tabs, {
    idleMinutes: 30,
    minLoadedTabs: 0,
  });
  api.downloads = {
    search: async () => [{ id: 1, state: "in_progress" }],
  };
  const suspender = createSuspender(api);
  await suspender.loadSettings();

  const result = await suspender.runOnce();

  assert.equal(result.skipped, "downloads");
  assert.equal(result.activeDownloads, 1);
  assert.deepEqual(discarded, []);
});

test("runOnce ignores downloads when protection is off", async () => {
  const tabs = makeTabs();
  const { api, discarded } = makeApi(tabs, {
    idleMinutes: 30,
    minLoadedTabs: 0,
    protectDownloads: false,
  });
  api.downloads = {
    search: async () => [{ id: 1, state: "in_progress" }],
  };
  const suspender = createSuspender(api);
  await suspender.loadSettings();

  await suspender.runOnce();

  assert.deepEqual(discarded, [4, 5]);
});

test("runOnce skips when the downloads check fails", async () => {
  const tabs = makeTabs();
  const { api, discarded } = makeApi(tabs, {
    idleMinutes: 30,
    minLoadedTabs: 0,
  });
  api.downloads = {
    search: async () => {
      throw new Error("downloads unavailable");
    },
  };
  const suspender = createSuspender(api);
  await suspender.loadSettings();

  const result = await suspender.runOnce();

  assert.equal(result.skipped, "downloads-error");
  assert.equal(result.error, "downloads unavailable");
  assert.deepEqual(discarded, []);
});

test("runOnce ignores paused downloads", async () => {
  const tabs = makeTabs();
  const { api, discarded } = makeApi(tabs, {
    idleMinutes: 30,
    minLoadedTabs: 0,
  });
  api.downloads = {
    search: async () => [{ id: 1, state: "in_progress", paused: true }],
  };
  const suspender = createSuspender(api);
  await suspender.loadSettings();

  await suspender.runOnce();

  assert.deepEqual(discarded, [4, 5]);
});

test("runOnce ignores a missing downloads API", async () => {
  const tabs = makeTabs();
  const { api, discarded } = makeApi(tabs, {
    idleMinutes: 30,
    minLoadedTabs: 0,
  });
  delete api.downloads;
  const suspender = createSuspender(api);
  await suspender.loadSettings();

  await suspender.runOnce();

  assert.deepEqual(discarded, [4, 5]);
});

test("runOnce fails closed on a non-array downloads result", async () => {
  const tabs = makeTabs();
  const { api, discarded } = makeApi(tabs, {
    idleMinutes: 30,
    minLoadedTabs: 0,
  });
  api.downloads = { search: async () => null };
  const suspender = createSuspender(api);
  await suspender.loadSettings();

  const result = await suspender.runOnce();

  assert.deepEqual(discarded, []);
  assert.equal(result.skipped, "downloads-error");
});

test("runOnce records a check while a download is active", async () => {
  const tabs = makeTabs();
  const { api } = makeApi(tabs, {
    idleMinutes: 30,
    minLoadedTabs: 0,
  });
  api.downloads = {
    search: async () => [{ id: 1, state: "in_progress", paused: false }],
  };
  const suspender = createSuspender(api);
  await suspender.loadSettings();

  const result = await suspender.runOnce();
  const status = await suspender.getStatus();

  assert.equal(result.skipped, "downloads");
  assert.ok(result.summary);
  assert.ok(status.lastRun > 0);
  assert.equal(status.lastDiscarded, 0);
});

test("injectIntoExistingTabs injects content.js into eligible tabs", async () => {
  const tabs = [
    { id: 1, url: "https://a.test/" },
    { id: 2, url: "about:config" },
    { id: 3, url: "https://b.test/", discarded: true },
  ];
  const calls = [];
  const { api } = makeApi(tabs, {});
  api.tabs.executeScript = async (id, options) => {
    calls.push({ id, options });
  };
  const suspender = createSuspender(api);

  await suspender.injectIntoExistingTabs();

  assert.deepEqual(calls, [
    {
      id: 1,
      options: { file: "content.js", allFrames: true, matchAboutBlank: true },
    },
  ]);
});

test("injectIntoExistingTabs continues after a tab injection failure", async () => {
  const tabs = [
    { id: 1, url: "https://a.test/" },
    { id: 2, url: "https://b.test/" },
  ];
  const calls = [];
  const { api } = makeApi(tabs, {});
  api.tabs.executeScript = async (id, options) => {
    calls.push({ id, options });
    if (id === 1) throw new Error("blocked");
  };
  const suspender = createSuspender(api);

  await suspender.injectIntoExistingTabs();

  assert.deepEqual(calls.map((call) => call.id), [1, 2]);
});

test("injectIntoExistingTabs tolerates a query failure", async () => {
  const { api } = makeApi([], {});
  let injected = false;
  api.tabs.query = async () => {
    throw new Error("tabs unavailable");
  };
  api.tabs.executeScript = async () => {
    injected = true;
  };
  const suspender = createSuspender(api);

  await suspender.injectIntoExistingTabs();

  assert.equal(injected, false);
});

test("start handles a settings load failure", async (t) => {
  t.mock.timers.enable({ apis: ["setTimeout", "setInterval"] });
  const tabs = makeTabs();
  const { api } = makeApi(tabs, {});
  api.storage.local.get = async () => {
    throw new Error("storage failed");
  };
  const suspender = createSuspender(api);

  suspender.start();
  await new Promise((resolve) => setImmediate(resolve));

  const status = await suspender.getStatus();
  assert.equal(status.lastError, "storage failed");
});

test("onInstalled injects into existing tabs", async (t) => {
  t.mock.timers.enable({ apis: ["setTimeout", "setInterval"] });
  const tabs = [{ id: 1, url: "https://a.test/" }];
  const calls = [];
  const { api } = makeApi(tabs, {});
  let onInstalled;
  api.runtime.onInstalled = {
    addListener: (fn) => {
      onInstalled = fn;
    },
  };
  api.tabs.executeScript = async (id, options) => {
    calls.push({ id, options });
  };
  const suspender = createSuspender(api);

  suspender.start();
  await new Promise((resolve) => setImmediate(resolve));
  calls.length = 0;

  onInstalled({ reason: "install" });
  await new Promise((resolve) => setImmediate(resolve));

  assert.deepEqual(calls.map((call) => call.id), [1]);
});

test("aggregateTabState requires every frame to inject the page script", () => {
  const tabs = makeTabs();
  const { api } = makeApi(tabs, { idleMinutes: 30 });
  const suspender = createSuspender(api);

  suspender.updateTabState(4, 0, { pageScriptInjected: true });
  suspender.updateTabState(4, 1, { pageScriptInjected: false });
  const state = suspender.aggregateTabState(4, Date.now());
  assert.equal(state.pageScriptInjected, false);
});

test("aggregateTabState keeps state until the frame unloads", async () => {
  const tabs = makeTabs();
  const { api } = makeApi(tabs, { idleMinutes: 30 });
  const suspender = createSuspender(api);

  suspender.updateTabState(4, 0, { media: true });
  assert.equal(suspender.aggregateTabState(4).media, true);

  await suspender.handleMessage(
    { type: "frameUnload" },
    { tab: { id: 4 }, frameId: 0 }
  );
  assert.equal(suspender.aggregateTabState(4), null);
});

test("frameUnload clears only the unloaded frame", async () => {
  const tabs = makeTabs();
  const { api } = makeApi(tabs, { idleMinutes: 30 });
  const suspender = createSuspender(api);

  suspender.updateTabState(4, 0, { media: true });
  suspender.updateTabState(4, 1, { dirtyForm: true });
  await suspender.handleMessage(
    { type: "frameUnload" },
    { tab: { id: 4 }, frameId: 0 }
  );

  const state = suspender.aggregateTabState(4);
  assert.equal(state.media, false);
  assert.equal(state.dirtyForm, true);
});

test("reconcileFrames drops frames that are no longer live", async () => {
  const tabs = makeTabs();
  const { api } = makeApi(tabs, { idleMinutes: 30 });
  api.webNavigation = {
    getAllFrames: async () => [{ frameId: 0 }],
  };
  const suspender = createSuspender(api);

  suspender.updateTabState(4, 0, { media: true });
  suspender.updateTabState(4, 1, { dirtyForm: true });
  await suspender.reconcileFrames(4);

  const state = suspender.aggregateTabState(4);
  assert.equal(state.media, true);
  assert.equal(state.dirtyForm, false);
});

test("reconcileFrames keeps state when getAllFrames returns nothing", async () => {
  const tabs = makeTabs();
  const { api } = makeApi(tabs, { idleMinutes: 30 });
  api.webNavigation = { getAllFrames: async () => [] };
  const suspender = createSuspender(api);

  suspender.updateTabState(4, 0, { media: true });
  await suspender.reconcileFrames(4);

  assert.equal(suspender.aggregateTabState(4).media, true);
});

test("suspendTab discards an unprotected tab", async () => {
  const tabs = makeTabs();
  const { api, discarded } = makeApi(tabs, { idleMinutes: 30 });
  const suspender = createSuspender(api);
  await suspender.loadSettings();

  const result = await suspender.suspendTab(4);

  assert.deepEqual(discarded, [4]);
  assert.equal(result.discarded, 1);
});

test("suspendTab keeps protections", async () => {
  const tabs = makeTabs();
  const { api, discarded } = makeApi(tabs, { idleMinutes: 30 });
  const suspender = createSuspender(api);
  await suspender.loadSettings();

  assert.equal((await suspender.suspendTab(2)).skipped, "pinned");
  assert.equal((await suspender.suspendTab(3)).skipped, "audible");
  assert.equal((await suspender.suspendTab(1)).skipped, "active");
  assert.deepEqual(discarded, []);
});

test("suspendTab pauses while a download is active", async () => {
  const tabs = makeTabs();
  const { api, discarded } = makeApi(tabs, { idleMinutes: 30 });
  api.downloads = {
    search: async () => [{ id: 1, state: "in_progress", paused: false }],
  };
  const suspender = createSuspender(api);
  await suspender.loadSettings();

  const result = await suspender.suspendTab(4);

  assert.equal(result.skipped, "downloads");
  assert.deepEqual(discarded, []);
});

test("handleMessage rejects privileged messages from content scripts", async () => {
  const tabs = makeTabs();
  const { api } = makeApi(tabs, { idleMinutes: 30 });
  const suspender = createSuspender(api);
  const sender = { tab: { id: 4 }, frameId: 0 };

  assert.equal(
    await suspender.handleMessage({ type: "getSettings" }, sender),
    null
  );
  assert.equal(
    await suspender.handleMessage({ type: "getStatus" }, sender),
    null
  );
  assert.equal(
    await suspender.handleMessage(
      { type: "saveSettings", settings: { idleMinutes: 5 } },
      sender
    ),
    null
  );
  assert.equal(
    await suspender.handleMessage({ type: "runNow" }, sender),
    null
  );
});

test("handleMessage serves privileged messages from extension pages", async () => {
  const tabs = makeTabs();
  const { api } = makeApi(tabs, { idleMinutes: 30 });
  const suspender = createSuspender(api);
  await suspender.loadSettings();
  const sender = { url: "moz-extension://test/popup.html" };

  const settings = await suspender.handleMessage(
    { type: "getSettings" },
    sender
  );
  assert.equal(settings.idleMinutes, 30);
});

test("handleMessage serves privileged messages from an options tab", async () => {
  const tabs = makeTabs();
  const { api } = makeApi(tabs, { idleMinutes: 30 });
  const suspender = createSuspender(api);
  await suspender.loadSettings();
  const sender = {
    tab: { id: 7 },
    url: "moz-extension://test/options.html",
  };

  const settings = await suspender.handleMessage(
    { type: "getSettings" },
    sender
  );
  assert.equal(settings.idleMinutes, 30);
});

test("runOnce force mode still pauses for downloads", async () => {
  const tabs = makeTabs();
  const { api, discarded } = makeApi(tabs, {
    idleMinutes: 30,
    minLoadedTabs: 0,
  });
  api.downloads = {
    search: async () => [{ id: 1, state: "in_progress", paused: false }],
  };
  const suspender = createSuspender(api);
  await suspender.loadSettings();

  const result = await suspender.runOnce({ force: true });

  assert.equal(result.skipped, "downloads");
  assert.deepEqual(discarded, []);
});

test("runOnce force mode runs when automatic suspension is off", async () => {
  const tabs = makeTabs();
  const { api, discarded } = makeApi(tabs, {
    enabled: false,
    idleMinutes: 30,
    minLoadedTabs: 0,
  });
  const suspender = createSuspender(api);
  await suspender.loadSettings();

  const result = await suspender.runOnce({ force: true });

  assert.equal(result.skipped, undefined);
  assert.deepEqual(discarded, [4, 5, 6]);
});

test("start clears tab state on navigation and removal", async (t) => {
  t.mock.timers.enable({ apis: ["setTimeout", "setInterval"] });
  const tabs = makeTabs();
  const { api } = makeApi(tabs, { idleMinutes: 30 });
  const listeners = {};
  api.tabs.onUpdated = {
    addListener: (fn) => {
      listeners.onUpdated = fn;
    },
  };
  api.tabs.onRemoved = {
    addListener: (fn) => {
      listeners.onRemoved = fn;
    },
  };
  api.tabs.onReplaced = {
    addListener: (fn) => {
      listeners.onReplaced = fn;
    },
  };
  const injected = [];
  api.tabs.executeScript = async (id) => {
    injected.push(id);
  };
  const suspender = createSuspender(api);

  suspender.start();
  await new Promise((resolve) => setImmediate(resolve));
  assert.deepEqual(injected, [1, 2, 3, 4, 5, 6]);

  suspender.updateTabState(4, 0, { media: true });
  listeners.onUpdated(4, { status: "loading" });
  assert.equal(suspender.aggregateTabState(4, Date.now()), null);

  suspender.updateTabState(4, 0, { media: true });
  listeners.onRemoved(4);
  assert.equal(suspender.aggregateTabState(4, Date.now()), null);

  suspender.updateTabState(4, 0, { media: true });
  listeners.onReplaced(5, 4);
  assert.equal(suspender.aggregateTabState(4, Date.now()), null);
});
