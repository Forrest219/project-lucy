/**
 * REQ-0173 SC-09 read path: the Role, Agent and Token list GETs, wired to the
 * real split-WAL route ports, reuse one cold proof per committed state.
 */
import { mkdir, mkdtemp, rm, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import Fastify, { type FastifyInstance } from "fastify";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { stringifySafe } from "../yaml-safe.js";
import { readEntryPerfCounters, resetEntryPerfCounters } from "../entry-performance-timing.js";
import type { WalDataPlaneActivation } from "../access-store/guarded-wal-commit.js";
import { importLegacyMigration } from "../access-store/wal-migration-import.js";
import { openPrivateAccessWriter } from "../access-store/wal-location.js";
import { openWalDataPlaneReader } from "../access-store/wal-reader.js";
import { recordWalRuntimeAck } from "../access-store/wal-runtime-receipts.js";
import { computeAccessConfigDigest } from "../proxy/acl.js";
import { parseAccessConfigText } from "../proxy/identity.js";
import { resetAuditDbForTests } from "../admin/audit.js";
import { createSplitWalWritePorts, type SplitWalWriteRuntime } from "../runtime/split-wal-write-runtime.js";

const SOURCE_DIGEST = "9".repeat(64);
const T0 = "2026-01-01T00:00:00.000Z";
const hash = (n: number): string => `sha256:${n.toString(16).padStart(64, "0")}`;
const ANALYST_ROLE = { description: "Analyst role", allow: { connections: ["warehouse"], tools: ["lucy_query"] } };
const DOCUMENT = {
  defaults: { deny_tools: ["sql_execution"] },
  roles: { analyst: ANALYST_ROLE },
  users: [{
    name: "Agent One", role: "analyst", id: "agent-1", enabled: true,
    tokens: [{ label: "token-0", hash: hash(1), created: T0, expires_at: null }]
  }]
};

let root: string;
let runtime: SplitWalWriteRuntime;
let closeReader: () => Promise<void>;
let app: FastifyInstance;
const savedEnv: Record<string, string | undefined> = {};

function setEnv(name: string, value: string): void {
  savedEnv[name] = process.env[name];
  process.env[name] = value;
}

beforeEach(async () => {
  root = await mkdtemp(path.join(os.tmpdir(), "lucy-wal-page-reads-"));
  await mkdir(path.join(root, "webui", "config"), { recursive: true });
  await mkdir(path.join(root, "semantic-layer", "warehouse", "_schema"), { recursive: true });
  await writeFile(path.join(root, "ktx.yaml"), "connections:\n  warehouse:\n    driver: mysql\n", "utf8");
  setEnv("KTX_PROJECT_ROOT", root);
  setEnv("LUCY_CONTENT_ROOT", ".");
  setEnv("LUCY_AUDIT_DB", path.join(root, "audit.sqlite"));
  resetAuditDbForTests();

  const writer = await openPrivateAccessWriter(root);
  const imported = importLegacyMigration(writer, {
    sourceDigest: SOURCE_DIGEST,
    recoveryRequired: false,
    guards: [],
    documentMetadata: { defaults: DOCUMENT.defaults },
    roles: [{ id: "analyst", enabled: true, spec: ANALYST_ROLE }],
    agents: [{ id: "agent-1", enabled: true, bindings: { name: "Agent One", role: "analyst", ordinal: 0 } }],
    tokens: [{ hash: hash(1), agentId: "agent-1", issuedAt: T0, expiresAt: null, metadata: { label: "token-0", ordinal: 0 } }],
    rowPolicyTemplates: [],
    revokedTokens: [],
    deps: { catalogRev: 0, sourceMapVersion: "sources-v1", enabledTablesDigest: "tables-v1" }
  }, {
    accessConfigDigest: computeAccessConfigDigest(parseAccessConfigText(stringifySafe(DOCUMENT, { lineWidth: 0 }))),
    capabilityDigest: "2".repeat(64)
  });
  expect(imported.status).toBe("imported");
  expect(recordWalRuntimeAck(writer.db, {
    operationId: `migration-import-${SOURCE_DIGEST}`, activePolicyRev: 1
  })).toMatchObject({ runtimeAck: true });
  const reader = await openWalDataPlaneReader(root);
  closeReader = () => reader.close();
  const activate: WalDataPlaneActivation = {
    installGuard: vi.fn<WalDataPlaneActivation["installGuard"]>(async () => ({ status: "active", mode: "installed" })),
    activatePolicy: vi.fn<WalDataPlaneActivation["activatePolicy"]>(async () => true),
    confirmCurrent: vi.fn(async () => true),
    confirmCutoff: vi.fn(async () => true),
    reconcileGuard: vi.fn(async () => undefined)
  };
  runtime = createSplitWalWritePorts({
    reader, writer, activate,
    prepareCommittedPolicy: async () => true,
    confirmCurrent: vi.fn(async () => true)
  });

  const { registerRoleRoutes } = await import("../admin/roles.js");
  const { registerAgentRoutes } = await import("../admin/agents.js");
  const { registerTokenRoutes } = await import("../admin/tokens.js");
  const { ensureDisplayReconciler, stopDisplayReconciler } = await import("../display-snapshot.js");
  app = Fastify();
  app.addHook("onReady", async () => {
    await ensureDisplayReconciler();
  });
  app.addHook("onClose", async () => {
    stopDisplayReconciler();
  });
  app.addHook("onRequest", async (request) => {
    request.lucyAdmin = { session: null, admin: null, stateUnavailable: false, authMode: "open" };
  });
  registerRoleRoutes(app, { walRoleRoutes: runtime.ports.roles });
  registerAgentRoutes(app, runtime.ports.agents);
  registerTokenRoutes(app, { wal: runtime.ports.tokens });
  await app.ready();
});

afterEach(async () => {
  await app.close();
  runtime.close();
  await closeReader();
  resetAuditDbForTests();
  for (const [name, value] of Object.entries(savedEnv)) {
    if (value === undefined) delete process.env[name];
    else process.env[name] = value;
  }
  await rm(root, { recursive: true, force: true });
});

const PAGE_GETS: Array<[string, "roles" | "agents" | "tokens"]> = [
  ["/api/admin/roles", "roles"],
  ["/api/admin/agents", "agents"],
  ["/api/admin/agents?view=roster", "agents"],
  ["/api/admin/agents?view=roster&projection=summary", "agents"],
  ["/api/admin/tokens", "tokens"]
];

describe("REQ-0173 SC-09 three-page GETs on the split-WAL ports", () => {
  it("serve every page read from one cold proof per committed state", async () => {
    const reads = {
      roles: vi.spyOn(runtime.ports.roles, "readSnapshot"),
      agents: vi.spyOn(runtime.ports.agents, "readSnapshot"),
      tokens: vi.spyOn(runtime.ports.tokens, "readSnapshot")
    };
    for (const [url] of PAGE_GETS) expect((await app.inject({ method: "GET", url })).statusCode, url).toBe(200);
    resetEntryPerfCounters();
    for (let round = 0; round < 3; round += 1) {
      for (const [url, port] of PAGE_GETS) {
        for (const spy of Object.values(reads)) spy.mockClear();
        const response = await app.inject({ method: "GET", url });
        expect(response.statusCode, url).toBe(200);
        expect(reads[port], url).toHaveBeenCalled();
        expect(response.body, url).toContain(port === "roles" ? "analyst" : "agent-1");
        if (url.endsWith("projection=summary")) {
          const body = response.json() as { data?: { meta?: { projection?: string }; agents?: Array<{ permissionSummary?: unknown }> } };
          expect(body.data?.meta?.projection, url).toBe("summary");
          expect(body.data?.agents?.[0]?.permissionSummary, url).toBeDefined();
        }
      }
    }
    expect(readEntryPerfCounters().walColdProofBuilds).toBe(0);
  });
});
