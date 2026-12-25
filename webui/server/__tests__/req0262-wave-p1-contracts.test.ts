import { mkdir, mkdtemp, rm, writeFile } from "node:fs/promises";
import type { AddressInfo } from "node:net";
import os from "node:os";
import path from "node:path";
import Fastify from "fastify";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  AMBIGUOUS_PROTOCOL_HEADER,
  AmbiguousProtocolHeaderError,
  INBOUND_GATEWAY_HEADER_PAIRS,
  assertNoAmbiguousInboundGatewayHeaders,
  resolveHeaderPairOrReject400
} from "../http-protocol-headers";
import { createEmptyAuditDbStub } from "./helpers/audit-db-stub.js";
import {
  createAuthFixture,
  login,
  loginCookie,
  protectedAdminRead,
  startLucy,
  type AuthFixture,
  type RunningLucy
} from "./webui-auth-fixture.js";
import { api } from "./webui-auth-fixture.js";
import {
  LEGACY_SESSION_COOKIE,
  SESSION_COOKIE,
  clearSessionCookie
} from "../auth/session.js";
import { degradeHeaders } from "../entry-performance-timing.js";
import {
  CONSOLE_BUSY_REASON_HEADER,
  LEGACY_BUSY_REASON_HEADER
} from "../display-http.js";
import {
  CORRELATION_HEADER_NAMES,
  LEGACY_CORRELATION_HEADER_NAMES,
  allocateIngressIdentity,
  buildCorrelationHeaders
} from "../proxy/ingress-registry.js";
import { projectDetailResult } from "../proxy/detail-result-projection.js";
import { loadBrandingConfig } from "../branding.js";
import { resolveLucyVersion } from "../lucy-version.js";

vi.mock("../admin/audit.js", () => ({
  getAuditDb: vi.fn(() => createEmptyAuditDbStub()),
  recordConfigChange: vi.fn(async () => 1),
  updateConfigChangeStatus: vi.fn(async () => undefined),
  registerAgentAuditRoutes: vi.fn(),
  registerAuditRoutes: vi.fn()
}));

const SENSITIVE_CANONICAL = "bootstrap-secret-canonical-AAA";
const SENSITIVE_LEGACY = "bootstrap-secret-legacy-BBB";

function encodeCookieToken(cookiePair: string): string {
  const idx = cookiePair.indexOf("=");
  return decodeURIComponent(cookiePair.slice(idx + 1));
}

function clearCookieNames(response: Response): string[] {
  const all = response.headers.getSetCookie?.() ?? [];
  return all
    .filter((value) => value.includes("Max-Age=0"))
    .map((value) => value.split("=")[0] ?? "");
}

