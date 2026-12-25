import { spawnSync } from "node:child_process";
import { mkdirSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const root = resolve(dirname(fileURLToPath(import.meta.url)), "../..");
const electronDir = resolve(root, "electron");

function run(command, args, options = {}) {
  const result = spawnSync(command, args, {
    cwd: options.cwd ?? root,
    env: process.env,
    stdio: "inherit",
  });
  if (result.error) throw result.error;
  if (result.status !== 0) process.exit(result.status ?? 1);
}

run("pnpm", ["--dir", "frontend", "build"]);
const outputDir = resolve(electronDir, "dist-bin");
mkdirSync(outputDir, { recursive: true });
const backend = resolve(outputDir, "yourmove-backend");
run("go", ["build", "-trimpath", "-o", backend, "."]);
console.log(`Built Electron backend: ${backend}`);
