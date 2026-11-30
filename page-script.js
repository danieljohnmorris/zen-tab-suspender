/* Page-context script: observes APIs a content script cannot patch directly. */
(function () {
  "use strict";

  const state = {
    media: false,
    screenShare: false,
    notifications: false,
    usb: false,
    bluetooth: false,
  };
  const mediaTracks = new Set();
  const screenTracks = new Set();
  const notifications = new Set();
  const usbDevices = new Set();
  const bluetoothDevices = new Set();

  function post() {
    state.media = mediaTracks.size > 0;
    state.screenShare = screenTracks.size > 0;
    state.notifications = notifications.size > 0;
    state.usb = usbDevices.size > 0;
    state.bluetooth = bluetoothDevices.size > 0;
    window.postMessage(
      { type: "zen-tab-suspender:page-state", state: Object.assign({}, state) },
      "*"
    );
  }

  function trackStream(stream, set) {
    if (!stream || typeof stream.getTracks !== "function") return;
    for (const track of stream.getTracks()) {
      set.add(track);
      track.addEventListener("ended", () => {
        set.delete(track);
        post();
      });
    }
    post();
  }

  function patchMediaDevices() {
    const md = navigator.mediaDevices;
    if (!md) return;
    if (typeof md.getUserMedia === "function") {
      const orig = md.getUserMedia.bind(md);
      md.getUserMedia = function (constraints) {
        return orig(constraints).then((stream) => {
          trackStream(stream, mediaTracks);
          return stream;
        });
      };
    }
    if (typeof md.getDisplayMedia === "function") {
      const orig = md.getDisplayMedia.bind(md);
      md.getDisplayMedia = function (constraints) {
        return orig(constraints).then((stream) => {
          trackStream(stream, screenTracks);
          return stream;
        });
      };
    }
  }

  function patchNotifications() {
    if (typeof window.Notification === "function") {
      const Orig = window.Notification;
      try {
        window.Notification = new Proxy(Orig, {
          construct(target, args) {
            const n = Reflect.construct(target, args);
            notifications.add(n);
            if (n && typeof n.addEventListener === "function") {
              n.addEventListener("close", () => {
                notifications.delete(n);
                post();
              });
            }
            post();
            return n;
          },
        });
      } catch {
        /* Notification is not writable */
      }
    }

    const swr = window.ServiceWorkerRegistration;
    if (
      swr &&
      swr.prototype &&
      typeof swr.prototype.showNotification === "function"
    ) {
      try {
        const orig = swr.prototype.showNotification;
        swr.prototype.showNotification = function (...args) {
          return orig.apply(this, args).then((n) => {
            if (n && typeof n.addEventListener === "function") {
              notifications.add(n);
              n.addEventListener("close", () => {
                notifications.delete(n);
                post();
              });
              post();
            }
            return n;
          });
        };
      } catch {
        /* showNotification is not writable */
      }
    }
  }

  function trackUsb(device) {
    if (!device) return;
    if (device.opened) usbDevices.add(device);
    try {
      if (typeof device.open === "function") {
        const origOpen = device.open.bind(device);
        device.open = function () {
          return origOpen().then(() => {
            usbDevices.add(device);
            post();
          });
        };
      }
      if (typeof device.close === "function") {
        const origClose = device.close.bind(device);
        device.close = function () {
          return origClose().then(() => {
            usbDevices.delete(device);
            post();
          });
        };
      }
    } catch {
      /* device is not patchable */
    }
    post();
  }

  function patchUsb() {
    const usb = navigator.usb;
    if (!usb) return;
    try {
      if (typeof usb.requestDevice === "function") {
        const orig = usb.requestDevice.bind(usb);
        usb.requestDevice = function (options) {
          return orig(options).then((device) => {
            trackUsb(device);
            return device;
          });
        };
      }
      if (typeof usb.getDevices === "function") {
        const orig = usb.getDevices.bind(usb);
        usb.getDevices = function () {
          return orig().then((devices) => {
            (devices || []).forEach(trackUsb);
            return devices;
          });
        };
      }
    } catch {
      /* WebUSB is not patchable */
    }
  }

  function trackBluetooth(device) {
    if (!device || !device.gatt) return;
    if (device.gatt.connected) bluetoothDevices.add(device);
    try {
      const gatt = device.gatt;
      if (typeof gatt.connect === "function") {
        const origConnect = gatt.connect.bind(gatt);
        gatt.connect = function () {
          return origConnect().then((server) => {
            bluetoothDevices.add(device);
            post();
            return server;
          });
        };
      }
      if (typeof gatt.disconnect === "function") {
        const origDisconnect = gatt.disconnect.bind(gatt);
        gatt.disconnect = function () {
          origDisconnect();
          bluetoothDevices.delete(device);
          post();
        };
      }
    } catch {
      /* device is not patchable */
    }
    post();
  }

  function patchBluetooth() {
    const bt = navigator.bluetooth;
    if (!bt) return;
    try {
      if (typeof bt.requestDevice === "function") {
        const orig = bt.requestDevice.bind(bt);
        bt.requestDevice = function (options) {
          return orig(options).then((device) => {
            trackBluetooth(device);
            return device;
          });
        };
      }
      if (typeof bt.getDevices === "function") {
        const orig = bt.getDevices.bind(bt);
        bt.getDevices = function () {
          return orig().then((devices) => {
            (devices || []).forEach(trackBluetooth);
            return devices;
          });
        };
      }
    } catch {
      /* Web Bluetooth is not patchable */
    }
  }

  try {
    patchMediaDevices();
  } catch {
    /* mediaDevices is not patchable */
  }
  try {
    patchNotifications();
  } catch {
    /* notifications are not patchable */
  }
  try {
    patchUsb();
  } catch {
    /* WebUSB is not patchable */
  }
  try {
    patchBluetooth();
  } catch {
    /* Web Bluetooth is not patchable */
  }

  setInterval(post, 5000);
  post();
})();
