"use strict";

const api = browser;
const form = document.getElementById("settings");
const statusEl = document.getElementById("status");
const levelEl = document.getElementById("level");
const idleEl = document.getElementById("idleMinutes");

const LEVEL_MINUTES = { moderate: 120, balanced: 30, maximum: 10 };

function setStatus(text, isError) {
  statusEl.textContent = text;
  statusEl.classList.toggle("error", Boolean(isError));
}

function syncLevel() {
  const preset = LEVEL_MINUTES[levelEl.value];
  if (preset) {
    idleEl.value = preset;
    idleEl.disabled = true;
  } else {
    idleEl.disabled = false;
  }
}

function fill(settings) {
  document.getElementById("enabled").checked = settings.enabled;
  levelEl.value = settings.level;
  idleEl.value = settings.idleMinutes;
  idleEl.disabled = settings.level !== "custom";
  document.getElementById("checkIntervalSeconds").value =
    settings.checkIntervalSeconds;
  document.getElementById("minLoadedTabs").value = settings.minLoadedTabs;
  document.getElementById("maxLoadedTabs").value = settings.maxLoadedTabs;
  document.getElementById("discardPinned").checked = settings.discardPinned;
  document.getElementById("protectAudible").checked = settings.protectAudible;
  document.getElementById("protectMedia").checked = settings.protectMedia;
  document.getElementById("protectScreenShare").checked =
    settings.protectScreenShare;
  document.getElementById("protectDirtyForms").checked =
    settings.protectDirtyForms;
  document.getElementById("protectNotifications").checked =
    settings.protectNotifications;
  document.getElementById("protectDownloads").checked =
    settings.protectDownloads;
  document.getElementById("protectDevices").checked = settings.protectDevices;
  document.getElementById("protectLoading").checked = settings.protectLoading;
  document.getElementById("protectInternal").checked = settings.protectInternal;
  document.getElementById("whitelist").value = settings.whitelist.join("\n");
}

function read() {
  return {
    enabled: document.getElementById("enabled").checked,
    level: levelEl.value,
    idleMinutes: Number(idleEl.value),
    checkIntervalSeconds: Number(
      document.getElementById("checkIntervalSeconds").value
    ),
    minLoadedTabs: Number(document.getElementById("minLoadedTabs").value),
    maxLoadedTabs: Number(document.getElementById("maxLoadedTabs").value),
    discardPinned: document.getElementById("discardPinned").checked,
    protectAudible: document.getElementById("protectAudible").checked,
    protectMedia: document.getElementById("protectMedia").checked,
    protectScreenShare: document.getElementById("protectScreenShare").checked,
    protectDirtyForms: document.getElementById("protectDirtyForms").checked,
    protectNotifications: document.getElementById("protectNotifications").checked,
    protectDownloads: document.getElementById("protectDownloads").checked,
    protectDevices: document.getElementById("protectDevices").checked,
    protectLoading: document.getElementById("protectLoading").checked,
    protectInternal: document.getElementById("protectInternal").checked,
    whitelist: document
      .getElementById("whitelist")
      .value.split("\n")
      .map((line) => line.trim())
      .filter(Boolean),
  };
}

async function load() {
  try {
    fill(await api.runtime.sendMessage({ type: "getSettings" }));
  } catch (err) {
    setStatus(`Could not load settings: ${err}`, true);
  }
}

levelEl.addEventListener("change", syncLevel);
idleEl.addEventListener("input", () => {
  levelEl.value = "custom";
  idleEl.disabled = false;
});

form.addEventListener("submit", async (event) => {
  event.preventDefault();
  try {
    const saved = await api.runtime.sendMessage({
      type: "saveSettings",
      settings: read(),
    });
    fill(saved);
    setStatus("Saved.");
  } catch (err) {
    setStatus(`Save failed: ${err}`, true);
  }
});

document.getElementById("reset").addEventListener("click", async () => {
  try {
    const saved = await api.runtime.sendMessage({
      type: "saveSettings",
      settings: {},
    });
    fill(saved);
    setStatus("Reset to defaults.");
  } catch (err) {
    setStatus(`Reset failed: ${err}`, true);
  }
});

load();
