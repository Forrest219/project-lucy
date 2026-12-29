import { spawnSync } from "node:child_process";
import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import {
  assertLucySplitRuntimeEnabled,
  isLucySplitRuntimeEnabled
} from "./split-runtime-gate.js";

const initSource = readFileSync(new URL("../../../scripts/runtime/docker-init.sh", import.meta.url), "utf8");
const entrySource = readFileSync(new URL("../../../scripts/runtime/docker-entrypoint.sh", import.meta.url), "utf8");
const runnerSource = readFileSync(new URL("../../../scripts/runtime/run-split-test-plane.sh", import.meta.url), "utf8");
const splitEntrySource = entrySource.slice(
  entrySource.indexOf('\nif [[ "${LUCY_SPLIT_READONLY_TEST:-0}" == "1" ]]; then'),
  entrySource.indexOf("\nsupervise_ktx &")
);

// Exercise the real shell gates without starting services. Only PID is simulated;
// exec records its target and exits before it can launch an entrypoint or daemon.
function shellDispatch(source: string, env: NodeJS.ProcessEnv, pid = 1) {
  return spawnSync("/bin/bash", ["-c", `
exec() { printf '%s\\n' "$1"; exit 0; }
${source.replaceAll("$$", String(pid))}
`, "split-gate-test", "ktx-daemon"], {
    encoding: "utf8",
    env: {
      PATH: process.env.PATH,
      APP_ROOT: "/app", KTX_UI_DIR: "/test-ipc", KTX_PROJECT_ROOT: "/test-project",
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
    ["ktx-daemon", "0", undefined, "1"],
    ["ktx-daemon", "1", undefined, "1"],
    ["ktx-daemon", "0", "3", "3"],
    ["lucy-control-plane", "0", undefined, "unset"],
    ["lucy-mcp-proxy", "0", undefined, "unset"]
  ] as const)("sets OpenBLAS only for %s (recovery %s, override %s)", (plane, recovery, override, expected) => {
    const run = spawnSync("/bin/bash", ["-c", `
exec() { printenv OPENBLAS_NUM_THREADS || echo unset; exit 0; }
cd() { :; }
${runnerSource}
`, "split-gate-test", plane], {
      encoding: "utf8",
      env: {
        PATH: process.env.PATH, LUCY_SPLIT_READONLY_TEST: "1", LUCY_SPLIT_RUNTIME: "1",
        KTX_PROJECT_ROOT: "/test", KTX_INTERNAL_TOKEN: "test", LUCY_RECOVERY_ONLINE: recovery,
        OPENBLAS_NUM_THREADS: override
      }
    });
    expect(run.status, run.stderr).toBe(0);
    expect(run.stdout.trim()).toBe(expected);
  });

  // The supervisor only injects --max-old-space-size into a `node` argv[0]; the
  // control plane is launched through this wrapper, so it must apply the budget itself.
  it.each([
    [{ LUCY_V8_OLD_SPACE_MIB: "384" }, "--max-old-space-size=384"],
    [{}, "--max-old-space-size=384"],
    [{ LUCY_V8_OLD_SPACE_MIB: "300" }, "--max-old-space-size=300"]
  ])("pins the V8 old-gen budget for lucy-control-plane (%j)", (extra, flag) => {
    const run = spawnSync("/bin/bash", ["-c", `
exec() { printf '%s\\n' "$*"; exit 0; }
cd() { :; }
${runnerSource}
`, "split-gate-test", "lucy-control-plane"], {
      encoding: "utf8",
      env: { PATH: process.env.PATH, LUCY_SPLIT_READONLY_TEST: "1", LUCY_SPLIT_RUNTIME: "1", ...extra }
    });
    expect(run.status, run.stderr).toBe(0);
    expect(run.stdout.trim()).toBe(`node ${flag} --max-semi-space-size=8 --import tsx server/runtime/start-split-test-plane.ts lucy-control-plane`);
  });
});
