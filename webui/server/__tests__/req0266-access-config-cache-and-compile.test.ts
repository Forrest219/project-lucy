import { mkdtemp, rm, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import {
  getAccessConfig,
  invalidateAccessConfigCache
} from "../proxy/identity.js";

const ORIGINAL_ACCESS_PATH = process.env.LUCY_ACCESS_CONFIG_PATH;
const tempDirs: string[] = [];

afterEach(async () => {
  invalidateAccessConfigCache();
  if (ORIGINAL_ACCESS_PATH === undefined) {
    delete process.env.LUCY_ACCESS_CONFIG_PATH;
  } else {
    process.env.LUCY_ACCESS_CONFIG_PATH = ORIGINAL_ACCESS_PATH;
  }
  while (tempDirs.length > 0) {
    const dir = tempDirs.pop();
    if (dir) await rm(dir, { recursive: true, force: true });
  }
});

async function writeTempAccessYaml(yamlText: string): Promise<string> {
  const dir = await mkdtemp(path.join(os.tmpdir(), "lucy-req0266-"));
  tempDirs.push(dir);
  const filePath = path.join(dir, "access.yaml");
  await writeFile(filePath, yamlText, "utf8");
  process.env.LUCY_ACCESS_CONFIG_PATH = filePath;
  return filePath;
}

describe("REQ-0266 AC-A1: file-mode access config cache fresh read & fail-closed on corruption", () => {
  it("reads updated file immediately with fresh: true after caching old snapshot in the same process", async () => {
    const filePath = await writeTempAccessYaml([
      "roles:",
      "  analyst:",
      "    allow:",
      "      connections: [conn_a]",
      "      tools: [lucy_query]",
      "users:",
      "  - id: agent_1",
      "    role: analyst",
      "    tokens: []"
    ].join("\n"));

    const initial = await getAccessConfig();
    expect(initial.roles?.analyst?.allow?.connections).toEqual(["conn_a"]);

    // Controlled update on disk while TTL cache is still warm.
    await writeFile(
      filePath,
      [
        "roles:",
        "  analyst:",
        "    allow:",
        "      connections: [conn_a, conn_b]",
        "      tools: [lucy_query]",
        "users:",
        "  - id: agent_1",
        "    role: analyst",
        "    tokens: []"
      ].join("\n"),
      "utf8"
    );

    // Cached read still sees old snapshot within TTL, while fresh read sees updated content immediately.
    const cached = await getAccessConfig();
    expect(cached.roles?.analyst?.allow?.connections).toEqual(["conn_a"]);

    const fresh = await getAccessConfig({ fresh: true });
    expect(fresh.roles?.analyst?.allow?.connections).toEqual(["conn_a", "conn_b"]);

    // Subsequent normal read reflects the refreshed cache.
    const afterFresh = await getAccessConfig();
    expect(afterFresh.roles?.analyst?.allow?.connections).toEqual(["conn_a", "conn_b"]);
  });

  it("fails closed and drops stale cache on malformed YAML or invalid shape", async () => {
    const filePath = await writeTempAccessYaml([
      "roles:",
      "  analyst:",
      "    allow:",
      "      connections: [conn_a]",
      "users:",
      "  - id: agent_1",
      "    role: analyst",
      "    tokens: []"
    ].join("\n"));

    const initial = await getAccessConfig();
    expect(initial.users).toHaveLength(1);

    // Corrupt YAML syntax.
    await writeFile(filePath, "users:\n  - id: [unclosed", "utf8");
    await expect(getAccessConfig({ fresh: true })).rejects.toThrow();
    // Stale cache must have been evicted — non-fresh read must also fail closed, never return old permissions.
    await expect(getAccessConfig()).rejects.toThrow();

    // Invalid shape (missing users array).
    await writeFile(filePath, "roles: {}\n", "utf8");
    await expect(getAccessConfig({ fresh: true })).rejects.toThrow("invalid_access_config_shape");
    await expect(getAccessConfig()).rejects.toThrow("invalid_access_config_shape");
  });

  it("fails closed and evicts prior cache when forbidden admin_principal_id is introduced", async () => {
    const filePath = await writeTempAccessYaml([
      "roles:",
      "  analyst:",
      "    allow:",
      "      connections: [conn_a]",
      "users:",
      "  - id: agent_1",
      "    role: analyst",
      "    tokens: []"
    ].join("\n"));

    const initial = await getAccessConfig();
    expect(initial.users[0]?.id).toBe("agent_1");

    await writeFile(
      filePath,
      [
        "users:",
        "  - id: agent_1",
        "    admin_principal_id: root_admin",
        "    tokens: []"
      ].join("\n"),
      "utf8"
    );

    await expect(getAccessConfig({ fresh: true })).rejects.toThrow();
    await expect(getAccessConfig()).rejects.toThrow();
  });
});
