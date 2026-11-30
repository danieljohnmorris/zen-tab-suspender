"use strict";

const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const vm = require("node:vm");

function makeElement(overrides = {}) {
  const el = Object.assign(
    {
      tagName: "INPUT",
      type: "text",
      value: "",
      defaultValue: "",
      checked: false,
      defaultChecked: false,
      isContentEditable: false,
      isConnected: true,
      form: null,
      options: [],
      textContent: "",
      innerHTML: "",
      matches(selector) {
        return selector
          .split(",")
          .map((part) => part.trim().toLowerCase())
          .includes(this.tagName.toLowerCase());
      },
    },
    overrides
  );
  if (overrides.innerHTML === undefined) el.innerHTML = el.textContent;
  return el;
}

function makeForm(fields) {
  return {
    contains: (el) => fields.includes(el),
  };
}

function loadContent(options = {}) {
  const listeners = {};
  const messages = [];
  const appended = [];
  const document = {
    activeElement: options.activeElement || null,
    documentElement: { appendChild: (el) => appended.push(el) },
    head: null,
    querySelectorAll: () => options.media || [],
    addEventListener: (type, fn) => {
      (listeners[type] ||= []).push(fn);
    },
    createElement: () => ({
      src: "",
      async: false,
      onload: null,
      dataset: {},
      remove: () => {},
      removeAttribute: () => {},
    }),
  };
  const window = {
    addEventListener: (type, fn) => {
      (listeners[type] ||= []).push(fn);
    },
  };
  const browser = {
    runtime: {
      sendMessage: (msg) => {
        messages.push(msg);
        return Promise.resolve({ ok: true });
      },
      getURL: (file) => `moz-extension://test/${file}`,
    },
  };
  const context = {
    browser,
    document,
    window,
    setInterval: () => 0,
    setTimeout,
    crypto: {
      getRandomValues: (bytes) => {
        bytes.fill(0xab);
        return bytes;
      },
    },
    Uint8Array,
    fetch: async () => ({ text: async () => "/* page script */" }),
    Blob: class {
      constructor(parts) {
        this.parts = parts;
      }
    },
    URL: {
      createObjectURL: () => "blob:test",
      revokeObjectURL: () => {},
    },
    JSON,
    Object,
    String,
    Array,
    Set,
    WeakMap,
    console,
  };
  vm.createContext(context);
  const code = fs.readFileSync(path.join(__dirname, "../content.js"), "utf8");
  vm.runInContext(code, context);
  if (options.loadTwice) vm.runInContext(code, context);
  return { listeners, messages, window, document, appended };
}

function fire(listeners, type, target) {
  const event = { type, target, defaultPrevented: false };
  for (const fn of listeners[type] || []) fn(event);
  return event;
}

function lastState(messages) {
  return messages[messages.length - 1].state;
}

test("content script clears dirty state when a field is emptied", () => {
  const { listeners, messages } = loadContent();
  const input = makeElement({ value: "hello" });

  fire(listeners, "input", input);
  assert.equal(lastState(messages).dirtyForm, true);

  input.value = "";
  fire(listeners, "input", input);
  assert.equal(lastState(messages).dirtyForm, false);
});

test("content script keeps dirty state when a prefilled text field is cleared", () => {
  const { listeners, messages } = loadContent();
  const input = makeElement({
    value: "123 Main St",
    defaultValue: "123 Main St",
  });

  input.value = "";
  fire(listeners, "input", input);
  assert.equal(lastState(messages).dirtyForm, true);
});

test("content script keeps dirty state when a prefilled textarea is cleared", () => {
  const { listeners, messages } = loadContent();
  const textarea = makeElement({
    tagName: "TEXTAREA",
    value: "draft",
    defaultValue: "draft",
  });

  textarea.value = "";
  fire(listeners, "input", textarea);
  assert.equal(lastState(messages).dirtyForm, true);
});

test("content script keeps dirty state when a prefilled contenteditable is cleared", () => {
  const { listeners, messages } = loadContent();
  const editor = makeElement({
    tagName: "DIV",
    isContentEditable: true,
    textContent: "draft",
  });

  fire(listeners, "focusin", editor);
  editor.textContent = "";
  fire(listeners, "input", editor);
  assert.equal(lastState(messages).dirtyForm, true);
});

