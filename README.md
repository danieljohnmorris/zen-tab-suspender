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

Install `dist/zen_tab_suspender-1.1.0.zip` through `about:addons` → **Install
Add-on From File…**. Zen beta builds accept unsigned extensions when
`xpinstall.signatures.required` is `false` in `about:config`; otherwise sign the
XPI through addons.mozilla.org.

## Settings

| Setting | Default | Meaning |
| --- | --- | --- |
| Enable automatic suspension | on | Master switch |
| Deactivation level | Balanced (30 min) | Moderate 120, Balanced 30, Maximum 10, or Custom |
| Suspend tabs idle for | 30 min | Uses `tab.lastAccessed`; editable in Custom |
| Check every | 60 s | Background loop interval |
| Keep at least | 3 tabs | Never discard below this many loaded tabs |
| Cap loaded tabs at | 0 (off) | Discard LRU tabs above this count |
| Also suspend pinned tabs | off | Zen essentials are skipped by default |
| Never suspend audible tabs | on | Protects calls, music, video with sound |
| Never suspend video/WebRTC | on | Protects video without audio and active calls |
| Never suspend screen sharing | on | Best effort via `getDisplayMedia` |
| Never suspend partially filled forms | on | Best effort; compares fields with their default values |
| Never suspend tabs with notifications | on | Best effort; page notifications only |
| Pause while any download is active | on | Global pause; Firefox has no per-tab download link |
| Never suspend USB/Bluetooth tabs | on | Best effort via WebUSB/Web Bluetooth |
| Never suspend loading tabs | on | Avoids interrupting navigation |
| Never suspend internal pages | on | `about:`, `chrome:`, `moz-extension:` |
| Always keep these sites active | empty | Chrome-style host/URL patterns, one per line |

The toolbar badge shows the number of loaded tabs (green ≤ 20, amber ≤ 40, red
above). The popup has a **Suspend idle tabs now** button that ignores the idle
threshold but keeps every protection. The tab context menu also has **Suspend
this tab**, which applies the same protections and pauses while a download is
active.

## Feature parity

| Feature | Chrome Memory Saver | Tab Auto Unloader | Zen Tab Suspender |
| --- | --- | --- | --- |
| Built-in | yes | no | no |
| Trigger | heuristic inactivity + memory pressure | timer | timer |
| Levels | Moderate / Balanced / Maximum | configurable delay | Moderate / Balanced / Maximum / Custom |
| Exclusion list | yes | not documented | yes |
| Protects pinned tabs | yes | not documented | yes (default) |
| Protects audio/video | yes | not documented | yes |
| Protects screen sharing | yes | not documented | best effort |
| Protects partially filled forms | yes | not documented | best effort |
| Protects page notifications | yes | not documented | best effort |
| Protects active downloads | yes | not documented | global pause |
| Protects USB/Bluetooth devices | yes | not documented | best effort |
| Manual discard | `chrome://discards` | not documented | popup + context menu |
| Inactive-tab ring | yes | no | no (browser-level) |
| Per-tab memory usage | yes | no | no |
| Performance issue alerts | yes | no | no |

Chrome’s inactive-tab ring, per-tab memory display, and performance alerts are
browser-level features that a WebExtension cannot reproduce. Zen may fade
discarded tabs through its own `browser.tabs.fadeOutExplicitlyUnloadedTabs`
preference; the extension does not fake a ring.

## Permissions

- `tabs`, `storage`, `alarms` — tab state, settings, and the timer.
- `webNavigation` — reconcile stored frame state against live frames so a
  removed iframe cannot keep a tab protected indefinitely.
- `downloads` — pause while a download is in progress.
- `menus` — the **Suspend this tab** context-menu item.
- `<all_urls>` content script — detect playing media and dirty forms, including
  `about:blank`/`about:srcdoc` editor frames (`match_about_blank`).
- `page-script.js` — page-context observation of `getUserMedia`,
  `getDisplayMedia`, `Notification`, WebUSB, and Web Bluetooth.

No network requests, telemetry, or data collection.

## Security notes

- Page-to-extension state messages carry a per-document nonce. The page can
  read the nonce from the injected script tag, so this is hardening against
  accidental or casual spoofing, not a security boundary. A page can still
  report false protection state.
- Frame state persists until the frame unloads or the tab navigates or closes.
  The content script sends a `frameUnload` message on `pagehide`, and the
  background clears state on navigation, removal, and replacement. Before each
  run, the background also reconciles stored frames against
  `webNavigation.getAllFrames` so a removed iframe cannot keep a tab protected.
  This avoids discarding a tab whose heartbeat was throttled in the background.
- `page-script.js` is fetched by the content script and injected through a
  short-lived `blob:` URL, so the page does not see the extension UUID. Sites
  can still detect that a script was injected, but cannot confirm which
  extension it came from.
- If the page-context script cannot be injected (for example, a strict CSP),
  the tab is treated as protected and is not discarded while screen-share,
  notification, or device protections are enabled. The page script reports
  which API patches succeeded; a failed patch keeps the tab protected.
- A tab with no protection state at all (the content script never ran) is also
  treated as protected while screen-share, notification, or device protections
  are enabled. Failed content-script injections are retried on the next run.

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

- Discarding reloads the page on activation. Dirty-form protection is
  best-effort; whitelist sites where unsaved state matters.
- Pinned tabs are skipped by default because Zen treats them as essentials.
- Media tabs that are muted can be discarded; audible tabs are protected.
- The extension cannot see Zen's internal `zenModeActive` glance state, but
  glance tabs are active and therefore protected.
- `tabs.discard()` can reject for tabs the browser refuses to discard; failures
  are caught and reported in the popup.
- Active downloads pause all suspension because Firefox's downloads API does
  not expose a reliable tab association.
- Notification, USB, and Bluetooth detection is best-effort. Page CSP can block
  the page-context script. Service-worker notifications are tracked through
  `getNotifications()` where the browser exposes them.
- Dirty-form state is tracked per field. Submitting or resetting one form does
  not clear protection for fields in other forms. Clearing a prefilled field
  counts as dirty; restoring its default value clears it.
- Forms submitted through `form.submit()` without a `submit` event may remain
  protected until the page navigates.
- Existing tabs are injected with the detector on startup and after an
  install/update, including `about:blank` frames, so protections apply without
  reloading each tab.
- URL prefix patterns are matched case-insensitively, preserving the behavior
  of saved exclusions. Wildcard host patterns match the hostname only; a `*`
  in the host does not consume the path or query string. Host/path patterns
  accept an optional port and wildcard path segments.
- Chrome's inactive-tab ring, per-tab memory usage, and performance alerts are
  browser-level features and are not replicated.

## Development

```bash
npm test        # node:test unit + integration tests
npm run lint    # web-ext lint
npm run build   # dist/*.zip
```

`logic.js` is pure decision logic; `background.js` wires it to the WebExtension
APIs and is testable with a mock `browser` object.
