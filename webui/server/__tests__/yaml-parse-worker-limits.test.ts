import { spawnSync } from "node:child_process";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import { pathToFileURL } from "node:url";
import { afterEach, describe, expect, it } from "vitest";
import { parseYamlOffMainThread, yamlWorkerMaxOldGenerationMb } from "../yaml-parse-async.js";

const ENV = "LUCY_YAML_WORKER_MAX_OLD_GENERATION_MB";

describe("REQ-0173 SC-10 YAML parse worker memory cap", () => {
  afterEach(() => {
    delete process.env[ENV];
  });

  it("defaults to 2048 MiB and accepts only a positive integer override", () => {
    expect(yamlWorkerMaxOldGenerationMb({})).toBe(2048);
    expect(yamlWorkerMaxOldGenerationMb({ [ENV]: "3072" })).toBe(3072);
    for (const invalid of ["0", "-1", "1.5", "abc", ""]) {
      expect(yamlWorkerMaxOldGenerationMb({ [ENV]: invalid })).toBe(2048);
    }
  });

  it("a parse over the cap fails with a memory-limit error and the next parse gets a fresh worker", async () => {
    process.env[ENV] = "16";
    const lines = ["tables:"];
    for (let i = 0; i < 200_000; i += 1) {
      lines.push(`  t_${i}:`, `    table: s.t_${i}`, "    columns:", "      id: {type: number, description: row id}");
    }
    await expect(parseYamlOffMainThread(lines.join("\n"))).rejects.toThrow(/memory limit/i);

    delete process.env[ENV];
    await expect(parseYamlOffMainThread("tables:\n  a:\n    table: s.a\n")).resolves.toEqual({
      tables: { a: { table: "s.a" } }
    });
  }, 60_000);

  it("under the control plane's process-wide --max-old-space-size the worker is bounded by that budget and recovers", () => {
    const script = `
      import v8 from "node:v8";
      import { Worker } from "node:worker_threads";
      import { parseYamlOffMainThread } from ${JSON.stringify(pathToFileURL(path.resolve(__dirname, "../yaml-parse-async.ts")).href)};
      const probe = new Worker("require('node:worker_threads').parentPort.postMessage(require('node:v8').getHeapStatistics().heap_size_limit)", {
        eval: true, resourceLimits: { maxOldGenerationSizeMb: 2048 }
      });
      const workerLimit = await new Promise((resolve) => probe.once("message", resolve));
      await probe.terminate();
      let overflow = "resolved";
      try { await parseYamlOffMainThread("- {a: 1, b: 2}\\n".repeat(400000)); } catch (error) { overflow = String(error.message); }
      const recovered = await parseYamlOffMainThread("tables:\\n  a:\\n    table: s.a\\n");
      console.log(JSON.stringify({ main: v8.getHeapStatistics().heap_size_limit, workerLimit, overflow, recovered }));
      process.exit(0);
    `;
    const dir = mkdtempSync(path.join(os.tmpdir(), "lucy-yaml-worker-flag-"));
    const file = path.join(dir, "probe.mts");
    writeFileSync(file, script);
    const run = spawnSync(process.execPath, ["--max-old-space-size=64", "--import", "tsx", file], {
      cwd: path.resolve(__dirname, "../.."),
      encoding: "utf8",
      env: { ...process.env, VITEST: "" },
      timeout: 120_000
    });
    rmSync(dir, { recursive: true, force: true });
    expect(run.status, run.stderr.slice(-2000)).toBe(0);
    const result = JSON.parse(run.stdout.trim().split("\n").pop() ?? "{}") as {
      main: number; workerLimit: number; overflow: string; recovered: unknown;
    };
    expect(result.workerLimit).toBe(result.main);
    expect(result.overflow).toMatch(/memory limit/i);
    expect(result.recovered).toEqual({ tables: { a: { table: "s.a" } } });
  }, 150_000);
});