test("content script ignores hidden inputs", () => {
  const { listeners, messages } = loadContent();
  const hidden = makeElement({ type: "hidden", value: "token" });

  fire(listeners, "input", hidden);
  assert.equal(lastState(messages).dirtyForm, false);
});

test("content script clears dirty state when a checkbox returns to default", () => {
  const { listeners, messages } = loadContent();
  const checkbox = makeElement({
    type: "checkbox",
    checked: true,
    defaultChecked: false,
  });

  fire(listeners, "change", checkbox);
  assert.equal(lastState(messages).dirtyForm, true);

  checkbox.checked = false;
  fire(listeners, "change", checkbox);
  assert.equal(lastState(messages).dirtyForm, false);
});

test("content script clears dirty state when a select returns to default", () => {
  const { listeners, messages } = loadContent();
  const select = makeElement({
    tagName: "SELECT",
    options: [
      { value: "", defaultSelected: true, selected: false },
      { value: "a", defaultSelected: false, selected: true },
    ],
  });

  fire(listeners, "change", select);
  assert.equal(lastState(messages).dirtyForm, true);

  select.options[0].selected = true;
  select.options[1].selected = false;
  fire(listeners, "change", select);
  assert.equal(lastState(messages).dirtyForm, false);
});

test("content script detects multi-select changes", () => {
  const { listeners, messages } = loadContent();
  const select = makeElement({
    tagName: "SELECT",
    multiple: true,
    options: [
      { value: "a", defaultSelected: true, selected: true },
      { value: "b", defaultSelected: false, selected: false },
    ],
  });

  fire(listeners, "change", select);
  assert.equal(lastState(messages).dirtyForm, false);

  select.options[1].selected = true;
  fire(listeners, "change", select);
  assert.equal(lastState(messages).dirtyForm, true);
});

test("content script treats the implicit first option as the default", () => {
  const { listeners, messages } = loadContent();
  const select = makeElement({
    tagName: "SELECT",
    options: [
      { value: "", defaultSelected: false, selected: true },
      { value: "a", defaultSelected: false, selected: false },
    ],
  });

  fire(listeners, "change", select);
  assert.equal(lastState(messages).dirtyForm, false);

  select.options[0].selected = false;
  select.options[1].selected = true;
  fire(listeners, "change", select);
  assert.equal(lastState(messages).dirtyForm, true);

  select.options[0].selected = true;
  select.options[1].selected = false;
  fire(listeners, "change", select);
  assert.equal(lastState(messages).dirtyForm, false);
});

test("content script treats an unselected list box as clean", () => {
  const { listeners, messages } = loadContent();
  const select = makeElement({
    tagName: "SELECT",
    size: 3,
    options: [
      { value: "", defaultSelected: false, selected: false },
      { value: "a", defaultSelected: false, selected: false },
    ],
  });

  fire(listeners, "change", select);
  assert.equal(lastState(messages).dirtyForm, false);

  select.options[0].selected = true;
  fire(listeners, "change", select);
  assert.equal(lastState(messages).dirtyForm, true);

  select.options[0].selected = false;
  fire(listeners, "change", select);
  assert.equal(lastState(messages).dirtyForm, false);
});

test("content script clears form-associated fields outside the form", async () => {
  const { listeners, messages } = loadContent();
  const input = makeElement({ value: "draft" });
  const form = makeForm([]);
  input.form = form;

  fire(listeners, "input", input);
  assert.equal(lastState(messages).dirtyForm, true);

  fire(listeners, "submit", form);
  await new Promise((resolve) => setTimeout(resolve, 0));
  assert.equal(lastState(messages).dirtyForm, false);
});

test("content script seeds the focused contenteditable", () => {
  const editor = makeElement({
    tagName: "DIV",
    isContentEditable: true,
    textContent: "draft",
  });
  const { listeners, messages } = loadContent({ activeElement: editor });

  editor.textContent = "";
  fire(listeners, "input", editor);
  assert.equal(lastState(messages).dirtyForm, true);
});

test("content script detects formatting-only contenteditable edits", () => {
  const editor = makeElement({
    tagName: "DIV",
    isContentEditable: true,
    textContent: "draft",
    innerHTML: "draft",
  });
  const { listeners, messages } = loadContent({ activeElement: editor });

  editor.innerHTML = "<b>draft</b>";
  fire(listeners, "input", editor);
  assert.equal(lastState(messages).dirtyForm, true);
});

