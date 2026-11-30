/* Pure decision logic for Zen Tab Suspender. No browser APIs here. */
(function (root) {
  "use strict";

  const DEFAULTS = Object.freeze({
    enabled: true,
    idleMinutes: 30,
    maxLoadedTabs: 0,
    minLoadedTabs: 3,
    discardPinned: false,
    protectAudible: true,
    protectLoading: true,
    protectInternal: true,
    whitelist: [],
    checkIntervalSeconds: 60,
  });

  const INTERNAL_SCHEMES = [
    "about:",
    "chrome:",
    "moz-extension:",
    "resource:",
    "view-source:",
    "data:",
  ];

  function clampInt(value, min, max, fallback) {
    const n = Number(value);
    if (!Number.isFinite(n)) return fallback;
    return Math.min(max, Math.max(min, Math.round(n)));
  }

  function normalizeSettings(raw) {
    const s = Object.assign({}, DEFAULTS, raw || {});
    s.enabled = Boolean(s.enabled);
    s.idleMinutes = clampInt(s.idleMinutes, 1, 24 * 60, DEFAULTS.idleMinutes);
    s.maxLoadedTabs = clampInt(s.maxLoadedTabs, 0, 10000, DEFAULTS.maxLoadedTabs);
    s.minLoadedTabs = clampInt(s.minLoadedTabs, 0, 1000, DEFAULTS.minLoadedTabs);
    s.checkIntervalSeconds = clampInt(
      s.checkIntervalSeconds,
      15,
      3600,
      DEFAULTS.checkIntervalSeconds
    );
    s.discardPinned = Boolean(s.discardPinned);
    s.protectAudible = Boolean(s.protectAudible);
    s.protectLoading = Boolean(s.protectLoading);
    s.protectInternal = Boolean(s.protectInternal);
    s.whitelist = Array.isArray(s.whitelist)
      ? s.whitelist.map(String).map((x) => x.trim()).filter(Boolean)
      : [];
    return s;
  }

  function hostnameOf(url) {
    try {
      return new URL(url).hostname.toLowerCase();
    } catch {
      return "";
    }
  }

  function matchesPattern(url, pattern) {
    const p = String(pattern || "").trim().toLowerCase();
    if (!p) return false;
    if (p.includes("://")) {
      const prefix = p.endsWith("*") ? p.slice(0, -1) : p;
      return String(url).toLowerCase().startsWith(prefix);
    }
    const host = hostnameOf(url);
    if (!host) return false;
    const bare = p.startsWith("*.") ? p.slice(2) : p;
    return host === bare || host.endsWith("." + bare);
  }

  function isWhitelisted(url, patterns) {
    return (patterns || []).some((p) => matchesPattern(url, p));
  }

  function isInternalUrl(url) {
    const u = String(url || "").toLowerCase();
    return INTERNAL_SCHEMES.some((s) => u.startsWith(s));
  }

  function protectionReason(tab, settings, now) {
    if (!tab || tab.discarded) return "discarded";
    if (tab.active) return "active";
    if (settings.protectLoading && tab.status === "loading") return "loading";
    if (settings.protectAudible && tab.audible) return "audible";
    if (tab.pinned && !settings.discardPinned) return "pinned";
    if (tab.autoDiscardable === false) return "autoDiscardable";
    const url = tab.url || tab.pendingUrl || "";
    if (settings.protectInternal && isInternalUrl(url)) return "internal";
    if (isWhitelisted(url, settings.whitelist)) return "whitelisted";
    const last = Number(tab.lastAccessed);
    if (Number.isFinite(last) && now - last < settings.idleMinutes * 60000) {
      return "recent";
    }
    return null;
  }

  function pickCandidates(tabs, settings, now, options) {
    const force = Boolean(options && options.force);
    const effective = force
      ? Object.assign({}, settings, { idleMinutes: 0 })
      : settings;
    const loaded = tabs.filter((t) => !t.discarded);
    const candidates = tabs
      .filter((t) => !protectionReason(t, effective, now))
      .sort(
        (a, b) => (Number(a.lastAccessed) || 0) - (Number(b.lastAccessed) || 0)
      );

    let limit = candidates.length;
    if (settings.maxLoadedTabs > 0) {
      const excess = loaded.length - settings.maxLoadedTabs;
      limit = Math.min(limit, Math.max(0, excess));
    }
    const keepLoaded = Math.max(0, settings.minLoadedTabs);
    limit = Math.min(limit, Math.max(0, loaded.length - keepLoaded));
    return candidates.slice(0, limit);
  }

  function summarize(tabs) {
    const total = tabs.length;
    const discarded = tabs.filter((t) => t.discarded).length;
    return {
      total,
      loaded: total - discarded,
      discarded,
      pinned: tabs.filter((t) => t.pinned).length,
      audible: tabs.filter((t) => t.audible).length,
    };
  }

  root.TabSuspenderLogic = {
    DEFAULTS,
    normalizeSettings,
    hostnameOf,
    matchesPattern,
    isWhitelisted,
    isInternalUrl,
    protectionReason,
    pickCandidates,
    summarize,
  };
})(typeof globalThis !== "undefined" ? globalThis : this);