describe("REQ-0262 SC-02 — inbound gateway header dual-read", () => {
  it("resolves canonical-only, legacy-only and byte-equal dual for all 10 pairs", () => {
    for (const pair of INBOUND_GATEWAY_HEADER_PAIRS) {
      const value = pair.sensitive ? SENSITIVE_CANONICAL : `value-${pair.canonical}`;
      const options = { sensitive: pair.sensitive };
      expect(resolveHeaderPairOrReject400({ [pair.canonical]: value }, pair.canonical, pair.legacy, options)).toBe(value);
      expect(resolveHeaderPairOrReject400({ [pair.legacy]: value }, pair.canonical, pair.legacy, options)).toBe(value);
      expect(
        resolveHeaderPairOrReject400(
          { [pair.canonical]: value, [pair.legacy]: value },
          pair.canonical,
          pair.legacy,
          options
        )
      ).toBe(value);
      // Fastify / Node deliver lower-cased header keys.
      expect(
        resolveHeaderPairOrReject400(
          { [pair.canonical.toLowerCase()]: value, [pair.legacy.toLowerCase()]: value },
          pair.canonical,
          pair.legacy,
          options
        )
      ).toBe(value);
      expect(resolveHeaderPairOrReject400({}, pair.canonical, pair.legacy, options)).toBeNull();
    }
  });

  it("rejects conflicting values with 400 AMBIGUOUS_PROTOCOL_HEADER and never echoes values", () => {
    for (const pair of INBOUND_GATEWAY_HEADER_PAIRS) {
      const canonicalValue = pair.sensitive ? SENSITIVE_CANONICAL : `canonical-${pair.canonical}`;
      const legacyValue = pair.sensitive ? SENSITIVE_LEGACY : `legacy-${pair.legacy}`;
      let caught: unknown;
      try {
        resolveHeaderPairOrReject400(
          { [pair.canonical]: canonicalValue, [pair.legacy]: legacyValue },
          pair.canonical,
          pair.legacy,
          { sensitive: pair.sensitive }
        );
      } catch (error) {
        caught = error;
      }
      expect(caught).toBeInstanceOf(AmbiguousProtocolHeaderError);
      const error = caught as AmbiguousProtocolHeaderError;
      expect(error.code).toBe(AMBIGUOUS_PROTOCOL_HEADER);
      expect(error.statusCode).toBe(400);
      expect(error.detail).toEqual({ canonicalHeader: pair.canonical, legacyHeader: pair.legacy });
      expect(error.message).not.toContain(canonicalValue);
      expect(error.message).not.toContain(legacyValue);
    }
  });

  it("Fastify edge returns 200 for single/equal forms and 400 with exact envelope on conflict", async () => {
    const app = Fastify();
    app.addHook("onRequest", async (request) => {
      assertNoAmbiguousInboundGatewayHeaders(request.headers);
    });
    app.setErrorHandler((error, _request, reply) => {
      if (error instanceof AmbiguousProtocolHeaderError) {
        reply.status(400).send({
          ok: false,
          error: {
            code: AMBIGUOUS_PROTOCOL_HEADER,
            message: "协议头取值冲突，请求已拒绝",
            detail: error.detail
          }
        });
        return;
      }
      reply.status(500).send({ ok: false, error: { code: "INTERNAL" } });
    });
    app.get("/echo", async (request) => {
      const resolved = Object.fromEntries(
        INBOUND_GATEWAY_HEADER_PAIRS.map((pair) => [
          pair.canonical,
          resolveHeaderPairOrReject400(request.headers, pair.canonical, pair.legacy, {
            sensitive: pair.sensitive
          })
        ])
      );
      return { ok: true, data: resolved };
    });
    await app.ready();
    try {
      for (const pair of INBOUND_GATEWAY_HEADER_PAIRS) {
        const value = pair.sensitive ? SENSITIVE_CANONICAL : `value-${pair.canonical}`;
        for (const headers of [
          { [pair.canonical]: value },
          { [pair.legacy]: value },
          { [pair.canonical]: value, [pair.legacy]: value }
        ]) {
          const res = await app.inject({ method: "GET", url: "/echo", headers });
          expect(res.statusCode).toBe(200);
          expect(res.json().data[pair.canonical]).toBe(value);
        }
        const canonicalValue = pair.sensitive ? SENSITIVE_CANONICAL : `canonical-${pair.canonical}`;
        const legacyValue = pair.sensitive ? SENSITIVE_LEGACY : `legacy-${pair.legacy}`;
        const conflict = await app.inject({
          method: "GET",
          url: "/echo",
          headers: { [pair.canonical]: canonicalValue, [pair.legacy]: legacyValue }
        });
        expect(conflict.statusCode).toBe(400);
        expect(conflict.json()).toMatchObject({
          ok: false,
          error: {
            code: AMBIGUOUS_PROTOCOL_HEADER,
            message: expect.any(String),
            detail: { canonicalHeader: pair.canonical, legacyHeader: pair.legacy }
          }
        });
        expect(conflict.body).not.toContain(canonicalValue);
        expect(conflict.body).not.toContain(legacyValue);
      }
    } finally {
      await app.close();
    }
  });

  it("real Fastify auth entry rejects conflicting bootstrap headers without echoing tokens", async () => {
    const root = await mkdtemp(path.join(os.tmpdir(), "req0262-bootstrap-headers-"));
    const saved = {
      root: process.env.KTX_PROJECT_ROOT,
      admins: process.env.LUCY_ADMINS_CONFIG_PATH,
      secret: process.env.LUCY_WEBUI_SESSION_SECRET,
      tokenFile: process.env.LUCY_WEBUI_BOOTSTRAP_TOKEN_FILE,
      mode: process.env.LUCY_DEPLOYMENT_MODE,
      auth: process.env.LUCY_WEBUI_AUTH
    };
    try {
      await mkdir(path.join(root, "webui", "config"), { recursive: true });
      await mkdir(path.join(root, ".ktx-ui"), { recursive: true });
      await writeFile(path.join(root, "ktx.yaml"), "connections: {}\n", "utf8");
      await writeFile(path.join(root, "webui", "config", "access.yaml"), "users: []\n", "utf8");
      await writeFile(path.join(root, "webui", "config", "admins.yaml"), 'version: "1"\nadmins: []\n', "utf8");
      const tokenFile = path.join(root, "bootstrap-token");
      await writeFile(tokenFile, "expected-bootstrap-token\n", "utf8");
      process.env.KTX_PROJECT_ROOT = root;
      process.env.LUCY_ADMINS_CONFIG_PATH = path.join(root, "webui", "config", "admins.yaml");
      process.env.LUCY_WEBUI_SESSION_SECRET = `${"x".repeat(32)}-${Date.now()}`;
      process.env.LUCY_WEBUI_BOOTSTRAP_TOKEN_FILE = tokenFile;
      process.env.LUCY_DEPLOYMENT_MODE = "customer";
      delete process.env.LUCY_WEBUI_AUTH;
      const { resetAdminsCache } = await import("../auth/admins-store.js");
      const { resetSessionSecretCache } = await import("../auth/session.js");
      resetAdminsCache();
      resetSessionSecretCache();

      const probePassword = `probe-${Date.now()}-${Math.random().toString(36).slice(2)}`;
      const { buildServer } = await import("../index.js");
      const app = buildServer();
      await app.ready();
      try {
        const conflict = await app.inject({
          method: "POST",
          url: "/api/auth/bootstrap",
          headers: {
            "content-type": "application/json",
            "X-Gateway-Bootstrap-Token": SENSITIVE_CANONICAL,
            "x-lucy-bootstrap-token": SENSITIVE_LEGACY
          },
          payload: { adminId: "owner1", displayName: "Owner", password: probePassword }
        });
        expect(conflict.statusCode).toBe(400);
        expect(conflict.json()).toMatchObject({
          ok: false,
          error: {
            code: AMBIGUOUS_PROTOCOL_HEADER,
            detail: {
              canonicalHeader: "X-Gateway-Bootstrap-Token",
              legacyHeader: "x-lucy-bootstrap-token"
            }
          }
        });
        expect(conflict.body).not.toContain(SENSITIVE_CANONICAL);
        expect(conflict.body).not.toContain(SENSITIVE_LEGACY);

        // A single canonical header still reaches the bootstrap handler (wrong token → 401, not 400/ECHO).
        const canonical = await app.inject({
          method: "POST",
          url: "/api/auth/bootstrap",
          headers: {
            "content-type": "application/json",
            "X-Gateway-Bootstrap-Token": "wrong-token"
          },
          payload: { adminId: "owner1", displayName: "Owner", password: probePassword }
        });
        expect(canonical.statusCode).not.toBe(400);
        expect(canonical.body).not.toContain("wrong-token");
      } finally {
        await app.close();
      }
    } finally {
      const restore = (key: string, value: string | undefined) => {
        if (value === undefined) delete process.env[key];
        else process.env[key] = value;
      };
      restore("KTX_PROJECT_ROOT", saved.root);
      restore("LUCY_ADMINS_CONFIG_PATH", saved.admins);
      restore("LUCY_WEBUI_SESSION_SECRET", saved.secret);
      restore("LUCY_WEBUI_BOOTSTRAP_TOKEN_FILE", saved.tokenFile);
      restore("LUCY_DEPLOYMENT_MODE", saved.mode);
      restore("LUCY_WEBUI_AUTH", saved.auth);
      await rm(root, { recursive: true, force: true });
    }
  });
});