test("content script detects range, color and file changes", () => {
  const { listeners, messages } = loadContent();
  const range = makeElement({
    type: "range",
    value: "50",
    defaultValue: "0",
  });
  fire(listeners, "input", range);
  assert.equal(lastState(messages).dirtyForm, true);

  const color = makeElement({
    type: "color",
    value: "#ffffff",
    defaultValue: "#000000",
  });
  fire(listeners, "input", color);
  assert.equal(lastState(messages).dirtyForm, true);

  const file = makeElement({ type: "file", value: "C:\\fakepath\\a.txt" });
  fire(listeners, "change", file);
  assert.equal(lastState(messages).dirtyForm, true);
});

test("content script is idempotent when injected twice", () => {
  const { listeners } = loadContent({ loadTwice: true });
  assert.equal(listeners.input.length, 1);
  assert.equal(listeners.change.length, 1);
  assert.equal(listeners.submit.length, 1);
  assert.equal(listeners.reset.length, 1);
  assert.equal(listeners.focusin.length, 1);
  assert.equal(listeners.message.length, 1);
});

test("content script injects the page script via a blob URL", async () => {
  const { appended } = loadContent();
  await new Promise((resolve) => setImmediate(resolve));
  assert.equal(appended.length, 1);
  assert.equal(appended[0].src, "blob:test");
  assert.equal(appended[0].dataset.nonce, "abababababababababababababababab");
});

test("content script reports page script injection state", async () => {
  const { appended, messages, listeners, window } = loadContent();
  await new Promise((resolve) => setImmediate(resolve));
  assert.equal(lastState(messages).pageScriptInjected, false);
  appended[0].onload();
  assert.equal(lastState(messages).pageScriptInjected, false);
  const event = {
    type: "message",
    source: window,
    data: {
      type: "zen-tab-suspender:page-state",
      nonce: "abababababababababababababababab",
      state: {
        patches: {
          media: true,
          screenShare: true,
          notifications: true,
          usb: true,
          bluetooth: true,
          trackStop: true,
          streamTracks: true,
        },
      },
    },
  };
  for (const fn of listeners.message || []) fn(event);
  assert.equal(lastState(messages).pageScriptInjected, true);
});

test("content script reports a missing page script patch", () => {
  const { listeners, messages, window } = loadContent();
  const allTrue = {
    type: "message",
    source: window,
    data: {
      type: "zen-tab-suspender:page-state",
      nonce: "abababababababababababababababab",
      state: {
        patches: {
          media: true,
          screenShare: true,
          notifications: true,
          usb: true,
          bluetooth: true,
          trackStop: true,
          streamTracks: true,
        },
      },
    },
  };
  for (const fn of listeners.message || []) fn(allTrue);
  assert.equal(lastState(messages).pageScriptInjected, true);

  const failed = {
    type: "message",
    source: window,
    data: {
      type: "zen-tab-suspender:page-state",
      nonce: "abababababababababababababababab",
      state: {
        patches: {
          media: true,
          screenShare: false,
          notifications: true,
          usb: true,
          bluetooth: true,
          trackStop: true,
          streamTracks: true,
        },
      },
    },
  };
  for (const fn of listeners.message || []) fn(failed);
  assert.equal(lastState(messages).pageScriptInjected, false);
});

test("content script clears frame state on pagehide", () => {
  const { listeners, messages } = loadContent();
  listeners.pagehide[0]({ persisted: false });
  assert.equal(messages.at(-1).type, "frameUnload");
});

test("content script keeps frame state when the page enters bfcache", () => {
  const { listeners, messages } = loadContent();
  const before = messages.length;
  listeners.pagehide[0]({ persisted: true });
  assert.equal(messages.length, before);
});

test("content script forwards page state messages", () => {
  const { listeners, messages, window } = loadContent();
  const event = {
    type: "message",
    source: window,
    data: {
      type: "zen-tab-suspender:page-state",
      nonce: "abababababababababababababababab",
      state: { media: true },
    },
  };
  for (const fn of listeners.message || []) fn(event);
  assert.equal(lastState(messages).media, true);
});

