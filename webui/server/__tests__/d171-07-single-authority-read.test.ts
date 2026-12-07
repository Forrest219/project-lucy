/**
 * REQ-0213 B2 / REQ-0171 D171-07 / SC-07 — one authoritative snapshot read and
 * parse per Role / Agent write.
 *
 * The real WAL write runtime (real SQLite authority, real reader, real writer
 * service) is driven through the real Role and Agent routes. `yaml` is wrapped
 * so every FULL access-document parse / render is counted, wherever it happens
 * (reader, runtime, route, `commitSplitReadOnlyPolicy`). Scripted doubles are
 * limited to the UDS activation face, exactly like `split-wal-write-runtime.test.ts`.
 */
import { mkdir, mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import Fastify, { type FastifyInstance } from "fastify";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { createEmptyAuditDbStub } from "./helpers/audit-db-stub.js";

const counters = vi.hoisted(() => ({ parses: 0, renders: 0, sites: [] as string[] }));
const site = (kind: string) => {
  const frames = (new Error().stack ?? "").split("\n").slice(2)
    .filter((line) => line.includes("/server/") && !line.includes("__tests__") && !line.includes("yaml-safe"))
    .slice(0, 4).map((line) => line.replace(/^.*\/server\//, "").replace(/\)$/, ""));
  counters.sites.push(`${kind}: ${frames.join(" <- ")}`);
};
/** The fixture document is large; the deliberately stale legacy file on disk is tiny and is not counted. */
const FULL_DOCUMENT_MIN_BYTES = 50_000;
vi.mock("yaml", async (importOriginal) => {
  const original = await importOriginal<typeof import("yaml")>();
  const isFullDocumentText = (text: unknown) =>
    typeof text === "string" && text.length >= FULL_DOCUMENT_MIN_BYTES && /^users:/m.test(text) && /^roles:/m.test(text);
  const isFullDocumentValue = (value: unknown) =>
    !!value && typeof value === "object" && "users" in value && "roles" in value &&
    Array.isArray((value as { users: unknown }).users) && (value as { users: unknown[] }).users.length >= 20;
  return {
    ...original,
    parse: (text: string, ...rest: unknown[]) => {
      if (isFullDocumentText(text)) { counters.parses += 1; site("parse"); }
      return (original.parse as (...args: unknown[]) => unknown)(text, ...rest);
    },
    stringify: (value: unknown, ...rest: unknown[]) => {
      if (isFullDocumentValue(value)) { counters.renders += 1; site("render"); }
      return (original.stringify as (...args: unknown[]) => unknown)(value, ...rest);
    }
  };
});

vi.mock("../admin/audit.js", () => ({
  getAuditDb: vi.fn(() => createEmptyAuditDbStub()),
  recordConfigChange: vi.fn(async () => 1),
  updateConfigChangeStatus: vi.fn(async () => undefined),
  registerAgentAuditRoutes: vi.fn(),
  registerAuditRoutes: vi.fn()
}));

import { openPrivateAccessWriter } from "../access-store/wal-location.js";
import { importLegacyMigration } from "../access-store/wal-migration-import.js";
import { openWalDataPlaneReader } from "../access-store/wal-reader.js";
import { recordWalRuntimeAck } from "../access-store/wal-runtime-receipts.js";
import type { WalDataPlaneActivation } from "../access-store/guarded-wal-commit.js";
import { computeAccessConfigDigest, commitSplitReadOnlyPolicy } from "../proxy/acl.js";
import { accessConfigOfDocument } from "../proxy/access-config-canonical.js";
import { parseAccessConfigText } from "../proxy/identity.js";
import {
  accessConfigFullProcessStats,
  runInAccessConfigParseScope
} from "../proxy/access-config-parse-scope.js";
import { createSplitWalWritePorts, type SplitWalWriteRuntime } from "../runtime/split-wal-write-runtime.js";
import { stringifySafe } from "../yaml-safe.js";

const DEPS = { catalogRev: 0, sourceMapVersion: "sources-v1", enabledTablesDigest: "tables-v1" } as const;
const SOURCE_DIGEST = "9".repeat(64);
const T0 = "2026-01-01T00:00:00.000Z";
const hash = (n: number): string => `sha256:${n.toString(16).padStart(64, "0")}`;

const KTX_YAML = `connections:
  warehouse:
    driver: mysql
    enabled_tables:
      - fin.fin_ledger
`;
const FIN_SCHEMA_YAML = `tables:
  fin_ledger:
    table: fin.fin_ledger
    columns:
      - name: region
      - name: status
`;

const ROLE_COUNT = 24;
const AGENT_COUNT = 60;
const TABLES_PER_ROLE = 40;

function seedRoles(): Record<string, Record<string, unknown>> {
  const roles: Record<string, Record<string, unknown>> = {};
  for (let r = 0; r < ROLE_COUNT; r += 1) {
    roles[`wide_role_${r}`] = {
      description: `Wide role ${r} ${"x".repeat(TABLES_PER_ROLE * 200)}`,
      allow: { tools: ["wiki_search", "lucy_catalog"] }
    };
  }
  roles.analyst = { description: "Analyst", allow: { tools: ["wiki_search"] } };
  return roles;
}

function seedAgents(): Record<string, unknown>[] {
  return Array.from({ length: AGENT_COUNT }, (_, index) => ({
    id: `agent-${index}`, name: `Agent ${index}`, role: `wide_role_${index % ROLE_COUNT}`, enabled: true,
    tokens: [{ label: `token-${index}`, hash: hash(index + 1), created: T0, expires_at: null }]
  }));
}

let projectRoot: string;
let prevRoot: string | undefined;
let prevContentRoot: string | undefined;

type Fixture = Awaited<ReturnType<typeof createFixture>>;

async function createFixture() {
  const roles = seedRoles();
  const agents = seedAgents();
  const writer = await openPrivateAccessWriter(projectRoot);
  const document = {
    defaults: { deny_tools: ["sql_execution"] },
    roles,
    users: agents
  };
  const imported = importLegacyMigration(writer, {
    sourceDigest: SOURCE_DIGEST,
    recoveryRequired: false,
    guards: [],
    documentMetadata: { defaults: { deny_tools: ["sql_execution"] } },
    roles: Object.entries(roles).map(([id, spec]) => ({ id, enabled: true, spec })),
    agents: agents.map((agent, ordinal) => {
      const { id, enabled, tokens: _tokens, ...rest } = agent as { id: string; enabled: boolean; tokens: unknown };
      return { id, enabled, bindings: { ...rest, ordinal } };
    }),
    tokens: agents.map((agent, index) => ({
      hash: hash(index + 1), agentId: agent.id as string, issuedAt: T0, expiresAt: null,
      metadata: { label: `token-${index}`, ordinal: 0 }
    })),
    rowPolicyTemplates: [],
    revokedTokens: [],
    deps: DEPS
  }, {
    accessConfigDigest: computeAccessConfigDigest(parseAccessConfigText(stringifySafe(document, { lineWidth: 0 }))),
    capabilityDigest: "2".repeat(64)
  });
  expect(imported.status).toBe("imported");
  expect(recordWalRuntimeAck(writer.db, {
    operationId: `migration-import-${SOURCE_DIGEST}`, activePolicyRev: 1
  })).toMatchObject({ runtimeAck: true });
  const reader = await openWalDataPlaneReader(projectRoot);
  const activate: WalDataPlaneActivation = {
    installGuard: vi.fn(async () => ({ status: "active", mode: "installed" })),
    activatePolicy: vi.fn(async () => true),
    confirmCurrent: vi.fn(async () => true),
    confirmCutoff: vi.fn(async () => true),
    reconcileGuard: vi.fn(async () => undefined)
  } as WalDataPlaneActivation;
  const runtime: SplitWalWriteRuntime = createSplitWalWritePorts({
    projectRoot,
    reader,
    writer,
    activate,
    // Exact mirror of production `createSplitWalWriteRuntime` (`prepareCommittedPolicy`).
    prepareCommittedPolicy: async (snapshot) => {
      const preverified = snapshot.accessConfigDigest
        ? { config: accessConfigOfDocument(snapshot.config), accessConfigDigest: snapshot.accessConfigDigest }
        : undefined;
      await commitSplitReadOnlyPolicy(preverified ? undefined : snapshot.raw, preverified);
      return true;
    },
    confirmCurrent: vi.fn(async () => true)
  });
  return {
    runtime, reader,
    async close() {
      runtime.close();
      await reader.close();
    }
  };
}

async function buildApp(fixture: Fixture): Promise<FastifyInstance> {
  const { registerRoleRoutes } = await import("../admin/roles.js");
  const { registerAgentRoutes } = await import("../admin/agents.js");
  const { ensureDisplayReconciler, stopDisplayReconciler } = await import("../display-snapshot.js");
  const app = Fastify();
  app.addHook("onReady", async () => { await ensureDisplayReconciler(); });
  app.addHook("onClose", async () => { stopDisplayReconciler(); });
  app.addHook("onRequest", async (request) => {
    request.lucyAdmin = { session: null, admin: null, stateUnavailable: false, authMode: "open" };
  });
  let lastScopeStats: ReturnType<typeof accessConfigFullProcessStats>;
  // Same scope the server opens around every non-GET admin request (`index.ts`).
  app.addHook("onRequest", (request, _reply, done) => {
    if (request.method === "GET") return done();
    runInAccessConfigParseScope(() => done());
  });
  app.addHook("onSend", async (request) => {
    if (request.method !== "GET") lastScopeStats = accessConfigFullProcessStats();
  });
  (app as unknown as { getLastScopeStats: () => typeof lastScopeStats }).getLastScopeStats = () => lastScopeStats;
  registerRoleRoutes(app, { walRoleRoutes: fixture.runtime.ports.roles });
  registerAgentRoutes(app, fixture.runtime.ports.agents);
  await app.ready();
  return app;
}

beforeEach(async () => {
  projectRoot = await mkdtemp(path.join(tmpdir(), "lucy-d171-07-"));
  await mkdir(path.join(projectRoot, "webui", "config"), { recursive: true });
  await mkdir(path.join(projectRoot, "semantic-layer", "warehouse", "_schema"), { recursive: true });
  await writeFile(path.join(projectRoot, "ktx.yaml"), KTX_YAML, "utf8");
  // Deliberately stale legacy file: the WAL profile must never read its content as authority.
  await writeFile(path.join(projectRoot, "webui", "config", "access.yaml"), "roles:\n  analyst:\n    allow:\n      tools: []\nusers: []\n", "utf8");
  await writeFile(path.join(projectRoot, "semantic-layer", "warehouse", "_schema", "fin.yaml"), FIN_SCHEMA_YAML, "utf8");
  prevRoot = process.env.KTX_PROJECT_ROOT;
  prevContentRoot = process.env.LUCY_CONTENT_ROOT;
  process.env.KTX_PROJECT_ROOT = projectRoot;
  process.env.LUCY_CONTENT_ROOT = ".";
  counters.parses = 0;
  counters.renders = 0;
});

afterEach(async () => {
  if (prevRoot === undefined) delete process.env.KTX_PROJECT_ROOT;
  else process.env.KTX_PROJECT_ROOT = prevRoot;
  if (prevContentRoot === undefined) delete process.env.LUCY_CONTENT_ROOT;
  else process.env.LUCY_CONTENT_ROOT = prevContentRoot;
  await rm(projectRoot, { recursive: true, force: true });
});

/** Before D171-07: Role 11/11/10, Agent 10/11/9 full-document parses+renders per write (measured on this fixture). */
const MAX_FULL_PARSES_PER_WRITE = 0;
const MAX_FULL_RENDERS_PER_WRITE = 0;
const MAX_FULL_RECONSTRUCTIONS_PER_WRITE = 1;
const MAX_FULL_DIGESTS_PER_WRITE = 2;

async function write(app: FastifyInstance, request: { method: "PATCH" | "POST" | "DELETE"; url: string; payload: unknown }) {
  counters.parses = 0;
  counters.renders = 0;
  counters.sites.length = 0;
  const res = await app.inject(request as never);
  const scopeStats = (app as unknown as { getLastScopeStats: () => ReturnType<typeof accessConfigFullProcessStats> }).getLastScopeStats();
  return {
    res,
    parses: counters.parses,
    renders: counters.renders,
    reconstructions: scopeStats?.reconstructions ?? -1,
    digests: scopeStats?.digests ?? -1,
    sites: [...counters.sites]
  };
}

function expectSingleRead(label: string, outcome: Awaited<ReturnType<typeof write>>) {
  expect(outcome.res.statusCode, `${label}: ${outcome.res.payload.slice(0, 300)}`).toBe(200);
  expect(JSON.parse(outcome.res.payload).data, label).toMatchObject({ policyRuntimeAck: true });
  expect(outcome.parses, `${label} parses ${outcome.sites.join("\n")}`).toBeLessThanOrEqual(MAX_FULL_PARSES_PER_WRITE);
  expect(outcome.renders, `${label} renders ${outcome.sites.join("\n")}`).toBeLessThanOrEqual(MAX_FULL_RENDERS_PER_WRITE);
  expect(outcome.reconstructions, `${label} WAL reconstructions`).toBeLessThanOrEqual(MAX_FULL_RECONSTRUCTIONS_PER_WRITE);
  expect(outcome.digests, `${label} full digests`).toBeLessThanOrEqual(MAX_FULL_DIGESTS_PER_WRITE);
}

describe("D171-07 single authoritative read per write", () => {
  it("Role and Agent writes parse the full access document at most twice", async () => {
    const fixture = await createFixture();
    const app = await buildApp(fixture);
    try {
      const readSnapshot = async () => {
        const read = await fixture.runtime.ports.roles.readSnapshot();
        if (read.status !== "ok") throw new Error("snapshot unavailable");
        return read.snapshot;
      };
      // The shared authoritative snapshot is read-only for every consumer.
      const shared = await readSnapshot();
      const sharedBefore = JSON.stringify(shared.config);

      const rolePatch = await write(app, { method: "PATCH", url: "/api/admin/roles/wide_role_3", payload: { dryRun: false, version: shared.version, patch: { description: "changed" } } });
      expectSingleRead("ROLE PATCH", rolePatch);
      expect(JSON.stringify(shared.config)).toBe(sharedBefore);

      expectSingleRead("ROLE CREATE", await write(app, { method: "POST", url: "/api/admin/roles", payload: { dryRun: false, version: (await readSnapshot()).version, roleId: "fresh_role", role: { description: "d", allow: { tools: ["wiki_search"] } } } }));
      expectSingleRead("ROLE DELETE", await write(app, { method: "DELETE", url: "/api/admin/roles/fresh_role", payload: { dryRun: false, version: (await readSnapshot()).version } }));
      expectSingleRead("AGENT PATCH", await write(app, { method: "PATCH", url: "/api/admin/agents/agent-5", payload: { dryRun: false, patch: { note: "n" } } }));
      expectSingleRead("AGENT POST", await write(app, { method: "POST", url: "/api/admin/agents", payload: { dryRun: false, agent: { id: "agent-new", name: "New", roles: ["analyst"] } } }));
      expectSingleRead("AGENT DELETE", await write(app, { method: "DELETE", url: "/api/admin/agents/agent-new", payload: {} }));

      // The WAL document is still the committed truth after all six writes.
      const finalSnapshot = await readSnapshot();
      expect(finalSnapshot.config.roles?.wide_role_3?.description).toBe("changed");
      expect(finalSnapshot.config.roles?.fresh_role).toBeUndefined();
      expect(finalSnapshot.config.users.find((user) => user.id === "agent-5")?.note).toBe("n");
      expect(finalSnapshot.config.users.find((user) => user.id === "agent-new")).toBeUndefined();

      // Proxy data-plane activation (`start-split-test-plane.ts` `activate`) also uses
      // `accessConfigOfDocument(snapshot.config)` + `snapshot.accessConfigDigest` without
      // rendering, reparsing, or re-hashing the whole config a second time.
      const { captureCommittedAclPreparation, installConfirmedAclPreparation } = await import("../proxy/acl.js");
      const prepared = captureCommittedAclPreparation();
      expect(prepared).not.toBeNull();
      const proxyReader = await openWalDataPlaneReader(projectRoot);
      try {
        counters.parses = 0;
        counters.renders = 0;
        const proxyStats = await runInAccessConfigParseScope(async () => {
          const proof = await proxyReader.loadColdProof();
          expect(proof.status).toBe("ok");
          if (proof.status !== "ok") throw new Error("proxy proof unavailable");
          const config = accessConfigOfDocument(proof.snapshot.config);
          const { createConfirmedBearerResolver } = await import("../proxy/identity.js");
          createConfirmedBearerResolver(config, proof.snapshot.revokedTokens.map((r) => r.tokenHash));
          const installed = installConfirmedAclPreparation(config, prepared!, proof.snapshot.accessConfigDigest);
          expect(installed.ok).toBe(true);
          return accessConfigFullProcessStats();
        });
        expect(counters.parses).toBe(0);
        expect(counters.renders).toBe(0);
        expect(proxyStats).toEqual({ parses: 0, renders: 0, digests: 1, reconstructions: 1 });
      } finally {
        await proxyReader.close();
      }
    } finally {
      await app.close();
      await fixture.close();
    }
  }, 60_000);

  it("queues one bounded overlapping WAL edit write (200 + 200) and refuses a third concurrent edit with 409 ACCESS_WRITE_BUSY", async () => {
    const { runRolesAgentPublishWindow } = await import("../admin/access-roles-agent-concurrent-edit.js");
    const makeReply = () => {
      const headers: Record<string, string> = {};
      let statusCode = 200;
      let body: unknown;
      const reply = {
        status(code: number) { statusCode = code; return reply; },
        header(k: string, v: string) { headers[k.toLowerCase()] = v; return reply; },
        send(payload: unknown) { body = payload; return reply; },
        get sent() { return body !== undefined; },
        snap: () => ({ statusCode, headers, body })
      };
      return reply as never;
    };

    let releaseFirst!: () => void;
    const firstEntered = new Promise<void>((resolve) => {
      const r1 = makeReply();
      const p1 = runRolesAgentPublishWindow("role_policy_save", projectRoot, r1, async (deferred) => {
        resolve();
        await new Promise<void>((done) => { releaseFirst = done; });
        deferred.status(200).send({ ok: true, id: 1 });
      }, { mapPublishBusyToAccessWrite: true });
      void p1.then(() => {});
      (globalThis as Record<string, unknown>).__p1 = { p1, r1 };
    });
    await firstEntered;

    // Even if a connection update queues on the B-2 fence while writer #1 is active,
    // admitted waiter #2 must wait for the fence within its remaining budget and still return 200.
    const connUpdateDone: string[] = [];
    const { withConnectionCapabilityFence } = await import("../admin/connection-capability-fence.js");
    const connUpdate = withConnectionCapabilityFence(async () => {
      await new Promise((r) => setTimeout(r, 15));
      connUpdateDone.push("conn");
    });

    const r2 = makeReply();
    const p2 = runRolesAgentPublishWindow("role_policy_save", projectRoot, r2, async (deferred) => {
      connUpdateDone.push("r2");
      deferred.status(200).send({ ok: true, id: 2 });
    }, { mapPublishBusyToAccessWrite: true });
    await new Promise((r) => setTimeout(r, 10));

    const r3 = makeReply();
    await runRolesAgentPublishWindow("role_policy_save", projectRoot, r3, async (deferred) => {
      deferred.status(200).send({ ok: true, id: 3 });
    }, { mapPublishBusyToAccessWrite: true });

    const snap3 = (r3 as unknown as { snap: () => { statusCode: number; headers: Record<string, string>; body: { error?: { code?: string } } } }).snap();
    expect(snap3.statusCode).toBe(409);
    expect(snap3.headers["retry-after"]).toBe("5");
    expect(snap3.body?.error?.code).toBe("ACCESS_WRITE_BUSY");

    releaseFirst();
    const { p1, r1 } = (globalThis as Record<string, unknown>).__p1 as { p1: Promise<unknown>; r1: { snap: () => { statusCode: number } } };
    delete (globalThis as Record<string, unknown>).__p1;
    await Promise.all([p1, connUpdate, p2]);
    expect(r1.snap().statusCode).toBe(200);
    expect((r2 as unknown as { snap: () => { statusCode: number } }).snap().statusCode).toBe(200);
    expect(connUpdateDone).toEqual(["conn", "r2"]);

    // While a publish-only operation (e.g. manual_reindex) holds the coordinator,
    // even two edits arriving in the SAME tick admit only ONE waiter; the second is refused immediately.
    const { withPublishCoordinator } = await import("../publish-coordinator.js");
    let releaseReindex!: () => void;
    const reindexEntered = new Promise<void>((resolve) => {
      const pReindex = withPublishCoordinator("manual_reindex", async () => {
        resolve();
        await new Promise<void>((done) => { releaseReindex = done; });
      }, { projectRoot });
      (globalThis as Record<string, unknown>).__pReindex = pReindex;
    });
    await reindexEntered;

    const rw1 = makeReply();
    const rw2 = makeReply();
    const pw1 = runRolesAgentPublishWindow("role_policy_save", projectRoot, rw1, async (deferred) => {
      deferred.status(200).send({ ok: true, id: "w1" });
    }, { mapPublishBusyToAccessWrite: true });
    await runRolesAgentPublishWindow("role_policy_save", projectRoot, rw2, async (deferred) => {
      deferred.status(200).send({ ok: true, id: "w2" });
    }, { mapPublishBusyToAccessWrite: true });
    const snapRw2 = (rw2 as unknown as { snap: () => { statusCode: number; body: { error?: { code?: string } } } }).snap();
    expect(snapRw2.statusCode).toBe(409);
    expect(snapRw2.body?.error?.code).toBe("ACCESS_WRITE_BUSY");

    releaseReindex();
    const pReindex = (globalThis as Record<string, unknown>).__pReindex as Promise<unknown>;
    delete (globalThis as Record<string, unknown>).__pReindex;
    await Promise.all([pReindex, pw1]);
    expect((rw1 as unknown as { snap: () => { statusCode: number } }).snap().statusCode).toBe(200);

    // A later connection update arriving AFTER an admitted publish waiter cannot overtake it on the fence.
    let releaseHolderForFifo!: () => void;
    const fifoOrder: string[] = [];
    const holderFifoEntered = new Promise<void>((resolve) => {
      const fh1 = makeReply();
      const pFh1 = runRolesAgentPublishWindow("role_policy_save", projectRoot, fh1, async (deferred) => {
        resolve();
        await new Promise<void>((done) => { releaseHolderForFifo = done; });
        fifoOrder.push("edit1");
        deferred.status(200).send({ ok: true });
      }, { mapPublishBusyToAccessWrite: true });
      (globalThis as Record<string, unknown>).__pFh1 = pFh1;
    });
    await holderFifoEntered;
    const fh2 = makeReply();
    const pFh2 = runRolesAgentPublishWindow("role_policy_save", projectRoot, fh2, async (deferred) => {
      fifoOrder.push("edit2");
      deferred.status(200).send({ ok: true });
    }, { mapPublishBusyToAccessWrite: true });
    const pLaterConn = withConnectionCapabilityFence(async () => {
      fifoOrder.push("laterConn");
    });
    releaseHolderForFifo();
    const pFh1 = (globalThis as Record<string, unknown>).__pFh1 as Promise<unknown>;
    delete (globalThis as Record<string, unknown>).__pFh1;
    await Promise.all([pFh1, pFh2, pLaterConn]);
    expect(fifoOrder).toEqual(["edit1", "edit2", "laterConn"]);

    // When a connection update holds the B-2 fence first, write A waits on the fence (1 waiter)
    // and write B is immediately refused (never admitting 2 waiters).
    let releaseConnHolder!: () => void;
    const connHolderEntered = new Promise<void>((resolve) => {
      const pConn = withConnectionCapabilityFence(async () => {
        resolve();
        await new Promise<void>((done) => { releaseConnHolder = done; });
      });
      (globalThis as Record<string, unknown>).__pConn = pConn;
    });
    await connHolderEntered;

    const cwA = makeReply();
    const pcwA = runRolesAgentPublishWindow("role_policy_save", projectRoot, cwA, async (deferred) => {
      deferred.status(200).send({ ok: true, id: "cwA" });
    }, { mapPublishBusyToAccessWrite: true });
    await new Promise((r) => setTimeout(r, 15));

    const cwB = makeReply();
    await runRolesAgentPublishWindow("role_policy_save", projectRoot, cwB, async (deferred) => {
      deferred.status(200).send({ ok: true, id: "cwB" });
    }, { mapPublishBusyToAccessWrite: true });
    expect((cwB as unknown as { snap: () => { statusCode: number } }).snap().statusCode).toBe(409);

    releaseConnHolder();
    const pConn = (globalThis as Record<string, unknown>).__pConn as Promise<unknown>;
    delete (globalThis as Record<string, unknown>).__pConn;
    await Promise.all([pConn, pcwA]);
    expect((cwA as unknown as { snap: () => { statusCode: number } }).snap().statusCode).toBe(200);

    // Expired fence waiter with async onTimeout must reject with onTimeout's error, never fulfill undefined.
    let releaseSlowFence!: () => void;
    const slowFenceEntered = new Promise<void>((resolve) => {
      const pSlow = withConnectionCapabilityFence(async () => {
        resolve();
        await new Promise<void>((done) => { releaseSlowFence = done; });
      });
      (globalThis as Record<string, unknown>).__pSlow = pSlow;
    });
    await slowFenceEntered;

    let releaseDiag!: () => void;
    const timeoutStarted = new Promise<void>((resolve) => {
      const pTimed = withConnectionCapabilityFence(async () => "ran", {
        waitDeadlineAt: performance.now() + 15,
        onTimeout: async () => {
          resolve();
          await new Promise<void>((done) => { releaseDiag = done; });
          throw new Error("PUBLISH_COORDINATOR_BUSY_TIMEOUT");
        }
      });
      (globalThis as Record<string, unknown>).__pTimed = pTimed;
    });
    await timeoutStarted;
    let laterConnRanBeforeDiag = false;
    const pAfterTimed = withConnectionCapabilityFence(async () => {
      laterConnRanBeforeDiag = true;
    });
    releaseSlowFence();
    await ((globalThis as Record<string, unknown>).__pSlow as Promise<unknown>);
    delete (globalThis as Record<string, unknown>).__pSlow;
    // Later connection update MUST complete while `releaseDiag` is still pending!
    await pAfterTimed;
    expect(laterConnRanBeforeDiag).toBe(true);
    const pTimed = (globalThis as Record<string, unknown>).__pTimed as Promise<unknown>;
    delete (globalThis as Record<string, unknown>).__pTimed;
    releaseDiag();
    await expect(pTimed).rejects.toThrow("PUBLISH_COORDINATOR_BUSY_TIMEOUT");

    // Pending coordinator acquisition (same synchronous tick, before tryCreateLock resolves)
    // still restricts publish edits to maxWaiters=1 (`200` + `409`).
    let releaseSyncReindex!: () => void;
    const pSyncReindex = withPublishCoordinator("manual_reindex", async () => {
      await new Promise<void>((done) => { releaseSyncReindex = done; });
    }, { projectRoot });
    const sr1 = makeReply();
    const sr2 = makeReply();
    const psr1 = runRolesAgentPublishWindow("role_policy_save", projectRoot, sr1, async (deferred) => {
      deferred.status(200).send({ ok: true });
    }, { mapPublishBusyToAccessWrite: true });
    const psr2 = runRolesAgentPublishWindow("role_policy_save", projectRoot, sr2, async (deferred) => {
      deferred.status(200).send({ ok: true });
    }, { mapPublishBusyToAccessWrite: true });
    await new Promise((r) => setTimeout(r, 25));
    expect((sr2 as unknown as { snap: () => { statusCode: number } }).snap().statusCode).toBe(409);
    releaseSyncReindex();
    await Promise.all([pSyncReindex, psr1, psr2]);
    expect((sr1 as unknown as { snap: () => { statusCode: number } }).snap().statusCode).toBe(200);

    // Zero wait budget still reclaims a stale lock file (dead PID) on the first try.
    const { mkdir, rm: rmFile, writeFile } = await import("node:fs/promises");
    const lockFile = path.join(projectRoot, ".ktx-ui/semantic-publish.lock");
    await mkdir(path.dirname(lockFile), { recursive: true });
    await writeFile(lockFile, JSON.stringify({
      kind: "manual_reindex",
      operationId: "dead-op",
      acquiredAt: new Date(Date.now() - 3600_000).toISOString(),
      pid: 99999999
    }), "utf8");
    const prevBudget = process.env.LUCY_PUBLISH_WAIT_BUDGET_MS;
    process.env.LUCY_PUBLISH_WAIT_BUDGET_MS = "0";
    try {
      const zReply = makeReply();
      await runRolesAgentPublishWindow("role_policy_save", projectRoot, zReply, async (deferred) => {
        deferred.status(200).send({ ok: true });
      }, { mapPublishBusyToAccessWrite: true });
      expect((zReply as unknown as { snap: () => { statusCode: number } }).snap().statusCode).toBe(200);
    } finally {
      if (prevBudget === undefined) delete process.env.LUCY_PUBLISH_WAIT_BUDGET_MS;
      else process.env.LUCY_PUBLISH_WAIT_BUDGET_MS = prevBudget;
    }

    // Cross-process live lock (e.g. pid=1) detected at acquire time evicts the 2nd admitted edit via onContention.
    await writeFile(lockFile, JSON.stringify({
      kind: "manual_reindex",
      operationId: "foreign-proc-op",
      acquiredAt: new Date().toISOString(),
      pid: 1
    }), "utf8");
    const fp1 = makeReply();
    const fp2 = makeReply();
    const pfp1 = runRolesAgentPublishWindow("role_policy_save", projectRoot, fp1, async (deferred) => {
      deferred.status(200).send({ ok: true });
    }, { mapPublishBusyToAccessWrite: true });
    const pfp2 = runRolesAgentPublishWindow("role_policy_save", projectRoot, fp2, async (deferred) => {
      deferred.status(200).send({ ok: true });
    }, { mapPublishBusyToAccessWrite: true });
    await new Promise((r) => setTimeout(r, 30));
    expect((fp2 as unknown as { snap: () => { statusCode: number } }).snap().statusCode).toBe(409);
    await rmFile(lockFile, { force: true });
    await Promise.all([pfp1, pfp2]);
    expect((fp1 as unknown as { snap: () => { statusCode: number } }).snap().statusCode).toBe(200);

    // Direct withPublishCoordinator("role_policy_save") sees a fence-queued role edit and refuses as 3rd writer.
    let releaseDirectMix!: () => void;
    const dm1Entered = new Promise<void>((resolve) => {
      const dm1 = makeReply();
      const pdm1 = runRolesAgentPublishWindow("role_policy_save", projectRoot, dm1, async (deferred) => {
        resolve();
        await new Promise<void>((done) => { releaseDirectMix = done; });
        deferred.status(200).send({ ok: true });
      }, { mapPublishBusyToAccessWrite: true });
      (globalThis as Record<string, unknown>).__pdm1 = { pdm1, dm1 };
    });
    await dm1Entered;
    const dm2 = makeReply();
    const pdm2 = runRolesAgentPublishWindow("role_policy_save", projectRoot, dm2, async (deferred) => {
      deferred.status(200).send({ ok: true });
    }, { mapPublishBusyToAccessWrite: true });
    await expect(
      withPublishCoordinator("role_policy_save", async () => "third", { projectRoot })
    ).rejects.toMatchObject({ code: "PUBLISH_COORDINATOR_BUSY" });
    releaseDirectMix();
    const { pdm1, dm1 } = (globalThis as Record<string, unknown>).__pdm1 as { pdm1: Promise<unknown>; dm1: { snap: () => { statusCode: number } } };
    delete (globalThis as Record<string, unknown>).__pdm1;
    await Promise.all([pdm1, pdm2]);
    expect(dm1.snap().statusCode).toBe(200);
    expect((dm2 as unknown as { snap: () => { statusCode: number } }).snap().statusCode).toBe(200);
  });
});
