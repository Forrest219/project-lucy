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

const BUILD_SHA = "0123456789abcdef0123456789abcdef01234567";

async function writeBuildFixture(
  buildDir: string,
  overrides: { releaseChannel?: "preview" | "unknown"; productVersion?: string } = {}
) {
  const productVersion = overrides.productVersion ?? "0.45.0";
  const releaseChannel = overrides.releaseChannel ?? "preview";
  await mkdir(buildDir, { recursive: true });
  await writeFile(path.join(buildDir, "VERSION"), `${productVersion}\n`, "utf8");
  await writeFile(path.join(buildDir, "BUILD_REVISION"), `${BUILD_SHA}\n`, "utf8");
  await writeFile(
    path.join(buildDir, "BUILD_INFO.json"),
    JSON.stringify({
      schemaVersion: 1,
      productVersion,
      releaseChannel,
      gitSha: BUILD_SHA,
      gitDirty: false
    }),
    "utf8"
  );
}

function expectedIdentity(overrides: Partial<Record<string, unknown>> = {}) {
  return {
    productVersion: "0.45.0",
    lucyVersion: "0.45.0",
    gitSha: BUILD_SHA,
    gitDirty: false,
    bundledKtxVersion: "0.16.0",
    releaseChannel: "preview",
    candidateVersion: null,
    displayVersion: "0.45.0 Preview",
    ...overrides
  };
}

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

  it("PV-06/07 keeps the legacy-only contract compatible with new fields and public GET rules", async () => {
    const { buildServer } = await import("../index.js");
    const app = buildServer();
    await app.ready();

    const version = await app.inject({ method: "GET", url: "/api/version" });
    const health = await app.inject({ method: "GET", url: "/api/health" });
    expect(version.statusCode).toBe(200);
    expect(health.statusCode).toBe(200);
    const versionData = version.json().data;
    const healthData = health.json().data;
    expect(versionData.productVersion).toBe(versionData.lucyVersion);
    expect(versionData.productVersion).toMatch(/^(0|[1-9]\d*)\.(0|[1-9]\d*)\.(0|[1-9]\d*)$/);
    expect(["preview", "unknown"]).toContain(versionData.releaseChannel);
    expect(versionData.candidateVersion).toBeNull();
    expect(versionData.displayVersion).toBe(
      versionData.releaseChannel === "preview"
        ? `${versionData.productVersion} Preview`
        : versionData.productVersion
    );
    expect(versionData.gitSha).toEqual(expect.any(String));
    expect(versionData.gitDirty).toEqual(expect.any(Boolean));
    expect(versionData.bundledKtxVersion).toEqual(expect.any(String));
    for (const key of [
      "productVersion",
      "lucyVersion",
      "gitSha",
      "gitDirty",
      "bundledKtxVersion",
      "releaseChannel",
      "candidateVersion",
      "displayVersion"
    ]) {
      expect(healthData[key]).toEqual(versionData[key]);
    }

    expect(isPublicApi("GET", "/api/health")).toBe(true);
    expect(isPublicApi("POST", "/api/health")).toBe(false);
    expect(isPublicApi("GET", "/api/health/extra")).toBe(false);
    expect(isPublicApi("GET", "/api/version/extra")).toBe(false);
    const postVersion = await app.inject({ method: "POST", url: "/api/version" });
    expect(postVersion.statusCode).not.toBe(200);
    const extraVersion = await app.inject({ method: "GET", url: "/api/version/extra" });
    expect(extraVersion.statusCode).not.toBe(200);
    await app.close();
  });

  it("PV-06 serves one frozen preview identity on both GETs without request-time re-reads", async () => {
    const buildDir = path.join(tempRoot, "authoritative-build");
    await writeBuildFixture(buildDir);
    const { buildServer } = await import("../index.js");
    const warn = vi.fn();
    const app = buildServer({
      buildIdentity: {
        buildDir,
        env: { LUCY_BUNDLED_KTX_VERSION: "0.16.0" },
        warn
      }
    });
    await app.ready();

    const version = await app.inject({ method: "GET", url: "/api/version" });
    const health = await app.inject({ method: "GET", url: "/api/health" });
    expect(warn).not.toHaveBeenCalled();
    expect(version.json()).toEqual({ ok: true, data: expectedIdentity() });
    const healthData = health.json().data;
    for (const [key, value] of Object.entries(expectedIdentity())) {
      expect(healthData[key]).toEqual(value);
    }
    expect(healthData.productVersion).toBe(healthData.lucyVersion);
    // Public version payload must not leak internal paths or raw errors.
    expect(JSON.stringify(version.json())).not.toContain(buildDir);
    expect(JSON.stringify(version.json())).not.toContain(tempRoot);

    // Identity is frozen at startup: removing the source files must not change
    // answers or trigger request-time identity resolution.
    await rm(buildDir, { recursive: true, force: true });
    const afterVersion = await app.inject({ method: "GET", url: "/api/version" });
    const afterHealth = await app.inject({ method: "GET", url: "/api/health" });
    expect(afterVersion.json().data).toEqual(expectedIdentity());
    for (const [key, value] of Object.entries(expectedIdentity())) {
      expect(afterHealth.json().data[key]).toEqual(value);
    }

    // Concurrent polling observes the same snapshot.
    const polls = await Promise.all(
      Array.from({ length: 6 }, (_, index) =>
        app.inject({ method: "GET", url: index % 2 === 0 ? "/api/version" : "/api/health" })
      )
    );
    for (const poll of polls) {
      expect(poll.statusCode).toBe(200);
      for (const [key, value] of Object.entries(expectedIdentity())) {
        expect(poll.json().data[key]).toEqual(value);
      }
    }
    await app.close();
  });

  it("PV-06/07 keeps a controlled unknown build numeric-only and public fields equal", async () => {
    const buildDir = path.join(tempRoot, "authoritative-unknown");
    await writeBuildFixture(buildDir, { releaseChannel: "unknown" });
    const { buildServer } = await import("../index.js");
    const app = buildServer({
      buildIdentity: {
        buildDir,
        env: { LUCY_BUNDLED_KTX_VERSION: "0.16.0" },
        warn: vi.fn()
      }
    });
    await app.ready();

    const expected = expectedIdentity({ releaseChannel: "unknown", displayVersion: "0.45.0" });
    const version = (await app.inject({ method: "GET", url: "/api/version" })).json();
    const health = (await app.inject({ method: "GET", url: "/api/health" })).json();
    expect(version.data).toEqual(expected);
    for (const [key, value] of Object.entries(expected)) {
      expect(health.data[key]).toEqual(value);
    }
    expect(JSON.stringify(version)).not.toContain("Preview");
    await app.close();
  });

  it("PV-06 health overlays frozen identity over a stale diagnostic snapshot", async () => {
    const buildDir = path.join(tempRoot, "authoritative-stale-health");
    await writeBuildFixture(buildDir);
    const { buildServer } = await import("../index.js");
    const app = buildServer({
      buildIdentity: {
        buildDir,
        env: { LUCY_BUNDLED_KTX_VERSION: "0.16.0" },
        warn: vi.fn()
      }
    });
    await app.ready();
    const snapshot = (
      app as unknown as {
        diagnosticSnapshot?: {
          close: () => Promise<void>;
          resetPublishedForTests?: () => void;
          published?: unknown;
        };
      }
    ).diagnosticSnapshot;
    await snapshot?.close();
    snapshot?.resetPublishedForTests?.();
    if (snapshot) {
      snapshot.published = {
        generation: 0,
        data: {
          status: "ok",
          productVersion: "0.1.0",
          lucyVersion: "0.1.0",
          gitSha: "ffffffffffffffffffffffffffffffffffffffff",
          gitDirty: true,
          bundledKtxVersion: "9.9.9",
          releaseChannel: "unknown",
          candidateVersion: "rc-1",
          displayVersion: "0.1.0"
        },
        observedAtWall: new Date().toISOString(),
        observedAtMono: performance.now()
      };
    }

    const health = (await app.inject({ method: "GET", url: "/api/health" })).json();
    for (const [key, value] of Object.entries(expectedIdentity())) {
      expect(health.data[key]).toEqual(value);
    }
    await app.close();
  });
});
