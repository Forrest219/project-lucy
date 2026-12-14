/**
 * REQ-0212 — management API guidanceVersion negotiation + no side effects.
 * Does not touch mcp-proxy / detail-recovery (parallel ownership).
 */
import { mkdir, mkdtemp, rm, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import request from "supertest";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { resetAdminsCache } from "../auth/admins-store.js";
import { PUBLISH_COORDINATOR_LOCK_REL } from "../publish-coordinator.js";

let projectRoot: string;
let previousRoot: string | undefined;
let previousContentRoot: string | undefined;
let previousAuth: string | undefined;
let previousAdminsPath: string | undefined;
let previousSessionSecret: string | undefined;

async function makeProject(): Promise<string> {
  const root = await mkdtemp(path.join(os.tmpdir(), "lucy-pg-guidance-api-"));
  await writeFile(
    path.join(root, "ktx.yaml"),
    "connections:\n  customer-db:\n    driver: mysql\n    schemas:\n      - chatbi\n",
    "utf8"
  );
  await mkdir(path.join(root, "semantic-layer", "customer-db", "_schema"), { recursive: true });
  await writeFile(
    path.join(root, "semantic-layer", "customer-db", "_schema", "chatbi.yaml"),
    "tables: {}\n",
    "utf8"
  );
  await mkdir(path.join(root, "webui", "config"), { recursive: true });
  await mkdir(path.join(root, ".ktx-ui"), { recursive: true });
  await writeFile(path.join(root, "webui", "config", "access.yaml"), "users: []\n", "utf8");
  return root;
}

function sessionCookie(setCookie: string | string[] | undefined): string {
  const raw = Array.isArray(setCookie) ? setCookie[0] : setCookie;
  return String(raw ?? "").split(";")[0] ?? "";
}

async function writeActiveReleaseAndLock(root: string, releaseId: string): Promise<void> {
  const uiDir = path.join(root, ".ktx-ui");
  await mkdir(uiDir, { recursive: true });
  await writeFile(
    path.join(uiDir, "semantic-asset-releases.json"),
    JSON.stringify({
      version: 1,
      records: [
        {
          id: releaseId,
          createdAt: "2026-12-14T08:08:42.000Z",
          actor: "admin",
          status: "reindexing",
          connectionIds: ["hive-jd"],
          files: [],
          changedSources: [{ connectionId: "hive-jd", sourceName: "app_user_tail_behavior_i_d" }],
          validation: { ok: true, results: [] }
        }
      ]
    }),
    "utf8"
  );
  await writeFile(
    path.join(root, PUBLISH_COORDINATOR_LOCK_REL),
    JSON.stringify({
      kind: "batch_import",
      operationId: "op-reindex",
      acquiredAt: new Date().toISOString(),
      pid: process.pid,
      releaseId,
      phase: "reindexing"
    }),
    "utf8"
  );
}

beforeEach(() => {
  vi.resetModules();
  previousRoot = process.env.KTX_PROJECT_ROOT;
  previousContentRoot = process.env.LUCY_CONTENT_ROOT;
  previousAuth = process.env.LUCY_WEBUI_AUTH;
  previousAdminsPath = process.env.LUCY_ADMINS_CONFIG_PATH;
  previousSessionSecret = process.env.LUCY_WEBUI_SESSION_SECRET;
  vi.clearAllMocks();
});

afterEach(async () => {
  if (previousRoot === undefined) delete process.env.KTX_PROJECT_ROOT;
  else process.env.KTX_PROJECT_ROOT = previousRoot;
  if (previousContentRoot === undefined) delete process.env.LUCY_CONTENT_ROOT;
  else process.env.LUCY_CONTENT_ROOT = previousContentRoot;
  if (previousAuth === undefined) delete process.env.LUCY_WEBUI_AUTH;
  else process.env.LUCY_WEBUI_AUTH = previousAuth;
  if (previousAdminsPath === undefined) delete process.env.LUCY_ADMINS_CONFIG_PATH;
  else process.env.LUCY_ADMINS_CONFIG_PATH = previousAdminsPath;
  if (previousSessionSecret === undefined) delete process.env.LUCY_WEBUI_SESSION_SECRET;
  else process.env.LUCY_WEBUI_SESSION_SECRET = previousSessionSecret;
  resetAdminsCache();
  if (projectRoot) await rm(projectRoot, { recursive: true, force: true, maxRetries: 5, retryDelay: 50 });
});

describe("GET /api/semantic-assets/publish-authority · REQ-0212 guidance", () => {
  it("legacy client (no guidanceVersion) keeps run_sync_index on first baseline_missing", async () => {
    projectRoot = await makeProject();
    process.env.KTX_PROJECT_ROOT = projectRoot;
    process.env.LUCY_CONTENT_ROOT = ".";
    const { buildServer } = await import("../index");
    const app = await buildServer();
    await app.ready();

    const res = await request(app.server).get("/api/semantic-assets/publish-authority").expect(200);
    expect(res.body.data).toMatchObject({
      state: "unavailable",
      reason: "baseline_missing",
      action: "run_sync_index"
    });
    expect(res.body.data.guidanceVersion).toBeUndefined();
    expect(res.body.data.check_release_status).toBeUndefined();
    await app.close();
  });

  it("legacy client omits action while a related release is actively reindexing", async () => {
    projectRoot = await makeProject();
    process.env.KTX_PROJECT_ROOT = projectRoot;
    process.env.LUCY_CONTENT_ROOT = ".";
    const releaseId = "rel_20261214_080842_683_d50aa74c";
    await writeActiveReleaseAndLock(projectRoot, releaseId);

    const { buildServer } = await import("../index");
    const app = await buildServer();
    await app.ready();

    const res = await request(app.server).get("/api/semantic-assets/publish-authority").expect(200);
    expect(res.body.data.state).toBe("unavailable");
    expect(res.body.data.action).toBeUndefined();
    expect(String(res.body.data.hint)).toContain("正在发布");
    expect(String(res.body.data.hint)).not.toMatch(/执行「同步索引」/);
    await app.close();
  });

  it("guidanceVersion=2 returns check_release_status for related active reindex", async () => {
    projectRoot = await makeProject();
    process.env.KTX_PROJECT_ROOT = projectRoot;
    process.env.LUCY_CONTENT_ROOT = ".";
    const releaseId = "rel_20261214_080842_683_d50aa74c";
    await writeActiveReleaseAndLock(projectRoot, releaseId);

    const { buildServer } = await import("../index");
    const app = await buildServer();
    await app.ready();

    const res = await request(app.server)
      .get("/api/semantic-assets/publish-authority")
      .query({ guidanceVersion: "2" })
      .expect(200);
    expect(res.body.data).toMatchObject({
      state: "unavailable",
      action: "check_release_status",
      guidanceVersion: 2,
      related: { status: "active", releaseId }
    });
    expect(String(res.body.data.hint)).toContain("无需再次同步");
    await app.close();
  });

  it("unknown guidanceVersion stays on the legacy dialect", async () => {
    projectRoot = await makeProject();
    process.env.KTX_PROJECT_ROOT = projectRoot;
    process.env.LUCY_CONTENT_ROOT = ".";
    await writeActiveReleaseAndLock(projectRoot, "rel_20261214_080842_683_d50aa74c");

    const { buildServer } = await import("../index");
    const app = await buildServer();
    await app.ready();

    const res = await request(app.server)
      .get("/api/semantic-assets/publish-authority")
      .query({ guidanceVersion: "9" })
      .expect(200);
    expect(res.body.data.action).not.toBe("check_release_status");
    expect(res.body.data.guidanceVersion).toBeUndefined();
    await app.close();
  });

  it("repeated status reads do not create a baseline or release (no side effects)", async () => {
    projectRoot = await makeProject();
    process.env.KTX_PROJECT_ROOT = projectRoot;
    process.env.LUCY_CONTENT_ROOT = ".";
    const { buildServer } = await import("../index");
    const app = await buildServer();
    await app.ready();

    const first = await request(app.server).get("/api/semantic-assets/publish-authority").expect(200);
    const second = await request(app.server)
      .get("/api/semantic-assets/publish-authority")
      .query({ guidanceVersion: "2" })
      .expect(200);
    expect(first.body.data.state).toBe("unavailable");
    expect(second.body.data.state).toBe("unavailable");
    expect(second.body.data.action).toBe("run_sync_index");

    const { readPublishAuthority } = await import("../publish-authority.js");
    const again = await readPublishAuthority(projectRoot);
    expect(again.state).toBe("unavailable");
    await app.close();
  });

  it("sets Cache-Control no-store and Vary so negotiated dialects stay isolated", async () => {
    projectRoot = await makeProject();
    process.env.KTX_PROJECT_ROOT = projectRoot;
    process.env.LUCY_CONTENT_ROOT = ".";
    const releaseId = "rel_20261214_080842_683_d50aa74c";
    await writeActiveReleaseAndLock(projectRoot, releaseId);

    const { buildServer } = await import("../index");
    const app = await buildServer();
    await app.ready();

    const legacy = await request(app.server).get("/api/semantic-assets/publish-authority").expect(200);
    const v2 = await request(app.server)
      .get("/api/semantic-assets/publish-authority")
      .query({ guidanceVersion: "2" })
      .expect(200);

    for (const res of [legacy, v2]) {
      expect(String(res.headers["cache-control"] ?? "")).toMatch(/no-store/i);
      expect(String(res.headers.vary ?? "")).toMatch(/Cookie/i);
      expect(String(res.headers.vary ?? "")).toMatch(/Authorization/i);
    }
    // Version isolation: same underlying state, different dialects — no shared action field.
    expect(legacy.body.data.action).toBeUndefined();
    expect(legacy.body.data.guidanceVersion).toBeUndefined();
    expect(v2.body.data.action).toBe("check_release_status");
    expect(v2.body.data.guidanceVersion).toBe(2);
    expect(v2.body.data.related?.releaseId).toBe(releaseId);
    await app.close();
  });

  it("corrupt lock file yields verification only — never run_sync_index", async () => {
    projectRoot = await makeProject();
    process.env.KTX_PROJECT_ROOT = projectRoot;
    process.env.LUCY_CONTENT_ROOT = ".";
    await mkdir(path.join(projectRoot, ".ktx-ui"), { recursive: true });
    await writeFile(path.join(projectRoot, PUBLISH_COORDINATOR_LOCK_REL), "{corrupt-lock", "utf8");

    const { buildServer } = await import("../index");
    const app = await buildServer();
    await app.ready();

    const legacy = await request(app.server).get("/api/semantic-assets/publish-authority").expect(200);
    const v2 = await request(app.server)
      .get("/api/semantic-assets/publish-authority")
      .query({ guidanceVersion: "2" })
      .expect(200);

    for (const res of [legacy, v2]) {
      expect(res.body.data.state).toBe("unavailable");
      expect(res.body.data.action).toBeUndefined();
      expect(res.body.data.action).not.toBe("run_sync_index");
      expect(String(res.body.data.hint ?? "")).toMatch(/核验/);
      expect(JSON.stringify(res.body)).not.toMatch(/corrupt-lock|SyntaxError|Unexpected/i);
    }
    expect(v2.body.data.related?.status).toBe("uncertain");
    await app.close();
  });

  it("sourceName-only query does not treat same-name as related active", async () => {
    projectRoot = await makeProject();
    process.env.KTX_PROJECT_ROOT = projectRoot;
    process.env.LUCY_CONTENT_ROOT = ".";
    await writeActiveReleaseAndLock(projectRoot, "rel_20261214_080842_683_d50aa74c");

    const { buildServer } = await import("../index");
    const app = await buildServer();
    await app.ready();

    const res = await request(app.server)
      .get("/api/semantic-assets/publish-authority")
      .query({
        guidanceVersion: "2",
        sourceName: "app_user_tail_behavior_i_d"
      })
      .expect(200);
    expect(res.body.data.action).not.toBe("check_release_status");
    expect(res.body.data.related?.status).not.toBe("active");
    expect(String(res.body.data.hint ?? "")).not.toMatch(/执行「同步索引」/);
    await app.close();
  });

  it("required auth: anonymous cannot read publish-authority; owner session can with no write side effects", async () => {
    projectRoot = await makeProject();
    process.env.KTX_PROJECT_ROOT = projectRoot;
    process.env.LUCY_CONTENT_ROOT = ".";
    process.env.LUCY_WEBUI_AUTH = "required";
    process.env.LUCY_ADMINS_CONFIG_PATH = path.join(projectRoot, "webui", "config", "admins.yaml");
    process.env.LUCY_WEBUI_SESSION_SECRET = "test-session-secret-32bytes-min!!";
    await writeFile(path.join(projectRoot, "webui", "config", "admins.yaml"), "version: \"1\"\nadmins: []\n", "utf8");
    resetAdminsCache();

    const { buildServer } = await import("../index");
    const app = await buildServer();
    await app.ready();

    const denied = await request(app.server).get("/api/semantic-assets/publish-authority");
    expect(denied.status).toBe(401);
    expect(denied.body?.data?.related).toBeUndefined();
    expect(denied.body?.data?.action).toBeUndefined();

    const boot = await request(app.server)
      .post("/api/auth/bootstrap")
      .send({ adminId: "pg-owner", displayName: "PG Owner", password: "correct-horse" })
      .expect(200);
    const cookie = sessionCookie(boot.headers["set-cookie"]);
    expect(cookie).toBeTruthy();

    const allowed = await request(app.server)
      .get("/api/semantic-assets/publish-authority")
      .set("Cookie", cookie)
      .query({ guidanceVersion: "2" })
      .expect(200);
    expect(allowed.body.data.state).toBe("unavailable");
    expect(allowed.body.data.action).toBe("run_sync_index");
    expect(String(allowed.headers["cache-control"] ?? "")).toMatch(/no-store/i);

    const { readPublishAuthority } = await import("../publish-authority.js");
    const after = await readPublishAuthority(projectRoot);
    expect(after.state).toBe("unavailable");
    await app.close();
  });
});