describe("REQ-0262 SC-02 — outbound header dual-write", () => {
  it("correlation headers dual-write canonical and legacy names", () => {
    const identity = allocateIngressIdentity({ endpointId: "mcp-http", idFactory: (() => {
      let n = 0;
      return () => `id-${++n}`;
    })() });
    const headers = buildCorrelationHeaders(identity);
    expect(headers[CORRELATION_HEADER_NAMES.eventId]).toBe(identity.ingressEventId);
    expect(headers[LEGACY_CORRELATION_HEADER_NAMES.eventId]).toBe(identity.ingressEventId);
    expect(headers[CORRELATION_HEADER_NAMES.operationId]).toBe(identity.operationId);
    expect(headers[LEGACY_CORRELATION_HEADER_NAMES.operationId]).toBe(identity.operationId);
    expect(headers[CORRELATION_HEADER_NAMES.attemptId]).toBe(identity.attemptId);
    expect(headers[LEGACY_CORRELATION_HEADER_NAMES.attemptId]).toBe(identity.attemptId);
    expect(CORRELATION_HEADER_NAMES).toEqual({
      eventId: "X-Gateway-Event-Id",
      operationId: "X-Gateway-Operation-Id",
      attemptId: "X-Gateway-Attempt-Id"
    });
  });

  it("display and busy-reason headers dual-write equal values", () => {
    const headers = degradeHeaders({
      state: "stale",
      ageMs: 150_000,
      generation: "L2",
      prolonged: true,
      reason: "write_pending"
    });
    expect(headers).toMatchObject({
      "X-Console-Display-State": "stale",
      "X-Lucy-Display-State": "stale",
      "X-Console-Display-Age-Ms": "150000",
      "X-Lucy-Display-Age-Ms": "150000",
      "X-Console-Display-Generation": "L2",
      "X-Lucy-Display-Generation": "L2",
      "X-Console-Display-Prolonged": "1",
      "X-Lucy-Display-Prolonged": "1",
      "X-Console-Display-Reason": "write_pending",
      "X-Lucy-Display-Reason": "write_pending"
    });
    expect(CONSOLE_BUSY_REASON_HEADER).toBe("X-Console-Busy-Reason");
    expect(LEGACY_BUSY_REASON_HEADER).toBe("X-Lucy-Busy-Reason");
  });
});

