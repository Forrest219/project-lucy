import { spawnSync } from "node:child_process";
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { afterAll, describe, expect, it } from "vitest";
import {
  assertLucySplitRuntimeEnabled,
  isLucySplitRuntimeEnabled
} from "./split-runtime-gate.js";

const initSource = readFileSync(new URL("../../../scripts/runtime/docker-init.sh", import.meta.url), "utf8");
const entrySource = readFileSync(new URL("../../../scripts/runtime/docker-entrypoint.sh", import.meta.url), "utf8");
const runnerSource = readFileSync(new URL("../../../scripts/runtime/run-split-test-plane.sh", import.meta.url), "utf8");
// The entrypoint expands LUCY_RUNTIME_MODE near the top of the file; keep that step in the slice.
const entryModeSource = entrySource.slice(
  entrySource.indexOf("\n# REQ-0171 Wave 4a: expand LUCY_RUNTIME_MODE"),
  entrySource.indexOf("lucy_apply_runtime_mode || exit 2") + "lucy_apply_runtime_mode || exit 2".length
);
const splitEntrySource = entryModeSource + entrySource.slice(
  entrySource.indexOf('\nif [[ "${LUCY_SPLIT_READONLY_TEST:-0}" == "1" ]]; then'),
  entrySource.indexOf("\nsupervise_ktx &")
);
// Inline `bash -c` has no BASH_SOURCE, so the scripts' sibling `source` resolves from cwd.
const runtimeScriptsDir = fileURLToPath(new URL("../../../scripts/runtime/", import.meta.url));
// The WAL branch sources ${APP_ROOT}/scripts/runtime/lucy-wal-stage.sh; stub the stage step.
const stubAppRoot = mkdtempSync(path.join(os.tmpdir(), "split-gate-app-"));
mkdirSync(path.join(stubAppRoot, "scripts", "runtime"), { recursive: true });
writeFileSync(path.join(stubAppRoot, "scripts", "runtime", "lucy-wal-stage.sh"),
  "lucy_ensure_wal_authority_staged() { echo \"wal-stage-stub $1\" >&2; }\n");
afterAll(() => rmSync(stubAppRoot, { recursive: true, force: true }));

// Exercise the real shell gates without starting services. Only PID is simulated;
// exec records its target and exits before it can launch an entrypoint or daemon.
function shellDispatch(source: string, env: NodeJS.ProcessEnv, pid = 1) {
  return spawnSync("/bin/bash", ["-c", `
exec() { printf '%s\\n' "$1"; exit 0; }
${source.replaceAll("$$", String(pid))}
`, "split-gate-test", "ktx-daemon"], {
    cwd: runtimeScriptsDir,
    encoding: "utf8",
    env: {
      PATH: process.env.PATH,
      APP_ROOT: stubAppRoot, KTX_UI_DIR: "/test-ipc", KTX_PROJECT_ROOT: "/test-project",
      KTX_INTERNAL_TOKEN: "synthetic-test-token",
      ...env
    }
  });
}

