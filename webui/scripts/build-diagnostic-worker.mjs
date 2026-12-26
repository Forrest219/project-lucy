#!/usr/bin/env node
/**
 * Precompile the isolated diagnostic collector worker into a single ESM bundle.
 *
 * The child is forked on a 5s deadline on 2C-throttled containers. Running the
 * TypeScript entry through tsx transformed the whole server module graph on
 * every fork (8-13s cold in the lean container) and timed out before the worker
 * could run a single step. The bundle keeps only the lightweight execution
 * reader graph and starts with plain `node` (no tsx loader).
 */
import { copyFile, mkdir, writeFile } from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { build } from "esbuild";

const HERE = path.dirname(fileURLToPath(import.meta.url));
const WEBUI_ROOT = path.resolve(HERE, "..");

export const DIAGNOSTIC_WORKER_ENTRY = path.join(
  WEBUI_ROOT,
  "server",
  "runtime",
  "diagnostic-collector-worker.ts"
);
export const DIAGNOSTIC_WORKER_BUNDLE = path.join(
  WEBUI_ROOT,
  "dist",
  "runtime-js",
  "diagnostic-collector-worker.mjs"
);
export const SUPERVISOR_TICK_ENTRY = path.resolve(
  WEBUI_ROOT,
  "..",
  "scripts",
  "runtime",
  "webui-replace-supervisor-tick.ts"
);
export const SUPERVISOR_TICK_BUNDLE = path.join(
  WEBUI_ROOT,
  "dist",
  "runtime-js",
  "webui-replace-supervisor-tick.mjs"
);

/**
 * REQ-0316 S4.2 — precompile the 2s watchdog tick into a single ESM bundle.
 *
 * The entrypoint supervisor shell used to cold-start `tsx` every 2s to run
 * `webui-replace-supervisor-tick.ts`. On a 2C container that short-lived
 * process storm consumed most of the cgroup CPU quota and starved the event
 * loop. The bundle has no tsx loader, no TypeScript transform, and only the
 * tiny supervisor-state graph, so it starts with plain `node`.
 */
export async function buildSupervisorTick(options = {}) {
  const outfile = options.outfile ?? SUPERVISOR_TICK_BUNDLE;
  const entryPoints = [options.entryPoint ?? SUPERVISOR_TICK_ENTRY];
  const result = await build({
    absWorkingDir: WEBUI_ROOT,
    entryPoints,
    outfile,
    bundle: true,
    platform: "node",
    format: "esm",
    target: "node22",
    packages: "external",
    sourcemap: false,
    logLevel: "silent",
    metafile: true
  });
  const outDir = path.dirname(outfile);
  await mkdir(outDir, { recursive: true });
  return { outfile, metafile: result.metafile };
}

/**
 * Bundle the worker entry. Local dynamic imports are left external: they are
 * `import()` only on cold/display write paths the read-only collector never
 * calls, and bundling them would drag the ACL/audit/project graph back in.
 */
export async function buildDiagnosticWorker(options = {}) {
  const outfile = options.outfile ?? DIAGNOSTIC_WORKER_BUNDLE;
  const entryPoints = [options.entryPoint ?? DIAGNOSTIC_WORKER_ENTRY];
  const result = await build({
    absWorkingDir: WEBUI_ROOT,
    entryPoints,
    outfile,
    bundle: true,
    platform: "node",
    format: "esm",
    target: "node22",
    packages: "external",
    sourcemap: false,
    logLevel: "silent",
    metafile: true,
    plugins: [
      {
        name: "external-local-dynamic-imports",
        setup(pluginBuild) {
          pluginBuild.onResolve({ filter: /.*/ }, (args) => {
            if (args.kind !== "dynamic-import") return undefined;
            if (args.path.startsWith(".") || args.path.startsWith("/")) {
              return { path: args.path, external: true };
            }
            return undefined;
          });
        }
      }
    ]
  });
  // `yaml-parse-async` addresses its companion worker relative to
  // import.meta.url; the bundle lives beside it in dist/runtime-js.
  const yamlWorkerSource = path.join(WEBUI_ROOT, "server", "yaml-parse-worker.mjs");
  const outDir = path.dirname(outfile);
  await mkdir(outDir, { recursive: true });
  await copyFile(yamlWorkerSource, path.join(outDir, "yaml-parse-worker.mjs"));
  const metaPath = path.join(outDir, "diagnostic-collector-worker.meta.json");
  await writeFile(metaPath, JSON.stringify({ inputs: Object.keys(result.metafile.inputs).sort() }, null, 2));
  return { outfile, metaPath, metafile: result.metafile };
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  Promise.resolve()
    .then(async () => {
      const { outfile, metafile } = await buildDiagnosticWorker();
      const inputs = Object.keys(metafile.inputs);
      console.log(`[diagnostic-worker] bundled ${inputs.length} modules -> ${path.relative(WEBUI_ROOT, outfile)}`);
      const tick = await buildSupervisorTick();
      const tickInputs = Object.keys(tick.metafile.inputs);
      console.log(
        `[supervisor-tick] bundled ${tickInputs.length} modules -> ${path.relative(WEBUI_ROOT, tick.outfile)}`
      );
    })
    .catch((error) => {
      console.error("[runtime-js] build failed", error);
      process.exit(1);
    });
}
