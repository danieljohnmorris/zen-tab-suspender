"use strict";

const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const vm = require("node:vm");

function makeUsbDevice() {
  const device = {
    opened: false,
    open: async () => {
      device.opened = true;
    },
    close: async () => {
      device.opened = false;
    },
  };
  return device;
}

function makeBluetoothDevice() {
  const listeners = {};
  const device = {
    gatt: {
      connected: false,
      connect: async () => {
        device.gatt.connected = true;
        return {};
      },
      disconnect: () => {
        device.gatt.connected = false;
      },
    },
    addEventListener: (type, fn) => {
      (listeners[type] ||= []).push(fn);
    },
    listeners,
  };
  return device;
}

function makeNotification() {
  const listeners = {};
  return {
    listeners,
    addEventListener: (type, fn) => {
      (listeners[type] ||= []).push(fn);
    },
  };
}

function loadPageScript(options = {}) {
  const messages = [];
  const intervals = [];
  const window = {
    postMessage: (msg) => messages.push(msg),
    Notification: options.Notification,
    ServiceWorkerRegistration: options.ServiceWorkerRegistration,
  };
  class FakeTrack {
    constructor() {
      this.readyState = "live";
      this.listeners = {};
    }
    addEventListener(type, fn) {
      (this.listeners[type] ||= []).push(fn);
    }
    stop() {
      this.readyState = "ended";
    }
  }
  class FakeStream {
    constructor(track) {
      this.tracks = [track];
    }
    getTracks() {
      return this.tracks.slice();
    }
    addTrack(track) {
      this.tracks.push(track);
    }
    removeTrack(track) {
      this.tracks = this.tracks.filter((item) => item !== track);
    }
  }
  const mediaDevices = {
    getUserMedia: async () => new FakeStream(new FakeTrack()),
    getDisplayMedia: async () => new FakeStream(new FakeTrack()),
  };
  const usbListeners = {};
  const usb = {
    requestDevice: async () => makeUsbDevice(),
    getDevices: async () => options.usbDevices || [],
    addEventListener: (type, fn) => {
      (usbListeners[type] ||= []).push(fn);
    },
  };
  const bluetooth = {
    requestDevice: async () => makeBluetoothDevice(),
    getDevices: async () => options.bluetoothDevices || [],
  };
  const navigator = Object.assign(
    { mediaDevices, usb, bluetooth },
    options.navigator
  );
  const document = {
    currentScript: { dataset: { nonce: "test" } },
  };
  const context = {
    window,
    document,
    navigator,
    MediaStreamTrack: FakeTrack,
    MediaStream: FakeStream,
    setInterval: (fn) => {
      intervals.push(fn);
      return 0;
    },
    console,
  };
  vm.createContext(context);
  const code = fs.readFileSync(path.join(__dirname, "../page-script.js"), "utf8");
  vm.runInContext(code, context);
  return {
    messages,
    window,
    navigator,
    FakeTrack,
    FakeStream,
    usbListeners,
    intervals,
  };
}

function lastState(messages) {
  return messages[messages.length - 1].state;
}

test("page script reports every patch as applied when the APIs exist", () => {
  const { messages } = loadPageScript();
  assert.deepEqual({ ...lastState(messages).patches }, {
    media: true,
    screenShare: true,
    notifications: true,
    usb: true,
    bluetooth: true,
    trackStop: true,
    streamTracks: true,
  });
});

test("page script treats absent device APIs as not needed", () => {
  const { messages } = loadPageScript({
    navigator: { usb: undefined, bluetooth: undefined },
  });
  assert.deepEqual({ ...lastState(messages).patches }, {
    media: true,
    screenShare: true,
    notifications: true,
    usb: true,
    bluetooth: true,
    trackStop: true,
    streamTracks: true,
  });
});

test("page script reports a failed device patch", () => {
  const { messages } = loadPageScript({
    navigator: {
      usb: {
        requestDevice: async () => makeUsbDevice(),
        getDevices: async () => [],
        addEventListener: () => {
          throw new Error("not patchable");
        },
      },
    },
  });
  assert.equal(lastState(messages).patches.usb, false);
  assert.equal(lastState(messages).patches.bluetooth, true);
});

test("page script tracks tracks added to a stream later", async () => {
  const { messages, navigator, FakeTrack } = loadPageScript();
  const stream = await navigator.mediaDevices.getUserMedia({ audio: true });
  stream.getTracks()[0].stop();
  assert.equal(lastState(messages).media, false);

  const added = new FakeTrack();
  stream.addTrack(added);
  assert.equal(lastState(messages).media, true);

  stream.removeTrack(added);
  assert.equal(lastState(messages).media, false);
});

