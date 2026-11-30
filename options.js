"use strict";

const api = browser;
const form = document.getElementById("settings");
const statusEl = document.getElementById("status");

function setStatus(text, isError) {
  statusEl.textContent = text;
  statusEl.classList.toggle("error", Boolean(isError));
}

function fill(settings) {
  document.getElementById("enabled").checked = settings.enabled;
  document.getElementById("idleMinutes").value = settings.idleMinutes;
  document.getElementById("checkIntervalSeconds").value =
    settings.checkIntervalSeconds;
  document.getElementById("minLoadedTabs").value = settings.minLoadedTabs;
  document.getElementById("maxLoadedTabs").value = settings.maxLoadedTabs;
  document.getElementById("discardPinned").checked = settings.discardPinned;
  document.getElementById("protectAudible").checked = settings.protectAudible;
  document.getElementById("protectLoading").checked = settings.protectLoading;
  document.getElementById("protectInternal").checked = settings.protectInternal;
  document.getElementById("whitelist").value = settings.whitelist.join("\n");
}

function read() {
  return {
    enabled: document.getElementById("enabled").checked,
    idleMinutes: Number(document.getElementById("idleMinutes").value),
    checkIntervalSeconds: Number(
      document.getElementById("checkIntervalSeconds").value
    ),
    minLoadedTabs: Number(document.getElementById("minLoadedTabs").value),
    maxLoadedTabs: Number(document.getElementById("maxLoadedTabs").value),
    discardPinned: document.getElementById("discardPinned").checked,
    protectAudible: document.getElementById("protectAudible").checked,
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
