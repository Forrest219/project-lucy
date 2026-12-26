#!/usr/bin/env tsx
/** Alias entry point for REQ-0262 built-in ID migration CLI. */
export { runCli } from "./migrate-builtin-ids-cli.js";
import { runCli } from "./migrate-builtin-ids-cli.js";
import path from "node:path";
import { pathToFileURL } from "node:url";

const invokedDirectly = (() => {
  const entry = process.argv[1];
  if (!entry) return false;
  try {
    return import.meta.url === pathToFileURL(path.resolve(entry)).href;
  } catch {
    return false;
  }
})();

if (invokedDirectly) {
  runCli(process.argv.slice(2)).then((code) => { process.exitCode = code; });
}