describe("REQ-0262 SC-03 — session dual-cookie compatibility", () => {
  let fx: AuthFixture;
  let lucy: RunningLucy;

  beforeEach(async () => {
    fx = await createAuthFixture({ secret: "file" });
    await fx.writeAdmins([
      { id: "owner1", role: "owner" },
      { id: "ops1", role: "operator" }
    ]);
    lucy = await startLucy();
  });

  afterEach(async () => {
    await lucy?.stop();
    await fx?.restore();
  });

  it("login issues console_admin_session only; legacy-only cookie continues the session", async () => {
    const res = await login(lucy.baseUrl, "owner1");
    expect(res.status).toBe(200);
    const issued = res.headers.getSetCookie();
    expect(issued.some((value) => value.startsWith(`${SESSION_COOKIE}=`))).toBe(true);
    expect(issued.some((value) => value.startsWith(`${LEGACY_SESSION_COOKIE}=`))).toBe(false);

    const canonicalCookie = await loginCookie(lucy.baseUrl, "owner1");
    const token = encodeCookieToken(canonicalCookie);
    const legacyOnly = `${LEGACY_SESSION_COOKIE}=${encodeURIComponent(token)}`;

    const status = await api(lucy.baseUrl, "GET", "/api/auth/status", legacyOnly);
    expect(status.status).toBe(200);
    expect((await status.json()).data.me?.id).toBe("owner1");
    expect((await protectedAdminRead(lucy.baseUrl, legacyOnly)).status).toBe(200);

    // Both cookies pointing at the same valid principal are allowed.
    const both = `${SESSION_COOKIE}=${encodeURIComponent(token)}; ${LEGACY_SESSION_COOKIE}=${encodeURIComponent(token)}`;
    expect((await protectedAdminRead(lucy.baseUrl, both)).status).toBe(200);
  });

  it("dual cookies for different principals fail closed with 401 and clear both cookies", async () => {
    const ownerToken = encodeCookieToken(await loginCookie(lucy.baseUrl, "owner1"));
    const opsToken = encodeCookieToken(await loginCookie(lucy.baseUrl, "ops1"));
    const conflict = `${SESSION_COOKIE}=${encodeURIComponent(ownerToken)}; ${LEGACY_SESSION_COOKIE}=${encodeURIComponent(opsToken)}`;

    const res = await protectedAdminRead(lucy.baseUrl, conflict);
    expect(res.status).toBe(401);
    expect((await res.json()).error.code).toBe("AUTH_REQUIRED");
    expect(clearCookieNames(res).sort()).toEqual([SESSION_COOKIE, LEGACY_SESSION_COOKIE].sort());
  });

  it("one invalid cookie plus one valid cookie fails closed with 401 and clears both", async () => {
    const ownerToken = encodeCookieToken(await loginCookie(lucy.baseUrl, "owner1"));
    const invalidLegacy = `${SESSION_COOKIE}=${encodeURIComponent(ownerToken)}; ${LEGACY_SESSION_COOKIE}=not-a-valid-token`;
    const res1 = await protectedAdminRead(lucy.baseUrl, invalidLegacy);
    expect(res1.status).toBe(401);
    expect(clearCookieNames(res1).sort()).toEqual([SESSION_COOKIE, LEGACY_SESSION_COOKIE].sort());

    const invalidCanonical = `${SESSION_COOKIE}=not-a-valid-token; ${LEGACY_SESSION_COOKIE}=${encodeURIComponent(ownerToken)}`;
    const res2 = await protectedAdminRead(lucy.baseUrl, invalidCanonical);
    expect(res2.status).toBe(401);
    expect(clearCookieNames(res2).sort()).toEqual([SESSION_COOKIE, LEGACY_SESSION_COOKIE].sort());
  });

  it("logout clears both cookie names in one Set-Cookie array and revokes every presented session", async () => {
    const ownerCookie = await loginCookie(lucy.baseUrl, "owner1");
    const ownerToken = encodeCookieToken(ownerCookie);
    const out = await api(lucy.baseUrl, "POST", "/api/auth/logout", ownerCookie);
    expect(out.status).toBe(200);
    expect(clearCookieNames(out).sort()).toEqual([SESSION_COOKIE, LEGACY_SESSION_COOKIE].sort());
    for (const value of out.headers.getSetCookie()) {
      expect(value).toContain("Path=/");
      expect(value).toContain("HttpOnly");
      expect(value).toContain("SameSite=Lax");
      expect(value).toContain("Max-Age=0");
      expect(value).toContain("Secure");
    }
    // Replaying the legacy name after logout must be unauthenticated.
    const replay = await protectedAdminRead(
      lucy.baseUrl,
      `${LEGACY_SESSION_COOKIE}=${encodeURIComponent(ownerToken)}`
    );
    expect(replay.status).toBe(401);

    // Both presented sessions (different principals) are revoked by one logout.
    const owner2 = await loginCookie(lucy.baseUrl, "owner1");
    const ops = await loginCookie(lucy.baseUrl, "ops1");
    const owner2Token = encodeCookieToken(owner2);
    const opsToken = encodeCookieToken(ops);
    const both = `${SESSION_COOKIE}=${encodeURIComponent(owner2Token)}; ${LEGACY_SESSION_COOKIE}=${encodeURIComponent(opsToken)}`;
    const out2 = await api(lucy.baseUrl, "POST", "/api/auth/logout", both);
    expect(out2.status).toBe(200);
    expect((await protectedAdminRead(lucy.baseUrl, owner2)).status).toBe(401);
    expect((await protectedAdminRead(lucy.baseUrl, ops)).status).toBe(401);
  });

  it("clearSessionCookie emits two expired Set-Cookie values", () => {
    const header = vi.fn();
    clearSessionCookie({ header } as never);
    expect(header).toHaveBeenCalledTimes(1);
    const values = header.mock.calls[0]?.[1] as string[];
    expect(Array.isArray(values)).toBe(true);
    expect(values).toHaveLength(2);
    expect(String(values[0])).toContain(`${SESSION_COOKIE}=;`);
    expect(String(values[1])).toContain(`${LEGACY_SESSION_COOKIE}=;`);
  });
});

