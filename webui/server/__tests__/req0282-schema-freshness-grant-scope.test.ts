/**
 * REQ-0252 SC-02 / REQ-0282 SC-11 — `data_schema_get` freshness and `entity_details`
 * visibility and authorization follow the current grant, never sibling expansion.
 *
 * A canonical `data_schema_get` grant is the reader path only; a freshness-only
 * grant keeps the reader closed; `entity_details`-only keeps canonical schema
 * closed; both / wildcard keep reader and freshness paths.
 */
import { mkdir, mkdtemp, rm, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { Identity } from "../proxy/identity";

type WireTool = {
  name: string;
  description?: string;
  inputSchema?: {
    properties?: Record<string, unknown>;
    required?: string[];
    [key: string]: unknown;
  };
  [key: string]: unknown;
};

const TABLE = "dataforai.orders";

function accessYaml(readerCanonicalTools: readonly string[] = ["data_schema_get"]): string {
  return `roles:
  reader_canonical:
    allow:
      connections:
        - mysql-aliyun
      tableSelectors:
        - connection: mysql-aliyun
          schema: dataforai
          names:
            - orders
      tools:
${readerCanonicalTools.map((tool) => `        - ${tool}`).join("\n")}
  reader_legacy:
    allow:
      connections:
        - mysql-aliyun
      tableSelectors:
        - connection: mysql-aliyun
          schema: dataforai
          names:
            - orders
      tools:
        - lucy_read_source
  freshness_only:
    allow:
      connections:
        - mysql-aliyun
      tableSelectors:
        - connection: mysql-aliyun
          schema: dataforai
          names:
            - orders
      tools:
        - lucy_freshness
  entity_only:
    allow:
      connections:
        - mysql-aliyun
      tableSelectors:
        - connection: mysql-aliyun
          schema: dataforai
          names:
            - orders
      tools:
        - entity_details
  both:
    allow:
      connections:
        - mysql-aliyun
      tableSelectors:
        - connection: mysql-aliyun
          schema: dataforai
          names:
            - orders
      tools:
        - data_schema_get
        - lucy_freshness
users:
  - id: reader_canonical_agent
    name: Reader Canonical
    enabled: true
    role: reader_canonical
    tokens: []
  - id: reader_legacy_agent
    name: Reader Legacy
    enabled: true
    role: reader_legacy
    tokens: []
  - id: freshness_agent
    name: Freshness Only
    enabled: true
    role: freshness_only
    tokens: []
  - id: entity_only_agent
    name: Entity Only
    enabled: true
    role: entity_only
    tokens: []
  - id: both_agent
    name: Both Paths
    enabled: true
    role: both
    tokens: []
  - id: wildcard_agent
    name: Wildcard Direct Allow
    enabled: true
    tokens: []
    allow:
      connections:
        - mysql-aliyun
      tables:
        - ${TABLE}
      tools: ["*"]
defaults:
  known_tools:
    - lucy_catalog
    - lucy_read_source
    - lucy_freshness
    - entity_details
    - lucy_query
    - data_catalog_list
    - data_schema_get
    - data_query_run
`;
}

let projectRoot: string;
let previousRoot: string | undefined;
let previousContentRoot: string | undefined;

function identity(userId: string): Identity {
  return { userId, tokenLabel: "unit-test", tokenHashPrefix: "unit-test" };
}

async function makeProject(): Promise<string> {
  const root = await mkdtemp(path.join(os.tmpdir(), "ktx-req0282-grant-"));
  await mkdir(path.join(root, "webui", "config"), { recursive: true });
  await mkdir(path.join(root, "semantic-layer", "mysql-aliyun", "_schema"), { recursive: true });
  await writeFile(
    path.join(root, "ktx.yaml"),
    `connections:
  mysql-aliyun:
    driver: mysql
    enabled_tables:
      - ${TABLE}
`,
    "utf8"
  );
  await writeFile(path.join(root, "webui", "config", "access.yaml"), accessYaml(), "utf8");
  await writeFile(
    path.join(root, "semantic-layer", "mysql-aliyun", "_schema", "dataforai.yaml"),
    `tables:
  orders:
    table: ${TABLE}
    columns:
      - name: order_id
      - name: region
`,
    "utf8"
  );
  return root;
}

async function loadModules() {
  vi.resetModules();
  const acl = await import("../proxy/acl.js");
  const { projectToolsListForProfile, translateIncomingToolCall } = await import("../mcp/tool-profile.js");
  const { filterAndAddAllowedTools } = await import("../proxy/mcp-proxy.js");
  return { acl, projectToolsListForProfile, translateIncomingToolCall, filterAndAddAllowedTools };
}

/** Mirrors proxy tools/list filtering: reader, freshness, and entity_details are advertised upstream. */
function rawToolsFor(
  filterAndAddAllowedTools: typeof import("../proxy/mcp-proxy.js")["filterAndAddAllowedTools"],
  visible: readonly string[]
): WireTool[] {
  const payload = {
    jsonrpc: "2.0",
    id: 1,
    result: {
      tools: [
        {
          name: "entity_details",
          inputSchema: { type: "object", properties: { entities: { type: "array" } }, required: ["entities"] }
        },
        { name: "lucy_read_source" },
        { name: "lucy_freshness" }
      ]
    }
  };
  const filtered = filterAndAddAllowedTools(payload, new Set(visible), 1, "interactive") as {
    result: { tools: WireTool[] };
  };
  return filtered.result.tools;
}

function canonicalSchema(
  raw: WireTool[],
  project: (tools: WireTool[], profile: "canonical" | "legacy") => WireTool[]
): WireTool {
  const canonical = project(raw, "canonical");
  expect(canonical.filter((tool) => tool.name === "data_schema_get")).toHaveLength(1);
  return canonical.find((tool) => tool.name === "data_schema_get")!;
}

beforeEach(async () => {
  previousRoot = process.env.KTX_PROJECT_ROOT;
  previousContentRoot = process.env.LUCY_CONTENT_ROOT;
  projectRoot = await makeProject();
  process.env.KTX_PROJECT_ROOT = projectRoot;
  process.env.LUCY_CONTENT_ROOT = ".";
});

afterEach(async () => {
  if (previousRoot === undefined) delete process.env.KTX_PROJECT_ROOT;
  else process.env.KTX_PROJECT_ROOT = previousRoot;
  if (previousContentRoot === undefined) delete process.env.LUCY_CONTENT_ROOT;
  else process.env.LUCY_CONTENT_ROOT = previousContentRoot;
  await rm(projectRoot, { recursive: true, force: true });
});

const READ_ARGS = { connectionId: "mysql-aliyun", sourceName: "orders" };
const FRESH_ARGS = { connectionId: "mysql-aliyun", sourceName: "orders", view: "freshness_only" };

describe("REQ-0282 SC-11 / REQ-0252 SC-02 data_schema_get grant scope", () => {
  it.each([
    ["canonical data_schema_get grant", "reader_canonical_agent"],
    ["legacy lucy_read_source grant", "reader_legacy_agent"]
  ])(
    "read-source-only (%s): reader lists and reads, freshness and entity_details are never visible or authorized",
    async (_label, agentId) => {
      const { acl, projectToolsListForProfile, translateIncomingToolCall, filterAndAddAllowedTools } = await loadModules();
      const id = identity(agentId);

      const visible = await acl.allowedToolNames(id);
      expect(visible).toContain("lucy_read_source");
      expect(visible).not.toContain("lucy_freshness");
      expect(visible).not.toContain("entity_details");

      const raw = rawToolsFor(filterAndAddAllowedTools, visible);
      expect(raw.map((tool) => tool.name)).toContain("lucy_read_source");
      expect(raw.map((tool) => tool.name)).not.toContain("lucy_freshness");
      expect(raw.map((tool) => tool.name)).not.toContain("entity_details");

      const legacyNames = projectToolsListForProfile(raw, "legacy").map((tool) => tool.name);
      expect(legacyNames).toContain("lucy_read_source");
      expect(legacyNames).not.toContain("lucy_freshness");
      expect(legacyNames).not.toContain("entity_details");

      const schema = canonicalSchema(raw, projectToolsListForProfile);
      expect(schema.inputSchema?.properties ?? {}).not.toHaveProperty("view");
      expect(JSON.stringify(schema)).not.toContain("freshness_only");

      // Default canonical call dispatches to the reader and is authorized.
      const read = translateIncomingToolCall("data_schema_get", READ_ARGS);
      expect(read.ok).toBe(true);
      if (read.ok) {
        expect(read.executionToolName).toBe("lucy_read_source");
        await expect(acl.check(id, read.executionToolName, read.executionArgs)).resolves.toEqual({ allowed: true });
      }

      // Canonical freshness view, direct legacy freshness, and entity_details never dispatch.
      const fresh = translateIncomingToolCall("data_schema_get", FRESH_ARGS);
      expect(fresh.ok).toBe(true);
      if (fresh.ok) {
        expect(fresh.executionToolName).toBe("lucy_freshness");
        const decision = await acl.check(id, fresh.executionToolName, fresh.executionArgs);
        expect(decision.allowed).toBe(false);
        expect(decision.denialStage).toBe("tool_grant");
        const channel = await acl.checkToolChannelOnly(id, fresh.executionToolName);
        expect(channel.allowed).toBe(false);
      }
      const directFresh = await acl.check(id, "lucy_freshness", READ_ARGS);
      expect(directFresh.allowed).toBe(false);
      expect(directFresh.denialStage).toBe("tool_grant");
      const directEntity = await acl.checkToolChannelOnly(id, "entity_details");
      expect(directEntity.allowed).toBe(false);
    }
  );

  it("freshness-only grant keeps canonical freshness requirement and closes the reader path", async () => {
    const { acl, projectToolsListForProfile, translateIncomingToolCall, filterAndAddAllowedTools } = await loadModules();
    const id = identity("freshness_agent");

    const visible = await acl.allowedToolNames(id);
    expect(visible).toContain("lucy_freshness");
    expect(visible).not.toContain("lucy_read_source");
    expect(visible).not.toContain("entity_details");

    const raw = rawToolsFor(filterAndAddAllowedTools, visible);
    expect(raw.map((tool) => tool.name)).toContain("lucy_freshness");
    expect(raw.map((tool) => tool.name)).not.toContain("lucy_read_source");

    const schema = canonicalSchema(raw, projectToolsListForProfile);
    expect(schema.inputSchema?.properties?.view).toEqual({ type: "string", enum: ["freshness_only"] });
    expect(schema.inputSchema?.required).toEqual(expect.arrayContaining(["connectionId", "sourceName", "view"]));
    expect(schema.inputSchema?.properties ?? {}).not.toHaveProperty("nameKind");

    const fresh = translateIncomingToolCall("data_schema_get", FRESH_ARGS);
    expect(fresh.ok).toBe(true);
    if (fresh.ok) {
      expect(fresh.executionToolName).toBe("lucy_freshness");
      await expect(acl.check(id, fresh.executionToolName, fresh.executionArgs)).resolves.toEqual({ allowed: true });
    }
    await expect(acl.check(id, "lucy_freshness", READ_ARGS)).resolves.toEqual({ allowed: true });

    const read = translateIncomingToolCall("data_schema_get", READ_ARGS);
    expect(read.ok).toBe(true);
    if (read.ok) {
      expect(read.executionToolName).toBe("lucy_read_source");
      const decision = await acl.check(id, read.executionToolName, read.executionArgs);
      expect(decision.allowed).toBe(false);
      expect(decision.denialStage).toBe("tool_grant");
    }
    await expect(acl.check(id, "lucy_read_source", READ_ARGS)).resolves.toMatchObject({
      allowed: false,
      denialStage: "tool_grant"
    });
  });

  it("entity_details-only grant preserves legacy entity_details and never fabricates canonical data_schema_get", async () => {
    const { acl, projectToolsListForProfile, filterAndAddAllowedTools } = await loadModules();
    const id = identity("entity_only_agent");

    const visible = await acl.allowedToolNames(id);
    expect(visible).toContain("entity_details");
    expect(visible).not.toContain("lucy_read_source");
    expect(visible).not.toContain("lucy_freshness");

    const raw = rawToolsFor(filterAndAddAllowedTools, visible);
    expect(projectToolsListForProfile(raw, "legacy").map((t) => t.name)).toContain("entity_details");
    expect(projectToolsListForProfile(raw, "canonical").map((t) => t.name)).not.toContain("data_schema_get");

    await expect(acl.checkToolChannelOnly(id, "lucy_read_source")).resolves.toMatchObject({ allowed: false });
    await expect(acl.checkToolChannelOnly(id, "lucy_freshness")).resolves.toMatchObject({ allowed: false });
  });

  it.each([
    ["both grants", "both_agent"],
    ["tools: ['*']", "wildcard_agent"]
  ])("%s keeps default reader and explicit freshness working", async (_label, agentId) => {
    const { acl, projectToolsListForProfile, translateIncomingToolCall, filterAndAddAllowedTools } = await loadModules();
    const id = identity(agentId);

    const visible = await acl.allowedToolNames(id);
    expect(visible).toContain("lucy_read_source");
    expect(visible).toContain("lucy_freshness");

    const raw = rawToolsFor(filterAndAddAllowedTools, visible);
    const legacyNames = projectToolsListForProfile(raw, "legacy").map((tool) => tool.name);
    expect(legacyNames).toContain("lucy_read_source");
    expect(legacyNames).toContain("lucy_freshness");

    const schema = canonicalSchema(raw, projectToolsListForProfile);
    expect(schema.inputSchema?.properties?.view).toEqual({ type: "string", enum: ["freshness_only"] });
    expect(schema.inputSchema?.required ?? []).not.toContain("view");

    const read = translateIncomingToolCall("data_schema_get", READ_ARGS);
    expect(read.ok).toBe(true);
    if (read.ok) {
      expect(read.executionToolName).toBe("lucy_read_source");
      await expect(acl.check(id, read.executionToolName, read.executionArgs)).resolves.toEqual({ allowed: true });
    }
    const fresh = translateIncomingToolCall("data_schema_get", FRESH_ARGS);
    expect(fresh.ok).toBe(true);
    if (fresh.ok) {
      expect(fresh.executionToolName).toBe("lucy_freshness");
      await expect(acl.check(id, fresh.executionToolName, fresh.executionArgs)).resolves.toEqual({ allowed: true });
    }
  });

  it("uses the current grant after a grant change or revoke, never a previous projection", async () => {
    const { acl, projectToolsListForProfile, filterAndAddAllowedTools } = await loadModules();
    const id = identity("reader_canonical_agent");

    const before = await acl.allowedToolNames(id);
    expect(before).not.toContain("lucy_freshness");
    const beforeSchema = canonicalSchema(rawToolsFor(filterAndAddAllowedTools, before), projectToolsListForProfile);
    expect(beforeSchema.inputSchema?.properties ?? {}).not.toHaveProperty("view");
    await expect(acl.check(id, "lucy_freshness", READ_ARGS)).resolves.toMatchObject({ allowed: false });

    // Grant freshness in addition to data_schema_get.
    await writeFile(
      path.join(projectRoot, "webui", "config", "access.yaml"),
      accessYaml(["data_schema_get", "lucy_freshness"]),
      "utf8"
    );
    await acl.commitEffectivePolicy();

    const during = await acl.allowedToolNames(id);
    expect(during).toContain("lucy_freshness");
    const duringSchema = canonicalSchema(rawToolsFor(filterAndAddAllowedTools, during), projectToolsListForProfile);
    expect(duringSchema.inputSchema?.properties?.view).toEqual({ type: "string", enum: ["freshness_only"] });
    await expect(acl.check(id, "lucy_freshness", READ_ARGS)).resolves.toEqual({ allowed: true });

    // Revoke freshness again.
    await writeFile(
      path.join(projectRoot, "webui", "config", "access.yaml"),
      accessYaml(["data_schema_get"]),
      "utf8"
    );
    await acl.commitEffectivePolicy();

    const after = await acl.allowedToolNames(id);
    expect(after).toContain("lucy_read_source");
    expect(after).not.toContain("lucy_freshness");
    const afterSchema = canonicalSchema(rawToolsFor(filterAndAddAllowedTools, after), projectToolsListForProfile);
    expect(afterSchema.inputSchema?.properties ?? {}).not.toHaveProperty("view");
    expect(JSON.stringify(afterSchema)).not.toContain("freshness_only");
    await expect(acl.check(id, "lucy_freshness", READ_ARGS)).resolves.toMatchObject({
      allowed: false,
      denialStage: "tool_grant"
    });
    await expect(acl.check(id, "lucy_read_source", READ_ARGS)).resolves.toEqual({ allowed: true });
  });
});
