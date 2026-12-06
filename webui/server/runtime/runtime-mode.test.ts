import { execFileSync, spawnSync } from "node:child_process";
import { readFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";
import { parse } from "yaml";
import { applyLucyRuntimeMode, RuntimeModeError, SPLIT_RUNTIME_FLAGS } from "./runtime-mode.js";
import { isLucySplitRuntimeEnabled } from "./split-runtime-gate.js";
import { SPLIT_WAL_ROLE_DESCRIPTION_WRITE_ENV } from "./split-wal-role-write.js";
import { SPLIT_WAL_WRITE_TEST_ENV } from "./split-wal-write-runtime.js";

const repoRoot = fileURLToPath(new URL("../../../", import.meta.url));
const libPath = path.join(repoRoot, "scripts/runtime/lucy-runtime-mode.sh");
const read = (relative: string) => readFileSync(path.join(repoRoot, relative), "utf8");

/** Flags read by source that no runtime mode sets, each with the reason it stays explicit. */
const EXPLICIT_ONLY_FLAGS: Record<string, string> = {
  // Narrow description-only Role PATCH slice; mutually exclusive with the full
  // write profile that split-wal enables, and in no demo overlay.
  [SPLIT_WAL_ROLE_DESCRIPTION_WRITE_ENV]: "experimental opt-in, not part of any runtime mode"
};

type Env = Record<string, string>;

function splitProjection(env: NodeJS.ProcessEnv): Env {
  return Object.fromEntries(Object.entries(env)
    .filter((entry): entry is [string, string] => entry[0].startsWith("LUCY_SPLIT_") && entry[1] !== undefined)
    .sort(([a], [b]) => a.localeCompare(b)));
}

function bashApply(env: Env): { status: number | null; flags: Env; stderr: string } {
  const result = spawnSync("/bin/bash", ["-c", 'set -euo pipefail; source "$1"; lucy_apply_runtime_mode; env', "_", libPath], {
    encoding: "utf8", env: { PATH: process.env.PATH ?? "", ...env }
  });
  const flags: Env = {};
  for (const line of result.stdout.split("\n")) {
    const match = /^(LUCY_SPLIT_[A-Z_]+)=(.*)$/.exec(line);
    if (match) flags[match[1]] = match[2];
  }
  return { status: result.status, flags: splitProjection(flags), stderr: result.stderr };
}

function tsApply(env: Env): { ok: true; flags: Env } | { ok: false; error: unknown } {
  const copy: NodeJS.ProcessEnv = { ...env };
  try {
    applyLucyRuntimeMode(copy);
    return { ok: true, flags: splitProjection(copy) };
  } catch (error) {
    return { ok: false, error };
  }
}

/** Service environment of `lucy` after merging compose files in order, with `${VAR:-default}` resolved from defaults. */
function composeEnv(...files: string[]): Env {
  const merged: Env = {};
  for (const file of files) {
    const environment = parse(read(file))?.services?.lucy?.environment ?? {};
    for (const [key, value] of Object.entries(environment as Record<string, unknown>)) {
      merged[key] = String(value).replace(/\$\{[A-Z_]+:-([^}]*)\}/g, "$1");
    }
  }
  return merged;
}

/** Everything a split-runtime consumer decides from the environment. */
function runtimeDecisions(env: Env) {
  const effective: NodeJS.ProcessEnv = { ...env };
  applyLucyRuntimeMode(effective);
  return {
    flags: splitProjection(effective),
    splitGate: isLucySplitRuntimeEnabled(effective),
    supervisorProbes: effective.LUCY_SPLIT_READONLY_TEST === "1",
    walAuthority: effective.LUCY_SPLIT_WAL_READONLY_TEST === "1",
    walWriteProfile: effective[SPLIT_WAL_WRITE_TEST_ENV] === "1",
    roleDescriptionWrite: effective[SPLIT_WAL_ROLE_DESCRIPTION_WRITE_ENV] === "1"
  };
}