describe("REQ-0262 SC-04 — version probing dual-write", () => {
  let fx: AuthFixture;
  let lucy: RunningLucy;

  beforeEach(async () => {
    fx = await createAuthFixture({ secret: "env" });
    await fx.writeAdmins([{ id: "owner1", role: "owner" }]);
    lucy = await startLucy();
  });

  afterEach(async () => {
    await lucy?.stop();
    await fx?.restore();
  });

  it("GET /api/version and GET /api/health both return productVersion === lucyVersion === VERSION", async () => {
    const expected = resolveLucyVersion();
    const version = await lucy.app.inject({ method: "GET", url: "/api/version" });
    expect(version.statusCode).toBe(200);
    const versionBody = version.json();
    expect(versionBody.data.productVersion).toBe(expected);
    expect(versionBody.data.lucyVersion).toBe(expected);

    const health = await lucy.app.inject({ method: "GET", url: "/api/health" });
    expect(health.statusCode).toBe(200);
    const healthBody = health.json();
    expect(healthBody.data.productVersion).toBe(expected);
    expect(healthBody.data.lucyVersion).toBe(expected);
    expect(healthBody.data.productVersion).toBe(healthBody.data.lucyVersion);
  });

  it("SC-09 branding change leaves HTTP headers, cookie names, version keys and _detail_row_count unchanged", async () => {
    const beforeVersion = (await lucy.app.inject({ method: "GET", url: "/api/version" })).json().data;
    const beforeHealth = (await lucy.app.inject({ method: "GET", url: "/api/health" })).json().data;
    const beforeHeaders = JSON.stringify(INBOUND_GATEWAY_HEADER_PAIRS);
    const beforeCookies = JSON.stringify([SESSION_COOKIE, LEGACY_SESSION_COOKIE]);
    const beforeDisplay = JSON.stringify(
      degradeHeaders({ state: "stale", ageMs: 1, generation: "G1", prolonged: true, reason: "write_pending" })
    );
    const beforeDetail = projectDetailResult(
      JSON.stringify({
        jsonrpc: "2.0",
        id: 1,
        result: {
          content: [
            {
              type: "text",
              text: JSON.stringify({
                headers: ["dt", "uid", "_detail_row_count"],
                rows: [["2026-12-01", 1, 1]],
                answer_verifiability: {}
              })
            }
          ]
        }
      }),
      [{ field: "t.dt" }, { field: "t.uid" }],
      { injectedCountColumn: "_detail_row_count", isDirectRawDetail: false }
    );

    const baseline = await loadBrandingConfig(fx.root);
    await writeFile(
      path.join(fx.root, "webui", "config", "branding.yaml"),
      'version: "1"\nproductName: "Acme Analytics"\nproductTitle: "Acme Console"\nbrandSlug: "acme-console"\n',
      "utf8"
    );
    const rebranded = await loadBrandingConfig(fx.root);
    expect(rebranded.productName).toBe("Acme Analytics");
    expect(rebranded.brandSlug).toBe("acme-console");
    expect(rebranded.productName).not.toBe(baseline.productName);

    const afterVersion = (await lucy.app.inject({ method: "GET", url: "/api/version" })).json().data;
    const afterHealth = (await lucy.app.inject({ method: "GET", url: "/api/health" })).json().data;
    expect(afterVersion.productVersion).toBe(beforeVersion.productVersion);
    expect(afterVersion.lucyVersion).toBe(beforeVersion.lucyVersion);
    expect(afterVersion.productVersion).toBe(afterVersion.lucyVersion);
    expect(afterHealth.productVersion).toBe(beforeHealth.productVersion);
    expect(afterHealth.lucyVersion).toBe(beforeHealth.lucyVersion);
    expect(JSON.stringify(INBOUND_GATEWAY_HEADER_PAIRS)).toBe(beforeHeaders);
    expect(JSON.stringify([SESSION_COOKIE, LEGACY_SESSION_COOKIE])).toBe(beforeCookies);
    expect(
      JSON.stringify(
        degradeHeaders({ state: "stale", ageMs: 1, generation: "G1", prolonged: true, reason: "write_pending" })
      )
    ).toBe(beforeDisplay);
    const afterDetail = projectDetailResult(
      JSON.stringify({
        jsonrpc: "2.0",
        id: 1,
        result: {
          content: [
            {
              type: "text",
              text: JSON.stringify({
                headers: ["dt", "uid", "_detail_row_count"],
                rows: [["2026-12-01", 1, 1]],
                answer_verifiability: {}
              })
            }
          ]
        }
      }),
      [{ field: "t.dt" }, { field: "t.uid" }],
      { injectedCountColumn: "_detail_row_count", isDirectRawDetail: false }
    );
    expect(afterDetail).toBe(beforeDetail);
    expect(afterDetail).not.toContain("_detail_row_count");
    expect(afterDetail).not.toContain("_lucy_detail_count");
  });
});

