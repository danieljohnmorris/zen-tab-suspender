"use strict";

const test = require("node:test");
const assert = require("node:assert/strict");

require("../logic.js");
const L = globalThis.TabSuspenderLogic;

const NOW = 1_700_000_000_000;
const MIN = 60_000;

function tab(overrides) {
  return Object.assign(
    {
      id: 1,
      active: false,
      pinned: false,
      audible: false,
      discarded: false,
      status: "complete",
      url: "https://example.com/",
      lastAccessed: NOW - 60 * MIN,
      _protectionState: { pageScriptInjected: true },
    },
    overrides
  );
}

test("normalizeSettings clamps and trims", () => {
  const s = L.normalizeSettings({
    idleMinutes: 0,
    maxLoadedTabs: -5,
    minLoadedTabs: 99999,
    checkIntervalSeconds: 1,
    whitelist: ["  example.com  ", "", "https://x.test/"],
  });
  assert.equal(s.idleMinutes, 1);
  assert.equal(s.maxLoadedTabs, 0);
  assert.equal(s.minLoadedTabs, 1000);
  assert.equal(s.checkIntervalSeconds, 15);
  assert.deepEqual(s.whitelist, ["example.com", "https://x.test/"]);
});

test("normalizeSettings maps levels and preserves legacy idleMinutes", () => {
  assert.equal(L.normalizeSettings({}).level, "balanced");
  assert.equal(L.normalizeSettings({}).idleMinutes, 30);
  assert.equal(L.normalizeSettings({ level: "moderate" }).idleMinutes, 120);
  assert.equal(L.normalizeSettings({ level: "maximum" }).idleMinutes, 10);

  const legacy = L.normalizeSettings({ idleMinutes: 45 });
  assert.equal(legacy.level, "custom");
  assert.equal(legacy.idleMinutes, 45);

  const custom = L.normalizeSettings({ level: "custom", idleMinutes: 45 });
  assert.equal(custom.level, "custom");
  assert.equal(custom.idleMinutes, 45);

  assert.equal(L.normalizeSettings({ level: "MODERATE" }).idleMinutes, 120);
  assert.equal(L.normalizeSettings({ level: "bogus" }).level, "custom");
  assert.equal(
    L.normalizeSettings({ level: "moderate", idleMinutes: 5 }).idleMinutes,
    120
  );
  assert.equal(L.normalizeSettings({ level: "" }).level, "custom");
  assert.equal(L.normalizeSettings({ level: null }).level, "custom");
  assert.equal(L.normalizeSettings({ level: "  " }).level, "custom");
  assert.equal(L.normalizeSettings({ level: "Custom" }).level, "custom");
  assert.equal(
    L.normalizeSettings({ level: "custom", idleMinutes: 0 }).idleMinutes,
    1
  );
  assert.equal(
    L.normalizeSettings({ level: "custom", idleMinutes: 99999 }).idleMinutes,
    1440
  );
});

