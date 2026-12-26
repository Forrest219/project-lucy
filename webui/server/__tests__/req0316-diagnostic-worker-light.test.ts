import { fork } from "node:child_process";
import { mkdir, mkdtemp, rm, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { afterEach, expect, it } from "vitest";
import { buildDiagnosticWorker } from "../../scripts/build-diagnostic-worker.mjs";

const WEBUI_ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../..");
const cleanups: string[] = [];

afterEach(async () => {
  while (cleanups.length > 0) {
    const target = cleanups.pop();
    if (target) await rm(target, { recursive: true, force: true });
  }
});

it("bundles a lightweight worker (no ACL/audit/project graph) and starts it well under 1s without tsx", async () => {
  await mkdir(path.join(WEBUI_ROOT, "dist"), { recursive: true });
  const outDir = await mkdtemp(path.join(WEBUI_ROOT, "dist", "worker-light-test-"));
  cleanups.push(outDir);
  const outfile = path.join(outDir, "diagnostic-collector-worker.mjs");
  const { metafile } = await buildDiagnosticWorker({ outfile });
  const inputs = Object.keys(metafile.inputs);
  expect(inputs.length).toBeLessThan(80);
  for (const forbidden of [
    "server/proxy/acl.ts",
    "server/admin/audit.ts",
    "server/proxy/audit.ts",
    "server/admin/mcp-runtime.ts",
    "server/project.ts"
  ]) {
    expect(inputs).not.toContain(forbidden);
  }

  const projectRoot = await mkdtemp(path.join(os.tmpdir(), "lucy-light-worker-"));
  cleanups.push(projectRoot);
  await mkdir(path.join(projectRoot, ".ktx-ui"), { recursive: true });
  await mkdir(path.join(projectRoot, "semantic-layer"), { recursive: true });
  await writeFile(path.join(projectRoot, "ktx.yaml"), "connections: {}\n", "utf8");

  const started = performance.now();
  const child = fork(outfile, [], {
    execArgv: [],
    env: { ...process.env, KTX_PROJECT_ROOT: projectRoot, LUCY_CONTENT_ROOT: "." },
    stdio: ["ignore", "ignore", "ignore", "ipc"]
  });
  try {
    const result = await new Promise<Record<string, unknown>>((resolve, reject) => {
      const timer = setTimeout(() => reject(new Error("light worker timed out")), 5_000);
      child.on("error", (error) => {
        clearTimeout(timer);
        reject(error);
      });
      child.on("close", (code) => {
        clearTimeout(timer);
        reject(new Error(`light worker exited early code=${code}`));
      });
      child.on("message", (message: unknown) => {
        const record = message as {
          type?: string;
          phase?: string;
          opId?: string;
          step?: string;
          ok?: boolean;
          data?: Record<string, unknown>;
          stage?: string;
        };
        if (record?.type === "diagnostic-ops-step" && record.phase === "enter") {
          child.send({
            type: "diagnostic-ops-step-ack",
            opId: record.opId,
            step: record.step,
            phase: "enter"
          });
          return;
        }
        if (record?.ok !== undefined || record?.stage !== undefined) {
          clearTimeout(timer);
          resolve(record as unknown as Record<string, unknown>);
        }
      });
      child.send({
        opId: "ops_0123456789abcdef0123456789abcdef",
        observations: [],
        ktxRuntime: { ready: true, status: "ready" },
        probe: { status: "reachable", checkedAt: new Date().toISOString() }
      });
    });
    const elapsedMs = performance.now() - started;
    expect(result.ok).toBe(true);
    const data = result.data as Record<string, unknown>;
    expect(data).toBeTruthy();
    expect(data.ktxRuntime).toEqual({ ready: true, status: "ready" });
    expect(data.execution).toBeTruthy();
    // Local baseline is ~50-100ms; the 2C container budget is <1s. Keep a
    // generous ceiling for loaded CI machines while catching tsx regression.
    expect(elapsedMs).toBeLessThan(1_500);
  } finally {
    child.kill("SIGKILL");
  }
}, 30_000);
