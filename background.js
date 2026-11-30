/* Background loop: periodically discards idle tabs via browser.tabs.discard. */
(function (root) {
  "use strict";

  const L = root.TabSuspenderLogic;

  function createSuspender(api) {
    let settings = L.normalizeSettings();
    let timer = null;
    let lastRun = 0;
    let lastDiscarded = 0;
    let lastError = null;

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

    async function runOnce(options) {
      const force = Boolean(options && options.force);
      if (!settings.enabled && !force) {
        return { discarded: 0, candidates: 0, skipped: "disabled" };
      }
      lastError = null;
      const tabs = await api.tabs.query({});
      const now = Date.now();
      const candidates = L.pickCandidates(tabs, settings, now, { force });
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

    function start() {
      loadSettings().then(() => {
        restartTimer();
        setTimeout(() => {
          runOnce().catch(() => {});
        }, 15000);
      });

      api.runtime.onMessage.addListener((msg) => {
        switch (msg && msg.type) {
          case "getStatus":
            return getStatus();
          case "getSettings":
            return Promise.resolve(settings);
          case "saveSettings":
            return saveSettings(msg.settings);
          case "runNow":
            return runOnce({ force: true });
          default:
            return Promise.resolve(null);
        }
      });

      api.runtime.onInstalled.addListener(() => {
        loadSettings().then(restartTimer);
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
      loadSettings,
      saveSettings,
      getStatus,
      updateBadge,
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