test("matchesPattern handles hosts, subdomains and URL prefixes", () => {
  assert.equal(L.matchesPattern("https://app.example.com/x", "example.com"), true);
  assert.equal(L.matchesPattern("https://example.com/x", "example.com"), true);
  assert.equal(L.matchesPattern("https://notexample.com/x", "example.com"), false);
  assert.equal(L.matchesPattern("https://a.example.com/x", "*.example.com"), true);
  assert.equal(L.matchesPattern("https://example.com/x", ".example.com"), true);
  assert.equal(L.matchesPattern("https://app.example.com/x", ".example.com"), false);
  assert.equal(
    L.matchesPattern("https://mail.google.com/mail/u/0", "https://mail.google.com/"),
    true
  );
  assert.equal(
    L.matchesPattern("https://mail.google.com/mail/u/0", "https://mail.google.com/*"),
    true
  );
  assert.equal(L.matchesPattern("https://other.test/", "https://mail.google.com/"), false);
  assert.equal(
    L.matchesPattern("https://example.com.evil.com/", "https://example.com"),
    false
  );
  assert.equal(
    L.matchesPattern("https://example.com:443/", "https://example.com"),
    true
  );
  assert.equal(
    L.matchesPattern("https://example.com/path", ".example.com/path"),
    true
  );
  assert.equal(
    L.matchesPattern("https://app.example.com/path", ".example.com/path"),
    false
  );
  assert.equal(
    L.matchesPattern("https://example.com/Mail", "https://example.com/mail"),
    true
  );
  assert.equal(L.matchesPattern("https://example.com/", "*.example.com"), true);
  assert.equal(
    L.matchesPattern("https://example.com/a+b", "example.com/a+b*"),
    true
  );
  assert.equal(
    L.matchesPattern("https://youtube.com/watch?v=abc", "youtube.com/watch?v=*"),
    true
  );
  assert.equal(
    L.matchesPattern("https://youtube.com/watch?v=abc", "youtube.com/watch?v=def"),
    false
  );
  assert.equal(
    L.matchesPattern("https://www.google.com/finance/quote", "www.google.com/finance"),
    true
  );
  assert.equal(L.matchesPattern("https://example.com/", "https://*"), true);
  assert.equal(
    L.matchesPattern(
      "https://evil.com/?x=.example.com/foo",
      "https://*.example.com/*"
    ),
    false
  );
  assert.equal(
    L.matchesPattern("https://evil.com/?x=.example.com/foo", "*.example.com/*"),
    false
  );
  assert.equal(
    L.matchesPattern("https://example.com:8080/path", ".example.com/path"),
    true
  );
  assert.equal(
    L.matchesPattern("https://example.com:8080/path", ".example.com:8080/path"),
    true
  );
  assert.equal(
    L.matchesPattern("https://example.com/path", ".example.com:8080/path"),
    false
  );
  assert.equal(
    L.matchesPattern("https://example.com:8080/", "example.com"),
    true
  );
  assert.equal(
    L.matchesPattern("https://example.com/", "example.com:8080"),
    false
  );
  assert.equal(
    L.matchesPattern("https://sub.example.com/path", "*.example.com/path"),
    true
  );
  assert.equal(
    L.matchesPattern("https://example.com/path", "*.example.com/path"),
    true
  );
  assert.equal(
    L.matchesPattern("https://evil.com/path", "*.example.com/path"),
    false
  );
  assert.equal(
    L.matchesPattern("https://example.com/watch?v=abc&t=1", "https://example.com/watch?v=*"),
    true
  );
  assert.equal(
    L.matchesPattern("https://example.com/watch", "https://example.com/watch?v=*"),
    false
  );
  assert.equal(
    L.matchesPattern("https://Example.com/x", "https://example.com/*"),
    true
  );
  assert.equal(
    L.matchesPattern(
      "http://example.com:443/path",
      "http://example.com:443/path"
    ),
    true
  );
  assert.equal(
    L.matchesPattern("http://example.com:443/path", "http://example.com/path"),
    false
  );
  assert.equal(
    L.matchesPattern(
      "https://example.com:443/path",
      "*://example.com:443/path"
    ),
    true
  );
  assert.equal(
    L.matchesPattern("https://example.com/path", "*://example.com:443/path"),
    true
  );
  assert.equal(
    L.matchesPattern("https://example.com/path", "*://example.com:8443/path"),
    false
  );
  assert.equal(
    L.matchesPattern("https://example.com:443/", "*://example.com"),
    true
  );
  assert.equal(
    L.matchesPattern("http://example.com:80/editor", "*://example.com"),
    true
  );
  assert.equal(
    L.matchesPattern("https://example.com:8443/", "*://example.com"),
    false
  );
  assert.equal(
    L.matchesPattern(
      "https://a.foo1.example.com/x",
      "https://*.foo*.example.com/*"
    ),
    true
  );
  assert.equal(
    L.matchesPattern("https://a.foo1.example.com/x", "*.foo*.example.com"),
    true
  );
  assert.equal(
    L.matchesPattern("https://bücher.example/x", "*://bücher.example/*"),
    true
  );
});

test("protectionReason names every protection", () => {
  const s = L.normalizeSettings({ idleMinutes: 30 });
  assert.equal(L.protectionReason(tab({ active: true }), s, NOW), "active");
  assert.equal(L.protectionReason(tab({ pinned: true }), s, NOW), "pinned");
  assert.equal(L.protectionReason(tab({ audible: true }), s, NOW), "audible");
  assert.equal(L.protectionReason(tab({ status: "loading" }), s, NOW), "loading");
  assert.equal(
    L.protectionReason(tab({ url: "about:config" }), s, NOW),
    "internal"
  );
  assert.equal(
    L.protectionReason(tab({ url: "https://mail.google.com/" }), {
      ...s,
      whitelist: ["mail.google.com"],
    }, NOW),
    "whitelisted"
  );
  assert.equal(
    L.protectionReason(tab({ lastAccessed: NOW - 5 * MIN }), s, NOW),
    "recent"
  );
  assert.equal(
    L.protectionReason(tab({ lastAccessed: NOW - 60 * MIN }), s, NOW),
    null
  );
});

