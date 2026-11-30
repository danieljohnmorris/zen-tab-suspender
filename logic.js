/* Pure decision logic for Zen Tab Suspender. No browser APIs here. */
(function (root) {
  "use strict";

  const LEVELS = Object.freeze({
    moderate: 120,
    balanced: 30,
    maximum: 10,
  });

  const DEFAULTS = Object.freeze({
    enabled: true,
    level: "balanced",
    idleMinutes: 30,
    maxLoadedTabs: 0,
    minLoadedTabs: 3,
    discardPinned: false,
    protectAudible: true,
    protectMedia: true,
    protectScreenShare: true,
    protectDirtyForms: true,
    protectNotifications: true,
    protectDownloads: true,
    protectDevices: true,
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
    const input = raw || {};
    const s = Object.assign({}, DEFAULTS, input);
    s.enabled = Boolean(s.enabled);

    const hasLevel = Object.prototype.hasOwnProperty.call(input, "level");
    const hasIdle = Object.prototype.hasOwnProperty.call(input, "idleMinutes");
    let level;
    if (!hasLevel) {
      level = hasIdle ? "custom" : DEFAULTS.level;
    } else {
      level = String(input.level || "").toLowerCase();
      if (
        level !== "custom" &&
        !Object.prototype.hasOwnProperty.call(LEVELS, level)
      ) {
        level = "custom";
      }
    }
    s.level = level;
    s.idleMinutes =
      level === "custom"
        ? clampInt(input.idleMinutes, 1, 24 * 60, DEFAULTS.idleMinutes)
        : LEVELS[level];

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
    s.protectMedia = Boolean(s.protectMedia);
    s.protectScreenShare = Boolean(s.protectScreenShare);
    s.protectDirtyForms = Boolean(s.protectDirtyForms);
    s.protectNotifications = Boolean(s.protectNotifications);
    s.protectDownloads = Boolean(s.protectDownloads);
    s.protectDevices = Boolean(s.protectDevices);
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

  function globToRegExp(pattern) {
    const escaped = pattern
      .replace(/[.+?^${}()|[\]\\]/g, "\\$&")
      .replace(/\*/g, ".*");
    return new RegExp("^" + escaped + "$", "i");
  }

  function escapeRegExp(value) {
    return String(value).replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
  }

  function wildcardHostMatch(hostname, patternHostname) {
    const host = hostname.toLowerCase();
    const pattern = patternHostname.toLowerCase();
    if (!pattern.includes("*")) {
      return host === pattern;
    }
    const prefix = pattern.startsWith("*.") ? "(?:.*\\.)?" : "";
    const body = pattern.startsWith("*.") ? pattern.slice(2) : pattern;
    const regex = new RegExp(
      "^" + prefix + body.split("*").map(escapeRegExp).join(".*") + "$",
      "i"
    );
    return regex.test(host);
  }

  function wildcardPathMatch(path, patternPath) {
    if (!patternPath.includes("*")) {
      return path.toLowerCase().startsWith(patternPath.toLowerCase());
    }
    return globToRegExp(patternPath.toLowerCase()).test(path.toLowerCase());
  }

  function rawPortFromAuthority(authority) {
    const at = authority.lastIndexOf("@");
    const hostPort = at === -1 ? authority : authority.slice(at + 1);
    const colon = hostPort.lastIndexOf(":");
    if (colon === -1) return "";
    const port = hostPort.slice(colon + 1);
    return /^\d+$/.test(port) ? port : "";
  }

  function rawPort(url) {
    const schemeEnd = String(url).indexOf("://");
    if (schemeEnd === -1) return "";
    const rest = String(url).slice(schemeEnd + 3);
    const authorityEnd = rest.search(/[/?#]/);
    const authority = authorityEnd === -1 ? rest : rest.slice(0, authorityEnd);
    return rawPortFromAuthority(authority);
  }

  function normalizePort(port, scheme) {
    const value = String(port || "");
    if (!value) return "";
    const lower = String(scheme || "").toLowerCase();
    if (value === "80" && lower === "http") return "";
    if (value === "443" && lower === "https") return "";
    return value;
  }

  function parseSchemePattern(raw) {
    const schemeEnd = raw.indexOf("://");
    if (schemeEnd === -1) return null;
    const schemePattern = raw.slice(0, schemeEnd);
    const rest = raw.slice(schemeEnd + 3);
    const isWildcardScheme = schemePattern.includes("*");
    let parsed;
    try {
      parsed = new URL(
        (isWildcardScheme ? "https" : schemePattern) + "://" + rest
      );
    } catch {
      return null;
    }
    const authorityEnd = rest.search(/[/?#]/);
    const authority = authorityEnd === -1 ? rest : rest.slice(0, authorityEnd);
    return {
      schemePattern,
      hostname: parsed.hostname,
      port: isWildcardScheme ? rawPortFromAuthority(authority) : parsed.port,
      path: parsed.pathname + parsed.search,
    };
  }

  function schemeMatches(protocol, schemePattern) {
    const scheme = protocol.replace(/:$/, "");
    if (!schemePattern.includes("*")) {
      return scheme.toLowerCase() === schemePattern.toLowerCase();
    }
    return globToRegExp(schemePattern.toLowerCase()).test(scheme.toLowerCase());
  }

  function matchesPattern(url, pattern) {
    const rawPattern = String(pattern || "").trim();
    const p = rawPattern.toLowerCase();
    if (!p) return false;
    const rawUrl = String(url || "");

    let parsed;
    try {
      parsed = new URL(rawUrl);
    } catch {
      return false;
    }

    if (p.includes("://")) {
      const patternUrl = parseSchemePattern(p);
      if (!patternUrl) return false;
      if (!schemeMatches(parsed.protocol, patternUrl.schemePattern)) {
        return false;
      }
      if (!wildcardHostMatch(parsed.hostname, patternUrl.hostname)) {
        return false;
      }
      if (patternUrl.schemePattern.includes("*")) {
        const scheme = parsed.protocol.replace(/:$/, "");
        if (
          normalizePort(rawPort(rawUrl), scheme) !==
          normalizePort(patternUrl.port, scheme)
        ) {
          return false;
        }
      } else if (parsed.port !== patternUrl.port) {
        return false;
      }
      return wildcardPathMatch(
        parsed.pathname + parsed.search,
        patternUrl.path
      );
    }

    const host = parsed.hostname.toLowerCase();

    if (p.startsWith(".") && !p.includes("/")) {
      let hostUrl;
      try {
        hostUrl = new URL("https://" + p.slice(1));
      } catch {
        return false;
      }
      if (hostUrl.port && parsed.port !== hostUrl.port) return false;
      return host === hostUrl.hostname.toLowerCase();
    }

    if (p.includes("/")) {
      const slash = p.indexOf("/");
      const hostPattern = p.slice(0, slash);
      const pathPattern = p.slice(slash);
      let hostUrl;
      try {
        hostUrl = new URL("https://" + hostPattern);
      } catch {
        return false;
      }
      if (hostUrl.port && parsed.port !== hostUrl.port) return false;
      const bare = hostUrl.hostname.startsWith(".")
        ? hostUrl.hostname.slice(1)
        : hostUrl.hostname;
      if (!wildcardHostMatch(host, bare)) return false;
      return wildcardPathMatch(parsed.pathname + parsed.search, pathPattern);
    }

    const hostPattern = p;
    let hostUrl;
    try {
      hostUrl = new URL("https://" + hostPattern);
    } catch {
      return false;
    }
    if (hostUrl.port && parsed.port !== hostUrl.port) return false;
    const bare = hostUrl.hostname.toLowerCase();
    if (bare.includes("*")) {
      return wildcardHostMatch(host, bare);
    }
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

    const state = tab._protectionState;
    if (state) {
      if (settings.protectMedia && state.media) return "media";
      if (settings.protectScreenShare && state.screenShare) return "screenShare";
      if (settings.protectDirtyForms && state.dirtyForm) return "dirtyForm";
      if (settings.protectNotifications && state.notifications) {
        return "notifications";
      }
      if (settings.protectDevices && (state.usb || state.bluetooth)) {
        return "devices";
      }
      if (
        state.pageScriptInjected === false &&
        (settings.protectScreenShare ||
          settings.protectNotifications ||
          settings.protectDevices)
      ) {
        return "pageScriptMissing";
      }
    }

    if (tab.pinned && !settings.discardPinned) return "pinned";
    if (tab.autoDiscardable === false) return "autoDiscardable";
    const url = tab.url || tab.pendingUrl || "";
    if (settings.protectInternal && isInternalUrl(url)) return "internal";
    if (isWhitelisted(url, settings.whitelist)) return "whitelisted";
    if (
      !state &&
      (settings.protectScreenShare ||
        settings.protectNotifications ||
        settings.protectDevices)
    ) {
      return "pageScriptMissing";
    }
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
    LEVELS,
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
