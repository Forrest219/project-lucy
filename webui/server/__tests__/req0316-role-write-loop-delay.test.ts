import { mkdir, mkdtemp, rm, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import request from "supertest";
import { afterEach, describe, expect, it } from "vitest";
import { buildServer } from "../index.js";

const ORIGINAL_ROOT = process.env.KTX_PROJECT_ROOT;
const tempDirs: string[] = [];

afterEach(async () => {
  if (ORIGINAL_ROOT === undefined) delete process.env.KTX_PROJECT_ROOT;
  else process.env.KTX_PROJECT_ROOT = ORIGINAL_ROOT;
  while (tempDirs.length > 0) {
    const dir = tempDirs.pop();
    if (dir) await rm(dir, { recursive: true, force: true });
  }
});

async function measureLoopDelay(work: () => Promise<void>): Promise<number> {
  let maxDelayMs = 0;
  let last = performance.now();
  const timer = setInterval(() => {
    const now = performance.now();
    const delay = now - last - 10;
    maxDelayMs = Math.max(maxDelayMs, delay);
    last = now;
  }, 10);
  try {
    await work();
    await new Promise<void>((resolve) => setImmediate(resolve));
    await new Promise<void>((resolve) => setTimeout(resolve, 20));
  } finally {
    clearInterval(timer);
  }
  return maxDelayMs;
}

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
    process.env.KTX_PROJECT_ROOT = projectRoot;
    process.env.LUCY_CONTENT_ROOT = ".";

    const app = buildServer();
    await app.ready();
    // Vitest starts the diagnostic collector immediately onReady, unlike
    // production. Finish that tick before measuring the first real role POST.
    const diagnostics = (app as { diagnosticSnapshot?: { waitUntilIdle(): Promise<void> } }).diagnosticSnapshot;
    await diagnostics?.waitUntilIdle();
    let status = 0;
    const delayMs = await measureLoopDelay(async () => {
      const res = await request(app.server)
        .post("/api/admin/roles")
        .send({
          dryRun: false,
          roleId: "wiki_only",
          role: { allow: { tools: ["wiki_search", "wiki_read"] } }
        });
      status = res.status;
    });
    await app.close();
    expect(status).toBe(200);
    expect(delayMs).toBeLessThan(50);
  }, 60_000);
});