test("protectionReason names runtime protections", () => {
  const s = L.normalizeSettings({ idleMinutes: 30 });
  const withState = (state) =>
    tab({
      lastAccessed: NOW - 60 * MIN,
      _protectionState: Object.assign(
        {
          media: false,
          screenShare: false,
          dirtyForm: false,
          notifications: false,
          usb: false,
          bluetooth: false,
          pageScriptInjected: true,
        },
        state
      ),
    });

  assert.equal(L.protectionReason(withState({ media: true }), s, NOW), "media");
  assert.equal(
    L.protectionReason(withState({ screenShare: true }), s, NOW),
    "screenShare"
  );
  assert.equal(
    L.protectionReason(withState({ dirtyForm: true }), s, NOW),
    "dirtyForm"
  );
  assert.equal(
    L.protectionReason(withState({ notifications: true }), s, NOW),
    "notifications"
  );
  assert.equal(L.protectionReason(withState({ usb: true }), s, NOW), "devices");
  assert.equal(
    L.protectionReason(withState({ bluetooth: true }), s, NOW),
    "devices"
  );
  assert.equal(
    L.protectionReason(withState({ pageScriptInjected: false }), s, NOW),
    "pageScriptMissing"
  );

  const off = L.normalizeSettings({
    idleMinutes: 30,
    protectMedia: false,
    protectScreenShare: false,
    protectDirtyForms: false,
    protectNotifications: false,
    protectDevices: false,
  });
  assert.equal(L.protectionReason(withState({ media: true }), off, NOW), null);
  assert.equal(
    L.protectionReason(withState({ screenShare: true }), off, NOW),
    null
  );
  assert.equal(
    L.protectionReason(withState({ dirtyForm: true }), off, NOW),
    null
  );
  assert.equal(
    L.protectionReason(withState({ notifications: true }), off, NOW),
    null
  );
  assert.equal(L.protectionReason(withState({ usb: true }), off, NOW), null);
  assert.equal(
    L.protectionReason(withState({ bluetooth: true }), off, NOW),
    null
  );
  assert.equal(
    L.protectionReason(withState({ pageScriptInjected: false }), off, NOW),
    null
  );
});

test("pickCandidates skips runtime-protected tabs", () => {
  const s = L.normalizeSettings({ idleMinutes: 30, minLoadedTabs: 0 });
  const tabs = [
    tab({
      id: 1,
      lastAccessed: NOW - 120 * MIN,
      _protectionState: { media: true },
    }),
    tab({
      id: 2,
      lastAccessed: NOW - 120 * MIN,
      _protectionState: { dirtyForm: true },
    }),
    tab({ id: 3, lastAccessed: NOW - 120 * MIN }),
  ];
  assert.deepEqual(
    L.pickCandidates(tabs, s, NOW).map((t) => t.id),
    [3]
  );
});

test("pickCandidates returns idle tabs oldest first", () => {
  const s = L.normalizeSettings({ idleMinutes: 30, minLoadedTabs: 0 });
  const tabs = [
    tab({ id: 1, active: true, lastAccessed: NOW }),
    tab({ id: 2, pinned: true, lastAccessed: NOW - 120 * MIN }),
    tab({ id: 3, audible: true, lastAccessed: NOW - 120 * MIN }),
    tab({ id: 4, lastAccessed: NOW - 120 * MIN }),
    tab({ id: 5, lastAccessed: NOW - 60 * MIN }),
    tab({ id: 6, lastAccessed: NOW - 5 * MIN }),
  ];
  assert.deepEqual(
    L.pickCandidates(tabs, s, NOW).map((t) => t.id),
    [4, 5]
  );
});

