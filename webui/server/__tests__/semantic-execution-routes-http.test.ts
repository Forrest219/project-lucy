/**
 * REQ-0292 — HTTP integration coverage for the semantic execution routes:
 *   GET  /api/admin/semantic-execution/status
 *   POST /api/admin/semantic-execution/recover
 *   POST /api/semantic-assets/releases/:id/retry-semantic-execution
 *
 * The route-level tests used to be absent (the three path strings had zero
 * hits under webui/**). They inject the resolved admin context like the reload
 * route tests do and exercise real Fastify routing.
 */

import { mkdir, mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import Fastify from "fastify";
import request from "supertest";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

let projectRoot: string;
let previousRoot: string | undefined;
let previousContentRoot: string | undefined;
let previousAdminsPath: string | undefined;
let previousAuthFlag: string | undefined;
let previousDeploymentMode: string | undefined;
let previousAuditDb: string | undefined;

const STALE_REL = ".ktx-ui/semantic-execution-stale.json";
const RELEASES_REL = ".ktx-ui/semantic-asset-releases.json";

async function writeStale(entries: Record<string, unknown>): Promise<void> {
  await mkdir(path.join(projectRoot, ".ktx-ui"), { recursive: true });
  await writeFile(
    path.join(projectRoot, STALE_REL),
    JSON.stringify({ version: 1, sources: entries }, null, 2),
    "utf8"
  );
}

async function writeReleases(records: unknown[]): Promise<void> {
  await mkdir(path.join(projectRoot, ".ktx-ui"), { recursive: true });
  await writeFile(
    path.join(projectRoot, RELEASES_REL),
    JSON.stringify({ version: 1, records }, null, 2),
    "utf8"
  );
}

async function setAuthMode(mode: "open" | "required"): Promise<void> {
  const { resetAdminsCache, resolveAuthMode } = await import("../auth/admins-store");
  await mkdir(path.join(projectRoot, "webui", "config"), { recursive: true });
  if (mode === "open") {
    process.env.LUCY_DEPLOYMENT_MODE = "development";
    process.env.LUCY_WEBUI_AUTH = "off";
    await writeFile(
      path.join(projectRoot, "webui", "config", "admins.yaml"),
      'version: "1"\nadmins: []\n',
      "utf8"
    );
  } else {
    process.env.LUCY_DEPLOYMENT_MODE = "customer";
    delete process.env.LUCY_WEBUI_AUTH;
    await writeFile(
      path.join(projectRoot, "webui", "config", "admins.yaml"),
      [
        'version: "1"',
        "admins:",
        "  - id: owner-one",
        "    display_name: owner-one",
        '    password_hash: "not-used-here"',
        "    role: owner",
        "    enabled: true",
        '    created_at: "2026-10-27T00:00:00.000Z"'
      ].join("\n") + "\n",
      "utf8"
    );
  }
  resetAdminsCache();
  expect(await resolveAuthMode()).toBe(mode);
}

async function buildRouteApp(options: {
  admin?: { id: string; role: "owner" | "operator" } | null;
  authMode: "open" | "required";
}) {
  const { registerMcpRuntimeRoutes } = await import("../admin/mcp-runtime");
  const app = Fastify();
  app.addHook("onRequest", async (request) => {
    request.lucyAdmin = {
      session: null,
      admin: options.admin
        ? {
            id: options.admin.id,
            display_name: options.admin.id,
            role: options.admin.role,
            enabled: true,
            created_at: "2026-10-27T00:00:00.000Z"
          }
        : null,
      stateUnavailable: false,
      authMode: options.authMode
    };
  });
  registerMcpRuntimeRoutes(app);
  await app.ready();
  return app;
}

const failedRelease = {
  id: "rel-1",
  createdAt: "2026-12-11T00:00:00.000Z",
  status: "published",
  semanticExecutionStatus: "failed",
  semanticExecution: {
    changedSources: ["conn/source"],
    describedSources: [],
    describedTotal: 0,
    lastAttemptAt: "2026-12-11T00:00:01.000Z",
    detail: "readback mismatch"
  }
};

beforeEach(async () => {
  vi.resetModules();
  projectRoot = await mkdtemp(path.join(os.tmpdir(), "lucy-sem-routes-"));
  await writeFile(path.join(projectRoot, "ktx.yaml"), "connections: {}\n", "utf8");
  await mkdir(path.join(projectRoot, "semantic-layer", "conn", "_schema"), { recursive: true });
  await writeFile(
    path.join(projectRoot, "semantic-layer", "conn", "_schema", "s.yaml"),
    "tables: {}\n",
    "utf8"
  );
  previousRoot = process.env.KTX_PROJECT_ROOT;
  previousContentRoot = process.env.LUCY_CONTENT_ROOT;
  previousAdminsPath = process.env.LUCY_ADMINS_CONFIG_PATH;
  previousAuthFlag = process.env.LUCY_WEBUI_AUTH;
  previousDeploymentMode = process.env.LUCY_DEPLOYMENT_MODE;
  previousAuditDb = process.env.LUCY_AUDIT_DB;
  process.env.KTX_PROJECT_ROOT = projectRoot;
  process.env.LUCY_CONTENT_ROOT = ".";
  process.env.LUCY_ADMINS_CONFIG_PATH = path.join(projectRoot, "webui", "config", "admins.yaml");
  process.env.LUCY_AUDIT_DB = path.join(projectRoot, ".ktx-ui", "audit.sqlite");
  const { resetSemanticExecutionGateForTests } = await import("../semantic-execution-settle");
  resetSemanticExecutionGateForTests();
});

afterEach(async () => {
  const { resetSemanticExecutionGateForTests } = await import("../semantic-execution-settle");
  resetSemanticExecutionGateForTests();
  const { resetAuditDbForTests } = await import("../admin/audit");
  resetAuditDbForTests();
  const { resetAdminsCache } = await import("../auth/admins-store");
  resetAdminsCache();
  for (const [key, value] of [
    ["KTX_PROJECT_ROOT", previousRoot],
    ["LUCY_CONTENT_ROOT", previousContentRoot],
    ["LUCY_ADMINS_CONFIG_PATH", previousAdminsPath],
    ["LUCY_WEBUI_AUTH", previousAuthFlag],
    ["LUCY_DEPLOYMENT_MODE", previousDeploymentMode],
    ["LUCY_AUDIT_DB", previousAuditDb]
  ] as const) {
    if (value === undefined) delete process.env[key];
    else process.env[key] = value;
  }
  await rm(projectRoot, { recursive: true, force: true, maxRetries: 5, retryDelay: 50 });
});

describe("REQ-0292 semantic execution HTTP routes", () => {
  it("GET /api/admin/semantic-execution/status is owner-only, read-only and returns REQ-0292 fields", async () => {
    await setAuthMode("required");
    await writeStale({
      "conn/source": {
        releaseId: "rel-1",
        armedAt: "2026-12-11T00:00:00.000Z",
        waitingDigest: "sha256:waiting",
        waitingGeneration: "gen-rel-1"
      }
    });
    await writeReleases([failedRelease]);

    const operatorApp = await buildRouteApp({
      admin: { id: "op-one", role: "operator" },
      authMode: "required"
    });
    const denied = await operatorApp.inject({
      method: "GET",
      url: "/api/admin/semantic-execution/status"
    });
    expect(denied.statusCode).toBe(403);
    expect(denied.json().error.code).toBe("OWNER_REQUIRED");
    await operatorApp.close();

    const ownerApp = await buildRouteApp({
      admin: { id: "owner-one", role: "owner" },
      authMode: "required"
    });
    const before = await readFile(path.join(projectRoot, STALE_REL), "utf8");
    const response = await ownerApp.inject({
      method: "GET",
      url: "/api/admin/semantic-execution/status"
    });
    expect(response.statusCode).toBe(200);
    const data = response.json().data as {
      summary: { staleCount: number; degraded: boolean };
      staleSources: Array<Record<string, unknown>>;
    };
    expect(data.summary).toMatchObject({ staleCount: 1, degraded: false });
    expect(data.staleSources[0]).toMatchObject({
      sourceKey: "conn/source",
      releaseId: "rel-1",
      waitingDigest: "sha256:waiting",
      waitingGeneration: "gen-rel-1",
      manifestViolationDetail: null,
      suggestedAction: "run_reload",
      releaseContext: { releaseId: "rel-1", semanticExecutionStatus: "failed" }
    });
    expect(data.staleSources[0]?.blockedCause).toMatchObject({ reasonCode: "reload_unverified" });
    expect(await readFile(path.join(projectRoot, STALE_REL), "utf8")).toBe(before);
    await ownerApp.close();
  });

  it("POST /api/admin/semantic-execution/recover enforces required auth + owner, validates body and clears with audit", async () => {
    await writeStale({
      "conn/source": { releaseId: "rel-missing", armedAt: "2026-12-11T00:00:00.000Z" }
    });
    await writeReleases([]);

    await setAuthMode("open");
    const openApp = await buildRouteApp({ admin: null, authMode: "open" });
    const notConfigured = await openApp.inject({
      method: "POST",
      url: "/api/admin/semantic-execution/recover",
      payload: { mode: "reverify" }
    });
    expect(notConfigured.statusCode).toBe(400);
    expect(notConfigured.json().error.code).toBe("AUTH_NOT_CONFIGURED");
    await openApp.close();

    await setAuthMode("required");
    const operatorApp = await buildRouteApp({
      admin: { id: "op-one", role: "operator" },
      authMode: "required"
    });
    const forbidden = await operatorApp.inject({
      method: "POST",
      url: "/api/admin/semantic-execution/recover",
      payload: { mode: "reverify" }
    });
    expect(forbidden.statusCode).toBe(403);
    await operatorApp.close();

    const ownerApp = await buildRouteApp({
      admin: { id: "owner-one", role: "owner" },
      authMode: "required"
    });
    const invalid = await ownerApp.inject({
      method: "POST",
      url: "/api/admin/semantic-execution/recover",
      payload: { mode: "force_clear", sources: [], reason: "owner verified the source repair" }
    });
    expect(invalid.statusCode).toBe(400);
    expect(invalid.json().error.code).toBe("INVALID_RECOVER_REQUEST");

    const reverify = await ownerApp.inject({
      method: "POST",
      url: "/api/admin/semantic-execution/recover",
      payload: { mode: "reverify", sources: ["conn/source"] }
    });
    expect(reverify.statusCode).toBe(200);
    expect(reverify.json().data.results).toEqual([
      expect.objectContaining({ sourceKey: "conn/source", outcome: "release_missing" })
    ]);

    const cleared = await ownerApp.inject({
      method: "POST",
      url: "/api/admin/semantic-execution/recover",
      payload: {
        mode: "force_clear",
        sources: ["conn/source"],
        reason: "owner verified the source repair",
        acknowledgeRisk: true
      }
    });
    expect(cleared.statusCode).toBe(200);
    expect(cleared.json().data.results).toEqual([{ sourceKey: "conn/source", outcome: "cleared" }]);
    const gate = JSON.parse(await readFile(path.join(projectRoot, STALE_REL), "utf8")) as {
      sources: Record<string, unknown>;
    };
    expect(gate.sources).toEqual({});
    await ownerApp.close();
  });

  it("POST /api/semantic-assets/releases/:id/retry-semantic-execution returns 404/409/200 shapes", async () => {
    await setAuthMode("open");
    await writeReleases([
      {
        id: "rel-confirmed",
        createdAt: "2026-12-11T00:00:00.000Z",
        status: "published",
        semanticExecutionStatus: "confirmed"
      },
      {
        id: "rel-failed-empty",
        createdAt: "2026-12-11T00:00:00.000Z",
        status: "published",
        semanticExecutionStatus: "failed",
        semanticExecution: {
          changedSources: [],
          describedSources: [],
          describedTotal: 0,
          lastAttemptAt: "2026-12-11T00:00:00.000Z",
          detail: "确认集为空"
        }
      }
    ]);
    const { buildServer } = await import("../index");
    const app = await buildServer();
    await app.ready();
    try {
      const missing = await request(app.server)
        .post("/api/semantic-assets/releases/rel-missing/retry-semantic-execution")
        .send({});
      expect(missing.status).toBe(404);
      expect(missing.body.error.code).toBe("RELEASE_NOT_FOUND");

      const notFailed = await request(app.server)
        .post("/api/semantic-assets/releases/rel-confirmed/retry-semantic-execution")
        .send({});
      expect(notFailed.status).toBe(409);
      expect(notFailed.body.error.code).toBe("SEMANTIC_RETRY_NOT_FAILED");

      const settled = await request(app.server)
        .post("/api/semantic-assets/releases/rel-failed-empty/retry-semantic-execution")
        .send({});
      expect(settled.status).toBe(200);
      expect(settled.body).toMatchObject({
        ok: true,
        data: {
          releaseId: "rel-failed-empty",
          semanticExecutionStatus: "failed",
          detail: "确认集为空，未发起执行层装载"
        }
      });
    } finally {
      await app.close();
    }
  });
});
