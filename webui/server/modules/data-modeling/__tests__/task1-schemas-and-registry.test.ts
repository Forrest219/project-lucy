import { mkdir, mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { LUCY_ADMIN_TOOLS } from "../../../admin/role-templates.js";
import { projectToolsListForProfile } from "../../../mcp/tool-profile.js";
import { getActiveToolRegistry, resolveToolOrAlias } from "../../../mcp/tool-registry.js";
import type { Identity } from "../../../proxy/identity.js";
import {
  DATA_MODELING_PREVIEW_TOOL,
  DATA_MODELING_STATUS_TOOL
} from "../config.js";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const SCHEMAS_DIR = path.resolve(__dirname, "../schemas");

const ACCESS_YAML = `roles:
  explicit_modeling_role:
    permission_model_version: 2
    allow:
      connections:
        - pg-prod
      tools:
        - data_modeling_status
        - data_modeling_preview
  readonly_role:
    permission_model_version: 2
    allow:
      connections:
        - pg-prod
      tools:
        - data_catalog_list
        - data_query_run
users:
  - id: explicit_agent
    name: Explicit Agent
    enabled: true
    tokens: []
    roles:
      - explicit_modeling_role
  - id: readonly_agent
    name: Read Only Agent
    enabled: true
    tokens: []
    roles:
      - readonly_role
  - id: wildcard_agent
    name: Wildcard Agent
    enabled: true
    tokens: []
    allow:
      tables: ["*"]
      tools: ["*"]
defaults:
  deny_tools: []
`;

function identity(userId: string): Identity {
  return { userId, tokenLabel: "unit-test", tokenHashPrefix: "unit-test" };
}

async function makeProject(): Promise<string> {
  const root = await mkdtemp(path.join(os.tmpdir(), "req0306-task1-"));
  await mkdir(path.join(root, "webui", "config"), { recursive: true });
  await mkdir(path.join(root, "semantic-layer", "mysql-aliyun", "_schema"), { recursive: true });
  await writeFile(path.join(root, "ktx.yaml"), "connections: {}\n", "utf8");
  await writeFile(path.join(root, "webui", "config", "access.yaml"), ACCESS_YAML, "utf8");
  return root;
}

let projectRoot: string;
let previousRoot: string | undefined;
let previousContentRoot: string | undefined;
let previousEnabled: string | undefined;

beforeEach(async () => {
  previousRoot = process.env.KTX_PROJECT_ROOT;
  previousContentRoot = process.env.LUCY_CONTENT_ROOT;
  previousEnabled = process.env.LUCY_MODULE_DATA_MODELING_ENABLED;
  projectRoot = await makeProject();
  process.env.KTX_PROJECT_ROOT = projectRoot;
  process.env.LUCY_CONTENT_ROOT = ".";
});

afterEach(async () => {
  if (previousRoot === undefined) delete process.env.KTX_PROJECT_ROOT;
  else process.env.KTX_PROJECT_ROOT = previousRoot;
  if (previousContentRoot === undefined) delete process.env.LUCY_CONTENT_ROOT;
  else process.env.LUCY_CONTENT_ROOT = previousContentRoot;
  if (previousEnabled === undefined) delete process.env.LUCY_MODULE_DATA_MODELING_ENABLED;
  else process.env.LUCY_MODULE_DATA_MODELING_ENABLED = previousEnabled;
  if (projectRoot) await rm(projectRoot, { recursive: true, force: true });
});

async function loadAcl() {
  vi.resetModules();
  const acl = await import("../../../proxy/acl.js");
  acl.resetEffectivePolicyForTests();
  return acl;
}

describe("REQ-0306 Task 1 — neutral schemas", () => {
  it("freezes preview.v1.schema.json with SPEC-007 moz.preview.v1 safety markers and limit 1..50", async () => {
    const raw = await readFile(path.join(SCHEMAS_DIR, "preview.v1.schema.json"), "utf-8");
    const schema = JSON.parse(raw) as {
      required: string[];
      properties: Record<string, Record<string, unknown>>;
    };
    expect(schema.required).toEqual(
      expect.arrayContaining([
        "schema_version",
        "product_id",
        "generated_at",
        "preview_only",
        "publish_approval_required",
        "row_policy_protected",
        "limit",
        "gate_summary",
        "table",
        "row_count",
        "columns",
        "metrics_diff",
        "sample"
      ])
    );
    expect(schema.properties.schema_version?.const).toBe("moz.preview.v1");
    expect(schema.properties.preview_only?.const).toBe(true);
    expect(schema.properties.publish_approval_required?.const).toBe(true);
    expect(schema.properties.limit).toMatchObject({
      type: "integer",
      minimum: 1,
      maximum: 50
    });
  });

  it("freezes handoff-intake.v1.schema.json for POST /spi/handoffs and GET /spi/handoffs/<handoff_id>", async () => {
    const raw = await readFile(path.join(SCHEMAS_DIR, "handoff-intake.v1.schema.json"), "utf-8");
    const schema = JSON.parse(raw) as {
      required: string[];
      properties: Record<string, Record<string, unknown>>;
    };
    expect(schema.required).toEqual(["handoff_id", "job_id"]);
    expect(schema.properties.status?.enum).toEqual(["accepted", "duplicate"]);
    expect(schema.properties.job_status?.enum).toEqual(["queued", "running", "linked", "failed"]);
    expect(schema.properties.product_id?.type).toEqual(["string", "null"]);
    expect(schema.properties.job_id?.type).toBe("string");
    expect(schema.properties.handoff_id?.type).toBe("string");
  });

  it("keeps status.v1.schema.json backward compatible while documenting nullable gate_summary", async () => {
    const raw = await readFile(path.join(SCHEMAS_DIR, "status.v1.schema.json"), "utf-8");
    const schema = JSON.parse(raw) as {
      required: string[];
      properties: Record<string, Record<string, unknown>>;
    };
    expect(schema.required).not.toContain("gate_summary");
    expect(schema.properties.gate_summary?.type).toEqual(["object", "null"]);
  });
});

describe("REQ-0306 Task 1 — dual-state registry visibility", () => {
  it("exposes zero modeling tools when disabled and both when enabled with zero codenames", () => {
    const wireTools = [
      { name: DATA_MODELING_STATUS_TOOL, description: "status" },
      { name: DATA_MODELING_PREVIEW_TOOL, description: "preview" },
      { name: "lucy_catalog", description: "catalog" }
    ];

    process.env.LUCY_MODULE_DATA_MODELING_ENABLED = "false";
    const activeWhenDisabled = getActiveToolRegistry().map((e) => e.canonicalName);
    expect(activeWhenDisabled).not.toContain(DATA_MODELING_STATUS_TOOL);
    expect(activeWhenDisabled).not.toContain(DATA_MODELING_PREVIEW_TOOL);
    for (const profile of ["canonical", "legacy"] as const) {
      const names = projectToolsListForProfile(wireTools, profile).map((t) => t.name);
      expect(names).not.toContain(DATA_MODELING_STATUS_TOOL);
      expect(names).not.toContain(DATA_MODELING_PREVIEW_TOOL);
    }

    process.env.LUCY_MODULE_DATA_MODELING_ENABLED = "true";
    expect(getActiveToolRegistry().map((e) => e.canonicalName)).toEqual(
      expect.arrayContaining([DATA_MODELING_STATUS_TOOL, DATA_MODELING_PREVIEW_TOOL])
    );
    for (const profile of ["canonical", "legacy"] as const) {
      const names = projectToolsListForProfile(wireTools, profile).map((t) => t.name);
      expect(names).toContain(DATA_MODELING_STATUS_TOOL);
      expect(names).toContain(DATA_MODELING_PREVIEW_TOOL);
    }

    for (const tool of [DATA_MODELING_STATUS_TOOL, DATA_MODELING_PREVIEW_TOOL]) {
      const entry = resolveToolOrAlias(tool)?.entry;
      expect(entry).toBeDefined();
      expect(`${entry?.title ?? ""} ${entry?.description ?? ""}`).not.toMatch(/moz|project lucy/i);
    }
  });
});

describe("REQ-0306 Task 1 — ACL isolation for module-gated modeling tools", () => {
  it("keeps both tools hidden from read-only, lucy_admin, and wildcard roles even when the module is enabled", async () => {
    expect(LUCY_ADMIN_TOOLS).not.toContain(DATA_MODELING_STATUS_TOOL);
    expect(LUCY_ADMIN_TOOLS).not.toContain(DATA_MODELING_PREVIEW_TOOL);

    process.env.LUCY_MODULE_DATA_MODELING_ENABLED = "true";
    const { allowedToolNames, checkToolChannelOnly } = await loadAcl();

    for (const userId of ["readonly_agent", "wildcard_agent"]) {
      const visible = await allowedToolNames(identity(userId));
      expect(visible).not.toContain(DATA_MODELING_STATUS_TOOL);
      expect(visible).not.toContain(DATA_MODELING_PREVIEW_TOOL);
      for (const tool of [DATA_MODELING_STATUS_TOOL, DATA_MODELING_PREVIEW_TOOL]) {
        await expect(checkToolChannelOnly(identity(userId), tool)).resolves.toMatchObject({
          allowed: false,
          reason: "tool_forbidden"
        });
      }
    }

    const explicitVisible = await allowedToolNames(identity("explicit_agent"));
    expect(explicitVisible).toContain(DATA_MODELING_STATUS_TOOL);
    expect(explicitVisible).toContain(DATA_MODELING_PREVIEW_TOOL);
    for (const tool of [DATA_MODELING_STATUS_TOOL, DATA_MODELING_PREVIEW_TOOL]) {
      await expect(checkToolChannelOnly(identity("explicit_agent"), tool)).resolves.toMatchObject({
        allowed: true
      });
    }
  });

  it("fails closed with tool_unavailable before parameter validation when the module is disabled", async () => {
    process.env.LUCY_MODULE_DATA_MODELING_ENABLED = "false";
    const { allowedToolNames, checkToolChannelOnly } = await loadAcl();

    const explicitVisible = await allowedToolNames(identity("explicit_agent"));
    expect(explicitVisible).not.toContain(DATA_MODELING_STATUS_TOOL);
    expect(explicitVisible).not.toContain(DATA_MODELING_PREVIEW_TOOL);
    for (const tool of [DATA_MODELING_STATUS_TOOL, DATA_MODELING_PREVIEW_TOOL]) {
      await expect(checkToolChannelOnly(identity("explicit_agent"), tool)).resolves.toEqual({
        allowed: false,
        reason: "tool_unavailable"
      });
    }
  });
});