describe("REQ-0262 SC-08 — compiled technical column neutralization", () => {
  function wireWithCount(countColumn: string, count = 2): string {
    const content = JSON.stringify({
      headers: ["dt", "uid", countColumn],
      rows: [["2026-12-01", 1, count]],
      answer_verifiability: {}
    });
    return JSON.stringify({
      jsonrpc: "2.0",
      id: 1,
      result: {
        content: [{ type: "text", text: content }],
        structuredContent: JSON.parse(content)
      }
    });
  }

  it("strips _detail_row_count and _lucy_detail_count from final rows and never leaks them", () => {
    for (const countColumn of ["_detail_row_count", "_lucy_detail_count"]) {
      for (const count of [1, 2]) {
        const projected = projectDetailResult(
          wireWithCount(countColumn, count),
          [{ field: "t.dt" }, { field: "t.uid" }],
          { injectedCountColumn: countColumn, isDirectRawDetail: false }
        );
        expect(projected).not.toBeNull();
        expect(projected).not.toContain("_detail_row_count");
        expect(projected).not.toContain("_lucy_detail_count");
        const text = JSON.parse(JSON.parse(projected!).result.content[0].text);
        expect(text.headers).toEqual(count > 1 ? ["dt", "uid", "_row_count"] : ["dt", "uid"]);
      }
    }
  });

  it("fails closed when a requested dimension is the internal technical count column", () => {
    expect(
      projectDetailResult(
        wireWithCount("_detail_row_count", 1),
        [{ field: "t._detail_row_count" }],
        { injectedCountColumn: "_detail_row_count", isDirectRawDetail: false }
      )
    ).toBeNull();
  });
});

