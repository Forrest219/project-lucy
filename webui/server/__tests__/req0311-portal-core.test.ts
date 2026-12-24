import { mkdir, mkdtemp, rm, stat, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { assertPortalRenewal, resolvePortalIssuedExpiry } from "../portal/expiry.js";
import { bindPortalAccessSnapshotSource, dbOutcomesForFilter, mapAuditOutcome, projectMemberPermissions, sanitizeArgsSummary } from "../portal/projection.js";
import { makeWALAccessSnapshot } from "../admin/permission-display.js";
import { invalidateAccessConfigCache } from "../proxy/identity.js";
import { invalidateContentPathsCache } from "../paths.js";
import { commitSplitReadOnlyPolicy, resetEffectivePolicyForTests } from "../proxy/acl.js";
import {
  insertPortalAccount,
  lookupTokenIdByHash,
  openPortalStore,
  resetPortalStoreForTests
} from "../portal/store.js";
import { isPortalTokenId } from "../portal/store.js";

describe("REQ-0311 portal expiry", () => {
  const now = Date.parse("2026-12-24T08:00:00.000Z");

  it("defaults issued tokens to 30d and rejects beyond the 90th UTC day end", () => {
    const issued = resolvePortalIssuedExpiry(undefined, undefined, now);
    expect(Date.parse(issued)).toBeGreaterThan(now);
    expect(() => resolvePortalIssuedExpiry(undefined, "7d", now)).toThrow();
    expect(() => resolvePortalIssuedExpiry("2027-04-01T00:00:00.000Z", undefined, now)).toThrow();
    expect(resolvePortalIssuedExpiry("2027-02-22T00:00:00.000Z", undefined, now)).toBeTruthy();
  });

  it("renewal must strictly extend and stay inside the 90-day window", () => {
    expect(() => assertPortalRenewal("2026-12-30T23:59:59.999Z", "2026-12-30T23:59:59.999Z", now)).toThrow();
    expect(() => assertPortalRenewal(null, "2027-01-10T23:59:59.999Z", now)).toThrow();
    expect(() => assertPortalRenewal("2026-12-20T00:00:00.000Z", "2026-12-30T23:59:59.999Z", now)).toThrow();
    expect(() => assertPortalRenewal("2026-12-30T23:59:59.999Z", "2027-01-10T23:59:59.999Z", now)).not.toThrow();
  });
});

describe("REQ-0311 audit mapping", () => {
  it("maps stored outcomes to portal display values", () => {
    expect(mapAuditOutcome("ok")).toBe("allow");
    expect(mapAuditOutcome("denied")).toBe("deny");
    expect(mapAuditOutcome("error")).toBe("error");
    expect(mapAuditOutcome("budget_stop")).toBe("budget_stop");
    expect(mapAuditOutcome("weird")).toBe("unknown");
    expect(dbOutcomesForFilter("allow")).toEqual(["ok"]);
    expect(dbOutcomesForFilter("unknown")).toBe("unknown");
  });

  it("rebuilds a bounded args summary without echoing raw SQL or secrets", () => {
    const rebuilt = sanitizeArgsSummary(JSON.stringify({ sql: "select secret", limit: 10, extra: 1 }), 0);
    expect(rebuilt.summary).toBe("params:3;limit:10");
    expect(rebuilt.summary).not.toContain("secret");
    const unknown = sanitizeArgsSummary("not-json", null);
    expect(unknown.summary).toBe("");
    expect(unknown.truncated).toBeNull();
  });
});

describe("REQ-0311 portal store", () => {
  let dir: string;
  let previous: string | undefined;

  beforeEach(async () => {
    dir = await mkdtemp(path.join(os.tmpdir(), "lucy-portal-"));
    previous = process.env.LUCY_PORTAL_STORE_PATH;
    process.env.LUCY_PORTAL_STORE_PATH = path.join(dir, "portal.sqlite");
    resetPortalStoreForTests();
  });

  afterEach(async () => {
    resetPortalStoreForTests();
    if (previous === undefined) delete process.env.LUCY_PORTAL_STORE_PATH;
    else process.env.LUCY_PORTAL_STORE_PATH = previous;
    await rm(dir, { recursive: true, force: true });
  });

  it("persists accounts and looks up token ids by full hash", async () => {
    await openPortalStore();
    await insertPortalAccount({
      id: "alice",
      account_uid: "uid-alice",
      display_name: "Alice",
      enabled: true,
      session_version: 1,
      created_at: new Date().toISOString()
    });
    const store = await openPortalStore();
    store
      .prepare(
        `INSERT INTO portal_token_ownership
          (token_id, token_hash, account_uid, binding_id, agent_id, agent_instance_id, label, created_at, revoked_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, NULL)`
      )
      .run(
        "11111111-1111-4111-8111-111111111111",
        "sha256:aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa",
        "uid-alice",
        "bind-1",
        "agent-alice",
        "inst-1",
        "laptop",
        new Date().toISOString()
      );
    expect(await lookupTokenIdByHash("sha256:aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa")).toBe(
      "11111111-1111-4111-8111-111111111111"
    );
    resetPortalStoreForTests();
    expect(await lookupTokenIdByHash("sha256:aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa")).toBe(
      "11111111-1111-4111-8111-111111111111"
    );
    expect(isPortalTokenId("11111111-1111-4111-8111-111111111111")).toBe(true);
    expect(isPortalTokenId("not-a-uuid")).toBe(false);
  });

  it("projects member permissions from the bound WAL snapshot instead of access.yaml", async () => {
    const tempRoot = await mkdtemp(path.join(os.tmpdir(), "lucy-portal-perm-"));
    const previousRoot = process.env.KTX_PROJECT_ROOT;
    const previousContent = process.env.LUCY_CONTENT_ROOT;
    await mkdir(path.join(tempRoot, "webui", "config"), { recursive: true });
    await mkdir(path.join(tempRoot, "semantic-layer", "warehouse", "_schema"), { recursive: true });
    await writeFile(path.join(tempRoot, "webui", "config", "access.yaml"), "roles: {}\nusers: []\n", "utf8");
    await writeFile(path.join(tempRoot, "ktx.yaml"), `connections:
  warehouse:
    driver: mysql
    enabled_tables:
      - fin.fin_ledger
`, "utf8");
    await writeFile(path.join(tempRoot, "semantic-layer", "warehouse", "_schema", "fin.yaml"), `tables:
  fin_ledger:
    table: fin.fin_ledger
    columns:
      - name: id
        type: number
`, "utf8");
    process.env.KTX_PROJECT_ROOT = tempRoot;
    process.env.LUCY_CONTENT_ROOT = ".";
    const walYaml = `defaults:
  deny_tools: []
roles:
  analyst:
    permission_model_version: 2
    allow:
      connections: [warehouse]
      tableSelectors:
        - connection: warehouse
          schema: fin
          names: [fin_ledger]
          row_access: all
      tools: [lucy_query]
users:
  - id: agent-alice
    name: Alice Agent
    enabled: true
    roles: [analyst]
    tokens: []
`;
    invalidateContentPathsCache();
    invalidateAccessConfigCache();
    resetEffectivePolicyForTests();
    await commitSplitReadOnlyPolicy(walYaml);
    bindPortalAccessSnapshotSource(async () => makeWALAccessSnapshot({ raw: walYaml, version: "wal-1-test" }));
    try {
      const projected = await projectMemberPermissions("agent-alice", false);
      if ("unknown" in projected || "pending" in projected) {
        throw new Error(`expected a committed permission view: ${JSON.stringify(projected)}`);
      }
      expect(projected.resources.some((row) => row.sourceName === "fin_ledger")).toBe(true);
    } finally {
      bindPortalAccessSnapshotSource(undefined);
      if (previousRoot === undefined) delete process.env.KTX_PROJECT_ROOT;
      else process.env.KTX_PROJECT_ROOT = previousRoot;
      if (previousContent === undefined) delete process.env.LUCY_CONTENT_ROOT;
      else process.env.LUCY_CONTENT_ROOT = previousContent;
      invalidateContentPathsCache();
      invalidateAccessConfigCache();
      resetEffectivePolicyForTests();
      await rm(tempRoot, { recursive: true, force: true });
    }
  });

  it("looks up token ids without creating a missing store file", async () => {
    resetPortalStoreForTests();
    const missing = path.join(dir, "missing-portal.sqlite");
    process.env.LUCY_PORTAL_STORE_PATH = missing;
    expect(await lookupTokenIdByHash("sha256:bbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbb")).toBeUndefined();
    await expect(stat(missing)).rejects.toMatchObject({ code: "ENOENT" });
  });
});
