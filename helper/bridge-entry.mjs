// Standalone Windows Single Executable Application (SEA) entrypoint for Frills PC Helper.
// Bundled by `npm run helper:build-exe` (scripts/build-helper-exe.mjs) into Frills-Helper.exe.

import { startBridge } from "./server.mjs";

const quiet = process.argv.includes("--background-worker");
if (quiet) {
  process.stdout?.on?.("error", () => {});
  process.stderr?.on?.("error", () => {});
}

process.on("uncaughtException", (err) => {
  if (!quiet) console.error("\nFrills PC Helper encountered an unexpected error:", err?.message || err);
});

process.on("unhandledRejection", (reason) => {
  if (!quiet) console.error("\nFrills PC Helper unhandled error:", reason?.message || reason);
});

startBridge({ sea: true });
