import { execFile } from "node:child_process";
import { mkdir, mkdtemp, rm, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { promisify } from "node:util";
import { describe, expect, it } from "vitest";
import { makeDiff } from "../admin/access-config.js";
import { parseAccessYamlDocument, stringifyAccessYamlDocument } from "../yaml-parse-async.js";

const webui = fileURLToPath(new URL("../../", import.meta.url));
const probe = fileURLToPath(new URL("./fixtures/req0316-config-audit-probe.ts", import.meta.url));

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
  return lines.join("\n");
}

describe("REQ-0316 config audit must not stall the event loop", () => {
  it("keeps loop delay under 50ms while persisting a large access-role diff", async () => {
    const oldYaml = largeAccessYaml();
    const config = await parseAccessYamlDocument(oldYaml) as { roles: Record<string, unknown> };
    config.roles.wiki_only = { allow: { tools: ["wiki_search", "wiki_read"] } };
    const newYaml = await stringifyAccessYamlDocument(config);
    const diff = makeDiff(oldYaml, newYaml);
    expect(diff.length).toBeGreaterThan(256 * 1024);

    const projectRoot = await mkdtemp(path.join(os.tmpdir(), "lucy-0316-audit-delay-"));
    try {
      await mkdir(path.join(projectRoot, ".ktx-ui"), { recursive: true });
      await writeFile(path.join(projectRoot, "ktx.yaml"), "connections: {}\n", "utf8");
      await writeFile(path.join(projectRoot, "fixture.json"), JSON.stringify({ newYaml, diff }));

      // Keep the YAML worker, fixture heap and Vitest transforms off the measured
      // event loop. A single fresh Node process runs both real writes on its main thread.
      const { stdout } = await promisify(execFile)(process.execPath, ["--import", "tsx", probe], {
        cwd: webui,
        env: {
          ...process.env,
          KTX_PROJECT_ROOT: projectRoot,
          LUCY_CONTENT_ROOT: "",
          LUCY_AUDIT_DB: path.join(projectRoot, ".ktx-ui", "audit.sqlite")
        },
        timeout: 29_000
      });
      const result = JSON.parse(stdout.trim());
      console.info("REQ-0316 config audit heartbeat", result);
      expect(result.diffLength).toBe(diff.length);
      expect(result.intentId).toEqual(expect.any(Number));
      expect(result.writeStatus).toBe("committed");
      expect(result.ticks).toBeGreaterThan(0);
      expect(result.maxDelayMs, stdout.trim()).toBeLessThan(50);
      const peak = result.peakWindow;
      expect(peak.intentMs + peak.terminalMs + peak.drainMs).toBeCloseTo(peak.wallMs, 5);
      expect(Math.max(0, peak.wallMs - 10)).toBeCloseTo(result.maxDelayMs, 5);
    } finally {
      await rm(projectRoot, { recursive: true, force: true });
    }
  }, 30_000);
});
