/* Background loop: periodically discards idle tabs via browser.tabs.discard. */
(function (root) {
  "use strict";

  const L = root.TabSuspenderLogic;
  const STATE_KEYS = [
    "media",
    "screenShare",
    "dirtyForm",
    "notifications",
    "usb",
    "bluetooth",
    "pageScriptInjected",
  ];

  function createSuspender(api) {
    let settings = L.normalizeSettings();
    let timer = null;
    let lastRun = 0;
    let lastDiscarded = 0;
    let lastError = null;
    const tabStates = new Map();
    const failedInjections = new Set();

    function updateTabState(tabId, frameId, state) {
      if (tabId == null || !state) return;
      let frames = tabStates.get(tabId);
      if (!frames) {
        frames = new Map();
        tabStates.set(tabId, frames);
      }
      const clean = {};
      for (const key of STATE_KEYS) clean[key] = Boolean(state[key]);
      frames.set(frameId == null ? 0 : frameId, clean);
    }

    function clearTabState(tabId) {
      tabStates.delete(tabId);
    }

    async function reconcileFrames(tabId) {
      if (!api.webNavigation || !api.webNavigation.getAllFrames) return;
      try {
        const frames = await api.webNavigation.getAllFrames({ tabId });
        if (!Array.isArray(frames) || !frames.length) return;
        const live = new Set(frames.map((frame) => frame.frameId));
        const stored = tabStates.get(tabId);
        if (!stored) return;
        for (const frameId of stored.keys()) {
          if (!live.has(frameId)) stored.delete(frameId);
        }
        if (!stored.size) tabStates.delete(tabId);
      } catch {
        /* ignore frame reconciliation failures */
      }
    }

    function aggregateTabState(tabId) {
      const frames = tabStates.get(tabId);
      if (!frames || !frames.size) return null;
      const result = { pageScriptInjected: true };
      for (const entry of frames.values()) {
        for (const key of STATE_KEYS) {
          if (key === "pageScriptInjected") {
            result[key] = result[key] && entry[key];
          } else {
            result[key] = result[key] || entry[key];
          }
        }
      }
      return result;
    }

    async function loadSettings() {
      const stored = await api.storage.local.get("settings");
      settings = L.normalizeSettings(stored && stored.settings);
      return settings;
    }

    async function saveSettings(next) {
      settings = L.normalizeSettings(next);
      await api.storage.local.set({ settings });
      restartTimer();
      return settings;
    }

    async function updateBadge(tabs) {
      const summary = L.summarize(tabs);
      const text = summary.loaded > 0 ? String(summary.loaded) : "";
      await api.browserAction.setBadgeText({ text });
      await api.browserAction.setBadgeBackgroundColor({
        color:
          summary.loaded > 40
            ? "#d9534f"
            : summary.loaded > 20
              ? "#f0ad4e"
              : "#5cb85c",
      });
      await api.browserAction.setTitle({
        title: `Zen Tab Suspender — ${summary.loaded} loaded, ${summary.discarded} suspended`,
      });
      return summary;
    }

    async function activeDownloads() {
      if (
        !settings.protectDownloads ||
        !api.downloads ||
        !api.downloads.search
      ) {
        return 0;
      }
      const items = await api.downloads.search({
        state: "in_progress",
        paused: false,
      });
      if (!Array.isArray(items)) {
        throw new Error("downloads.search returned a non-array");
      }
      return items.filter((item) => !item.paused).length;
    }

    async function injectIntoExistingTabs() {
      if (!api.tabs || !api.tabs.executeScript) return;
      let tabs;
      try {
        tabs = await api.tabs.query({});
      } catch {
        return;
      }
      for (const tab of tabs) {
        if (tab.id == null || tab.discarded) continue;
        const url = tab.url || tab.pendingUrl || "";
        if (L.isInternalUrl(url)) continue;
        try {
          await api.tabs.executeScript(tab.id, {
            file: "content.js",
            allFrames: true,
            matchAboutBlank: true,
          });
          failedInjections.delete(tab.id);
        } catch (err) {
          lastError = String((err && err.message) || err);
          failedInjections.add(tab.id);
        }
      }
    }

    async function retryFailedInjections() {
      if (!api.tabs || !api.tabs.executeScript) return;
      for (const tabId of Array.from(failedInjections)) {
        try {
          await api.tabs.executeScript(tabId, {
            file: "content.js",
            allFrames: true,
            matchAboutBlank: true,
          });
          failedInjections.delete(tabId);
        } catch (err) {
          lastError = String((err && err.message) || err);
        }
      }
    }

    async function suspendTab(tabId) {
      const downloads = await activeDownloads();
      if (downloads > 0) {
        return { discarded: 0, skipped: "downloads", activeDownloads: downloads };
      }
      const tabs = await api.tabs.query({});
      const tab = tabs.find((candidate) => candidate.id === tabId);
      if (!tab) return { discarded: 0, skipped: "missing" };
      await reconcileFrames(tabId);
      const state = aggregateTabState(tabId);
      const enriched = Object.assign(
        {},
        tab,
        state ? { _protectionState: state } : {}
      );
      const reason = L.protectionReason(enriched, settings, Date.now());
      if (reason) return { discarded: 0, skipped: reason };
      await api.tabs.discard(tabId);
      return { discarded: 1 };
    }

    async function runOnce(options) {
      const force = Boolean(options && options.force);
      if (!settings.enabled && !force) {
        return { discarded: 0, candidates: 0, skipped: "disabled" };
      }
      lastError = null;

      let downloads;
      try {
        downloads = await activeDownloads();
      } catch (err) {
        lastError = String((err && err.message) || err);
        return {
          discarded: 0,
          candidates: 0,
          skipped: "downloads-error",
          error: lastError,
        };
      }
      if (downloads > 0) {
        lastRun = Date.now();
        lastDiscarded = 0;
        const summary = await updateBadge(await api.tabs.query({}));
        return {
          discarded: 0,
          candidates: 0,
          skipped: "downloads",
          activeDownloads: downloads,
          summary,
        };
      }

      await retryFailedInjections();
      const tabs = await api.tabs.query({});
      const now = Date.now();
      const enriched = await Promise.all(
        tabs.map(async (tab) => {
          await reconcileFrames(tab.id);
          const state = aggregateTabState(tab.id);
          return Object.assign({}, tab, state ? { _protectionState: state } : {});
        })
      );
      const candidates = L.pickCandidates(enriched, settings, now, { force });
      let discarded = 0;
      for (const tab of candidates) {
        try {
          await api.tabs.discard(tab.id);
          discarded += 1;
        } catch (err) {
          lastError = String((err && err.message) || err);
        }
      }
      lastRun = now;
      lastDiscarded = discarded;
      const summary = await updateBadge(await api.tabs.query({}));
      return {
        discarded,
        candidates: candidates.length,
        summary,
        error: lastError,
      };
    }

    function restartTimer() {
      clearInterval(timer);
      timer = setInterval(() => {
        runOnce().catch((err) => {
          lastError = String(err);
        });
      }, settings.checkIntervalSeconds * 1000);
    }

    async function getStatus() {
      const tabs = await api.tabs.query({});
      return {
        settings,
        summary: L.summarize(tabs),
        lastRun,
        lastDiscarded,
        lastError,
      };
    }

    function setupContextMenu() {
      if (!api.menus) return;
      const create = () => {
        try {
          const result = api.menus.create({
            id: "zen-tab-suspender-suspend-tab",
            title: "Suspend this tab",
            contexts: ["tab"],
          });
          if (result && typeof result.catch === "function") {
            result.catch((err) => {
              lastError = String((err && err.message) || err);
            });
          }
        } catch (err) {
          lastError = String((err && err.message) || err);
        }
      };
      if (api.menus.removeAll) {
        Promise.resolve(api.menus.removeAll()).then(create).catch(create);
      } else {
        create();
      }
      if (api.menus.onClicked) {
        api.menus.onClicked.addListener((info, tab) => {
          if (
            info.menuItemId !== "zen-tab-suspender-suspend-tab" ||
            !tab ||
            tab.id == null
          ) {
            return;
          }
          suspendTab(tab.id).catch((err) => {
            lastError = String((err && err.message) || err);
          });
        });
      }
    }

    function isPrivilegedSender(sender) {
      if (!sender) return false;
      const base =
        api.runtime && typeof api.runtime.getURL === "function"
          ? api.runtime.getURL("")
          : "moz-extension://";
      return String(sender.url || "").startsWith(base);
    }

    function handleMessage(msg, sender) {
      if (msg && msg.type === "protectionState" && sender && sender.tab) {
        updateTabState(sender.tab.id, sender.frameId, msg.state);
        return Promise.resolve({ ok: true });
      }
      switch (msg && msg.type) {
        case "frameUnload":
          if (sender && sender.tab && sender.tab.id != null) {
            const frames = tabStates.get(sender.tab.id);
            if (frames) {
              frames.delete(sender.frameId == null ? 0 : sender.frameId);
              if (!frames.size) tabStates.delete(sender.tab.id);
            }
          }
          return Promise.resolve({ ok: true });
        case "getStatus":
          return isPrivilegedSender(sender)
            ? getStatus()
            : Promise.resolve(null);
        case "getSettings":
          return isPrivilegedSender(sender)
            ? Promise.resolve(settings)
            : Promise.resolve(null);
        case "saveSettings":
          return isPrivilegedSender(sender)
            ? saveSettings(msg.settings)
            : Promise.resolve(null);
        case "runNow":
          return isPrivilegedSender(sender)
            ? runOnce({ force: true })
            : Promise.resolve(null);
        default:
          return Promise.resolve(null);
      }
    }

    function start() {
      loadSettings()
        .then(async () => {
          restartTimer();
          await injectIntoExistingTabs();
          setTimeout(() => {
            runOnce().catch(() => {});
          }, 15000);
        })
        .catch((err) => {
          lastError = String((err && err.message) || err);
          restartTimer();
        });

      setupContextMenu();

      api.runtime.onMessage.addListener(handleMessage);

      if (api.tabs.onUpdated) {
        api.tabs.onUpdated.addListener((tabId, changeInfo) => {
          if (changeInfo && changeInfo.status === "loading") {
            clearTabState(tabId);
            failedInjections.delete(tabId);
          }
        });
      }
      if (api.tabs.onRemoved) {
        api.tabs.onRemoved.addListener((tabId) => {
          clearTabState(tabId);
          failedInjections.delete(tabId);
        });
      }
      if (api.tabs.onReplaced) {
        api.tabs.onReplaced.addListener((addedTabId, removedTabId) => {
          clearTabState(removedTabId);
          failedInjections.delete(removedTabId);
        });
      }

      api.runtime.onInstalled.addListener(() => {
        loadSettings()
          .then(async () => {
            restartTimer();
            await injectIntoExistingTabs();
          })
          .catch((err) => {
            lastError = String((err && err.message) || err);
          });
      });

      api.alarms.create("zen-tab-suspender-tick", { periodInMinutes: 1 });
      api.alarms.onAlarm.addListener((alarm) => {
        if (alarm.name === "zen-tab-suspender-tick") {
          runOnce().catch(() => {});
        }
      });
    }

    return {
      start,
      runOnce,
      suspendTab,
      injectIntoExistingTabs,
      loadSettings,
      saveSettings,
      getStatus,
      updateBadge,
      updateTabState,
      clearTabState,
      aggregateTabState,
      reconcileFrames,
      handleMessage,
      get settings() {
        return settings;
      },
    };
  }

  root.TabSuspender = { createSuspender };

  if (typeof browser !== "undefined" && browser.runtime && browser.runtime.id) {
    const suspender = createSuspender(browser);
    root.TabSuspender.instance = suspender;
    suspender.start();
  }
})(typeof globalThis !== "undefined" ? globalThis : this);
