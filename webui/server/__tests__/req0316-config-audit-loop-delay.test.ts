import { mkdir, mkdtemp, rm, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { makeDiff } from "../admin/access-config.js";
import { beginConfigAuditIntent, completeConfigAuditTerminal } from "../admin/config-audit-write.js";
import { getAuditDb } from "../admin/audit.js";
import { parseAccessYamlDocument, stringifyAccessYamlDocument } from "../yaml-parse-async.js";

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
    maxDelayMs = Math.max(maxDelayMs, now - last - 10);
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
    tempDirs.push(projectRoot);
    await mkdir(path.join(projectRoot, ".ktx-ui"), { recursive: true });
    await writeFile(path.join(projectRoot, "ktx.yaml"), "connections: {}\n", "utf8");
    process.env.KTX_PROJECT_ROOT = projectRoot;
    await getAuditDb();

    let intentId: number | undefined;
    const delayMs = await measureLoopDelay(async () => {
      const intent = await beginConfigAuditIntent(
        projectRoot,
        "webui/config/access.yaml",
        {
          enabled: true,
          changeType: "role_create",
          assetKind: "governance",
          actor: "uat",
          diff
        },
        { newText: newYaml }
      );
      intentId = intent.intentId;
      await completeConfigAuditTerminal(intentId, {
        writeStatus: "committed",
        diff
      });
    });

    expect(intentId).toEqual(expect.any(Number));
    expect(delayMs).toBeLessThan(50);
  }, 30_000);
});