describe("REQ-0171 Wave 4a LUCY_RUNTIME_MODE", () => {
  const cases: Array<{ label: string; env: Env }> = [
    { label: "unset", env: {} },
    { label: "unset keeps explicit flags", env: { LUCY_SPLIT_READONLY_TEST: "1", LUCY_SPLIT_WAL_READONLY_TEST: "1" } },
    { label: "monolith", env: { LUCY_RUNTIME_MODE: "monolith" } },
    { label: "split", env: { LUCY_RUNTIME_MODE: "split" } },
    { label: "split-wal", env: { LUCY_RUNTIME_MODE: "split-wal" } },
    { label: "normalized", env: { LUCY_RUNTIME_MODE: " SPLIT-wal\t" } },
    { label: "split keeps an explicit WAL flag", env: { LUCY_RUNTIME_MODE: "split", LUCY_SPLIT_WAL_READONLY_TEST: "1" } },
    { label: "split-wal keeps the role-description opt-in", env: { LUCY_RUNTIME_MODE: "split-wal", [SPLIT_WAL_ROLE_DESCRIPTION_WRITE_ENV]: "1" } },
    { label: "monolith refuses a split flag", env: { LUCY_RUNTIME_MODE: "monolith", LUCY_SPLIT_WAL_WRITE_TEST: "1" } },
    { label: "unknown mode", env: { LUCY_RUNTIME_MODE: "wal" } }
  ];

  it.each(cases)("bash library and TypeScript mirror agree: $label", ({ env }) => {
    const bash = bashApply(env);
    const ts = tsApply(env);
    if (ts.ok) {
      expect(bash.status, bash.stderr).toBe(0);
      expect(bash.flags).toEqual(ts.flags);
    } else {
      expect(ts.error).toBeInstanceOf(RuntimeModeError);
      expect(bash.status).toBe(2);
      expect(bash.stderr).toMatch(/LUCY_RUNTIME_MODE/);
    }
  });

  it("expands split to exactly the split overlay flags and split-wal to split + split-wal overlays", () => {
    const flagsOf = (env: Env) => splitProjection(env);
    expect(tsApply({ LUCY_RUNTIME_MODE: "split" })).toEqual({
      ok: true, flags: flagsOf(composeEnv("deploy/compose/docker-compose.demo.split.yml"))
    });
    expect(tsApply({ LUCY_RUNTIME_MODE: "split-wal" })).toEqual({
      ok: true,
      flags: flagsOf(composeEnv("deploy/compose/docker-compose.demo.split.yml", "deploy/compose/docker-compose.demo.split-wal.yml"))
    });
  });

  it("defaults the demo to split-wal with the same runtime decisions as the split + split-wal overlays", () => {
    const demo = composeEnv("deploy/compose/docker-compose.demo.yml");
    expect(demo.LUCY_RUNTIME_MODE).toBe("split-wal");
    const overlays = composeEnv(
      "deploy/compose/docker-compose.demo.yml",
      "deploy/compose/docker-compose.demo.split.yml",
      "deploy/compose/docker-compose.demo.split-wal.yml"
    );
    const decisions = runtimeDecisions(demo);
    expect(decisions).toEqual(runtimeDecisions(overlays));
    expect(decisions).toMatchObject({ splitGate: true, supervisorProbes: true, walAuthority: true, walWriteProfile: true, roleDescriptionWrite: false });
  });

  it("keeps the split overlay on the legacy authority, in either file order", () => {
    for (const files of [
      ["deploy/compose/docker-compose.demo.yml", "deploy/compose/docker-compose.demo.split.yml"],
      ["deploy/compose/docker-compose.demo.split.yml", "deploy/compose/docker-compose.demo.yml"]
    ]) {
      const env = composeEnv(...files);
      // The documented demo-last order needs the caller's LUCY_RUNTIME_MODE=split.
      if (files[0].endsWith("split.yml")) env.LUCY_RUNTIME_MODE = "split";
      expect(runtimeDecisions(env)).toMatchObject({ splitGate: true, walAuthority: false, walWriteProfile: false });
    }
  });

  it("leaves no split flag read by source outside the mode or the explicit allowlist", () => {
    const tracked = execFileSync("git", ["ls-files", "--", "scripts", "webui/server", "webui/src", "deploy", "Dockerfile"], {
      cwd: repoRoot, encoding: "utf8"
    }).split("\n").filter((file) => file && !file.endsWith(".md") && !/\.test\.(ts|mjs)$/.test(file));
    const seen = new Map<string, string>();
    for (const file of tracked) {
      let text: string;
      try { text = read(file); } catch { continue; }
      for (const match of text.matchAll(/LUCY_SPLIT_[A-Z_]*[A-Z]/g)) seen.set(match[0], file);
    }
    const known = new Set<string>([...SPLIT_RUNTIME_FLAGS, ...Object.keys(EXPLICIT_ONLY_FLAGS)]);
    const unknown = [...seen].filter(([flag]) => !known.has(flag)).map(([flag, file]) => `${flag} (${file})`);
    expect(unknown, "a new LUCY_SPLIT_* flag must join a runtime mode or EXPLICIT_ONLY_FLAGS").toEqual([]);
    for (const flag of SPLIT_RUNTIME_FLAGS) expect(seen.has(flag), `${flag} is no longer read`).toBe(true);
  });

  it("expands the mode in every shell entry before its first split flag check", () => {
    const shellEntries = execFileSync("git", ["ls-files", "--", "scripts/*.sh", "scripts/**/*.sh"], { cwd: repoRoot, encoding: "utf8" })
      .split("\n").filter((file) => file && !file.endsWith("lucy-runtime-mode.sh") && /\$\{LUCY_SPLIT_/.test(read(file)));
    expect(shellEntries.sort()).toEqual([
      "scripts/runtime/docker-entrypoint.sh",
      "scripts/runtime/docker-init.sh",
      "scripts/runtime/run-split-test-plane.sh",
      "scripts/runtime/t10-cutover.sh",
      // Resolves the upgrade target in a clean subshell that sources the library by path.
      "scripts/upgrade/upgrade-wal-lane.sh"
    ]);
    for (const file of shellEntries) {
      const text = read(file);
      const apply = text.indexOf("lucy_apply_runtime_mode || exit 2");
      if (file.startsWith("scripts/runtime/")) {
        expect(text, file).toMatch(/source "\$\(dirname "\$\{BASH_SOURCE\[0\]:-\$0\}"\)\/lucy-runtime-mode\.sh"/);
      }
      expect(apply, file).toBeGreaterThan(-1);
      expect(apply, `${file} reads a split flag before expanding the mode`).toBeLessThan(text.indexOf("${LUCY_SPLIT_"));
    }
    const plane = read("webui/server/runtime/start-split-test-plane.ts");
    const main = plane.slice(plane.indexOf("async function main()"));
    expect(main.indexOf("applyLucyRuntimeMode()")).toBeGreaterThan(-1);
    expect(main.indexOf("applyLucyRuntimeMode()")).toBeLessThan(main.indexOf("assertLucySplitRuntimeEnabled()"));
  });

  it("throws on an unknown mode and on monolith with an explicit split flag", () => {
    expect(() => applyLucyRuntimeMode({ LUCY_RUNTIME_MODE: "wal" })).toThrow(RuntimeModeError);
    expect(() => applyLucyRuntimeMode({ LUCY_RUNTIME_MODE: "monolith", LUCY_SPLIT_READONLY_TEST: "1" })).toThrow(/conflicts/);
    const env: NodeJS.ProcessEnv = { LUCY_RUNTIME_MODE: "monolith", LUCY_SPLIT_READONLY_TEST: "0" };
    expect(applyLucyRuntimeMode(env)).toBe("monolith");
    expect(splitProjection(env)).toEqual({ LUCY_SPLIT_READONLY_TEST: "0" });
  });
});
