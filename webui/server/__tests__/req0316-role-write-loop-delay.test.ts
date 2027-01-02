import { execFile } from "node:child_process";
import { mkdir, mkdtemp, rm, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { promisify } from "node:util";
import { afterEach, describe, expect, it } from "vitest";

const webui = fileURLToPath(new URL("../../", import.meta.url));
const probe = fileURLToPath(new URL("./fixtures/req0316-role-write-probe.ts", import.meta.url));
const PROBE_MARKER = "REQ-0316_ROLE_WRITE_RESULT ";
const tempDirs: string[] = [];

afterEach(async () => {
  while (tempDirs.length > 0) {
    const dir = tempDirs.pop();
    if (dir) await rm(dir, { recursive: true, force: true });
  }
});

function largeAccessYaml(): string {
  const lines = ["users: []", "roles:"];
  for (let i = 0; i < 400; i += 1) {
    const id = String(i).padStart(3, "0");
    lines.push(
      `  uat_role_${id}:`,
      "    description: REQ-0316 bulk row policy fixture",
      "    permission_model_version: 2",
      "    allow:",
      "      connections: [sqlite-demo]",
      "      tools: [data_catalog_list, data_query_run]",
      "      tableSelectors:",
      "        - connection: sqlite-demo",
      "          schema: main",
      "          names: [orders]",
      "          row_access: scoped",
      "          row_policy:",
      "            predicates:",
      "              - field: region",
      "                op: eq",
      "                value: East"
    );
  }
  lines.push("defaults:", "  deny_tools:", "    - sql_execution", "    - sql_dialect_notes", "");
  return lines.join("\n");
}

describe("REQ-0316 role writes must not stall the event loop", () => {
  it("keeps loop delay under 50ms while creating a role against a 128KiB+ access document", async () => {
    const yaml = largeAccessYaml();
    expect(yaml.length).toBeGreaterThan(128 * 1024);
    const projectRoot = await mkdtemp(path.join(os.tmpdir(), "lucy-0316-role-write-"));
    tempDirs.push(projectRoot);
    await mkdir(path.join(projectRoot, "webui", "config"), { recursive: true });
    await mkdir(path.join(projectRoot, ".ktx-ui"), { recursive: true });
    await writeFile(path.join(projectRoot, "ktx.yaml"), "connections: {}\n", "utf8");
    await writeFile(path.join(projectRoot, "webui", "config", "access.yaml"), yaml, "utf8");

    // Keep the 128KiB+ fixture, Vitest transforms and test heap off the measured
    // event loop. A single fresh Node process builds the real server, waits for
    // its diagnostic tick and runs the same first real role POST on its main thread.
    let stdout: string;
    let stderr: string;
    try {
      ({ stdout, stderr } = await promisify(execFile)(process.execPath, ["--import", "tsx", probe], {
        cwd: webui,
        env: {
          ...process.env,
          KTX_PROJECT_ROOT: projectRoot,
          LUCY_CONTENT_ROOT: ".",
          LUCY_AUDIT_DB: path.join(projectRoot, ".ktx-ui", "audit.sqlite"),
          // Reproduce webui/test/setup.ts defaults without loading Vitest there.
          LUCY_DEPLOYMENT_MODE: process.env.LUCY_DEPLOYMENT_MODE || "development",
          LUCY_WEBUI_AUTH: process.env.LUCY_WEBUI_AUTH ?? "off"
        },
        timeout: 50_000,
        maxBuffer: 8 * 1024 * 1024
      }));
    } catch (error) {
      const failure = error as { message?: string; stdout?: string; stderr?: string };
      throw new Error(
        `role-write probe failed: ${failure.message ?? String(error)}\n` +
        `stdout:\n${failure.stdout ?? ""}\nstderr:\n${failure.stderr ?? ""}`
      );
    }
    const line = stdout.split(/\r?\n/).find((entry) => entry.startsWith(PROBE_MARKER));
    expect(line, `missing probe result marker\nstdout:\n${stdout}\nstderr:\n${stderr}`).toBeDefined();
    const result = JSON.parse(line!.slice(PROBE_MARKER.length));
    console.info("REQ-0316 role write heartbeat", result);
    expect(result.authMode).toBe("open");
    expect(result.status).toBe(200);
    expect(result.ticks).toBeGreaterThan(0);
    expect(result.maxDelayBeforeFinalGapMs).toBeLessThanOrEqual(result.maxDelayMs);
    expect(Math.max(result.maxDelayBeforeFinalGapMs, result.trailingGapMs)).toBeCloseTo(result.maxDelayMs, 5);
    expect(result.persisted.bytes).toBeGreaterThan(128 * 1024);
    expect(result.persisted.roleCount).toBe(401);
    expect(result.persisted.originalRoleCount).toBe(400);
    expect(result.persisted.wikiOnlyTools).toEqual(["wiki_read", "wiki_search"]);
    expect(result.maxDelayMs, line!.trim()).toBeLessThan(50);
    const peak = result.peakWindow;
    expect(peak.postMs + peak.drainMs).toBeCloseTo(peak.wallMs, 5);
    expect(Math.max(0, peak.wallMs - 10)).toBeCloseTo(result.maxDelayMs, 5);
  }, 60_000);
});
