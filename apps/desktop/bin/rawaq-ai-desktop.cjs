#!/usr/bin/env node
"use strict";
// Starts the desktop app installed by `npm install --global rawaq-ai-desktop`.
// Works the same on Windows, macOS and Linux: npm creates the `rawaq-ai-desktop` command from the package's "bin" field.
const path = require("node:path");
const { spawn } = require("node:child_process");

const electronBinary = require("electron"); // the electron package exports the path of its binary
const env = { ...process.env };
delete env.ELECTRON_RUN_AS_NODE; // would start Electron as plain Node and show no window

const child = spawn(electronBinary, [path.resolve(__dirname, ".."), ...process.argv.slice(2)], {
  detached: true,
  stdio: "ignore",
  env,
});
child.on("error", (error) => {
  process.stderr.write(`Could not start the desktop app: ${error.message}\n`);
  process.exit(1);
});
child.unref(); // return the terminal immediately; the app keeps running