test("page script clears media state when a track stops", async () => {
  const { messages, navigator } = loadPageScript();
  const stream = await navigator.mediaDevices.getUserMedia({ audio: true });
  assert.equal(lastState(messages).media, true);

  stream.getTracks()[0].stop();
  assert.equal(lastState(messages).media, false);
});

test("page script clears screen-share state when a track stops", async () => {
  const { messages, navigator } = loadPageScript();
  const stream = await navigator.mediaDevices.getDisplayMedia({ video: true });
  assert.equal(lastState(messages).screenShare, true);

  stream.getTracks()[0].stop();
  assert.equal(lastState(messages).screenShare, false);
});

test("page script prunes ended tracks on the next post", async () => {
  const { messages, navigator, intervals } = loadPageScript();
  const stream = await navigator.mediaDevices.getUserMedia({ audio: true });
  assert.equal(lastState(messages).media, true);

  stream.getTracks()[0].readyState = "ended";
  intervals[0]();
  assert.equal(lastState(messages).media, false);
});

test("page script clears media state on the ended event", async () => {
  const { messages, navigator } = loadPageScript();
  const stream = await navigator.mediaDevices.getUserMedia({ audio: true });
  assert.equal(lastState(messages).media, true);

  stream.getTracks()[0].listeners.ended[0]();
  assert.equal(lastState(messages).media, false);
});

test("page script clears USB state on disconnect", async () => {
  const { messages, navigator, usbListeners } = loadPageScript();
  const device = await navigator.usb.requestDevice({ filters: [] });
  await device.open();
  assert.equal(lastState(messages).usb, true);

  usbListeners.disconnect[0]({ device });
  assert.equal(lastState(messages).usb, false);
});

test("page script clears USB state when a device closes", async () => {
  const { messages, navigator } = loadPageScript();
  const device = await navigator.usb.requestDevice({ filters: [] });
  await device.open();
  assert.equal(lastState(messages).usb, true);

  await device.close();
  assert.equal(lastState(messages).usb, false);
});

test("page script wraps a USB device only once", async () => {
  const device = makeUsbDevice();
  const { navigator } = loadPageScript({ usbDevices: [device] });
  await navigator.usb.getDevices();
  const open = device.open;

  await navigator.usb.getDevices();
  assert.equal(device.open, open);
});

test("page script clears Bluetooth state on gattserverdisconnected", async () => {
  const { messages, navigator } = loadPageScript();
  const device = await navigator.bluetooth.requestDevice({ filters: [] });
  await device.gatt.connect();
  assert.equal(lastState(messages).bluetooth, true);

  device.listeners.gattserverdisconnected[0]();
  assert.equal(lastState(messages).bluetooth, false);
});

test("page script clears Bluetooth state when gatt disconnects", async () => {
  const { messages, navigator } = loadPageScript();
  const device = await navigator.bluetooth.requestDevice({ filters: [] });
  await device.gatt.connect();
  assert.equal(lastState(messages).bluetooth, true);

  device.gatt.disconnect();
  assert.equal(lastState(messages).bluetooth, false);
});

test("page script wraps a Bluetooth device only once", async () => {
  const device = makeBluetoothDevice();
  const { navigator } = loadPageScript({ bluetoothDevices: [device] });
  await navigator.bluetooth.getDevices();
  const connect = device.gatt.connect;

  await navigator.bluetooth.getDevices();
  assert.equal(device.gatt.connect, connect);
});

test("page script tracks service worker notifications", async () => {
  const notification = makeNotification();
  class FakeServiceWorkerRegistration {
    constructor() {
      this.notifications = [notification];
    }
    async showNotification() {}
    async getNotifications() {
      return this.notifications;
    }
  }
  const { messages, window } = loadPageScript({
    ServiceWorkerRegistration: FakeServiceWorkerRegistration,
  });
  const registration = new window.ServiceWorkerRegistration();

  const result = await registration.showNotification("hi");
  assert.equal(result, undefined);
  assert.equal(lastState(messages).notifications, true);

  notification.listeners.close[0]();
  assert.equal(lastState(messages).notifications, false);
});

test("page script tracks constructed notifications", () => {
  class FakeNotification {
    constructor(title) {
      this.title = title;
      this.listeners = {};
    }
    addEventListener(type, fn) {
      (this.listeners[type] ||= []).push(fn);
    }
  }
  const { messages, window } = loadPageScript({ Notification: FakeNotification });
  const notification = new window.Notification("hi");
  assert.equal(lastState(messages).notifications, true);

  notification.listeners.close[0]();
  assert.equal(lastState(messages).notifications, false);
});
