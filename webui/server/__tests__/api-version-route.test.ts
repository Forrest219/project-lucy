import { mkdir, mkdtemp, rm, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { isPublicApi } from "../auth/guard.js";
import { resetAdminsCache } from "../auth/admins-store.js";
import { resetSessionSecretCache } from "../auth/session.js";
import { createEmptyAuditDbStub } from "./helpers/audit-db-stub.js";

vi.mock("../admin/audit.js", () => ({
  getAuditDb: vi.fn(() => createEmptyAuditDbStub()),
  recordConfigChange: vi.fn(async () => 1),
  updateConfigChangeStatus: vi.fn(async () => undefined),
  registerAgentAuditRoutes: vi.fn(),
  registerAuditRoutes: vi.fn()
}));

const ENV_KEYS = [
  "KTX_PROJECT_ROOT",
  "LUCY_ADMINS_CONFIG_PATH",
  "LUCY_WEBUI_SESSION_SECRET",
  "LUCY_WEBUI_AUTH",
  "LUCY_DEPLOYMENT_MODE",
  "LUCY_WEBUI_BOOTSTRAP_TOKEN_FILE"
] as const;

describe("GET /api/version contract (REQ-0238)", () => {
  let tempRoot: string;
  const saved: Partial<Record<(typeof ENV_KEYS)[number], string | undefined>> = {};

  beforeEach(async () => {
    tempRoot = await mkdtemp(path.join(os.tmpdir(), "lucy-api-version-"));
    await mkdir(path.join(tempRoot, "webui", "config"), { recursive: true });
    await writeFile(path.join(tempRoot, "webui", "config", "admins.yaml"), 'version: "1"\nadmins: []\n', "utf8");
    await writeFile(path.join(tempRoot, "webui", "config", "access.yaml"), "users: []\n", "utf8");
    await writeFile(path.join(tempRoot, "ktx.yaml"), "connections: {}\n", "utf8");

    for (const key of ENV_KEYS) saved[key] = process.env[key];
    process.env.KTX_PROJECT_ROOT = tempRoot;
    process.env.LUCY_ADMINS_CONFIG_PATH = path.join(tempRoot, "webui", "config", "admins.yaml");
    process.env.LUCY_WEBUI_SESSION_SECRET = "test-session-secret-32bytes-min!!";
    process.env.LUCY_DEPLOYMENT_MODE = "customer";
    delete process.env.LUCY_WEBUI_AUTH;
    delete process.env.LUCY_WEBUI_BOOTSTRAP_TOKEN_FILE;
    resetAdminsCache();
    resetSessionSecretCache();
  });

  afterEach(async () => {
    for (const key of ENV_KEYS) {
      if (saved[key] === undefined) delete process.env[key];
      else process.env[key] = saved[key];
    }
    resetAdminsCache();
    resetSessionSecretCache();
    await rm(tempRoot, { recursive: true, force: true });
  });

  it("guard keeps /api/version a public GET probe", () => {
    expect(isPublicApi("GET", "/api/version")).toBe(true);
    expect(isPublicApi("POST", "/api/version")).toBe(false);
    expect(isPublicApi("GET", "/api/version/extra")).toBe(false);
  });

  it("serves read-only process identity without auth (previously 404)", async () => {
    const { buildServer } = await import("../index.js");
    const app = buildServer();
    await app.ready();

    const response = await app.inject({ method: "GET", url: "/api/version" });
    expect(response.statusCode).toBe(200);
    const body = response.json();
    expect(body.ok).toBe(true);
    expect(body.data.lucyVersion).toMatch(/^\d+\.\d+\.\d+/);
    expect(body.data.gitSha).toEqual(expect.any(String));
    expect(body.data.gitSha.length).toBeGreaterThan(0);
    expect(body.data.gitDirty).toEqual(expect.any(Boolean));
    expect(body.data.bundledKtxVersion).toEqual(expect.any(String));
    expect(body.data.bundledKtxVersion.length).toBeGreaterThan(0);

    const health = await app.inject({ method: "GET", url: "/api/health" });
    expect(health.json().data.lucyVersion).toBe(body.data.lucyVersion);
    await app.close();
  });
});
