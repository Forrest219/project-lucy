import { mkdir, mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import request from "supertest";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { buildServer } from "../index";
import { createEmptyAuditDbStub } from "./helpers/audit-db-stub.js";
import { recordCommittedAccessWrite, resetRecoveryRuntimeForTests } from "../admin/row-policy-recovery-runtime.js";
import { readAccessYaml } from "../admin/access-config.js";

vi.mock("../admin/audit.js", () => ({
  getAuditDb: vi.fn(() => createEmptyAuditDbStub()),
  recordConfigChange: vi.fn(async () => 1),
  updateConfigChangeStatus: vi.fn(async () => {}),
  registerAgentAuditRoutes: vi.fn(),
  registerAuditRoutes: vi.fn()
}));

const ACCESS = `roles:
  east_role:
    permission_model_version: 2
    allow:
      connections: [warehouse]
      tableSelectors:
        - connection: warehouse
          schema: fin
          names: [fin_ledger]
          row_access: scoped
          row_policy:
            predicates:
              - field: region
                op: eq
                value: East
      tools:
        - lucy_query
users: []
defaults:
  deny_tools: []
`;

let projectRoot = "";
let previousRoot: string | undefined;
let previousContentRoot: string | undefined;

async function makeProject(): Promise<string> {
  const root = await mkdtemp(path.join(os.tmpdir(), "lucy-req0273-ops-"));
  await mkdir(path.join(root, "webui", "config"), { recursive: true });
  await mkdir(path.join(root, "semantic-layer", "warehouse", "_schema"), { recursive: true });
  await writeFile(path.join(root, "ktx.yaml"), `connections:
  warehouse:
    driver: mysql
    enabled_tables:
      - fin.fin_ledger
`, "utf8");
  await writeFile(path.join(root, "webui", "config", "access.yaml"), ACCESS, "utf8");
  await writeFile(path.join(root, "semantic-layer", "warehouse", "_schema", "fin.yaml"), `tables:
  fin_ledger:
    table: fin.fin_ledger
    columns:
      - name: region
      - name: channel_name
      - name: account_id
`, "utf8");
  await writeFile(path.join(root, "semantic-layer", "warehouse", "fin_ledger.yaml"), `columns:
  - name: region
measures:
  - name: total_sales
`, "utf8");
  return root;
}

beforeEach(() => {
  previousRoot = process.env.KTX_PROJECT_ROOT;
  previousContentRoot = process.env.LUCY_CONTENT_ROOT;
  resetRecoveryRuntimeForTests();
});

afterEach(async () => {
  if (previousRoot === undefined) delete process.env.KTX_PROJECT_ROOT;
  else process.env.KTX_PROJECT_ROOT = previousRoot;
  if (previousContentRoot === undefined) delete process.env.LUCY_CONTENT_ROOT;
  else process.env.LUCY_CONTENT_ROOT = previousContentRoot;
  resetRecoveryRuntimeForTests();
  if (projectRoot) await rm(projectRoot, { recursive: true, force: true });
  projectRoot = "";
});

describe("REQ-0273 preview reject and operator routes", () => {
  it("SQL preview returns a stable row_policy reason without treating it as a catalog outage", async () => {
    projectRoot = await makeProject();
    process.env.KTX_PROJECT_ROOT = projectRoot;
    process.env.LUCY_CONTENT_ROOT = ".";
    const app = buildServer();
    await app.ready();
    const secret = "unique-secret-literal-zzz";
    const res = await request(app.server)
      .post("/api/admin/roles/preview-row-policy")
      .send({
        roleId: "draft_sql",
        requestedOnly: true,
        role: {
          permission_model_version: 2,
          allow: {
            connections: ["warehouse"],
            tools: ["lucy_query"],
            tableSelectors: [{
              connection: "warehouse",
              schema: "fin",
              names: ["fin_ledger"],
              row_access: "scoped",
              row_policy: { sql_condition: `channel_name = '${secret}` }
            }]
          }
        },
        tables: [{ connection: "warehouse", schema: "fin", name: "fin_ledger" }]
      });
    expect(res.status).toBe(200);
    expect(res.body.data.ok).toBe(false);
    expect(res.body.data.confirmation).toBeUndefined();
    expect(res.body.data.tables[0].error.reason).toMatch(/^row_policy_/);
    expect(res.body.data.tables[0].error.message).toMatch(/position \d+/);
    expect(JSON.stringify(res.body)).not.toContain(secret);
    await app.close();
  });

  it("downgrade scan and checkpoint entries exist and freeze regular writes", async () => {
    projectRoot = await makeProject();
    process.env.KTX_PROJECT_ROOT = projectRoot;
    process.env.LUCY_CONTENT_ROOT = ".";
    const app = buildServer();
    await app.ready();

    const scan = await request(app.server).get("/api/admin/row-policy/downgrade/scan").expect(200);
    expect(scan.body.data.v2Count).toBe(0);
    expect(scan.body.data.readyForLegacyVersion).toBe(true);

    const ckpt = await request(app.server).post("/api/admin/row-policy/checkpoint").expect(200);
    expect(ckpt.body.data.checkpoint_seq).toBeGreaterThanOrEqual(0);
    expect(ckpt.body.data.snapshot_sha256).toMatch(/^[0-9a-f]{64}$/);

    const accessPath = path.join(projectRoot, "webui", "config", "access.yaml");
    await writeFile(accessPath, ACCESS.replace("value: East", `value: East
          row_policy_placeholder: true`).replace("row_policy_placeholder: true\n", "") + "", "utf8");
    await writeFile(accessPath, `roles:
  convertible_role:
    permission_model_version: 2
    allow:
      connections: [warehouse]
      tableSelectors:
        - connection: warehouse
          schema: fin
          names: [fin_ledger]
          row_access: scoped
          row_policy:
            version: 2
            any_of:
              - all_of:
                  - field: region
                    op: eq
                    value: East
      tools:
        - lucy_query
users: []
defaults:
  deny_tools: []
`, "utf8");

    const entered = await request(app.server).post("/api/admin/row-policy/downgrade/enter").expect(200);
    expect(entered.body.data.session.preDigest).toBeTruthy();
    const frozen = await request(app.server)
      .post("/api/admin/roles")
      .send({ dryRun: true, id: "blocked_role", role: { description: "x" } });
    expect(frozen.status).toBe(409);
    expect(frozen.body.error.code).toBe("downgrade_maintenance_write_frozen");
    await app.close();
  });

  it("SC-18: cutover reloads the persisted ledger and rejects a tampered hash", async () => {
    projectRoot = await makeProject();
    process.env.KTX_PROJECT_ROOT = projectRoot;
    process.env.LUCY_CONTENT_ROOT = ".";
    const app = buildServer();
    await app.ready();
    await request(app.server).post("/api/admin/row-policy/checkpoint").send({}).expect(200);
    const file = await readAccessYaml(projectRoot);
    await recordCommittedAccessWrite(projectRoot, file.config, {
      changeType: "update_role",
      targetId: "east_role",
      idempotencyKey: "tamper-op-1"
    });
    await request(app.server).post("/api/admin/row-policy/checkpoint/preview-cutover").send({}).expect(200);
    const recoveryPath = path.join(projectRoot, ".ktx-ui", "row-policy-recovery.json");
    const parsed = JSON.parse(await readFile(recoveryPath, "utf8")) as {
      ledger?: { entries?: Array<{ entry_hash?: string }> };
    };
    expect(parsed.ledger?.entries?.length ?? 0).toBeGreaterThan(0);
    parsed.ledger!.entries![0]!.entry_hash = "0".repeat(64);
    await writeFile(recoveryPath, JSON.stringify(parsed), "utf8");
    const cut = await request(app.server).post("/api/admin/row-policy/checkpoint/cutover").send({});
    expect(cut.status).toBe(409);
    expect(cut.body.error.code).toBe("recovery_log_hash_chain_broken");
    await writeFile(recoveryPath, "{", "utf8");
    const unread = await request(app.server).post("/api/admin/row-policy/checkpoint/preview-cutover").send({});
    expect(unread.status).toBe(409);
    expect(unread.body.error.code).toBe("recovery_log_unreadable");
    await app.close();
  });
});
