import { spawnSync } from "node:child_process";
import { mkdir, mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { afterEach, describe, expect, it } from "vitest";
import {
  SUPERVISOR_TICK_BUNDLE,
  buildSupervisorTick
} from "../../scripts/build-diagnostic-worker.mjs";
import {
  advanceSupervisorState,
  emptySupervisorState,
  loadSupervisorState,
  supervisorStatePath,
  type SupervisorTickInput
} from "../runtime/webui-replace-supervisor.js";
import type { LivenessProgressSample } from "../runtime/authorization-write-liveness.js";

const WEBUI_ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../..");
const cleanups: string[] = [];

afterEach(async () => {
  while (cleanups.length > 0) {
    const target = cleanups.pop();
    if (target) await rm(target, { recursive: true, force: true });
  }
});

function makeProgress(): LivenessProgressSample {
  return {
    governanceRead: { demandPending: false, progress: 1 },
    mcp: { demandPending: false, progress: 1 },
    accessWrite: { progress: 1 },
    processGeneration: 1,
    writerGeneration: 1,
    writeAdmitted: false
  } as unknown as LivenessProgressSample;
}

describe("REQ-0316 S4.2 supervisor tick bundle", () => {
  it("precompiles a tiny dependency-light bundle at the entrypoint path", async () => {
    const { metafile, outfile } = await buildSupervisorTick();
    expect(outfile).toBe(SUPERVISOR_TICK_BUNDLE);
    expect(path.basename(outfile)).toBe("webui-replace-supervisor-tick.mjs");
    const inputs = Object.keys(metafile.inputs);
    expect(inputs.length).toBeLessThan(20);
    for (const forbidden of [
      "server/proxy/acl.ts",
      "server/proxy/row-policy-preview.ts",
      "server/admin/audit.ts",
      "server/admin/mcp-runtime.ts",
      "server/project.ts"
    ]) {
      expect(inputs).not.toContain(forbidden);
    }
    const source = await readFile(outfile, "utf8");
    // Plain ESM bundle: no tsx loader, no TypeScript syntax.
    expect(source).not.toMatch(/\bimport\s+.*from\s+["']tsx["']/);
    expect(source.length).toBeLessThan(200_000);
  });

  it("runs under plain node and matches the TypeScript tick behavior exactly", async () => {
    const { outfile } = await buildSupervisorTick();
    const projectRoot = await mkdtemp(path.join(os.tmpdir(), "lucy-tick-bundle-"));
    cleanups.push(projectRoot);
    await mkdir(path.join(projectRoot, ".ktx-ui"), { recursive: true });
    const progress = makeProgress();
    const progressFile = path.join(projectRoot, ".ktx-ui", "progress.json");
    await writeFile(progressFile, JSON.stringify(progress), "utf8");

    const args = [projectRoot, "1", `@${progressFile}`, "0", "0"];
    const started = performance.now();
    const run = spawnSync(process.execPath, [outfile, ...args], { encoding: "utf8" });
    const elapsedMs = performance.now() - started;
    expect(run.status, run.stderr).toBe(0);
    expect(elapsedMs).toBeLessThan(1_500);

    const input: SupervisorTickInput = {
      schedulable: true,
      progress,
      writeAdmitted: false,
      upstreamSupportsLocalFault: false
    };
    const expected = advanceSupervisorState(emptySupervisorState(), input);
    const stdout = JSON.parse(run.stdout) as Record<string, unknown>;
    expect(stdout).toEqual({
      unschedulableConfirmed: expected.unschedulableConfirmed,
      businessStallConfirmed: expected.businessStallConfirmed,
      replaceRecommended: expected.replaceRecommended,
      reasons: []
    });

    const persisted = JSON.parse(await readFile(supervisorStatePath(projectRoot), "utf8"));
    expect(persisted).toEqual(expected.state);
    expect(await loadSupervisorState(projectRoot)).toEqual(expected.state);
  });

  it("keeps the usage error contract", async () => {
    const { outfile } = await buildSupervisorTick();
    const run = spawnSync(process.execPath, [outfile], { encoding: "utf8" });
    expect(run.status).toBe(2);
    expect(run.stderr).toMatch(/usage: webui-replace-supervisor-tick\.ts/);
  });

  it("entrypoint prefers the compiled bundle and only falls back to tsx in source dev", async () => {
    const entrypoint = await readFile(
      path.resolve(WEBUI_ROOT, "..", "scripts", "runtime", "docker-entrypoint.sh"),
      "utf8"
    );
    const match = entrypoint.match(/lucy_webui_supervisor_tick\(\) \{[\s\S]*?\n\}/);
    expect(match).toBeTruthy();
    const body = match![0];
    const bundleIdx = body.indexOf('node "${WEBUI_REPLACE_TICK_BUNDLE}"');
    const tsxIdx = body.indexOf('"${tsx_bin}" "${cli}"');
    expect(bundleIdx).toBeGreaterThanOrEqual(0);
    expect(tsxIdx).toBeGreaterThan(bundleIdx);
  });
});
