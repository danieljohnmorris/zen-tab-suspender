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

test("matchesPattern handles hosts, subdomains and URL prefixes", () => {
  assert.equal(L.matchesPattern("https://app.example.com/x", "example.com"), true);
  assert.equal(L.matchesPattern("https://example.com/x", "example.com"), true);
  assert.equal(L.matchesPattern("https://notexample.com/x", "example.com"), false);
  assert.equal(L.matchesPattern("https://a.example.com/x", "*.example.com"), true);
  assert.equal(
    L.matchesPattern("https://mail.google.com/mail/u/0", "https://mail.google.com/"),
    true
  );
  assert.equal(
    L.matchesPattern("https://mail.google.com/mail/u/0", "https://mail.google.com/*"),
    true
  );
  assert.equal(L.matchesPattern("https://other.test/", "https://mail.google.com/"), false);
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

test("force ignores the idle threshold but keeps protections", () => {
  const s = L.normalizeSettings({ idleMinutes: 30, minLoadedTabs: 0 });
  const tabs = [
    tab({ id: 1, active: true, lastAccessed: NOW }),
    tab({ id: 2, pinned: true, lastAccessed: NOW - 120 * MIN }),
    tab({ id: 3, audible: true, lastAccessed: NOW - 120 * MIN }),
    tab({ id: 4, lastAccessed: NOW - 120 * MIN }),
    tab({ id: 5, lastAccessed: NOW - 5 * MIN }),
  ];
  assert.deepEqual(
    L.pickCandidates(tabs, s, NOW, { force: true }).map((t) => t.id),
    [4, 5]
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