test("content script ignores page state messages without the nonce", () => {
  const { listeners, messages, window } = loadContent();
  const count = messages.length;
  const event = {
    type: "message",
    source: window,
    data: { type: "zen-tab-suspender:page-state", state: { media: true } },
  };
  for (const fn of listeners.message || []) fn(event);
  assert.equal(messages.length, count);
});

test("content script reports media state on play and pause", () => {
  const media = { paused: true, ended: false, readyState: 4 };
  const { listeners, messages } = loadContent({ media: [media] });
  assert.equal(lastState(messages).media, false);

  media.paused = false;
  fire(listeners, "play", media);
  assert.equal(lastState(messages).media, true);

  media.paused = true;
  fire(listeners, "pause", media);
  assert.equal(lastState(messages).media, false);
});

test("content script ignores muted media", () => {
  const media = { paused: false, ended: false, muted: true, readyState: 4 };
  const { listeners, messages } = loadContent({ media: [media] });
  assert.equal(lastState(messages).media, false);

  media.muted = false;
  fire(listeners, "volumechange", media);
  assert.equal(lastState(messages).media, true);
});

test("content script deduplicates identical state messages", () => {
  const { listeners, messages } = loadContent();
  const input = makeElement({ value: "draft" });
  fire(listeners, "input", input);
  const count = messages.length;
  fire(listeners, "input", input);
  assert.equal(messages.length, count);
});

test("content script prunes disconnected dirty fields", () => {
  const { listeners, messages } = loadContent();
  const input = makeElement({ value: "draft" });
  fire(listeners, "input", input);
  assert.equal(lastState(messages).dirtyForm, true);

  input.isConnected = false;
  fire(listeners, "input", input);
  assert.equal(lastState(messages).dirtyForm, false);
});

test("content script keeps dirty state when submit is prevented", async () => {
  const { listeners, messages } = loadContent();
  const input = makeElement({ value: "hello" });
  const form = makeForm([input]);

  fire(listeners, "input", input);
  assert.equal(lastState(messages).dirtyForm, true);

  const event = fire(listeners, "submit", form);
  event.defaultPrevented = true;
  await new Promise((resolve) => setTimeout(resolve, 0));

  assert.equal(lastState(messages).dirtyForm, true);
});

test("content script clears dirty state on a normal submit", async () => {
  const { listeners, messages } = loadContent();
  const input = makeElement({ value: "hello" });
  const form = makeForm([input]);

  fire(listeners, "input", input);
  assert.equal(lastState(messages).dirtyForm, true);

  fire(listeners, "submit", form);
  await new Promise((resolve) => setTimeout(resolve, 0));

  assert.equal(lastState(messages).dirtyForm, false);
});

test("content script clears only fields in the reset form", async () => {
  const { listeners, messages } = loadContent();
  const draft = makeElement({ value: "draft" });
  const search = makeElement({ value: "query" });
  const draftForm = makeForm([draft]);
  const searchForm = makeForm([search]);

  fire(listeners, "input", draft);
  fire(listeners, "input", search);
  assert.equal(lastState(messages).dirtyForm, true);

  fire(listeners, "reset", searchForm);
  await new Promise((resolve) => setTimeout(resolve, 0));
  assert.equal(lastState(messages).dirtyForm, true);

  draft.value = "";
  fire(listeners, "input", draft);
  assert.equal(lastState(messages).dirtyForm, false);
});

test("content script keeps dirty state when reset is prevented", async () => {
  const { listeners, messages } = loadContent();
  const input = makeElement({ value: "draft" });
  const form = makeForm([input]);

  fire(listeners, "input", input);
  assert.equal(lastState(messages).dirtyForm, true);

  const event = fire(listeners, "reset", form);
  event.defaultPrevented = true;
  await new Promise((resolve) => setTimeout(resolve, 0));

  assert.equal(lastState(messages).dirtyForm, true);
});

test("content script clears dirty state on a normal reset", async () => {
  const { listeners, messages } = loadContent();
  const input = makeElement({ value: "draft" });
  const form = makeForm([input]);

  fire(listeners, "input", input);
  assert.equal(lastState(messages).dirtyForm, true);

  fire(listeners, "reset", form);
  await new Promise((resolve) => setTimeout(resolve, 0));

  assert.equal(lastState(messages).dirtyForm, false);
});