describe("REQ-0171 R2-W1 split runtime gate", () => {
  it("stays off when split flags are absent", () => {
    expect(isLucySplitRuntimeEnabled({})).toBe(false);
    expect(isLucySplitRuntimeEnabled({ LUCY_WEBUI_TEST_PROFILE: "1" })).toBe(false);
    expect(isLucySplitRuntimeEnabled({ LUCY_SPLIT_RUNTIME: "1" })).toBe(false);
  });

  it("accepts the legacy test-profile pair", () => {
    expect(
      isLucySplitRuntimeEnabled({
        LUCY_SPLIT_READONLY_TEST: "1",
        LUCY_WEBUI_TEST_PROFILE: "1"
      })
    ).toBe(true);
  });

  it("accepts explicit LUCY_SPLIT_RUNTIME without the WebUI test profile", () => {
    expect(
      isLucySplitRuntimeEnabled({
        LUCY_SPLIT_READONLY_TEST: "1",
        LUCY_SPLIT_RUNTIME: "1"
      })
    ).toBe(true);
  });

  it("assert throws a stable code when disabled", () => {
    expect(() => assertLucySplitRuntimeEnabled({})).toThrowError(
      /split_runtime_profile_required/
    );
  });

  it.each([
    { label: "absent", env: {}, enabled: false },
    { label: "split flag alone", env: { LUCY_SPLIT_READONLY_TEST: "1" }, enabled: false },
    { label: "runtime alone", env: { LUCY_SPLIT_RUNTIME: "1" }, enabled: false },
    { label: "profile alone", env: { LUCY_WEBUI_TEST_PROFILE: "1" }, enabled: false },
    { label: "opt-ins without split flag", env: { LUCY_SPLIT_RUNTIME: "1", LUCY_WEBUI_TEST_PROFILE: "1" }, enabled: false },
    { label: "legacy", env: { LUCY_SPLIT_READONLY_TEST: "1", LUCY_WEBUI_TEST_PROFILE: "1" }, enabled: true },
    { label: "explicit runtime", env: { LUCY_SPLIT_READONLY_TEST: "1", LUCY_SPLIT_RUNTIME: "1" }, enabled: true },
    { label: "both opt-ins", env: { LUCY_SPLIT_READONLY_TEST: "1", LUCY_SPLIT_RUNTIME: "1", LUCY_WEBUI_TEST_PROFILE: "1" }, enabled: true },
    { label: "non-exact runtime", env: { LUCY_SPLIT_READONLY_TEST: "1", LUCY_SPLIT_RUNTIME: "true" }, enabled: false },
    { label: "non-exact profile", env: { LUCY_SPLIT_READONLY_TEST: "1", LUCY_WEBUI_TEST_PROFILE: "true" }, enabled: false },
    { label: "non-exact split flag", env: { LUCY_SPLIT_READONLY_TEST: "true", LUCY_SPLIT_RUNTIME: "1" }, enabled: false }
  ])("keeps Docker init, supervisor dispatch and child gates aligned: $label", ({ env, enabled }) => {
    expect(isLucySplitRuntimeEnabled(env)).toBe(enabled);
    const init = shellDispatch(initSource, env);
    const entry = shellDispatch(splitEntrySource, env);
    const runner = shellDispatch(runnerSource, env);
    const splitRequested = env.LUCY_SPLIT_READONLY_TEST === "1";
    expect(init.status, init.stderr).toBe(splitRequested && !enabled ? 2 : 0);
    expect(init.stdout.trim()).toBe(enabled ? "/app/scripts/runtime/docker-entrypoint.sh" : splitRequested ? "" : "tini");
    expect(entry.status, entry.stderr).toBe(splitRequested && !enabled ? 2 : 0);
    expect(entry.stdout.trim()).toBe(enabled ? "/usr/local/bin/lucy-supervisor" : "");
    expect(runner.status, runner.stderr).toBe(enabled ? 0 : 2);
    expect(runner.stdout.trim()).toBe(enabled ? "ktx" : "");
  });

  it.each(["LUCY_SPLIT_RUNTIME", "LUCY_WEBUI_TEST_PROFILE"])("still requires PID 1 in both Docker gates with %s", (optIn) => {
    const env = { LUCY_SPLIT_READONLY_TEST: "1", [optIn]: "1" };
    for (const source of [initSource, splitEntrySource]) {
      const result = shellDispatch(source, env, 42);
      expect(result.status, result.stderr).toBe(2);
      expect(result.stdout).toBe("");
    }
    // Supervisor children are ordinary processes, so their gate has no PID 1 requirement.
    expect(shellDispatch(runnerSource, env, 42).status).toBe(0);
  });

  it.each([
    { label: "split", env: { LUCY_RUNTIME_MODE: "split" }, outcome: "split" },
    { label: "split-wal", env: { LUCY_RUNTIME_MODE: "split-wal" }, outcome: "split" },
    { label: "case and spaces", env: { LUCY_RUNTIME_MODE: " Split-WAL " }, outcome: "split" },
    { label: "split-wal with the demo test profile", env: { LUCY_RUNTIME_MODE: "split-wal", LUCY_WEBUI_TEST_PROFILE: "1" }, outcome: "split" },
    { label: "monolith", env: { LUCY_RUNTIME_MODE: "monolith" }, outcome: "monolith" },
    { label: "monolith with the demo test profile", env: { LUCY_RUNTIME_MODE: "monolith", LUCY_WEBUI_TEST_PROFILE: "1" }, outcome: "monolith" },
    { label: "monolith against an explicit split flag", env: { LUCY_RUNTIME_MODE: "monolith", LUCY_SPLIT_READONLY_TEST: "1", LUCY_SPLIT_RUNTIME: "1" }, outcome: "refused" },
    { label: "unknown mode", env: { LUCY_RUNTIME_MODE: "split-legacy" }, outcome: "refused" }
  ])("routes LUCY_RUNTIME_MODE through all three gates: $label", ({ env, outcome }) => {
    const init = shellDispatch(initSource, env);
    const entry = shellDispatch(splitEntrySource, env);
    const runner = shellDispatch(runnerSource, env);
    if (outcome === "refused") {
      for (const result of [init, entry, runner]) {
        expect(result.status, result.stderr).toBe(2);
        expect(result.stdout).toBe("");
        expect(result.stderr).toMatch(/LUCY_RUNTIME_MODE/);
      }
      return;
    }
    const split = outcome === "split";
    const wal = /wal/i.test(env.LUCY_RUNTIME_MODE);
    expect(entry.stderr.includes("wal-stage-stub"), entry.stderr).toBe(wal);
    expect(init.status, init.stderr).toBe(0);
    expect(init.stdout.trim()).toBe(split ? "/app/scripts/runtime/docker-entrypoint.sh" : "tini");
    expect(entry.status, entry.stderr).toBe(0);
    expect(entry.stdout.trim()).toBe(split ? "/usr/local/bin/lucy-supervisor" : "");
    expect(runner.status, runner.stderr).toBe(split ? 0 : 2);
    expect(runner.stdout.trim()).toBe(split ? "ktx" : "");
  });

  it("still requires PID 1 when the split runtime comes from LUCY_RUNTIME_MODE", () => {
    for (const source of [initSource, splitEntrySource]) {
      const result = shellDispatch(source, { LUCY_RUNTIME_MODE: "split-wal" }, 42);
      expect(result.status, result.stderr).toBe(2);
      expect(result.stderr).toMatch(/requires PID 1/);
    }
  });
});
