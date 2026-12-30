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

  it.each(["nonzero", "malformed", "parser"])("requires three fresh failed probes after a %s tick", async (fault) => {
    const { outfile } = await buildSupervisorTick();
    const projectRoot = await mkdtemp(path.join(os.tmpdir(), "lucy-tick-gap-"));
    cleanups.push(projectRoot);
    await mkdir(path.join(projectRoot, ".ktx-ui"));
    const scripts = path.resolve(WEBUI_ROOT, "../scripts/runtime");
    const entry = await readFile(path.join(scripts, "docker-entrypoint.sh"), "utf8");
    const loop = entry.slice(entry.indexOf("lucy_webui_supervisor_tick() {"), entry.indexOf("# Validate custom stop timeout"));
    // Run the real supervisor and bundle. The successful fourth probe is lost
    // before persistence, so ticks 2, 3 and 5 must not count as one chain.
    const run = spawnSync("bash", ["-c", `
      set -Eeuo pipefail
      source "$1"
      ${loop}
      PROJECT_ROOT="$2" KTX_UI_DIR="$2/.ktx-ui" WEBUI_REPLACE_TICK_BUNDLE="$3"
      WEBUI_ROOT="$4" WEBUI_REPLACE_TICK_CLI=unused
      SUPERVISOR_PID=100 LUCY_KTX_INSTANCE_PID=200 LUCY_KTX_INSTANCE_STARTED_AT=1
      tick=1
      lucy_capture_ktx_instance_identity() { :; }
      lucy_upstream_supports_local_fault() { return 0; }
      lucy_monotonic_ms() { echo $((tick * 2000)); }
      lucy_start_webui() { LUCY_PID=101; LUCY_WEBUI_STARTED_MS=0; }
      kill() { [[ "$1" == -0 ]]; }
      lucy_fetch_liveness_progress() {
        [[ "$tick" == 1 || "$tick" == 4 ]] || return 1
        echo '${JSON.stringify({ ...makeProgress(), startupReady: true })}' > "$1"
      }
      node() {
        if [[ "$tick" == 4 && "${fault}" == "parser" && "$1" == -e && "$3" == *.json ]]; then
          return 1
        fi
        if [[ "$tick" == 4 && "${fault}" != "parser" && "$1" == "$WEBUI_REPLACE_TICK_BUNDLE" ]]; then
          if [[ "${fault}" == "malformed" ]]; then echo '{'; return 0; fi
          echo '{"replaceRecommended":true}'
          return 1
        fi
        command node "$@"
      }
      lucy_webui_replace_allowed() { echo "budget $tick $2"; }
      lucy_stop_webui_for_replace() { echo "stop $tick"; }
      sleep() { if [[ "$tick" == 7 ]]; then exit 0; fi; tick=$((tick + 1)); }
      lucy_supervise_webui_and_ktx
    `, "bash", path.join(scripts, "webui-replace-watchdog.sh"), projectRoot, outfile, WEBUI_ROOT],
    { encoding: "utf8", timeout: 8_000 });
    expect(run.status, run.stderr).toBe(0);
    expect(run.stdout.trim()).toBe("budget 7 confirmed_stall\nstop 7");
    expect(run.stderr).toContain("tick_gap");
    expect((await loadSupervisorState(projectRoot)).probeFinished).toEqual([false, false, false]);
  }, 10_000);

  it("forgets pending business intervals on reset without masking explicit replacement requests", async () => {
    const { outfile } = await buildSupervisorTick();
    const root = await mkdtemp(path.join(os.tmpdir(), "lucy-business-gap-"));
    cleanups.push(root);
    const pending = {
      ...makeProgress(),
      writeAdmitted: true,
      governanceRead: { demandPending: true, progress: 1 },
      mcp: { demandPending: true, progress: 1 }
    };
    function observe(reset: boolean, flags = {}) {
      const sample = JSON.stringify({ ...pending, ...flags });
      const args = [outfile, root, "1", sample, "1", "1", reset ? "1" : "0"];
      const result = spawnSync(process.execPath, args, { encoding: "utf8" });
      expect(result.status, result.stderr).toBe(0);
      return JSON.parse(result.stdout);
    }
    for (let i = 0; i < 3; i++) expect(observe(false).replaceRecommended).toBe(false);
    expect((await loadSupervisorState(root)).stallIntervals).toEqual([true, true]);
    expect(observe(true).replaceRecommended).toBe(false);
    expect((await loadSupervisorState(root)).stallIntervals).toEqual([]);
    for (let i = 0; i < 2; i++) expect(observe(false).replaceRecommended).toBe(false);
    expect(observe(false).businessStallConfirmed).toBe(true);
    expect(observe(true, { writeOverdue: true }).replaceRecommended).toBe(true);
    expect(observe(true, { replacementRequested: true }).replaceRecommended).toBe(true);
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