describe("REQ-0262 SC-02 — MCP proxy entry reject/accept", () => {
  const savedEnv: Record<string, string | undefined> = {};
  let projectRoot: string | undefined;
  let serverClose: (() => Promise<void>) | undefined;

  afterEach(async () => {
    if (serverClose) await serverClose();
    serverClose = undefined;
    for (const [key, value] of Object.entries(savedEnv)) {
      if (value === undefined) delete process.env[key];
      else process.env[key] = value;
    }
    for (const key of Object.keys(savedEnv)) delete savedEnv[key];
    if (projectRoot) await rm(projectRoot, { recursive: true, force: true });
    projectRoot = undefined;
  });

  it("validates all MCP inbound headers at the raw HTTP entry", async () => {
    vi.resetModules();
    projectRoot = await mkdtemp(path.join(os.tmpdir(), "req0262-mcp-headers-"));
    await mkdir(path.join(projectRoot, "webui", "config"), { recursive: true });
    await writeFile(path.join(projectRoot, "ktx.yaml"), "connections: {}\n", "utf8");
    await writeFile(path.join(projectRoot, "webui", "config", "access.yaml"), "users: []\n", "utf8");
    for (const key of ["KTX_PROJECT_ROOT", "LUCY_CONTENT_ROOT", "LUCY_AUDIT_DB", "LUCY_QUESTION_BUDGET"]) {
      savedEnv[key] = process.env[key];
    }
    process.env.KTX_PROJECT_ROOT = projectRoot;
    process.env.LUCY_CONTENT_ROOT = ".";
    process.env.LUCY_AUDIT_DB = path.join(projectRoot, "audit.sqlite");
    process.env.LUCY_QUESTION_BUDGET = "off";

    const { buildProxy } = await import("../proxy/mcp-proxy");
    const { server, host } = buildProxy();
    await new Promise<void>((resolve) => server.listen(0, host, resolve));
    const port = (server.address() as AddressInfo).port;
    serverClose = () => new Promise<void>((resolve) => server.close(() => resolve()));
    const url = `http://127.0.0.1:${port}/mcp`;

    const pairs = INBOUND_GATEWAY_HEADER_PAIRS.filter(
      (pair) => pair.canonical !== "X-Gateway-Bootstrap-Token"
    );
    for (const pair of pairs) {
      const value = pair.sensitive ? SENSITIVE_CANONICAL : `value-${pair.canonical}`;
      for (const headers of [
        { [pair.canonical]: value },
        { [pair.legacy]: value },
        { [pair.canonical]: value, [pair.legacy]: value }
      ]) {
        const res = await fetch(url, {
          method: "POST",
          headers: { "content-type": "application/json", ...headers },
          body: JSON.stringify({ jsonrpc: "2.0", id: 1, method: "ping" })
        });
        await res.text();
        expect(res.status, `${pair.canonical} single/equal must not be 400`).not.toBe(400);
      }

      const conflictCanonical = pair.sensitive ? SENSITIVE_CANONICAL : `canonical-${pair.canonical}`;
      const conflictLegacy = pair.sensitive ? SENSITIVE_LEGACY : `legacy-${pair.legacy}`;
      const conflict = await fetch(url, {
        method: "POST",
        headers: {
          "content-type": "application/json",
          [pair.canonical]: conflictCanonical,
          [pair.legacy]: conflictLegacy
        },
        body: JSON.stringify({ jsonrpc: "2.0", id: 1, method: "ping" })
      });
      const text = await conflict.text();
      expect(conflict.status).toBe(400);
      const body = JSON.parse(text);
      expect(body).toMatchObject({
        ok: false,
        error: {
          code: AMBIGUOUS_PROTOCOL_HEADER,
          message: expect.any(String),
          detail: { canonicalHeader: pair.canonical, legacyHeader: pair.legacy }
        }
      });
      expect(text).not.toContain(conflictCanonical);
      expect(text).not.toContain(conflictLegacy);
    }
  });
});
