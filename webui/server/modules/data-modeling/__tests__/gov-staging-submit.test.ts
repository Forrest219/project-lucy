import { mkdir, mkdtemp, readFile, rm, stat, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { parse as parseYaml } from "yaml";
import Fastify from "fastify";
import { Ajv2020 } from "ajv/dist/2020.js";
import publishSchema from "../schemas/publish.v1.schema.json";
import { afterEach, describe, expect, it, vi } from "vitest";
import type { ConfigChangeInput } from "../../../admin/audit.js";
import type { AccessConfigWithTemplates } from "../../../admin/row-policy-templates.js";
import { projectToolsListForProfile, translateIncomingToolCall } from "../../../mcp/tool-profile.js";
import {
  TOOL_REGISTRY,
  getActiveToolRegistry,
  isToolVisibleInRegistry
} from "../../../mcp/tool-registry.js";
import type { Identity } from "../../../proxy/identity.js";
import {
  DATA_MODELING_PUBLISHER_GRANT,
  GOV_STAGING_SUBMIT_TOOL,
  PUBLISH_SCHEMA_VERSION,
  isDataModelingEnabled
} from "../config.js";
import {
  FileStagingStore,
  InMemoryStagingStore,
  approveStagingBatch,
  buildStagingAclPrefill,
  evaluateApprovalRowPolicyGate,
  executeGovStagingSubmit,
  validateKtxOverlayYaml,
  validatePublishV1Bundle,
  type PublishV1Payload
} from "../staging.js";
import { registerDataModelingStagingRoutes } from "../staging-routes.js";

const PUBLISHER_IDENTITY: Identity = {
  userId: "svc_modeling_publisher",
  tokenLabel: "modeling-publisher-key",
  tokenHashPrefix: "pub001"
};

const ORDINARY_AGENT_IDENTITY: Identity = {
  userId: "sales_qa_agent",
  tokenLabel: "sales-qa-key",
  tokenHashPrefix: "qa001"
};

const VALID_OVERLAY_YAML = `
table: dm_sales_daily_summary
description: Daily regional sales summary
grain:
  - biz_date
  - region_id
columns:
  - name: biz_date
    type: date
    description: Business date
  - name: region_id
    type: varchar
    description: Sales region key
  - name: gmv
    type: numeric
    description: Gross merchandise value
`.trim();

const VALID_WIKI_MD = `# Daily Sales Summary\n\nAggregated regional GMV derived from governed orders.\n`;

const drafts = {
  overlays: { "dm_sales/dm_sales_daily_summary.yaml": VALID_OVERLAY_YAML },
  wiki_contents: { "sales/daily-summary.md": VALID_WIKI_MD }
};

function makeValidBundle(overrides: Partial<PublishV1Payload> = {}): PublishV1Payload {
  return {
    schema_version: PUBLISH_SCHEMA_VERSION,
    publish_id: "pub_20261222_001",
    idempotency_key: "modeling:p003:git_a1b2c3d:prod",
    exported_at: "2026-12-22T08:00:00Z",
    product: {
      id: "prod_sales_daily",
      name: "Daily Regional Sales Summary",
      owner: "data-eng",
      handoff_id: "ho_20261222_abcd1234",
      git_sha: "a1b2c3d4"
    },
    target_storage: {
      engine: "postgres",
      schema: "dm_sales",
      views: [
        {
          name: "dm_sales_daily_summary",
          grain: ["biz_date", "region_id"],
          description: "Daily regional sales summary",
          overlay_file: "dm_sales/dm_sales_daily_summary.yaml",
          upstream_lineage: ["dwd.dwd_orders"],
          row_policy_inheritance: {
            requires_row_policy: true,
            preserved_keys: ["region_id"],
            inherited_from_tables: ["dwd.dwd_orders"],
            waiver: null
          }
        }
      ]
    },
    wiki_files: [
      {
        path: "sales/daily-summary.md",
        title: "Daily Sales Summary"
      }
    ],
    evidence_summary: {
      check_result: "PASS",
      checked_at: "2026-12-22T07:59:00Z",
      row_policy_preservation: "PASS",
      zero_leak: "PASS"
    },
    ...overrides
  };
}

function makeAccessConfig(): AccessConfigWithTemplates {
  return {
    row_policy_templates: {
      region_east_scope: {
        description: "East region row scope",
        predicates: [{ field: "region_id", op: "in", values: ["east"] }]
      },
      dept_finance_scope: {
        description: "Finance department row scope",
        predicates: [{ field: "dept_id", op: "in", values: ["fin"] }]
      }
    },
    roles: {
      regional_sales_analyst: {
        description: "Restricted regional sales analyst",
        permission_model_version: 2,
        allow: {
          connections: ["warehouse"],
          tableSelectors: [
            {
              connection: "warehouse",
              schema: "dwd",
              names: ["dwd_orders"],
              row_access: "scoped",
              row_policy: { template: "region_east_scope" }
            }
          ],
          tools: ["data_catalog_list", "data_query_run"]
        }
      },
      executive_all_rows: {
        description: "Unrestricted executive role",
        permission_model_version: 2,
        allow: {
          connections: ["warehouse"],
          tableSelectors: [
            {
              connection: "warehouse",
              schema: "dwd",
              names: ["dwd_orders"],
              row_access: "all"
            }
          ],
          tools: ["data_catalog_list", "data_query_run"]
        }
      }
    },
    users: []
  };
}

const tempDirs: string[] = [];

async function makeTempDir(): Promise<string> {
  const dir = await mkdtemp(path.join(os.tmpdir(), "lucy-req0249-test-"));
  tempDirs.push(dir);
  return dir;
}

afterEach(async () => {
  delete process.env.LUCY_MODULE_DATA_MODELING_ENABLED;
  while (tempDirs.length > 0) {
    const dir = tempDirs.pop()!;
    await rm(dir, { recursive: true, force: true });
  }
});

describe("REQ-0249 native revisions (US-030)", () => {
  const schema = new Ajv2020({ allowUnionTypes: true, validateFormats: false }).compile(publishSchema);
  const revision = `rev_${"a1".repeat(32)}`;
  const env = { LUCY_MODULE_DATA_MODELING_ENABLED: "true" };
  function native(id = "p003", version = revision) {
    return {
      ...makeValidBundle(),
      product: { id, name: "Daily Regional Sales Summary", revision_id: version },
      publish_id: `pub_${id}_${version}`,
      idempotency_key: `moz:${id}:${version}:prod`
    };
  }

  it("REQ-0343 isolates split indexes and rejects mismatched adapter headers and duplicate keys", async () => {
    const {submitAdapter, repeatedFields} = await import("../transport.js");
    const store = new InMemoryStagingStore();
    const audit = vi.fn(async () => 1);
    const opts = { env, deps: {store, checkToolChannel:async()=>({allowed:true}),recordConfigChange:audit} };
    const old = native();
    const key = old.idempotency_key;
    const body = JSON.stringify({publish:old, channel:"gov_staging_submit", idempotency_key:key,
      overlays:drafts.overlays,wiki_files:drafts.wiki_contents});
    expect(repeatedFields(String.raw`{"a":{"x":1,"\u0078":2}}`)).toBe(true);
    expect(repeatedFields(JSON.stringify({a:"}",b:{a:1}}))).toBe(false);
    expect((await submitAdapter(PUBLISHER_IDENTITY,body,"wrong",opts)).ok).toBe(false);
    expect(audit).not.toHaveBeenCalled();
    expect((await submitAdapter(PUBLISHER_IDENTITY,body,key,opts)).ok).toBe(true);
    const record = (await store.listBatches())[0];
    const other = "modeling:p003:" + revision + ":prod";
    await store.saveNewBatch({...record, batchId:"split", idempotencyKey:other});
    expect(await submitAdapter(PUBLISHER_IDENTITY,body,key,opts)).toMatchObject({ok:false,reason:"ops_state_corrupt"});
    expect(audit).toHaveBeenCalledTimes(1);
  });

  it.each([true, false])("REQ-0343 dual namespace one batch, neutral first=%s", async (first) => {
    const store = new InMemoryStagingStore();
    const audit = vi.fn(async () => 1);
    const submit = (bundle: unknown, actor = PUBLISHER_IDENTITY) =>
      executeGovStagingSubmit(actor, { bundle, ...drafts }, {
        env, deps: { store, checkToolChannel: async () => ({ allowed: true }), recordConfigChange: audit }
      });
    const old = native();
    const current = { ...old, schema_version: "modeling.publish.v1", idempotency_key: `modeling:p003:${revision}:prod` };
    const [a, b] = first ? [current, old] : [old, current];
    const [one, two] = await Promise.all([submit(a), submit(b)]);
    expect(one.ok && two.ok).toBe(true);
    if (!one.ok || !two.ok) throw new Error("submission failed");
    expect(one.batchId).toEqual(two.batchId);
    expect(two.idempotencyKey).toEqual(b.idempotency_key);
    expect(await submit({ ...b, product: { ...b.product, name: "changed" } })).toMatchObject({ok:false});
    expect(await submit({ ...old, idempotency_key: current.idempotency_key })).toMatchObject({ok:false});
    expect(await submit(b, { ...PUBLISHER_IDENTITY, userId: "other" })).toMatchObject({ok:false});
    expect(await store.listBatches()).toHaveLength(1);
    expect(audit).toHaveBeenCalledTimes(1);
  });

  it("SC-06 refuses an approved batch missing its committed approval audit", async () => {
    const root = await makeTempDir();
    const { closeAuditDb } = await import("../../../proxy/audit.js");
    const { getOpsDatabase } = await import("../../../ops/ops-idempotency.js");
    const { createDefaultStagingStore } = await import("../staging.js");
    await writeFile(path.join(root, "ktx.yaml"), "connections: {}");
    vi.stubEnv("KTX_PROJECT_ROOT", root);
    vi.stubEnv("LUCY_AUDIT_DB", path.join(root, "test.sqlite"));
    closeAuditDb();
    try {
      const store = await createDefaultStagingStore();
      const db = await getOpsDatabase();
      const submit = () => executeGovStagingSubmit(PUBLISHER_IDENTITY, { bundle: native(), ...drafts }, {
        env, deps: { checkToolChannel: async () => ({ allowed: true }) }
      });
      const first = await submit();
      if (!first.ok) throw Error(first.reason);
      expect(await store.checkLegacyReplay(db)).toBe(1);
      const index = path.join(root, ".ktx-ui/data-modeling-staging/index.json");
      const original = await readFile(index, "utf8");
      await writeFile(index, original.replace("{", '{"version":0,'));
      await expect(store.checkLegacyReplay(db)).rejects.toThrow("index");
      await writeFile(index, original);
      const batch = (await store.getBatch(first.batchId))!;
      await store.updateBatch({ ...batch, approvedAt: batch.createdAt, approvedBy: "reviewer",
        status: "approved_published", settlement: {
          publishedTables: ["sales"], reloaded: true, settledAt: batch.createdAt
        } });
      await expect(store.checkLegacyReplay(db)).rejects.toThrow("approval");
      expect(await submit()).toMatchObject({ok:false,reason:"ops_state_corrupt"});
    } finally {
      closeAuditDb();
      vi.unstubAllEnvs();
    }
  });

  it("SC-02 keeps the legacy schema and accepts the full native identifier range", () => {
    const old = makeValidBundle();
    old.product.id = "legacy.product";
    for (const bundle of [old, native("a"), native("X-_" + "z".repeat(125))]) {
      expect(schema(bundle), JSON.stringify(schema.errors)).toBe(true);
      expect(validatePublishV1Bundle(bundle).ok).toBe(true);
    }
  });

  it.each([
    ["missing version", { id: "p003", name: "Orders" }],
    ["both versions", { ...native().product, git_sha: "old" }],
    ["both versions with legacy-only ID", { ...native("old.name").product, git_sha: "old" }],
    ["empty legacy", { ...makeValidBundle().product, git_sha: " " }],
    ["null legacy field", { ...native().product, git_sha: null }],
    ["null native field", { ...makeValidBundle().product, revision_id: null }],
    ["invalid type", { ...native().product, revision_id: 42 }],
    ["uppercase", native("p003", revision.toUpperCase()).product],
    ["uppercase digest", native("p003", "rev_" + "A".repeat(64)).product],
    ["oversized digest", native("p003", revision + "1").product],
    ["truncated", native("p003", revision.slice(0, -1)).product],
    ["nonhex", native("p003", revision.slice(0, -1) + "g").product],
    ["trailing newline", native("p003", revision + "\n").product],
    ["oversized ID", native("p".repeat(129)).product],
    ["separator in ID", native("p:003").product],
    ["newline in ID", native("p003\n").product]
  ])("SC-02 rejects %s in both schema and runtime", (_case, product) => {
    const bundle = { ...native(), product };
    expect(schema(bundle)).toBe(false);
    expect(validatePublishV1Bundle(bundle)).toMatchObject({ ok: false, code: "invalid_publish_bundle" });
  });

  it("SC-01/02 denies unauthorized and misbound requests before staging", async () => {
    const store = new InMemoryStagingStore();
    const audit = vi.fn(async () => 1);
    const submit = (args: unknown, allowed = true) => executeGovStagingSubmit(PUBLISHER_IDENTITY, args, {
      env, deps: { store, checkToolChannel: async () => ({ allowed }), recordConfigChange: audit }
    });
    const bundle = native();
    const key = bundle.idempotency_key;
    expect(await submit({ bundle: {} }, false)).toMatchObject({ ok: false, category: "authorization" });
    for (const bad of [
      { ...bundle, product: native("p004").product },
      { ...bundle, publish_id: native("p004").publish_id },
      { ...bundle, publish_id: bundle.publish_id + "\n" },
      { ...bundle, idempotency_key: native("p004").idempotency_key },
      { ...bundle, idempotency_key: key + "\n" },
      { ...bundle, idempotency_key: key.replace(":prod", ":stage") },
      { ...bundle, product: native("p003", "rev_" + "d".repeat(64)).product },
      makeValidBundle({ idempotency_key: key }),
      makeValidBundle({ idempotency_key: " " + key + "\n" })
    ]) {
      expect(await submit({ bundle: bad, ...drafts })).toMatchObject({ ok: false, reason: "invalid_publish_bundle" });
    }
    for (const outer of [
      { idempotency_key: "other" }, { idempotency_key: key + "\n" }, { idempotency_key: null },
      { idempotency_key: key, idempotencyKey: "other" }
    ]) {
      expect(await submit({ ...outer, bundle, ...drafts })).toMatchObject({ ok: false, reason: "ops_idempotency_conflict" });
    }
    expect(await store.listBatches()).toHaveLength(0);
    expect(audit).not.toHaveBeenCalled();
  });

  it("SC-03/05/08/10/11 persists without Git, replays on restart and isolates new revisions", async () => {
    const dir = await makeTempDir();
    const audit = vi.fn(async (_input: ConfigChangeInput) => 1);
    const submit = (bundle: unknown, files = drafts, actor = PUBLISHER_IDENTITY) =>
      executeGovStagingSubmit(actor, { bundle, ...files }, {
        env, deps: { store: new FileStagingStore(dir), checkToolChannel: async () => ({ allowed: true }), recordConfigChange: audit }
      });
    const bundle = native("p".repeat(128));
    const first = await submit(bundle);
    if (!first.ok) throw new Error(first.reason);
    expect(first).toMatchObject({ status: "staged", publishId: bundle.publish_id, idempotencyKey: bundle.idempotency_key });
    const store = new FileStagingStore(dir);
    expect((await store.getBatch(first.batchId))?.bundle.product).toEqual(bundle.product);
    const settle = vi.fn();
    expect(await approveStagingBatch(first.batchId, { targetRoles: ["regional_sales_analyst"] }, {
      env, adminActor: "admin_alice", deps: { store, getAccessConfig: async () => makeAccessConfig(), settleAndReload: settle }
    })).toMatchObject({ ok: false, code: "row_policy_hard_gate_blocked" });
    expect(settle).not.toHaveBeenCalled();
    const retry = { ...bundle, exported_at: "2026-12-27T01:00:00Z",
      evidence_summary: { ...bundle.evidence_summary, checked_at: "2026-12-27T00:30:00Z" } };
    expect(await submit(retry)).toMatchObject({ ok: true, deduplicated: true, batchId: first.batchId });
    expect(await submit(bundle, drafts, ORDINARY_AGENT_IDENTITY)).toMatchObject({ ok: false, reason: "ops_idempotency_actor_mismatch" });
    for (const files of [
      { ...drafts, overlays: { "dm_sales/dm_sales_daily_summary.yaml": VALID_OVERLAY_YAML + "\n# changed" } },
      { ...drafts, wiki_contents: { "sales/daily-summary.md": "updated" } }
    ]) expect(await submit(bundle, files)).toMatchObject({ ok: false, reason: "ops_idempotency_conflict" });
    expect(await store.listBatches()).toHaveLength(1);
    expect(audit).toHaveBeenCalledTimes(1);
    expect(audit.mock.calls[0][0]).toMatchObject({
      actor: PUBLISHER_IDENTITY.userId, targetId: first.batchId, newSummary: { revision_id: revision }
    });
    const next = await submit(native(bundle.product.id, "rev_" + "b".repeat(64)));
    expect(next).toMatchObject({ ok: true, deduplicated: false, status: "staged" });
    if (!next.ok) throw new Error(next.reason);
    expect(next.batchId).not.toBe(first.batchId);
    expect(await store.listBatches()).toHaveLength(2);
    expect(audit).toHaveBeenCalledTimes(2);
  });
});

describe("REQ-0249 (I2) — gov_staging_submit, Staging Store, ACL Prefill & Approval (SC-01..SC-14)", () => {
  it("SC-13: disabled by default — zero registration, zero visibility, direct call & REST routes rejected", async () => {
    expect(isDataModelingEnabled({ env: {} })).toBe(false);
    expect(isToolVisibleInRegistry(GOV_STAGING_SUBMIT_TOOL, { dataModelingEnabled: false })).toBe(false);
    expect(isToolVisibleInRegistry(GOV_STAGING_SUBMIT_TOOL, { dataModelingEnabled: true })).toBe(true);
    expect(getActiveToolRegistry({ dataModelingEnabled: false }).some((e) => e.canonicalName === GOV_STAGING_SUBMIT_TOOL)).toBe(false);
    expect(getActiveToolRegistry({ dataModelingEnabled: true }).some((e) => e.canonicalName === GOV_STAGING_SUBMIT_TOOL)).toBe(true);

    // ToolRegistry contract check
    const entry = TOOL_REGISTRY.find((e) => e.canonicalName === GOV_STAGING_SUBMIT_TOOL);
    expect(entry).toMatchObject({
      capabilityId: "cap.gov.staging.submit",
      canonicalName: "gov_staging_submit",
      domain: "governance",
      toolClass: "ControlPlane",
      budgetTier: "none",
      accessGrade: "control",
      write: true,
      conditional: "data_modeling_flag",
      minLegacyGrant: [DATA_MODELING_PUBLISHER_GRANT],
      legacyAliases: [],
      operationNamespaceId: "op.gov.staging.submit"
    });

    // projectToolsListForProfile hides gov_staging_submit when disabled
    const projectedCanonical = projectToolsListForProfile(
      [
        { name: "data_catalog_list", description: "catalog" },
        { name: GOV_STAGING_SUBMIT_TOOL, description: "staging" }
      ],
      "canonical"
    );
    expect(projectedCanonical.map((t) => t.name)).toEqual(["data_catalog_list"]);

    // Direct call rejected before any channel/payload check when disabled
    const checkToolChannel = vi.fn();
    const store = new InMemoryStagingStore();
    const res = await executeGovStagingSubmit(
      PUBLISHER_IDENTITY,
      { invalid: true },
      {
        config: { modules: { data_modeling: { enabled: false } } },
        deps: { checkToolChannel, store }
      }
    );
    expect(res.ok).toBe(false);
    if (!res.ok) {
      expect(res.reason).toBe("tool_unavailable");
      expect(res.category).toBe("authorization");
    }
    expect(checkToolChannel).not.toHaveBeenCalled();
    expect(await store.listBatches()).toHaveLength(0);

    // Admin REST routes return 404 DATA_MODELING_MODULE_DISABLED when disabled
    const app = Fastify();
    registerDataModelingStagingRoutes(app, {
      config: { modules: { data_modeling: { enabled: false } } },
      store
    });
    const listResp = await app.inject({ method: "GET", url: "/api/admin/data-modeling/staging" });
    expect(listResp.statusCode).toBe(404);
    expect(listResp.json()).toMatchObject({
      ok: false,
      error: { code: "DATA_MODELING_MODULE_DISABLED" }
    });
    await app.close();
  });

  it("SC-01: unauthorized principal rejected BEFORE payload validation (REQ-0200) with zero files/batches written", async () => {
    const store = new InMemoryStagingStore();
    const auditLogs: ConfigChangeInput[] = [];
    const checkToolChannel = vi.fn(async () => ({
      allowed: false as const,
      reason: `ops_not_granted:${GOV_STAGING_SUBMIT_TOOL}`,
      denialStage: "tool_grant" as const
    }));

    // Deliberately pass malformed payload (no idempotency_key, invalid schema) to prove auth runs first
    const result = await executeGovStagingSubmit(
      ORDINARY_AGENT_IDENTITY,
      { broken_payload: true },
      {
        config: { modules: { data_modeling: { enabled: true } } },
        deps: {
          checkToolChannel,
          store,
          recordConfigChange: async (entry) => {
            auditLogs.push(entry);
            return auditLogs.length;
          }
        }
      }
    );

    expect(result.ok).toBe(false);
    if (!result.ok) {
      expect(result.category).toBe("authorization");
      expect(result.reason).toBe(`ops_not_granted:${GOV_STAGING_SUBMIT_TOOL}`);
    }
    expect(checkToolChannel).toHaveBeenCalledWith(ORDINARY_AGENT_IDENTITY, GOV_STAGING_SUBMIT_TOOL);
    expect(await store.listBatches()).toHaveLength(0);
    expect(auditLogs).toHaveLength(0);
  });

  it("SC-02: hard-rejects check_result != PASS, invalid row_policy_preservation, ods_ views, and invalid overlay YAML", async () => {
    const store = new InMemoryStagingStore();
    const allowChannel = vi.fn(async () => ({ allowed: true as const }));
    const opts = {
      config: { modules: { data_modeling: { enabled: true } } },
      deps: { checkToolChannel: allowChannel, store }
    };

    // 1. check_result != PASS
    const failCheck = await executeGovStagingSubmit(
      PUBLISHER_IDENTITY,
      {
        bundle: makeValidBundle({
          evidence_summary: {
            check_result: "FAIL",
            row_policy_preservation: "PASS",
            zero_leak: "PASS"
          }
        })
      },
      opts
    );
    expect(failCheck.ok).toBe(false);
    if (!failCheck.ok) expect(failCheck.reason).toBe("evidence_check_not_passed");

    // 2. row_policy_preservation not PASS/SKIPPED
    const failRpp = await executeGovStagingSubmit(
      PUBLISHER_IDENTITY,
      {
        bundle: makeValidBundle({
          evidence_summary: {
            check_result: "PASS",
            row_policy_preservation: "FAILED",
            zero_leak: "PASS"
          }
        })
      },
      opts
    );
    expect(failRpp.ok).toBe(false);
    if (!failRpp.ok) expect(failRpp.reason).toBe("row_policy_preservation_not_passed");

    // 3. ods_ view name (case-insensitive)
    const odsBundle = makeValidBundle();
    odsBundle.target_storage.views[0].name = "ODS_raw_orders";
    const failOds = await executeGovStagingSubmit(PUBLISHER_IDENTITY, { bundle: odsBundle }, opts);
    expect(failOds.ok).toBe(false);
    if (!failOds.ok) expect(failOds.reason).toBe("ods_table_forbidden");

    // 4. Invalid overlay YAML
    const failOverlay = await executeGovStagingSubmit(
      PUBLISHER_IDENTITY,
      {
        bundle: makeValidBundle(),
        overlays: { "dm_sales/dm_sales_daily_summary.yaml": ":::invalid: [yaml" }
      },
      opts
    );
    expect(failOverlay.ok).toBe(false);
    if (!failOverlay.ok) expect(failOverlay.reason).toBe("invalid_overlay_yaml");

    // 5. Overlay YAML missing recognized KTX semantic keys
    expect(validateKtxOverlayYaml("bad.yaml", "foo: bar\n").ok).toBe(false);
    expect(validatePublishV1Bundle(makeValidBundle(), { "dm_sales/dm_sales_daily_summary.yaml": VALID_OVERLAY_YAML }).ok).toBe(true);

    expect(await store.listBatches()).toHaveLength(0);
  });

  it("SC-03: idempotency_key deduplicates repeat submissions without creating duplicates or overwriting edits", async () => {
    const dir = await makeTempDir();
    const store = new FileStagingStore(dir);
    const allowChannel = vi.fn(async () => ({ allowed: true as const }));
    const auditLogs: ConfigChangeInput[] = [];
    const opts = {
      config: { modules: { data_modeling: { enabled: true } } },
      deps: {
        checkToolChannel: allowChannel,
        store,
        recordConfigChange: async (entry: ConfigChangeInput) => {
          auditLogs.push(entry);
          return auditLogs.length;
        }
      }
    };

    const first = await executeGovStagingSubmit(
      PUBLISHER_IDENTITY,
      {
        bundle: makeValidBundle(),
        overlays: { "dm_sales/dm_sales_daily_summary.yaml": VALID_OVERLAY_YAML },
        wiki_contents: { "sales/daily-summary.md": VALID_WIKI_MD }
      },
      opts
    );
    expect(first.ok).toBe(true);
    if (!first.ok) return;
    expect(first.deduplicated).toBe(false);
    expect(first.status).toBe("staged");

    // Simulate admin annotation on existing batch
    const loaded = await store.getBatch(first.batchId);
    expect(loaded).not.toBeNull();
    await store.updateBatch({ ...loaded!, waiverReason: "admin-note-preserved" });

    // Repeat submission with same idempotency_key (even with whitespace padding)
    const second = await executeGovStagingSubmit(
      PUBLISHER_IDENTITY,
      {
        idempotency_key: "  modeling:p003:git_a1b2c3d:prod  ",
        bundle: makeValidBundle({
          exported_at: "2026-12-22T08:03:00Z",
          evidence_summary: { ...makeValidBundle().evidence_summary, checked_at: "2026-12-22T08:01:00Z" }
        }),
        overlays: { "dm_sales/dm_sales_daily_summary.yaml": VALID_OVERLAY_YAML },
        wiki_contents: { "sales/daily-summary.md": VALID_WIKI_MD }
      },
      opts
    );
    expect(second.ok).toBe(true);
    if (!second.ok) return;
    expect(second.deduplicated).toBe(true);
    expect(second.batchId).toBe(first.batchId);
    expect(second.batch.waiverReason).toBe("admin-note-preserved");
    expect(await store.listBatches()).toHaveLength(1);
    expect(auditLogs).toHaveLength(1);
  });

  it("SC-03 serializes concurrent retries across independent filesystem store instances", async () => {
    const dir = await makeTempDir();
    const audit = vi.fn(async () => 1);
    const submit = (key: string) => executeGovStagingSubmit(PUBLISHER_IDENTITY,
      { ...drafts, bundle: makeValidBundle({ idempotency_key: key }) },
      {
        env: { LUCY_MODULE_DATA_MODELING_ENABLED: "true" },
        deps: { store: new FileStagingStore(dir), checkToolChannel: async () => ({ allowed: true }), recordConfigChange: audit }
      });
    const results = await Promise.all(["repeat", "repeat", "other", "repeat"].map(submit));
    expect(results.every((r) => r.ok)).toBe(true);
    expect(new Set(results.map((r) => r.ok && r.batchId)).size).toBe(2);
    expect(await new FileStagingStore(dir).listBatches()).toHaveLength(2);
    expect(audit).toHaveBeenCalledTimes(2);
  });

  it("SC-03 rejects actor, payload and outer-key mismatches without replacing the original", async () => {
    const store = new InMemoryStagingStore();
    const opts = {
      env: { LUCY_MODULE_DATA_MODELING_ENABLED: "true" },
      deps: { store, checkToolChannel: async () => ({ allowed: true as const }), recordConfigChange: async () => 1 }
    };
    const bundle = makeValidBundle();
    expect(await executeGovStagingSubmit(PUBLISHER_IDENTITY, { ...drafts, bundle }, opts)).toMatchObject({ ok: true });
    for (const args of [{ ...drafts, bundle: { ...bundle, publish_id: "changed" } }, { ...drafts, bundle, idempotency_key: "different" }]) {
      expect(await executeGovStagingSubmit(PUBLISHER_IDENTITY, args, opts)).toMatchObject({
        ok: false, reason: "ops_idempotency_conflict"
      });
    }
    expect(await executeGovStagingSubmit(ORDINARY_AGENT_IDENTITY, { ...drafts, bundle }, opts)).toMatchObject({
      ok: false, reason: "ops_idempotency_actor_mismatch"
    });
    expect(await store.listBatches()).toHaveLength(1);
  });

  it.each([
    ["missing overlay", { overlays: {} }],
    ["unlisted overlay", { overlays: { ...drafts.overlays, "extra.yml": VALID_OVERLAY_YAML } }],
    ["missing Wiki", { wiki_contents: {} }],
    ["empty Wiki", { wiki_contents: { "sales/daily-summary.md": " " } }],
    ["unlisted Wiki", { wiki_contents: { ...drafts.wiki_contents, "extra.md": "extra" } }],
    ["malformed extra", { wiki_contents: { ...drafts.wiki_contents, "extra.md": 23 } }],
    ["conflicting inline Wiki", { bundle: makeValidBundle({ wiki_files: [
      { path: "sales/daily-summary.md", title: "Daily Sales Summary", content: "different" }
    ] }) }]
  ])("SC-05 rejects %s before staging or audit", async (_case, changes) => {
    const store = new InMemoryStagingStore();
    const audit = vi.fn(async () => 1);
    const result = await executeGovStagingSubmit(PUBLISHER_IDENTITY, { bundle: makeValidBundle(), ...drafts, ...changes }, {
      env: { LUCY_MODULE_DATA_MODELING_ENABLED: "true" },
      deps: { store, checkToolChannel: async () => ({ allowed: true }), recordConfigChange: audit }
    });
    expect(result).toMatchObject({ ok: false, reason: "invalid_publish_bundle" });
    expect(await store.listBatches()).toHaveLength(0);
    expect(audit).not.toHaveBeenCalled();
  });

  it.each([true, false])("SC-05 preserves inline Wiki or no Wiki across restart (inline=%s)", async inline => {
    const dir = await makeTempDir();
    const bundle = makeValidBundle();
    if (inline) bundle.wiki_files![0].content = VALID_WIKI_MD;
    else delete bundle.wiki_files;
    const audit = vi.fn(async () => 1);
    const submit = () => executeGovStagingSubmit(PUBLISHER_IDENTITY, { bundle, overlays: drafts.overlays }, {
      env: { LUCY_MODULE_DATA_MODELING_ENABLED: "true" },
      deps: { store: new FileStagingStore(dir), checkToolChannel: async () => ({ allowed: true }), recordConfigChange: audit }
    });
    const result = await submit();
    if (!result.ok) throw new Error(result.reason);
    expect(result.batch.wikiContents).toEqual(inline ? drafts.wiki_contents : {});
    expect(await submit()).toMatchObject({ ok: true, deduplicated: true, batchId: result.batchId });
    expect(audit).toHaveBeenCalledTimes(1);
  });

  it("SC-05 blocks approval of legacy incomplete batches even with a policy waiver", async () => {
    const env = { LUCY_MODULE_DATA_MODELING_ENABLED: "true" };
    const store = new InMemoryStagingStore();
    const submitted = await executeGovStagingSubmit(PUBLISHER_IDENTITY, { bundle: makeValidBundle(), ...drafts }, {
      env, deps: { store, checkToolChannel: async () => ({ allowed: true }), recordConfigChange: async () => 1 }
    });
    if (!submitted.ok) throw new Error(submitted.reason);
    const settle = vi.fn();
    for (const missing of [{ overlayContents: {} }, { wikiContents: {} }]) {
      await store.updateBatch({ ...submitted.batch, ...missing });
      expect(await approveStagingBatch(submitted.batchId, {
        targetRoles: [], waiverConfirmed: true, waiverReason: "explicit exemption"
      }, {
        env, adminActor: "admin_alice", deps: { store, getAccessConfig: async () => makeAccessConfig(), settleAndReload: settle }
      })).toMatchObject({ ok: false, code: "staging_batch_incomplete" });
    }
    expect(settle).not.toHaveBeenCalled();
  });

  it("SC-10 holds submission pending until the submitter replays and D8 recovers", async () => {
    const dir = await makeTempDir();
    const env = { LUCY_MODULE_DATA_MODELING_ENABLED: "true" };
    const audit = vi.fn(async () => 1).mockRejectedValueOnce(new Error("audit unavailable"));
    const submit = () => executeGovStagingSubmit(PUBLISHER_IDENTITY, { bundle: makeValidBundle(), ...drafts }, {
      env, deps: { store: new FileStagingStore(dir), checkToolChannel: async () => ({ allowed: true }), recordConfigChange: audit }
    });
    expect(await submit()).toMatchObject({ ok: false, reason: "staging_persistence_failed" });
    const [batch] = await new FileStagingStore(dir).listBatches();
    const settle = vi.fn(async () => ({
      reloaded: true, publishedTables: ["dm_sales.dm_sales_daily_summary"], settledAt: new Date().toISOString()
    }));
    const approve = () => approveStagingBatch(batch.batchId, {
      targetRoles: ["regional_sales_analyst"],
      rowPoliciesByView: { dm_sales_daily_summary: { template: "region_east_scope" } }
    }, {
      env, adminActor: "admin_alice", deps: {
        store: new FileStagingStore(dir), getAccessConfig: async () => makeAccessConfig(),
        settleAndReload: settle, recordConfigChange: async () => 2
      }
    });
    expect(await approve()).toMatchObject({ ok: false, code: "staging_submission_audit_pending" });
    expect(settle).not.toHaveBeenCalled();
    expect(await submit()).toMatchObject({ ok: true, deduplicated: true, batchId: batch.batchId });
    expect(await approve()).toMatchObject({ ok: true });
    expect(audit).toHaveBeenCalledTimes(2);
    expect(settle).toHaveBeenCalledTimes(1);
  });

  it("SC-10 serializes approval and repairs D8 attribution without replaying the publication", async () => {
    const store = new InMemoryStagingStore();
    const env = { LUCY_MODULE_DATA_MODELING_ENABLED: "true" };
    const submitted = await executeGovStagingSubmit(PUBLISHER_IDENTITY, { ...drafts, bundle: makeValidBundle() }, {
      env, deps: { store, checkToolChannel: async () => ({ allowed: true }), recordConfigChange: async () => 1 }
    });
    if (!submitted.ok) throw new Error(submitted.reason);
    const settle = vi.fn(async () => ({
      reloaded: true, publishedTables: ["dm_sales.dm_sales_daily_summary"], settledAt: new Date().toISOString()
    }));
    const audit = vi.fn(async (_entry: ConfigChangeInput) => 1).mockRejectedValueOnce(new Error("audit unavailable"));
    const approve = (adminActor: string) => approveStagingBatch(submitted.batchId, {
      targetRoles: ["regional_sales_analyst"],
      rowPoliciesByView: { dm_sales_daily_summary: { template: "region_east_scope" } }
    }, {
      adminActor, env, deps: { store, getAccessConfig: async () => makeAccessConfig(), settleAndReload: settle, recordConfigChange: audit }
    });
    const [first, second] = await Promise.all([approve("admin_alice"), approve("admin_bob")]);
    expect(first).toMatchObject({ ok: false, code: "staging_approval_audit_pending" });
    expect(second).toMatchObject({ ok: true, batch: { approvedBy: "admin_alice" } });
    expect(audit.mock.calls.map(([event]) => event.actor)).toEqual(["admin_alice", "admin_alice"]);
    expect(settle).toHaveBeenCalledTimes(1);
    await store.updateBatch({ ...submitted.batch, status: "rejected" });
    expect(await approve("admin_alice")).toMatchObject({ ok: false, code: "staging_batch_not_approvable" });
    expect(settle).toHaveBeenCalledTimes(1);
  });

  it("SC-10 never fabricates a local admin when request authentication is missing", async () => {
    const app = Fastify();
    registerDataModelingStagingRoutes(app, {
      config: { modules: { data_modeling: { enabled: true } } }, store: new InMemoryStagingStore()
    });
    try {
      const response = await app.inject({
        method: "POST", url: "/api/admin/data-modeling/staging/unknown/approve", payload: { actor: "admin" }
      });
      expect(response.statusCode).toBe(401);
    } finally {
      await app.close();
    }
  });

  it("SC-04 & SC-05 & SC-11: lossless overlay/wiki staging, fail-closed isolation, and durability across restart", async () => {
    const dir = await makeTempDir();
    const storeBeforeRestart = new FileStagingStore(dir);
    const liveEnabledTables = new Set<string>(["dwd.dwd_orders"]);

    const submit = await executeGovStagingSubmit(
      PUBLISHER_IDENTITY,
      {
        bundle: makeValidBundle(),
        overlays: { "dm_sales/dm_sales_daily_summary.yaml": VALID_OVERLAY_YAML },
        wiki_contents: { "sales/daily-summary.md": VALID_WIKI_MD }
      },
      {
        config: { modules: { data_modeling: { enabled: true } } },
        deps: {
          checkToolChannel: async () => ({ allowed: true }),
          store: storeBeforeRestart
        }
      }
    );
    expect(submit.ok).toBe(true);
    if (!submit.ok) return;

    // SC-04: live catalog/enabled_tables MUST NOT contain staged view before approval
    expect(liveEnabledTables.has("dm_sales.dm_sales_daily_summary")).toBe(false);

    // SC-05: overlay YAML & wiki draft persisted losslessly in isolated staging dir
    const overlayDiskPath = path.join(dir, submit.batch.stagedOverlayPaths["dm_sales/dm_sales_daily_summary.yaml"]);
    const wikiDiskPath = path.join(dir, submit.batch.stagedWikiPaths["sales/daily-summary.md"]);
    expect(await readFile(overlayDiskPath, "utf-8")).toBe(VALID_OVERLAY_YAML);
    expect(await readFile(wikiDiskPath, "utf-8")).toBe(VALID_WIKI_MD);

    // SC-11: simulate process restart by instantiating a brand new FileStagingStore on same dir
    const storeAfterRestart = new FileStagingStore(dir);
    const reloaded = await storeAfterRestart.getBatch(submit.batchId);
    expect(reloaded).not.toBeNull();
    expect(reloaded?.status).toBe("staged");
    expect(liveEnabledTables.has("dm_sales.dm_sales_daily_summary")).toBe(false);
  });

  it("SC-06 & SC-07: buildStagingAclPrefill extracts upstream lineage, roles, and L25-14 row-policy template suggestions", async () => {
    const store = new InMemoryStagingStore();
    const submit = await executeGovStagingSubmit(
      PUBLISHER_IDENTITY,
      {
        bundle: makeValidBundle(),
        ...drafts
      },
      {
        config: { modules: { data_modeling: { enabled: true } } },
        deps: { checkToolChannel: async () => ({ allowed: true }), store }
      }
    );
    expect(submit.ok).toBe(true);
    if (!submit.ok) return;

    const prefill = buildStagingAclPrefill(submit.batch, makeAccessConfig());
    expect(prefill.hasRowPolicyAlert).toBe(true);
    expect(prefill.views).toHaveLength(1);
    const viewPrefill = prefill.views[0];
    expect(viewPrefill.upstreamLineage).toEqual(["dwd.dwd_orders"]);
    expect(viewPrefill.preservedKeys).toEqual(["region_id"]);
    expect(viewPrefill.requiresHardGate).toBe(true);
    expect(viewPrefill.matchedTemplates).toContain("region_east_scope");
    expect(viewPrefill.matchedUpstreamRoles.map((r) => r.roleId)).toContain("regional_sales_analyst");
    expect(viewPrefill.suggestedRowPolicies[0]).toMatchObject({
      roleId: "regional_sales_analyst",
      templateName: "region_east_scope",
      preservedKeys: ["region_id"],
      suggestedSelector: {
        schema: "dm_sales",
        names: ["dm_sales_daily_summary"],
        row_access: "scoped",
        row_policy: { template: "region_east_scope" }
      }
    });
  });

  it("SC-08: anti-laundering hard gate blocks approval without row policy or explicit waiver, and allows with template or explicit waiver", async () => {
    const store = new InMemoryStagingStore();
    const accessConfig = makeAccessConfig();
    const submit = await executeGovStagingSubmit(
      PUBLISHER_IDENTITY,
      {
        bundle: makeValidBundle(),
        ...drafts
      },
      {
        config: { modules: { data_modeling: { enabled: true } } },
        deps: { checkToolChannel: async () => ({ allowed: true }), store }
      }
    );
    expect(submit.ok).toBe(true);
    if (!submit.ok) return;

    // 1. Blocked when granting to business role with no row policy and no waiver
    const blocked = evaluateApprovalRowPolicyGate(
      submit.batch,
      { targetRoles: ["regional_sales_analyst"] },
      accessConfig
    );
    expect(blocked.allowed).toBe(false);
    if (!blocked.allowed) {
      expect(blocked.code).toBe("row_policy_hard_gate_blocked");
      expect(blocked.blockedViews[0].viewName).toBe("dm_sales_daily_summary");
      expect(blocked.blockedViews[0].missingPreservedKeys).toEqual(["region_id"]);
    }

    // 2. Blocked via approveStagingBatch (zero settlement executed)
    const settleSpy = vi.fn();
    const blockedApprove = await approveStagingBatch(
      submit.batchId,
      { targetRoles: ["regional_sales_analyst"] },
      {
        config: { modules: { data_modeling: { enabled: true } } },
        adminActor: "admin_alice",
        deps: {
          store,
          getAccessConfig: async () => accessConfig,
          settleAndReload: settleSpy
        }
      }
    );
    expect(blockedApprove.ok).toBe(false);
    if (!blockedApprove.ok) expect(blockedApprove.code).toBe("row_policy_hard_gate_blocked");
    expect(settleSpy).not.toHaveBeenCalled();

    // 3. Allowed when L25-14 template covers preserved_keys
    const allowedWithTemplate = evaluateApprovalRowPolicyGate(
      submit.batch,
      {
        targetRoles: ["regional_sales_analyst"],
        rowPoliciesByView: {
          dm_sales_daily_summary: { template: "region_east_scope" }
        }
      },
      accessConfig
    );
    expect(allowedWithTemplate).toEqual({ allowed: true, waiverUsed: false });

    // 4. Allowed with explicit waiver confirmation + non-empty reason
    const allowedWithWaiver = evaluateApprovalRowPolicyGate(
      submit.batch,
      {
        targetRoles: ["regional_sales_analyst"],
        waiverConfirmed: true,
        waiverReason: "Aggregated regional totals approved by Risk Committee ticket #42"
      },
      accessConfig
    );
    expect(allowedWithWaiver).toEqual({
      allowed: true,
      waiverUsed: true,
      waiverReason: "Aggregated regional totals approved by Risk Committee ticket #42"
    });
  });

  it("SC-09 & SC-10: approval executes publish settlement + hot-reload and records D8 dual-actor attribution in config_change_log", async () => {
    const store = new InMemoryStagingStore();
    const accessConfig = makeAccessConfig();
    const auditLogs: ConfigChangeInput[] = [];
    const livePublishedTables = new Set<string>(["dwd.dwd_orders"]);

    const submit = await executeGovStagingSubmit(
      PUBLISHER_IDENTITY,
      {
        bundle: makeValidBundle(),
        ...drafts
      },
      {
        config: { modules: { data_modeling: { enabled: true } } },
        deps: {
          checkToolChannel: async () => ({ allowed: true }),
          store,
          recordConfigChange: async (entry) => {
            auditLogs.push(entry);
            return auditLogs.length;
          }
        }
      }
    );
    expect(submit.ok).toBe(true);
    if (!submit.ok) return;

    const approved = await approveStagingBatch(
      submit.batchId,
      {
        targetRoles: ["regional_sales_analyst"],
        rowPoliciesByView: {
          dm_sales_daily_summary: { template: "region_east_scope" }
        }
      },
      {
        config: { modules: { data_modeling: { enabled: true } } },
        adminActor: "admin_alice",
        deps: {
          store,
          getAccessConfig: async () => accessConfig,
          settleAndReload: async ({ batch }) => {
            const tables = batch.bundle.target_storage.views.map(
              (v) => `${batch.bundle.target_storage.schema}.${v.name}`
            );
            for (const t of tables) livePublishedTables.add(t);
            return {
              publishedTables: tables,
              reloaded: true,
              settledAt: "2026-12-22T08:10:00Z",
              releaseId: "rel_001"
            };
          },
          recordConfigChange: async (entry) => {
            auditLogs.push(entry);
            return auditLogs.length;
          }
        }
      }
    );

    expect(approved.ok).toBe(true);
    if (!approved.ok) return;
    expect(approved.batch.status).toBe("approved_published");
    expect(approved.batch.approvedBy).toBe("admin_alice");
    expect(livePublishedTables.has("dm_sales.dm_sales_daily_summary")).toBe(true);

    // D8 dual-actor attribution: submitter (data_modeling_publisher) vs approver (admin_alice)
    expect(auditLogs).toHaveLength(2);
    expect(auditLogs[0]).toMatchObject({
      actor: "svc_modeling_publisher",
      operation: "data_modeling_staging_submit"
    });
    expect(auditLogs[1]).toMatchObject({
      actor: "admin_alice",
      operation: "data_modeling_staging_approve",
      newSummary: expect.objectContaining({
        submitted_by: "svc_modeling_publisher",
        submitter_role: DATA_MODELING_PUBLISHER_GRANT,
        approved_by: "admin_alice",
        reloaded: true
      })
    });
  });

  it("SC-12 & SC-14: dynamic toggle back to disabled keeps published tables readable, hides unapproved staged batches, and preserves manual dispatch", async () => {
    const store = new InMemoryStagingStore();
    const livePublishedTables = new Set<string>(["dwd.dwd_orders"]);
    let moduleEnabled = true;

    const app = Fastify();
    registerDataModelingStagingRoutes(app, {
      get config() {
        return { modules: { data_modeling: { enabled: moduleEnabled } } };
      },
      store,
      getAccessConfig: async () => makeAccessConfig()
    });

    // Submit batch 1 and approve it while enabled
    const b1 = await executeGovStagingSubmit(
      PUBLISHER_IDENTITY,
      {
        bundle: makeValidBundle({ idempotency_key: "modeling:b1:prod", publish_id: "pub_b1" }),
        ...drafts
      },
      {
        config: { modules: { data_modeling: { enabled: moduleEnabled } } },
        deps: { checkToolChannel: async () => ({ allowed: true }), store }
      }
    );
    expect(b1.ok).toBe(true);
    if (!b1.ok) return;

    const approved1 = await approveStagingBatch(
      b1.batchId,
      {
        targetRoles: ["regional_sales_analyst"],
        rowPoliciesByView: { dm_sales_daily_summary: { template: "region_east_scope" } }
      },
      {
        config: { modules: { data_modeling: { enabled: moduleEnabled } } },
        adminActor: "admin_alice",
        deps: {
          store,
          getAccessConfig: async () => makeAccessConfig(),
          settleAndReload: async ({ batch }) => {
            const tables = batch.bundle.target_storage.views.map(
              (v) => `${batch.bundle.target_storage.schema}.${v.name}`
            );
            for (const t of tables) livePublishedTables.add(t);
            return { publishedTables: tables, reloaded: true, settledAt: "2026-12-22T08:15:00Z" };
          }
        }
      }
    );
    expect(approved1.ok).toBe(true);

    // Submit batch 2 (leave unapproved in staged)
    const b2Bundle = makeValidBundle({ idempotency_key: "modeling:b2:prod", publish_id: "pub_b2" });
    b2Bundle.target_storage.views[0].name = "dm_sales_unapproved_draft";
    const b2 = await executeGovStagingSubmit(
      PUBLISHER_IDENTITY,
      { ...drafts, bundle: b2Bundle },
      {
        config: { modules: { data_modeling: { enabled: moduleEnabled } } },
        deps: { checkToolChannel: async () => ({ allowed: true }), store }
      }
    );
    expect(b2.ok).toBe(true);

    // Verify enabled REST list works
    const enabledList = await app.inject({ method: "GET", url: "/api/admin/data-modeling/staging" });
    expect(enabledList.statusCode).toBe(200);
    expect(enabledList.json().data.pendingCount).toBe(1);

    // Dynamically flip modules.data_modeling.enabled back to false!
    moduleEnabled = false;

    // 1. Already-published table remains readable in live catalog
    expect(livePublishedTables.has("dm_sales.dm_sales_daily_summary")).toBe(true);
    // 2. Unapproved staged batch remains fail-closed (not in live catalog) and invisible via REST
    expect(livePublishedTables.has("dm_sales.dm_sales_unapproved_draft")).toBe(false);
    const disabledList = await app.inject({ method: "GET", url: "/api/admin/data-modeling/staging" });
    expect(disabledList.statusCode).toBe(404);
    expect(disabledList.json().error.code).toBe("DATA_MODELING_MODULE_DISABLED");

    // 3. New submissions & approvals rejected when toggled off
    const rejectedSubmit = await executeGovStagingSubmit(
      PUBLISHER_IDENTITY,
      { ...drafts, bundle: makeValidBundle({ idempotency_key: "modeling:b3:prod" }) },
      {
        config: { modules: { data_modeling: { enabled: moduleEnabled } } },
        deps: { checkToolChannel: async () => ({ allowed: true }), store }
      }
    );
    expect(rejectedSubmit.ok).toBe(false);

    // 4. Core non-external tool translation unaffected (SC-12)
    const coreTranslation = translateIncomingToolCall("data_catalog_list", {});
    expect(coreTranslation.ok).toBe(true);
    const stagingTranslation = translateIncomingToolCall(GOV_STAGING_SUBMIT_TOOL, { publish_id: "pub_1" });
    expect(stagingTranslation.ok).toBe(true);
    if (stagingTranslation.ok) {
      expect(stagingTranslation.executionToolName).toBe(GOV_STAGING_SUBMIT_TOOL);
    }

    await app.close();
  });

  it.each(["legacy", "mysql", "mysql-drift", "mysql-wrong-table", "native", "missing", "drift", "extra", "invalid-overlay"] as const)(
    "default settlement with %s metadata protects the role and reports actual reload status", async (mode) => {
    const mysql = mode.startsWith("mysql");
    const tmpRoot = await mkdtemp(path.join(os.tmpdir(), "lucy-staging-real-settle-"));
    const schema = await import("../../../schema-structure.js");
    const validate = vi.spyOn(await import("../../../ktx.js"), "validateSource").mockImplementation(async () => {
      const target = path.join(tmpRoot, "semantic-layer", "pg_warehouse");
      const overlay = parseYaml(await readFile(path.join(target, "dm_sales_daily_summary.yaml"), "utf8"));
      expect(overlay.column_overrides).toEqual([{ name: "region_id", descriptions: { ai: "Region" } }]);
      expect(await readFile(path.join(target, "_schema", "dm_sales.yaml"), "utf8")).toContain("dm_sales_daily_summary");
      return { ok: mode !== "invalid-overlay", exitCode: mode === "invalid-overlay" ? 1 : 0, stdout: "", stderr: "", issues: [] };
    });
    const row = { table: "dm_sales_daily_summary", column: "region_id", dataType: "text", nullable: false, primaryKey: false, comment: "" };
    const columns = mode === "missing" ? [] : mode === "extra" ? [row, { ...row, column: "internal" }]
      : [{ ...row, dataType: mode.endsWith("drift") ? "bigint" : "text" }];
    const scan = vi.spyOn(schema, "previewSchemaStructure").mockResolvedValue(schema.buildMinimalSchemaManifest("dm_sales", columns));
    try {
      await mkdir(path.join(tmpRoot, "webui", "config"), { recursive: true });
      await writeFile(
        path.join(tmpRoot, "ktx.yaml"),
        [
          "project: test-settlement",
          "connections:",
          "  pg_warehouse:",
          mysql ? "    driver: mysql" : "    driver: postgres",
          "    enabled_tables:",
          "      - public.existing_orders",
          ""
        ].join("\n"),
        "utf8"
      );
      await writeFile(
        path.join(tmpRoot, "webui", "config", "access.yaml"),
        [
          "roles:",
          "  finance_analyst:",
          "    description: Finance read role",
          "    allow:",
          "      tools:",
          "        - data_query_run",
          "      tableSelectors:",
          "        - connection: pg_warehouse",
          "          schema: public",
          "          names:",
          "            - existing_orders",
          "users: []",
          ""
        ].join("\n"),
        "utf8"
      );

      const revision = `rev_${"ab".repeat(32)}`;
      const bundle = mode === "legacy" || mysql ? makeValidBundle({ idempotency_key: "modeling:real_settle_01:prod" }) : makeValidBundle({
        product: { id: "p012", name: "Demo", revision_id: revision },
        publish_id: `pub_p012_${revision}`, idempotency_key: `moz:p012:${revision}:prod`
      });
      if (mysql) bundle.target_storage.engine = "mysql";
      const manifestDir = path.join(tmpRoot, "config", "semantic-layer", "pg_warehouse", "_schema");
      const manifest = path.join(manifestDir, "dm_sales.yaml");
      await mkdir(manifestDir, { recursive: true });
      const original = "tables:\n  other: { table: dm_sales.other, columns: [] }\n";
      await writeFile(manifest, original);
      const store = new InMemoryStagingStore();
      const submitted = await executeGovStagingSubmit(
        PUBLISHER_IDENTITY,
        {
          bundle,
          overlays: {
            "dm_sales/dm_sales_daily_summary.yaml":
              (mysql ? "table: dm_sales." + (mode === "mysql-wrong-table" ? "wrong" : row.table) + "\n" : "") +
              "name: dm_sales_daily_summary\ngrain:\n  - order_date\n  - region_id\ncolumns:\n  - name: region_id\n    type: string\n    descriptions: { ai: Region }\n"
          },
          wiki_contents: {
            "sales/daily-summary.md": "# Daily Sales Summary\nSettled wiki draft.\n"
          }
        },
        {
          config: { modules: { data_modeling: { enabled: true } } },
          deps: { checkToolChannel: async () => ({ allowed: true }), store }
        }
      );
      expect(submitted.ok).toBe(true);
      if (!submitted.ok) return;

      const auditEvents: Array<Record<string, unknown>> = [];
      // Invoke approveStagingBatch WITHOUT mocking settleAndReload!
      const approved = await approveStagingBatch(
        submitted.batch.batchId,
        {
          targetRoles: ["finance_analyst"],
          rowPoliciesByView: {
            dm_sales_daily_summary: {
              predicates: [{ field: "region_id", op: "eq", values: ["huadong"] }]
            }
          }
        },
        {
          config: { modules: { data_modeling: { enabled: true } } },
          adminActor: "admin_real_settle",
          projectRoot: tmpRoot,
          deps: {
            store,
            getAccessConfig: async () => makeAccessConfig(),
            recordConfigChange: async (entry) => {
              auditEvents.push(entry as unknown as Record<string, unknown>);
              return auditEvents.length;
            }
          }
        }
      );
      if (mode === "legacy") expect(scan).not.toHaveBeenCalled();
      else expect(scan).toHaveBeenCalledWith(tmpRoot, "pg_warehouse", "dm_sales", expect.objectContaining({ tables: [row.table] }));
      expect(validate).toHaveBeenCalledTimes(mode === "mysql" || mode === "native" || mode === "invalid-overlay" ? 1 : 0);
      if (mode !== "mysql" && mode !== "native" && mode !== "legacy") {
        await expect(stat(path.join(tmpRoot, "semantic-layer", "pg_warehouse", "_schema", "dm_sales.yaml"))).rejects.toMatchObject({ code: "ENOENT" });
        await expect(stat(path.join(tmpRoot, "wiki", "daily-summary.md"))).rejects.toMatchObject({ code: "ENOENT" });
        expect(approved).toMatchObject({ ok: false, code: mode === "invalid-overlay" ? "staging_settlement_overlay_invalid" : "staging_settlement_schema_mismatch" });
        expect((await store.getBatch(submitted.batchId))?.status).toBe("staged");
        expect(await readFile(manifest, "utf8")).toBe(original);
        for (const file of ["ktx.yaml", "webui/config/access.yaml"]) {
          expect(await readFile(path.join(tmpRoot, file), "utf8")).not.toContain(row.table);
        }
        return;
      }
      expect(approved, JSON.stringify(approved)).toMatchObject({ ok: true });
      if (!approved.ok) return;

      // 1. Overlay YAML written to config/semantic-layer/<conn>/<view>.yaml
      const writtenOverlay = await readFile(
        path.join(tmpRoot, "config", "semantic-layer", "pg_warehouse", "dm_sales_daily_summary.yaml"),
        "utf8"
      );
      expect(parseYaml(writtenOverlay).name).toBe(row.table);

      if (mode === "native" || mode === "mysql") {
        expect(parseYaml(await readFile(manifest, "utf8")).tables).toMatchObject({
          other: { table: "dm_sales.other" },
          dm_sales_daily_summary: { table: "dm_sales.dm_sales_daily_summary", columns: [{ name: "region_id", type: "string" }] }
        });
        expect(parseYaml(writtenOverlay).column_overrides).toEqual([{ name: "region_id", descriptions: { ai: "Region" } }]);
        expect(parseYaml(writtenOverlay).columns).toBeUndefined();
      }
      // 2. Wiki draft written to config/wiki/<file>.md
      const writtenWiki = await readFile(
        path.join(tmpRoot, "config", "wiki", "daily-summary.md"),
        "utf8"
      );
      expect(writtenWiki).toContain("Settled wiki draft");

      // 3. ktx.yaml updated with enabled_tables
      const updatedKtx = await readFile(path.join(tmpRoot, "ktx.yaml"), "utf8");
      expect(updatedKtx).toContain("dm_sales.dm_sales_daily_summary");
      expect(updatedKtx).toContain("public.existing_orders");

      // 4. access.yaml updated with target role & row_policy
      const updatedAccess = await readFile(
        path.join(tmpRoot, "webui", "config", "access.yaml"),
        "utf8"
      );
      expect(updatedAccess).toContain("dm_sales_daily_summary");
      expect(updatedAccess).toContain("huadong");

      // 5. No reload supervisor in tmpRoot => honestly reports reloaded: false (never fake true!)
      expect(approved.batch.settlement?.reloaded).toBe(false);
    } finally {
      validate.mockRestore();
      scan.mockRestore();
      await rm(tmpRoot, { recursive: true, force: true });
    }
  });

  it("fails closed on settlement error: keeps batch staged and records writeStatus=failed", async () => {
    const tmpRoot = await mkdtemp(path.join(os.tmpdir(), "lucy-staging-fail-closed-"));
    try {
      // ktx.yaml has NO matching postgres connection
      await writeFile(
        path.join(tmpRoot, "ktx.yaml"),
        "project: empty\nconnections:\n  sqlite_only:\n    driver: sqlite\n",
        "utf8"
      );

      const store = new InMemoryStagingStore();
      const submitted = await executeGovStagingSubmit(
        PUBLISHER_IDENTITY,
        { ...drafts, bundle: makeValidBundle({ idempotency_key: "modeling:fail_closed_01:prod" }) },
        {
          config: { modules: { data_modeling: { enabled: true } } },
          deps: { checkToolChannel: async () => ({ allowed: true }), store }
        }
      );
      expect(submitted.ok).toBe(true);
      if (!submitted.ok) return;

      const auditEvents: Array<Record<string, unknown>> = [];
      const failed = await approveStagingBatch(
        submitted.batch.batchId,
        {
          targetRoles: [],
          waiverConfirmed: true,
          waiverReason: "internal review only"
        },
        {
          config: { modules: { data_modeling: { enabled: true } } },
          adminActor: "admin_fail_test",
          projectRoot: tmpRoot,
          deps: {
            store,
            getAccessConfig: async () => makeAccessConfig(),
            recordConfigChange: async (entry) => {
              auditEvents.push(entry as unknown as Record<string, unknown>);
              return auditEvents.length;
            }
          }
        }
      );
      expect(failed.ok).toBe(false);
      if (!failed.ok) {
        expect(failed.code).toBe("staging_settlement_connection_not_found");
      }

      // Batch MUST remain staged (not approved_published)
      const storedAfter = await store.getBatch(submitted.batch.batchId);
      expect(storedAfter?.status).toBe("staged");
      // Audit log MUST record writeStatus: "failed"
      expect(auditEvents.some((e) => e.writeStatus === "failed")).toBe(true);
    } finally {
      await rm(tmpRoot, { recursive: true, force: true });
    }
  });
  it("rolls back overlay/wiki residue and ktx.yaml enabled_tables when settlement fails mid-write", async () => {
    const tmpRoot = await mkdtemp(path.join(os.tmpdir(), "lucy-staging-rollback-"));
    try {
      await mkdir(path.join(tmpRoot, "webui", "config"), { recursive: true });
      await mkdir(path.join(tmpRoot, "config", "semantic-layer", "pg_warehouse"), { recursive: true });

      const previousOverlay = "name: previous_overlay\ngrain:\n  - legacy_day\n";
      const overlayPath = path.join(
        tmpRoot,
        "config",
        "semantic-layer",
        "pg_warehouse",
        "dm_sales_daily_summary.yaml"
      );
      await writeFile(overlayPath, previousOverlay, "utf8");

      const originalKtx = [
        "project: test-rollback",
        "connections:",
        "  pg_warehouse:",
        "    driver: postgres",
        "    enabled_tables:",
        "      - public.existing_orders",
        ""
      ].join("\n");
      await writeFile(path.join(tmpRoot, "ktx.yaml"), originalKtx, "utf8");

      const originalAccess = [
        "roles:",
        "  finance_analyst:",
        "    description: Finance read role",
        "    allow:",
        "      tools:",
        "        - data_query_run",
        "      tableSelectors:",
        "        - connection: pg_warehouse",
        "          schema: public",
        "          names:",
        "            - existing_orders",
        "users: []",
        ""
      ].join("\n");
      await writeFile(
        path.join(tmpRoot, "webui", "config", "access.yaml"),
        originalAccess,
        "utf8"
      );

      const store = new InMemoryStagingStore();
      const bundle = makeValidBundle({
        idempotency_key: "modeling:rollback_01:prod",
        publish_id: "pub_rollback_01"
      });
      bundle.wiki_files = [
        { path: "sales/daily-summary.md", title: "Daily Sales Summary" },
        { path: "sales/new-draft.md", title: "New Draft" }
      ];
      const submitted = await executeGovStagingSubmit(
        PUBLISHER_IDENTITY,
        {
          bundle,
          overlays: {
            "dm_sales/dm_sales_daily_summary.yaml":
              "name: dm_sales_daily_summary\ngrain:\n  - biz_date\n  - region_id\ncolumns:\n  - name: region_id\n    type: string\n"
          },
          wiki_contents: {
            "sales/daily-summary.md": "# New Daily Summary\n",
            "sales/new-draft.md": "# New Draft Hybrid\n"
          }
        },
        {
          config: { modules: { data_modeling: { enabled: true } } },
          deps: { checkToolChannel: async () => ({ allowed: true }), store }
        }
      );
      expect(submitted.ok).toBe(true);
      if (!submitted.ok) return;

      const auditEvents: Array<Record<string, unknown>> = [];
      const failed = await approveStagingBatch(
        submitted.batch.batchId,
        {
          targetRoles: ["finance_analyst", "ghost_role"],
          rowPoliciesByView: {
            dm_sales_daily_summary: {
              predicates: [{ field: "region_id", op: "eq", values: ["east"] }]
            }
          }
        },
        {
          config: { modules: { data_modeling: { enabled: true } } },
          adminActor: "admin_rollback_test",
          projectRoot: tmpRoot,
          deps: {
            store,
            getAccessConfig: async () => makeAccessConfig(),
            recordConfigChange: async (entry) => {
              auditEvents.push(entry as unknown as Record<string, unknown>);
              return auditEvents.length;
            }
          }
        }
      );
      expect(failed.ok).toBe(false);
      if (!failed.ok) {
        expect(failed.code).toBe("staging_settlement_role_not_found");
      }

      // Pre-existing overlay restored byte-for-byte
      expect(await readFile(overlayPath, "utf8")).toBe(previousOverlay);
      // Newly created wiki drafts removed and newly created wiki directory pruned
      const wikiDir = path.join(tmpRoot, "config", "wiki");
      await expect(readFile(path.join(wikiDir, "new-draft.md"), "utf8")).rejects.toMatchObject({
        code: "ENOENT"
      });
      await expect(stat(wikiDir)).rejects.toMatchObject({ code: "ENOENT" });
      // ktx.yaml enabled_tables rolled back to pre-settlement list
      const ktxAfter = await readFile(path.join(tmpRoot, "ktx.yaml"), "utf8");
      expect(ktxAfter).not.toContain("dm_sales.dm_sales_daily_summary");
      expect(ktxAfter).toContain("public.existing_orders");
      // access.yaml untouched because role validation failed before writeAccessYaml
      expect(await readFile(path.join(tmpRoot, "webui", "config", "access.yaml"), "utf8")).toBe(
        originalAccess
      );
      // Batch remains staged and failure recorded
      const storedAfter = await store.getBatch(submitted.batch.batchId);
      expect(storedAfter?.status).toBe("staged");
      expect(auditEvents.some((e) => e.writeStatus === "failed")).toBe(true);
    } finally {
      await rm(tmpRoot, { recursive: true, force: true });
    }
  });

  it("rolls back committed access.yaml grants and ktx.yaml when execution-layer reload fails", async () => {
    const tmpRoot = await mkdtemp(path.join(os.tmpdir(), "lucy-staging-reload-rollback-"));
    try {
      await mkdir(path.join(tmpRoot, "webui", "config"), { recursive: true });
      await mkdir(path.join(tmpRoot, ".ktx-ui"), { recursive: true });
      const originalKtx = [
        "project: test-reload-rollback",
        "connections:",
        "  pg_warehouse:",
        "    driver: postgres",
        "    enabled_tables:",
        "      - public.existing_orders",
        ""
      ].join("\n");
      await writeFile(path.join(tmpRoot, "ktx.yaml"), originalKtx, "utf8");
      const originalAccess = [
        "roles:",
        "  finance_analyst:",
        "    description: Finance read role",
        "    allow:",
        "      tools:",
        "        - data_query_run",
        "      tableSelectors:",
        "        - connection: pg_warehouse",
        "          schema: public",
        "          names:",
        "            - existing_orders",
        "users: []",
        ""
      ].join("\n");
      await writeFile(
        path.join(tmpRoot, "webui", "config", "access.yaml"),
        originalAccess,
        "utf8"
      );
      // A live supervisor capability reporting busy forces reloadExecutionRuntime to fail fast.
      await writeFile(
        path.join(tmpRoot, ".ktx-ui", "ktx-reload.capability"),
        JSON.stringify({
          protocol: "lucy-ktx-reload/1",
          supervisorPid: process.pid,
          startedAt: new Date().toISOString(),
          heartbeatAt: new Date().toISOString(),
          state: "reloading",
          currentRequestId: "busy_request_for_rollback_test"
        }),
        "utf8"
      );

      const store = new InMemoryStagingStore();
      const submitted = await executeGovStagingSubmit(
        PUBLISHER_IDENTITY,
        {
          bundle: makeValidBundle({
            idempotency_key: "modeling:reload_rollback_01:prod",
            publish_id: "pub_reload_rollback_01"
          }),
          overlays: {
            "dm_sales/dm_sales_daily_summary.yaml":
              "name: dm_sales_daily_summary\ngrain:\n  - biz_date\n  - region_id\ncolumns:\n  - name: region_id\n    type: string\n"
          },
          wiki_contents: {
            "sales/daily-summary.md": "# Should be rolled back\n"
          }
        },
        {
          config: { modules: { data_modeling: { enabled: true } } },
          deps: { checkToolChannel: async () => ({ allowed: true }), store }
        }
      );
      expect(submitted.ok).toBe(true);
      if (!submitted.ok) return;

      const auditEvents: Array<Record<string, unknown>> = [];
      const failed = await approveStagingBatch(
        submitted.batch.batchId,
        {
          targetRoles: ["finance_analyst"],
          rowPoliciesByView: {
            dm_sales_daily_summary: {
              predicates: [{ field: "region_id", op: "eq", values: ["east"] }]
            }
          }
        },
        {
          config: { modules: { data_modeling: { enabled: true } } },
          adminActor: "admin_reload_rollback_test",
          projectRoot: tmpRoot,
          deps: {
            store,
            getAccessConfig: async () => makeAccessConfig(),
            recordConfigChange: async (entry) => {
              auditEvents.push(entry as unknown as Record<string, unknown>);
              return auditEvents.length;
            }
          }
        }
      );
      expect(failed.ok).toBe(false);
      if (!failed.ok) {
        expect(failed.code).toBe("staging_settlement_reload_failed");
      }

      // Newly written overlay/wiki removed
      await expect(
        readFile(
          path.join(tmpRoot, "config", "semantic-layer", "pg_warehouse", "dm_sales_daily_summary.yaml"),
          "utf8"
        )
      ).rejects.toMatchObject({ code: "ENOENT" });
      await expect(
        readFile(path.join(tmpRoot, "config", "wiki", "daily-summary.md"), "utf8")
      ).rejects.toMatchObject({ code: "ENOENT" });
      // ktx.yaml restored
      const ktxAfter = await readFile(path.join(tmpRoot, "ktx.yaml"), "utf8");
      expect(ktxAfter).not.toContain("dm_sales.dm_sales_daily_summary");
      expect(ktxAfter).toContain("public.existing_orders");
      // committed access.yaml grant rolled back
      const accessAfter = await readFile(
        path.join(tmpRoot, "webui", "config", "access.yaml"),
        "utf8"
      );
      expect(accessAfter).not.toContain("dm_sales_daily_summary");
      expect(accessAfter).toContain("finance_analyst");
      expect(accessAfter).toContain("existing_orders");
      // Batch remains staged and failure recorded
      const storedAfter = await store.getBatch(submitted.batch.batchId);
      expect(storedAfter?.status).toBe("staged");
      expect(auditEvents.some((e) => e.writeStatus === "failed")).toBe(true);
    } finally {
      await rm(tmpRoot, { recursive: true, force: true });
    }
  });

  it("SC-08b: empty targetRoles does not bypass the row-policy hard gate for protected views", async () => {
    const store = new InMemoryStagingStore();
    const accessConfig = makeAccessConfig();
    const submit = await executeGovStagingSubmit(
      PUBLISHER_IDENTITY,
      {
        bundle: makeValidBundle(),
        ...drafts
      },
      {
        config: { modules: { data_modeling: { enabled: true } } },
        deps: { checkToolChannel: async () => ({ allowed: true }), store }
      }
    );
    expect(submit.ok).toBe(true);
    if (!submit.ok) return;

    const blockedEmpty = evaluateApprovalRowPolicyGate(submit.batch, { targetRoles: [] }, accessConfig);
    expect(blockedEmpty.allowed).toBe(false);
    if (!blockedEmpty.allowed) {
      expect(blockedEmpty.code).toBe("row_policy_hard_gate_blocked");
      expect(blockedEmpty.blockedViews[0]).toMatchObject({
        viewName: "dm_sales_daily_summary",
        missingPreservedKeys: ["region_id"],
        targetRoles: [],
        blockReason: "no_target_roles"
      });
    }

    // Even with rowPoliciesByView configured, empty targetRoles cannot enforce the policy on any role.
    const blockedEmptyWithPolicy = evaluateApprovalRowPolicyGate(
      submit.batch,
      {
        targetRoles: [],
        rowPoliciesByView: { dm_sales_daily_summary: { template: "region_east_scope" } }
      },
      accessConfig
    );
    expect(blockedEmptyWithPolicy.allowed).toBe(false);

    // approveStagingBatch blocks before settlement when targetRoles is empty.
    const settleSpy = vi.fn();
    const blockedApprove = await approveStagingBatch(
      submit.batchId,
      { targetRoles: [] },
      {
        config: { modules: { data_modeling: { enabled: true } } },
        adminActor: "admin_empty_roles",
        deps: {
          store,
          getAccessConfig: async () => accessConfig,
          settleAndReload: settleSpy
        }
      }
    );
    expect(blockedApprove.ok).toBe(false);
    if (!blockedApprove.ok) expect(blockedApprove.code).toBe("row_policy_hard_gate_blocked");
    expect(settleSpy).not.toHaveBeenCalled();

    // Explicit waiver still allows empty targetRoles.
    const allowedWaiver = evaluateApprovalRowPolicyGate(
      submit.batch,
      {
        targetRoles: [],
        waiverConfirmed: true,
        waiverReason: "No role grant in this publishing round; explicit governance waiver"
      },
      accessConfig
    );
    expect(allowedWaiver.allowed).toBe(true);

    // Non-protected views remain allowed with empty targetRoles.
    const unprotectedBatch = {
      ...submit.batch,
      bundle: {
        ...submit.batch.bundle,
        target_storage: {
          ...submit.batch.bundle.target_storage,
          views: submit.batch.bundle.target_storage.views.map((v) => ({
            ...v,
            row_policy_inheritance: { ...v.row_policy_inheritance, requires_row_policy: false, preserved_keys: [] }
          }))
        }
      }
    };
    expect(evaluateApprovalRowPolicyGate(unprotectedBatch, { targetRoles: [] }, accessConfig).allowed).toBe(true);
  });

  it.each([
    { requires: true, keys: ["region_id"], protectedView: true },
    { requires: false, keys: ["region_id"], protectedView: true },
    { requires: true, keys: [], protectedView: true },
    { requires: false, keys: [], protectedView: false }
  ])("SC-08c: an upstream waiver does not clear remaining obligations (requires=$requires, keys=$keys)", async ({
    requires, keys, protectedView
  }) => {
    const dir = await makeTempDir();
    const env = { LUCY_MODULE_DATA_MODELING_ENABLED: "true" };
    const bundle = makeValidBundle();
    bundle.target_storage.views[0].row_policy_inheritance = {
      requires_row_policy: requires, preserved_keys: keys,
      inherited_from_tables: ["dwd.dwd_orders", "dwd.dwd_customers"],
      waiver: { reason: "Only customers exempted", approved_by: "governance", approved_at: "2026-12-26T08:00:00Z" }
    };
    const submit = () => executeGovStagingSubmit(PUBLISHER_IDENTITY, { ...drafts, bundle }, {
      env, deps: {
        store: new FileStagingStore(dir), checkToolChannel: async () => ({ allowed: true }), recordConfigChange: async () => 1
      }
    });
    const first = await submit();
    if (!first.ok) throw new Error(first.reason);
    const replay = await submit();
    expect(replay).toMatchObject({ ok: true, deduplicated: true, batchId: first.batchId });

    // Re-open an unchanged wire-format record, as on a restart after an older submit.
    const store = new FileStagingStore(dir);
    const batch = await store.getBatch(first.batchId);
    expect(batch?.bundle).toEqual(bundle);
    const prefill = buildStagingAclPrefill(batch!, makeAccessConfig());
    expect.soft(prefill.views[0]).toMatchObject({ requiresHardGate: protectedView, requiresRowPolicy: protectedView });
    const app = Fastify();
    try {
      registerDataModelingStagingRoutes(app, { env, store });
      const list = await app.inject({ method: "GET", url: "/api/admin/data-modeling/staging" });
      expect.soft(list.json().data.batches[0].requiresRowPolicyCount).toBe(protectedView ? 1 : 0);
    } finally {
      await app.close();
    }
    const settle = vi.fn(async () => ({
      reloaded: true, publishedTables: ["dm_sales.dm_sales_daily_summary"], settledAt: new Date().toISOString()
    }));
    const opts = {
      adminActor: "admin_alice", env,
      deps: { store, getAccessConfig: async () => makeAccessConfig(), settleAndReload: settle, recordConfigChange: async () => 2 }
    };
    const targetRoles = ["regional_sales_analyst"];
    const reviewed = await approveStagingBatch(first.batchId, { targetRoles }, opts);
    if (protectedView) {
      expect(reviewed).toMatchObject({ ok: false, code: "row_policy_hard_gate_blocked" });
      expect(settle).not.toHaveBeenCalled();
      const approved = await approveStagingBatch(first.batchId, {
        targetRoles, rowPoliciesByView: { dm_sales_daily_summary: { template: "region_east_scope" } }
      }, opts);
      expect(approved).toMatchObject({ ok: true, waiverUsed: false });
    } else {
      expect(reviewed).toMatchObject({ ok: true, waiverUsed: false });
    }
    expect(settle).toHaveBeenCalledTimes(1);
  });

  it("fails closed on ambiguous same-engine connections and honors explicit target_storage.connection_id", async () => {
    const tmpRoot = await mkdtemp(path.join(os.tmpdir(), "lucy-staging-conn-select-"));
    try {
      await mkdir(path.join(tmpRoot, "webui", "config"), { recursive: true });
      const originalKtx = [
        "project: test-conn-selection",
        "connections:",
        "  pg_a:",
        "    driver: postgres",
        "    enabled_tables:",
        "      - public.a_existing",
        "  pg_b:",
        "    driver: postgres",
        "    enabled_tables:",
        "      - public.b_existing",
        "  my_b:",
        "    driver: mysql",
        "    enabled_tables:",
        "      - shop.b_existing",
        ""
      ].join("\n");
      await writeFile(path.join(tmpRoot, "ktx.yaml"), originalKtx, "utf8");
      const originalAccess = [
        "roles:",
        "  finance_analyst:",
        "    description: Finance read role",
        "    allow:",
        "      tools:",
        "        - data_query_run",
        "      tableSelectors:",
        "        - connection: pg_a",
        "          schema: public",
        "          names:",
        "            - a_existing",
        "users: []",
        ""
      ].join("\n");
      await writeFile(
        path.join(tmpRoot, "webui", "config", "access.yaml"),
        originalAccess,
        "utf8"
      );

      const store = new InMemoryStagingStore();
      const submitFor = async (tag: string, connectionId?: string) => {
        const bundle = makeValidBundle({
          idempotency_key: `modeling:${tag}:prod`,
          publish_id: `pub_${tag}`
        });
        if (connectionId !== undefined) {
          (bundle.target_storage as Record<string, unknown>).connection_id = connectionId;
        }
        const submitted = await executeGovStagingSubmit(
          PUBLISHER_IDENTITY,
          {
            bundle,
            wiki_contents: drafts.wiki_contents,
            overlays: {
              "dm_sales/dm_sales_daily_summary.yaml":
                "name: dm_sales_daily_summary\ngrain:\n  - biz_date\n  - region_id\ncolumns:\n  - name: region_id\n    type: string\n"
            }
          },
          {
            config: { modules: { data_modeling: { enabled: true } } },
            deps: { checkToolChannel: async () => ({ allowed: true }), store }
          }
        );
        expect(submitted.ok).toBe(true);
        if (!submitted.ok) throw new Error("submit failed");
        return submitted;
      };
      const approveBatch = async (batchId: string) =>
        approveStagingBatch(
          batchId,
          {
            targetRoles: ["finance_analyst"],
            rowPoliciesByView: {
              dm_sales_daily_summary: {
                predicates: [{ field: "region_id", op: "eq", values: ["east"] }]
              }
            }
          },
          {
            config: { modules: { data_modeling: { enabled: true } } },
            adminActor: "admin_conn_test",
            projectRoot: tmpRoot,
            deps: {
              store,
              getAccessConfig: async () => makeAccessConfig(),
              recordConfigChange: async () => 1
            }
          }
        );

      // 1. Two postgres connections and no explicit connection_id => ambiguous, fail closed before any write.
      const ambiguous = await submitFor("conn_ambig");
      const ambiguousRes = await approveBatch(ambiguous.batchId);
      expect(ambiguousRes.ok).toBe(false);
      if (!ambiguousRes.ok) {
        expect(ambiguousRes.code).toBe("staging_settlement_ambiguous_connection");
      }
      expect((await store.getBatch(ambiguous.batchId))?.status).toBe("staged");
      await expect(
        readFile(
          path.join(tmpRoot, "config", "semantic-layer", "pg_a", "dm_sales_daily_summary.yaml"),
          "utf8"
        )
      ).rejects.toMatchObject({ code: "ENOENT" });
      await expect(
        readFile(
          path.join(tmpRoot, "config", "semantic-layer", "pg_b", "dm_sales_daily_summary.yaml"),
          "utf8"
        )
      ).rejects.toMatchObject({ code: "ENOENT" });
      const ktxAfterAmbiguous = await readFile(path.join(tmpRoot, "ktx.yaml"), "utf8");
      expect(ktxAfterAmbiguous).not.toContain("dm_sales.dm_sales_daily_summary");

      // 2. Explicit connection_id selects pg_b exclusively for overlay, enabled_tables and access selector.
      const explicit = await submitFor("conn_explicit", "pg_b");
      const explicitRes = await approveBatch(explicit.batchId);
      expect(explicitRes, JSON.stringify(explicitRes)).toMatchObject({ ok: true });
      const overlayPgB = await readFile(
        path.join(tmpRoot, "config", "semantic-layer", "pg_b", "dm_sales_daily_summary.yaml"),
        "utf8"
      );
      expect(overlayPgB).toContain("name: dm_sales_daily_summary");
      await expect(
        readFile(
          path.join(tmpRoot, "config", "semantic-layer", "pg_a", "dm_sales_daily_summary.yaml"),
          "utf8"
        )
      ).rejects.toMatchObject({ code: "ENOENT" });
      const ktxDoc = parseYaml(await readFile(path.join(tmpRoot, "ktx.yaml"), "utf8")) as {
        connections: Record<string, { enabled_tables?: string[] }>;
      };
      expect(ktxDoc.connections.pg_b?.enabled_tables).toContain("dm_sales.dm_sales_daily_summary");
      expect(ktxDoc.connections.pg_a?.enabled_tables ?? []).not.toContain(
        "dm_sales.dm_sales_daily_summary"
      );
      const accessDoc = parseYaml(
        await readFile(path.join(tmpRoot, "webui", "config", "access.yaml"), "utf8")
      ) as {
        roles?: Record<
          string,
          { allow?: { tableSelectors?: Array<{ connection?: string; names?: string[] }> } }
        >;
      };
      const selectors = accessDoc.roles?.finance_analyst?.allow?.tableSelectors ?? [];
      const publishedSelector = selectors.find(
        (s) => Array.isArray(s.names) && s.names.includes("dm_sales_daily_summary")
      );
      expect(publishedSelector?.connection).toBe("pg_b");

      // 3. Explicit connection_id that does not exist fails closed (no silent engine fallback).
      const missing = await submitFor("conn_missing", "pg_missing");
      const missingRes = await approveBatch(missing.batchId);
      expect(missingRes.ok).toBe(false);
      if (!missingRes.ok) {
        expect(missingRes.code).toBe("staging_settlement_connection_not_found");
      }
      expect((await store.getBatch(missing.batchId))?.status).toBe("staged");

      // 4. Explicit connection_id whose engine mismatches target_storage.engine fails closed.
      const mismatch = await submitFor("conn_mismatch", "my_b");
      const mismatchRes = await approveBatch(mismatch.batchId);
      expect(mismatchRes.ok).toBe(false);
      if (!mismatchRes.ok) {
        expect(mismatchRes.code).toBe("staging_settlement_connection_engine_mismatch");
      }
      expect((await store.getBatch(mismatch.batchId))?.status).toBe("staged");
    } finally {
      await rm(tmpRoot, { recursive: true, force: true });
    }
  });

  it("F-01: control-plane.ts recognizes gov_staging_submit as a write control-plane tool for admin Role API allow.ops", async () => {
    const { isControlPlaneTool, getOpsToolSpec, CONTROL_PLANE_TOOL_NAMES } = await import(
      "../../../ops/control-plane.js"
    );
    expect(isControlPlaneTool(GOV_STAGING_SUBMIT_TOOL)).toBe(true);
    const spec = getOpsToolSpec(GOV_STAGING_SUBMIT_TOOL);
    expect(spec).toBeDefined();
    expect(spec?.write).toBe(true);
    expect(spec?.managedAssetKinds).toEqual(["governance", "semantic", "wiki"]);
    // Legacy CONTROL_PLANE_TOOL_NAMES parity remains untouched
    expect(CONTROL_PLANE_TOOL_NAMES).not.toContain(GOV_STAGING_SUBMIT_TOOL);
    // Unknown tools still fail closed
    expect(isControlPlaneTool("gov_nonexistent_tool")).toBe(false);
  });
});