test("pickCandidates honours maxLoadedTabs and minLoadedTabs", () => {
  const tabs = [
    tab({ id: 1, lastAccessed: NOW - 120 * MIN }),
    tab({ id: 2, lastAccessed: NOW - 110 * MIN }),
    tab({ id: 3, lastAccessed: NOW - 100 * MIN }),
    tab({ id: 4, lastAccessed: NOW - 90 * MIN }),
    tab({ id: 5, lastAccessed: NOW - 80 * MIN }),
    tab({ id: 6, lastAccessed: NOW - 70 * MIN }),
  ];
  const capped = L.normalizeSettings({
    idleMinutes: 30,
    maxLoadedTabs: 4,
    minLoadedTabs: 0,
  });
  assert.deepEqual(
    L.pickCandidates(tabs, capped, NOW).map((t) => t.id),
    [1, 2]
  );

  const floored = L.normalizeSettings({
    idleMinutes: 30,
    maxLoadedTabs: 0,
    minLoadedTabs: 5,
  });
  assert.deepEqual(
    L.pickCandidates(tabs, floored, NOW).map((t) => t.id),
    [1]
  );
});

test("missing protection state fails closed when page-script protections are enabled", () => {
  const s = L.normalizeSettings({ idleMinutes: 30, minLoadedTabs: 0 });
  const tabs = [
    tab({
      id: 1,
      lastAccessed: NOW - 120 * MIN,
      _protectionState: undefined,
    }),
  ];
  assert.deepEqual(L.pickCandidates(tabs, s, NOW).map((t) => t.id), []);
});

test("missing protection state is discardable when page-script protections are disabled", () => {
  const s = L.normalizeSettings({
    idleMinutes: 30,
    minLoadedTabs: 0,
    protectScreenShare: false,
    protectNotifications: false,
    protectDevices: false,
  });
  const tabs = [
    tab({
      id: 1,
      lastAccessed: NOW - 120 * MIN,
      _protectionState: undefined,
    }),
  ];
  assert.deepEqual(L.pickCandidates(tabs, s, NOW).map((t) => t.id), [1]);
});

test("force ignores the idle threshold but keeps protections", () => {
  const s = L.normalizeSettings({ idleMinutes: 30, minLoadedTabs: 0 });
  const tabs = [
    tab({ id: 1, active: true, lastAccessed: NOW }),
    tab({ id: 2, pinned: true, lastAccessed: NOW - 120 * MIN }),
    tab({ id: 3, audible: true, lastAccessed: NOW - 120 * MIN }),
    tab({ id: 4, lastAccessed: NOW - 120 * MIN }),
    tab({ id: 5, lastAccessed: NOW - 5 * MIN }),
    tab({
      id: 6,
      lastAccessed: NOW - 120 * MIN,
      _protectionState: { media: true },
    }),
  ];
  assert.deepEqual(
    L.pickCandidates(tabs, s, NOW, { force: true }).map((t) => t.id),
    [4, 5]
  );
});

test("force mode keeps every runtime protection", () => {
  const s = L.normalizeSettings({ idleMinutes: 30, minLoadedTabs: 0 });
  const tabs = [
    tab({
      id: 1,
      lastAccessed: NOW - 120 * MIN,
      _protectionState: { screenShare: true },
    }),
    tab({
      id: 2,
      lastAccessed: NOW - 120 * MIN,
      _protectionState: { dirtyForm: true },
    }),
    tab({
      id: 3,
      lastAccessed: NOW - 120 * MIN,
      _protectionState: { notifications: true },
    }),
    tab({
      id: 4,
      lastAccessed: NOW - 120 * MIN,
      _protectionState: { usb: true },
    }),
    tab({
      id: 5,
      lastAccessed: NOW - 120 * MIN,
      _protectionState: { bluetooth: true },
    }),
    tab({ id: 6, lastAccessed: NOW - 120 * MIN }),
  ];
  assert.deepEqual(
    L.pickCandidates(tabs, s, NOW, { force: true }).map((t) => t.id),
    [6]
  );
});

test("summarize counts loaded, discarded, pinned and audible", () => {
  const tabs = [
    tab({ id: 1 }),
    tab({ id: 2, discarded: true }),
    tab({ id: 3, pinned: true }),
    tab({ id: 4, audible: true }),
  ];
  assert.deepEqual(L.summarize(tabs), {
    total: 4,
    loaded: 3,
    discarded: 1,
    pinned: 1,
    audible: 1,
  });
});
