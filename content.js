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
  const dirtyFields = new Set();
  let lastSent = "";

  function mediaPlaying() {
    const media = document.querySelectorAll("video, audio");
    for (const el of media) {
      if (!el.paused && !el.ended && el.readyState > 0) return true;
    }
    return false;
  }

  function isDirtyField(el) {
    if (el.matches("input, textarea, select")) {
      if (el.type === "checkbox" || el.type === "radio") {
        return el.checked !== el.defaultChecked;
      }
      if (el.tagName === "SELECT") {
        const defaultOption =
          Array.from(el.options).find((option) => option.defaultSelected) ||
          el.options[0];
        const defaultValue = defaultOption ? defaultOption.value : "";
        return el.value !== defaultValue;
      }
      return String(el.value || "").trim() !== "";
    }
    if (el.isContentEditable) {
      return String(el.textContent || "").trim() !== "";
    }
    return false;
  }

  function pruneDirtyFields() {
    for (const el of dirtyFields) {
      if (!el.isConnected) dirtyFields.delete(el);
    }
  }

  function snapshot() {
    pruneDirtyFields();
    return {
      media: mediaPlaying() || pageState.media,
      screenShare: pageState.screenShare,
      dirtyForm: dirtyFields.size > 0,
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
    if (el.matches("input, textarea, select") || el.isContentEditable) {
      if (isDirtyField(el)) dirtyFields.add(el);
      else dirtyFields.delete(el);
    }
    send();
  }

  function clearDirty(event) {
    if (event.type === "reset") {
      dirtyFields.clear();
      send();
      return;
    }
    if (event.type === "submit") {
      setTimeout(() => {
        if (!event.defaultPrevented) {
          dirtyFields.clear();
          send();
        }
      }, 0);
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
