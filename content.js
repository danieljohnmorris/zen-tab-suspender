/* Content script: reports per-tab protection state to the background. */
(function () {
  "use strict";

  const api = browser;
  const pageState = {
    media: false,
    screenShare: false,
    notifications: false,
    usb: false,
    bluetooth: false,
  };
  let dirtyForm = false;
  let lastSent = "";

  function mediaPlaying() {
    const media = document.querySelectorAll("video, audio");
    for (const el of media) {
      if (!el.paused && !el.ended && el.readyState > 0) return true;
    }
    return false;
  }

  function snapshot() {
    return {
      media: mediaPlaying() || pageState.media,
      screenShare: pageState.screenShare,
      dirtyForm,
      notifications: pageState.notifications,
      usb: pageState.usb,
      bluetooth: pageState.bluetooth,
    };
  }

  function send(force) {
    const next = snapshot();
    const key = JSON.stringify(next);
    if (!force && key === lastSent) return;
    lastSent = key;
    try {
      const result = api.runtime.sendMessage({
        type: "protectionState",
        state: next,
      });
      if (result && typeof result.catch === "function") result.catch(() => {});
    } catch {
      /* background may be restarting */
    }
  }

  function markDirty(event) {
    const el = event.target;
    if (!el || !el.matches) return;
    if (el.matches("input, textarea, select")) {
      if (el.type === "checkbox" || el.type === "radio") {
        dirtyForm = true;
      } else if (String(el.value || "").trim()) {
        dirtyForm = true;
      }
    } else if (el.isContentEditable && String(el.textContent || "").trim()) {
      dirtyForm = true;
    }
    send();
  }

  function clearDirty(event) {
    if (event.type === "submit" || event.type === "reset") {
      dirtyForm = false;
      send();
    }
  }

  document.addEventListener("input", markDirty, true);
  document.addEventListener("change", markDirty, true);
  document.addEventListener("submit", clearDirty, true);
  document.addEventListener("reset", clearDirty, true);
  document.addEventListener("play", () => send(), true);
  document.addEventListener("pause", () => send(), true);
  document.addEventListener("ended", () => send(), true);
  document.addEventListener("emptied", () => send(), true);

  window.addEventListener("message", (event) => {
    if (event.source !== window) return;
    const data = event.data;
    if (!data || data.type !== "zen-tab-suspender:page-state") return;
    Object.assign(pageState, data.state || {});
    send();
  });

  function injectPageScript() {
    const parent = document.documentElement || document.head;
    if (!parent) {
      setTimeout(injectPageScript, 0);
      return;
    }
    try {
      const script = document.createElement("script");
      script.src = api.runtime.getURL("page-script.js");
      script.async = false;
      script.onload = () => script.remove();
      parent.appendChild(script);
    } catch {
      /* CSP or missing document element */
    }
  }

  injectPageScript();
  setInterval(() => send(true), 5000);
  send(true);
})();
