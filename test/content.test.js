"use strict";

const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const vm = require("node:vm");

function makeElement(overrides) {
  return Object.assign(
    {
      tagName: "INPUT",
      type: "text",
      value: "",
      checked: false,
      defaultChecked: false,
      isContentEditable: false,
      isConnected: true,
      options: [],
      textContent: "",
      matches(selector) {
        return selector
          .split(",")
          .map((part) => part.trim().toLowerCase())
          .includes(this.tagName.toLowerCase());
      },
    },
    overrides
  );
}

function loadContent() {
  const listeners = {};
  const messages = [];
  const document = {
    documentElement: { appendChild: () => {} },
    head: null,
    querySelectorAll: () => [],
    addEventListener: (type, fn) => {
      (listeners[type] ||= []).push(fn);
    },
    createElement: () => ({
      src: "",
      async: false,
      onload: null,
      remove: () => {},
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
    JSON,
    Object,
    String,
    Array,
    Set,
    console,
  };
  vm.createContext(context);
  const code = fs.readFileSync(path.join(__dirname, "../content.js"), "utf8");
  vm.runInContext(code, context);
  return { listeners, messages };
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
    value: "a",
    options: [
      { value: "", defaultSelected: true },
      { value: "a", defaultSelected: false },
    ],
  });

  fire(listeners, "change", select);
  assert.equal(lastState(messages).dirtyForm, true);

  select.value = "";
  fire(listeners, "change", select);
  assert.equal(lastState(messages).dirtyForm, false);
});

test("content script keeps dirty state when submit is prevented", async () => {
  const { listeners, messages } = loadContent();
  const input = makeElement({ value: "hello" });

  fire(listeners, "input", input);
  assert.equal(lastState(messages).dirtyForm, true);

  const event = fire(listeners, "submit", input);
  event.defaultPrevented = true;
  await new Promise((resolve) => setTimeout(resolve, 0));

  assert.equal(lastState(messages).dirtyForm, true);
});

test("content script clears dirty state on a normal submit", async () => {
  const { listeners, messages } = loadContent();
  const input = makeElement({ value: "hello" });

  fire(listeners, "input", input);
  assert.equal(lastState(messages).dirtyForm, true);

  fire(listeners, "submit", input);
  await new Promise((resolve) => setTimeout(resolve, 0));

  assert.equal(lastState(messages).dirtyForm, false);
});
