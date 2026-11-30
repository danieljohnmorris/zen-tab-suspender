"use strict";

const api = browser;

function setText(id, value) {
  const el = document.getElementById(id);
  if (el) el.textContent = String(value);
}

function render(status) {
  const { settings, summary, lastRun, lastDiscarded, lastError } = status;
  setText("loaded", summary.loaded);
  setText("discarded", summary.discarded);
  setText("total", summary.total);
  setText("level", settings.level);
  setText("idle", settings.idleMinutes);
  setText("interval", settings.checkIntervalSeconds);

  const badge = document.getElementById("enabled-badge");
  badge.textContent = settings.enabled ? "on" : "off";
  badge.classList.toggle("off", !settings.enabled);

  const parts = [];
  if (lastRun) {
    parts.push(
      `Last check ${new Date(lastRun).toLocaleTimeString()} — ${lastDiscarded} suspended`
    );
  } else {
    parts.push("No check yet");
  }
  if (lastError) parts.push(`Error: ${lastError}`);
  setText("status", parts.join(" · "));
}

async function refresh() {
  try {
    render(await api.runtime.sendMessage({ type: "getStatus" }));
  } catch (err) {
    setText("status", `Could not read status: ${err}`);
  }
}

document.getElementById("run").addEventListener("click", async () => {
  const button = document.getElementById("run");
  button.disabled = true;
  button.textContent = "Suspending…";
  try {
    const result = await api.runtime.sendMessage({ type: "runNow" });
    await refresh();
    if (result && result.skipped === "downloads") {
      setText("status", "Paused: active download");
    } else if (result && result.skipped === "downloads-error") {
      setText(
        "status",
        `Paused: could not check downloads${result.error ? ` (${result.error})` : ""}`
      );
    } else if (result && result.skipped === "disabled") {
      setText("status", "Automatic suspension is off");
    } else if (result && result.error) {
      setText(
        "status",
        result.discarded
          ? `Suspended ${result.discarded} tab${result.discarded === 1 ? "" : "s"} · Error: ${result.error}`
          : `Nothing suspended · Error: ${result.error}`
      );
    } else {
      setText(
        "status",
        result && result.discarded
          ? `Suspended ${result.discarded} tab${result.discarded === 1 ? "" : "s"}`
          : "Nothing to suspend right now"
      );
    }
  } catch (err) {
    setText("status", `Suspend failed: ${err}`);
  } finally {
    button.disabled = false;
    button.textContent = "Suspend idle tabs now";
  }
});

document.getElementById("options").addEventListener("click", () => {
  api.runtime.openOptionsPage();
});

refresh();
