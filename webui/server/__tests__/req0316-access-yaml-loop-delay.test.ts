import { mkdir, mkdtemp, rm, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { readAccessYaml } from "../admin/access-config.js";
import { getAccessConfig, invalidateAccessConfigCache, parseAccessConfigTextAsync } from "../proxy/identity.js";
import { stringifyAccessYamlDocument } from "../yaml-parse-async.js";
import { computeAccessConfigDigest } from "../proxy/acl.js";

const ORIGINAL_ACCESS_PATH = process.env.LUCY_ACCESS_CONFIG_PATH;
const tempDirs: string[] = [];

afterEach(async () => {
  invalidateAccessConfigCache();
  if (ORIGINAL_ACCESS_PATH === undefined) delete process.env.LUCY_ACCESS_CONFIG_PATH;
  else process.env.LUCY_ACCESS_CONFIG_PATH = ORIGINAL_ACCESS_PATH;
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
  return `${lines.join("\n")}\n`;
}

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

describe("REQ-0316 large access.yaml must not stall the event loop", () => {
  it("keeps loop delay under 50ms while getAccessConfig parses a 128KiB+ access document", async () => {
    const yaml = largeAccessYaml();
    expect(yaml.length).toBeGreaterThan(128 * 1024);
    const dir = await mkdtemp(path.join(os.tmpdir(), "lucy-0316-access-"));
    tempDirs.push(dir);
    const filePath = path.join(dir, "access.yaml");
    await writeFile(filePath, yaml, "utf8");
    process.env.LUCY_ACCESS_CONFIG_PATH = filePath;
    invalidateAccessConfigCache();

    const delayMs = await measureLoopDelay(async () => {
      const config = await getAccessConfig({ fresh: true });
      expect(Object.keys(config.roles ?? {})).toHaveLength(400);
    });
    expect(delayMs).toBeLessThan(50);
  });

  it("keeps loop delay under 50ms while readAccessYaml parses a 128KiB+ access document", async () => {
    const yaml = largeAccessYaml();
    const projectRoot = await mkdtemp(path.join(os.tmpdir(), "lucy-0316-root-"));
    tempDirs.push(projectRoot);
    const filePath = path.join(projectRoot, "webui/config/access.yaml");
    await mkdir(path.dirname(filePath), { recursive: true });
    await writeFile(filePath, yaml, "utf8");

    const delayMs = await measureLoopDelay(async () => {
      const file = await readAccessYaml(projectRoot);
      expect(Object.keys(file.config.roles ?? {})).toHaveLength(400);
    });
    expect(delayMs).toBeLessThan(50);
  });

  it("keeps loop delay under 50ms while stringifying and digesting a 128KiB+ access document", async () => {
    const yaml = largeAccessYaml();
    const config = await parseAccessConfigTextAsync(yaml);
    const delayMs = await measureLoopDelay(async () => {
      const text = await stringifyAccessYamlDocument(config);
      expect(text.length).toBeGreaterThan(128 * 1024);
      expect(computeAccessConfigDigest(config)).toHaveLength(64);
    });
    expect(delayMs).toBeLessThan(50);
  });
});
