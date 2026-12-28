import { spawn } from "node:child_process";
import { createRequire } from "node:module";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const require = createRequire(import.meta.url);
const electronBinary = require("electron");
const electronDir = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const env = { ...process.env };
delete env.ELECTRON_RUN_AS_NODE;
const args = process.argv.slice(2);
const hasUserDataDir = args.some((arg) => arg === "--user-data-dir" || arg.startsWith("--user-data-dir="));
const dataDirArg = args.find((arg) => arg.startsWith("--data-dir="));
const selectedWorkspace = dataDirArg?.slice("--data-dir=".length) || process.env.YOURMOVE_DATA_DIR || ".data/synthetic";
const workspace = resolve(electronDir, selectedWorkspace);
if (dataDirArg) {
  const index = args.indexOf(dataDirArg);
  args[index] = `--data-dir=${workspace}`;
}
env.YOURMOVE_DATA_DIR = workspace;
if (!hasUserDataDir) {
  args.push(`--user-data-dir=${resolve(workspace, "electron-userdata")}`);
}
const child = spawn(electronBinary, [".", ...args], {
  cwd: electronDir,
  env,
  stdio: "inherit",
});
child.on("error", (error) => { console.error(error); process.exitCode = 1; });
child.on("exit", (code, signal) => {
  if (signal) process.kill(process.pid, signal);
  else process.exitCode = code ?? 1;
});
