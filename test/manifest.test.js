"use strict";

const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");

test("manifest requests webNavigation for frame reconciliation", () => {
  const manifest = JSON.parse(
    fs.readFileSync(path.join(__dirname, "../manifest.json"), "utf8")
  );
  assert.ok(manifest.permissions.includes("webNavigation"));
});

test("manifest injects into about:blank frames", () => {
  const manifest = JSON.parse(
    fs.readFileSync(path.join(__dirname, "../manifest.json"), "utf8")
  );
  const script = manifest.content_scripts.find((entry) =>
    entry.js.includes("content.js")
  );
  assert.equal(script.match_about_blank, true);
});
