# Zen Tab Suspender

A small WebExtension for Zen Browser that discards idle background tabs on a
timer, using Firefox's native `tabs.discard()` API. Discarded tabs stay in the
tab strip and reload when selected.

## Why this exists

Zen 1.25b on macOS ships these defaults:

```js
pref("browser.tabs.unloadOnLowMemory", true);
pref("browser.lowMemoryResponseMask", 0);   // 0x0 = no response
pref("browser.lowMemoryResponseOnWarn", false);
pref("browser.tabs.min_inactive_duration_before_unload", 600000);
```

Firefox's `TabUnloader` does not run on a timer. It only runs when the platform
memory watcher calls `nsITabUnloader::unloadTabAsync()`. On macOS that watcher
only calls it when `browser.lowMemoryResponseMask` has bit `0x1` set, and only
at *warn* or *critical* pressure. Zen is built from release Firefox, so the mask
is `0`: the unloader is never invoked. Zen removed its own timed unloader in
1.12.9b.

On a large-memory Mac, macOS pressure stays at `normal`, so even setting the
mask does not help. Tabs accumulate until the browser is restarted.

Measured on this machine (Zen 1.25b, 128 GB RAM):

| Metric | Value |
| --- | --- |
| Open tabs | 183 (134 pinned) |
| Content processes | 13 |
| Zen total RSS | ~3.5 GB |
| Busiest content process | 750 MB, 37% CPU (media + WebRTC tab) |
| GPU helper | 4–13% CPU |
| `kern.memorystatus_vm_pressure_level` | 1 (normal) |
| Swap used | 1.5 GB of 3 GB |

The native unloader never fires in that state. This extension supplies the
missing idle-time trigger.

## Install

Temporary (recommended while testing):

1. Open `about:debugging#/runtime/this-firefox`.
2. Click **Load Temporary Add-on…**.
3. Select `manifest.json` in this directory.

Permanent:

```bash
npm run build
```

Install `dist/zen_tab_suspender-1.0.0.zip` through `about:addons` → **Install
Add-on From File…**. Zen beta builds accept unsigned extensions when
`xpinstall.signatures.required` is `false` in `about:config`; otherwise sign the
XPI through addons.mozilla.org.

## Settings

| Setting | Default | Meaning |
| --- | --- | --- |
| Enable automatic suspension | on | Master switch |
| Suspend tabs idle for | 30 min | Uses `tab.lastAccessed` |
| Check every | 60 s | Background loop interval |
| Keep at least | 3 tabs | Never discard below this many loaded tabs |
| Cap loaded tabs at | 0 (off) | Discard LRU tabs above this count |
| Also suspend pinned tabs | off | Zen essentials are skipped by default |
| Never suspend audible tabs | on | Protects calls, music, video with sound |
| Never suspend loading tabs | on | Avoids interrupting navigation |
| Never suspend internal pages | on | `about:`, `chrome:`, `moz-extension:` |
| Whitelist | empty | Hosts or URL prefixes, one per line |

The toolbar badge shows the number of loaded tabs (green ≤ 20, amber ≤ 40, red
above). The popup has a **Suspend idle tabs now** button that ignores the idle
threshold but keeps every protection.

## Native alternative (no extension)

In `about:config`:

```
browser.lowMemoryResponseMask = 3
browser.lowMemoryResponseOnWarn = true
browser.tabs.min_inactive_duration_before_unload = 600000
browser.lowMemoryPollingIntervalMS = 10000
```

This enables Firefox's unloader, but it still only reacts to memory pressure.
On a 128 GB machine pressure may never reach `warn`; when it does, the pressure
may come from other apps, causing Zen to unload nearly every idle tab. The
extension's timer is the dependable trigger.

`about:unloads` shows the native unloader's priority list. Right-clicking a tab
also exposes **Unload Tab** (`browser.tabs.unloadTabInContextMenu` is `true`).

## Caveats

- Discarding reloads the page on activation. Unsaved form state is lost;
  whitelist sites where that matters.
- Pinned tabs are skipped by default because Zen treats them as essentials.
- Media tabs that are muted can be discarded; audible tabs are protected.
- The extension cannot see Zen's internal `zenModeActive` glance state, but
  glance tabs are active and therefore protected.
- `tabs.discard()` can reject for tabs the browser refuses to discard; failures
  are caught and reported in the popup.

## Development

```bash
npm test        # node:test unit + integration tests
npm run lint    # web-ext lint
npm run build   # dist/*.zip
```

`logic.js` is pure decision logic; `background.js` wires it to the WebExtension
APIs and is testable with a mock `browser` object.
