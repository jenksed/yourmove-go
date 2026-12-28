const path = require("node:path");
const { app, BrowserWindow } = require("electron");
const { setTimeout: delay } = require("node:timers/promises");
const { execFileSync } = require("node:child_process");

// Optional native window captures during the existing synthetic qualification.
module.exports = async function captureWindow(name) {
  const directory = process.env.YOURMOVE_SCREENSHOT_DIR;
  if (!directory) return;
  const finder = process.env.YOURMOVE_WINDOW_ID_TOOL;
  const window = BrowserWindow.getAllWindows()[0];
  app.focus({ steal: true });
  window?.focus();
  let failure;
  for (let attempt = 0; attempt < 3; attempt++) {
    await delay(200);
    try {
      const id = execFileSync(finder, [String(process.pid)], { encoding: "utf8" }).trim();
      if (!/^\d+$/.test(id)) throw new Error("The synthetic Electron window is not visible.");
      execFileSync("/usr/sbin/screencapture", ["-x", "-l", id, path.join(directory, name + ".png")], { stdio: "pipe" });
      return;
    } catch (error) {
      failure = error;
    }
  }
  // A requested screenshot directory means captures are required evidence:
  // fail loudly (naming the window) instead of silently skipping later ones.
  // No directory means captures are optional and behaviour above returns early.
  throw new Error(`Native window capture "${name}" failed after retries: ${failure?.message ?? "unknown error"}`);
};
