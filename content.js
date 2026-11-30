/* Content script: reports per-tab protection state to the background. */
(function () {
  "use strict";

  if (window.__zenTabSuspenderContentLoaded) return;
  window.__zenTabSuspenderContentLoaded = true;

  const api = browser;
  const pageState = {
    media: false,
    screenShare: false,
    notifications: false,
    usb: false,
    bluetooth: false,
    pageScriptInjected: false,
  };
  const dirtyFields = new Set();
  const initialContent = new WeakMap();
  const TEXT_INPUT_TYPES = new Set([
    "text",
    "search",
    "email",
    "url",
    "tel",
    "password",
    "number",
    "date",
    "datetime",
    "datetime-local",
    "month",
    "week",
    "time",
    "color",
    "range",
  ]);
  let lastSent = "";
  const nonce = Array.from(crypto.getRandomValues(new Uint8Array(16)))
    .map((byte) => byte.toString(16).padStart(2, "0"))
    .join("");

  function mediaPlaying() {
    const media = document.querySelectorAll("video, audio");
    for (const el of media) {
      if (!el.paused && !el.ended && !el.muted && el.readyState > 0) return true;
    }
    return false;
  }

  function contentSignature(el) {
    return String(el.innerHTML || "") + "\u0000" + String(el.textContent || "");
  }

  function isDirtyField(el) {
    if (el.matches("input, textarea, select")) {
      if (el.type === "checkbox" || el.type === "radio") {
        return el.checked !== el.defaultChecked;
      }
      if (el.tagName === "SELECT") {
        if (el.multiple) {
          return Array.from(el.options).some(
            (option) => option.selected !== option.defaultSelected
          );
        }
        const selectedIndex = Array.from(el.options).findIndex(
          (option) => option.selected
        );
        const defaultIndex = Array.from(el.options).findIndex(
          (option) => option.defaultSelected
        );
        const isListBox = (el.size || 1) > 1;
        const effectiveDefault =
          defaultIndex === -1 ? (isListBox ? -1 : 0) : defaultIndex;
        return selectedIndex !== effectiveDefault;
      }
      if (el.tagName === "TEXTAREA") {
        return String(el.value || "") !== String(el.defaultValue || "");
      }
      if (el.type === "hidden") return false;
      if (el.type === "file") return String(el.value || "") !== "";
      if (TEXT_INPUT_TYPES.has(el.type)) {
        return String(el.value || "") !== String(el.defaultValue || "");
      }
      return false;
    }
    if (el.isContentEditable) {
      const initial = initialContent.has(el) ? initialContent.get(el) : "";
      return contentSignature(el) !== String(initial || "");
    }
    return false;
  }

  function pruneDirtyFields() {
    for (const el of dirtyFields) {
      if (!el.isConnected) dirtyFields.delete(el);
    }
  }

  function seedActiveElement() {
    const el = document.activeElement;
    if (el && el.isContentEditable && !initialContent.has(el)) {
      initialContent.set(el, contentSignature(el));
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
      pageScriptInjected: pageState.pageScriptInjected,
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
    const form = event.target;
    if (!form || typeof form.contains !== "function") return;
    if (event.type !== "reset" && event.type !== "submit") return;
    setTimeout(() => {
      if (event.defaultPrevented) return;
      for (const el of dirtyFields) {
        if (form.contains(el) || el.form === form) dirtyFields.delete(el);
      }
      send();
    }, 0);
  }

  document.addEventListener(
    "focusin",
    (event) => {
      const el = event.target;
      if (el && el.isContentEditable && !initialContent.has(el)) {
        initialContent.set(el, contentSignature(el));
      }
    },
    true
  );
  seedActiveElement();
  document.addEventListener("input", markDirty, true);
  document.addEventListener("change", markDirty, true);
  document.addEventListener("submit", clearDirty, true);
  document.addEventListener("reset", clearDirty, true);
  document.addEventListener("play", () => send(), true);
  document.addEventListener("pause", () => send(), true);
  document.addEventListener("ended", () => send(), true);
  document.addEventListener("emptied", () => send(), true);
  document.addEventListener("volumechange", () => send(), true);
  document.addEventListener("visibilitychange", () => send(true));
  window.addEventListener("pagehide", (event) => {
    if (event && event.persisted) return;
    try {
      const result = api.runtime.sendMessage({ type: "frameUnload" });
      if (result && typeof result.catch === "function") result.catch(() => {});
    } catch {
      /* background may be restarting */
    }
  });

  window.addEventListener("message", (event) => {
    if (event.source !== window) return;
    const data = event.data;
    if (!data || data.type !== "zen-tab-suspender:page-state") return;
    if (data.nonce !== nonce) return;
    const state = data.state || {};
    Object.assign(pageState, state);
    if (state.patches) {
      pageState.pageScriptInjected = Object.keys(state.patches).every(
        (key) => state.patches[key]
      );
    }
    send();
  });

  async function injectPageScript() {
    const parent = document.documentElement || document.head;
    if (!parent) {
      setTimeout(injectPageScript, 0);
      return;
    }
    try {
      const response = await fetch(api.runtime.getURL("page-script.js"));
      const code = await response.text();
      const blob = new Blob([code], { type: "text/javascript" });
      const url = URL.createObjectURL(blob);
      const script = document.createElement("script");
      script.src = url;
      script.async = false;
      script.dataset.nonce = nonce;
      script.onload = () => {
        URL.revokeObjectURL(url);
        script.removeAttribute("data-nonce");
        script.remove();
        send(true);
      };
      script.onerror = () => {
        pageState.pageScriptInjected = false;
        send(true);
      };
      parent.appendChild(script);
    } catch {
      pageState.pageScriptInjected = false;
      send(true);
    }
  }

  injectPageScript();
  setInterval(() => send(true), 5000);
  send(true);
})();
