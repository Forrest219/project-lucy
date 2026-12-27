import { EventEmitter } from "node:events";
import type { ServerResponse } from "node:http";
import { randomUUID } from "node:crypto";
import Database from "better-sqlite3";
import { afterEach, describe, expect, it, vi } from "vitest";
import { GUARD_SCHEMA_VERSION } from "../runtime/authorization-write-liveness.js";
import {
  beginGuardedRequest, currentAuthorizationSequence, fenceCommittedGuard, runWithBarrier
} from "../proxy/authorization-barrier.js";
import { compileBranches, revokedApiRefs, QUERY } from "../modules/api-sources/branches.js";
import { validateContract, type ExecuteOptions } from "../modules/api-sources/contract.js";
import { scopeOptions } from "../modules/api-sources/query.js";
import { runApiCall } from "../modules/api-sources/mcp.js";
import raw from "./fixtures/api-source-daily.json";

// The journal callbacks run synchronously between the two production checks.
// Leave authorization, signing, query planning and journal transitions intact.
let db: Database.Database;
let sent: number;
vi.mock("../proxy/audit.js", () => ({ getAuditDatabase: async () => db }));
vi.mock("../modules/api-sources/store.js", () => ({
  isActiveAsset: () => true,
  watchActiveAsset: () => () => {}
}));
vi.mock("../modules/api-sources/executor.js", () => ({
  targetDigest: () => "fixture",
  executeApi: async (_contract: unknown, opts: ExecuteOptions) => {
    await opts.beforeSend(1);
    sent++;
    await opts.onAttempt?.({ attempt: 1, status: "success", bytes: 128, rows: 1, elapsedMs: 1 });
    return {
      rows: [{ day: "2026-12-01", net_amount: opts.scope === "East" ? "1.00" : "2.00" }],
      upstream: { fetched_at: new Date().toISOString(), timezone: "Asia/Shanghai",
        data_as_of: "2026-12-01", estimated: false, estimated_dates: [], complete: true, missing_dates: [] }
    };
  }
}));

const identity = { userId: "dual", tokenLabel: "qa", tokenHashPrefix: "tag" };
const binding = JSON.stringify(["dual", "tag", "qa", null, "canonical"]);
const asset = { asset_id: randomUUID(), contract_digest: "d".repeat(64),
  revision: "first", grant_epoch: 1, contract: validateContract(raw) };
const grant = {
  asset_id: asset.asset_id, contract_digest: asset.contract_digest, grant_epoch: 1,
  mode: "B", scopes: ["East", "West"], fields: ["day", "net_amount", "orders"],
  filter_fields: ["day", "orders"], sort_fields: ["day"],
  parameter_domains: { from_date: {}, to_date: {} }
};
const branches = compileBranches([grant]);
const east = { ...grant, scopes: ["East"] };
const west = { ...grant, scopes: ["West"] };
const reductions = [
  ["output", { ...east, fields: ["day", "orders"] }],
  ["filter", { ...east, filter_fields: ["day"] }],
  ["sort", { ...east, sort_fields: [] }],
  ["window", { ...east, parameter_domains: { from_date: { max_days: 1 }, to_date: {} } }],
  ["drop B only", { ...east, mode: "A" }]
] as const;

async function request(scope: string) {
  const option = scopeOptions(branches, binding).find(o => o.scope === scope)!;
  const response = Object.assign(new EventEmitter(), {
    writeHead: vi.fn(), write: vi.fn(), end: vi.fn(), destroy: vi.fn()
  });
  const guard = beginGuardedRequest(identity, response as unknown as ServerResponse, currentAuthorizationSequence());
  const writes: string[] = [];
  const field = "daily_net.day";
  const traceId = randomUUID();
  try {
    const outcome = await runWithBarrier(guard, () => runApiCall(
      { views: [{ asset, branches }], channel: true, invalid: false, includeDb: false, tool: QUERY },
      { connection_id: raw.connection_id, source: raw.source, scope_id: option.scope_id,
        dimensions: [{ field }], measures: ["daily_net.net_amount"],
        filters: [{ field, op: ">=", value: "2026-12-01" }, { field, op: "<=", value: "2026-12-02" }] },
      { identity, requestId: randomUUID(), traceId, current: () => true,
        signal: new AbortController().signal, deadlineMs: Date.now() + 8000,
        checkBinding: async () => true, database: async () => [],
        send: (body, done) => { writes.push(body); done(true); } }
    ));
    expect(writes).toHaveLength(1);
    const log = db.prepare("SELECT state, row_count FROM api_source_delivery WHERE trace_id=?").get(traceId);
    return { outcome, result: JSON.parse(writes[0]).result, log };
  } finally {
    response.emit("close");
  }
}

afterEach(() => { db.close(); });

describe.each(["before sending upstream", "before writing the result"])("API cutoff %s", phase => {
  it.each(reductions)("blocks East and preserves West after a change to %s", async (_label, reduced) => {
    db = new Database(":memory:");
    sent = 0;
    // Initialize the actual journal schema before adding a test-only observation point.
    expect((await request("East")).log).toEqual({ state: "written", row_count: 1 });
    const affected = revokedApiRefs(identity.userId, branches, compileBranches([reduced, west]));
    let observed = 0;
    db.function("commit_narrowing", () => {
      observed++;
      fenceCommittedGuard({ schemaVersion: GUARD_SCHEMA_VERSION, effect: "revoke", operationId: randomUUID(),
        writerGeneration: 1, policyRef: "new", versionRef: "old", affected });
      return 1;
    });
    const before = phase === "before sending upstream";
    const condition = before ? "attempts" : "state";
    db.exec(`CREATE TEMP TRIGGER retire_branch AFTER UPDATE OF ${condition} ON api_source_delivery
      WHEN NEW.state='${before ? "intent" : "prepared"}' BEGIN SELECT commit_narrowing(); END`);
    sent = 0;
    const denied = await request("East");
    expect(observed).toBe(1);
    expect(sent).toBe(before ? 0 : 1);
    expect(denied.outcome.reason).toBe("authorization_revoked");
    expect(denied.result.isError).toBe(true);
    expect(denied.result.structuredContent).toBeUndefined();
    expect(JSON.stringify(denied.result)).not.toMatch(/1\.00|answer_verifiability/);
    expect(denied.log).toEqual({ state: "failed", row_count: null });
    const allowed = await request("West");
    expect(observed).toBe(2);
    expect(sent).toBe(before ? 1 : 2);
    expect(allowed.outcome.reason).toBeUndefined();
    expect(allowed.result.structuredContent.rows).toEqual([{ day: "2026-12-01", net_amount: "2.00" }]);
    expect(allowed.log).toEqual({ state: "written", row_count: 1 });
  });
});
