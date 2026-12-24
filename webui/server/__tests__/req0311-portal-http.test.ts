import { randomBytes } from "node:crypto";
import { mkdir, mkdtemp, rm, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { resetAdminsCache } from "../auth/admins-store.js";
import { resetSessionSecretCache } from "../auth/session.js";
import { createEmptyAuditDbStub } from "./helpers/audit-db-stub.js";
import { resetPortalStoreForTests } from "../portal/store.js";
import { bindPortalWalPort } from "../portal/eligibility.js";
import { bindPortalAccessSnapshotSource } from "../portal/projection.js";
import type { WalTokenRoutePort, WalTokenSnapshot, WalTokenSnapshotAgent } from "../admin/tokens.js";

vi.mock("../admin/audit.js", () => ({
  getAuditDb: vi.fn(() => createEmptyAuditDbStub()),
  recordConfigChange: vi.fn(async () => 1),
  updateConfigChangeStatus: vi.fn(async () => undefined),
  registerAgentAuditRoutes: vi.fn(),
  registerAuditRoutes: vi.fn()
}));

const ACCESS_YAML = `roles:
  analyst:
    description: Analyst
    allow:
      connections:
        - mysql-aliyun
      tableSelectors:
        - connection: mysql-aliyun
          schema: dataforai
          names:
            - superstore_orders
      tools:
        - lucy_query
users:
  - id: agent-alice
    name: Alice Agent
    enabled: true
    tokens: []
    roles:
      - analyst
defaults:
  deny_tools:
    - lucy_admin
`;

function cookieOf(res: { headers: Record<string, unknown> }): string {
  const raw = res.headers["set-cookie"];
  return String(Array.isArray(raw) ? raw[0] : raw).split(";")[0];
}

describe("REQ-0311 portal HTTP isolation", () => {
  let tempRoot: string;
  let previousProjectDir: string | undefined;
  let previousAuth: string | undefined;
  let previousAdminsPath: string | undefined;
  let previousSessionSecret: string | undefined;
  let previousPortalStore: string | undefined;

  beforeEach(async () => {
    tempRoot = await mkdtemp(path.join(os.tmpdir(), "lucy-portal-http-"));
    await mkdir(path.join(tempRoot, "webui", "config"), { recursive: true });
    await mkdir(path.join(tempRoot, ".ktx-ui"), { recursive: true });
    await writeFile(path.join(tempRoot, "webui", "config", "admins.yaml"), 'version: "1"\nadmins: []\n', "utf8");
    await writeFile(path.join(tempRoot, "webui", "config", "access.yaml"), ACCESS_YAML, "utf8");
    await writeFile(path.join(tempRoot, "ktx.yaml"), "connections: {}\n", "utf8");

    previousProjectDir = process.env.KTX_PROJECT_ROOT;
    previousAuth = process.env.LUCY_WEBUI_AUTH;
    previousAdminsPath = process.env.LUCY_ADMINS_CONFIG_PATH;
    previousSessionSecret = process.env.LUCY_WEBUI_SESSION_SECRET;
    previousPortalStore = process.env.LUCY_PORTAL_STORE_PATH;

    process.env.KTX_PROJECT_ROOT = tempRoot;
    process.env.LUCY_ADMINS_CONFIG_PATH = path.join(tempRoot, "webui", "config", "admins.yaml");
    process.env.LUCY_WEBUI_SESSION_SECRET = randomBytes(32).toString("hex");
    process.env.LUCY_PORTAL_STORE_PATH = path.join(tempRoot, "portal.sqlite");
    process.env.LUCY_WEBUI_AUTH = "required";
    resetAdminsCache();
    resetSessionSecretCache();
    resetPortalStoreForTests();
  });

  afterEach(async () => {
    resetPortalStoreForTests();
    if (previousProjectDir === undefined) delete process.env.KTX_PROJECT_ROOT;
    else process.env.KTX_PROJECT_ROOT = previousProjectDir;
    if (previousAuth === undefined) delete process.env.LUCY_WEBUI_AUTH;
    else process.env.LUCY_WEBUI_AUTH = previousAuth;
    if (previousAdminsPath === undefined) delete process.env.LUCY_ADMINS_CONFIG_PATH;
    else process.env.LUCY_ADMINS_CONFIG_PATH = previousAdminsPath;
    if (previousSessionSecret === undefined) delete process.env.LUCY_WEBUI_SESSION_SECRET;
    else process.env.LUCY_WEBUI_SESSION_SECRET = previousSessionSecret;
    if (previousPortalStore === undefined) delete process.env.LUCY_PORTAL_STORE_PATH;
    else process.env.LUCY_PORTAL_STORE_PATH = previousPortalStore;
    resetAdminsCache();
    resetSessionSecretCache();
    bindPortalWalPort(undefined);
    bindPortalAccessSnapshotSource(undefined);
    await rm(tempRoot, { recursive: true, force: true });
  });

  it("keeps /api/me closed outside required member sessions", async () => {
    const { buildServer } = await import("../index.js");
    delete process.env.LUCY_WEBUI_AUTH;
    resetAdminsCache();
    const openApp = buildServer();
    await openApp.ready();
    const openMe = await openApp.inject({ method: "GET", url: "/api/me/profile" });
    expect(openMe.statusCode).toBe(403);
    expect(openMe.json().error.code).toBe("PORTAL_MEMBER_ONLY");
    await openApp.close();

    process.env.LUCY_WEBUI_AUTH = "required";
    resetAdminsCache();
    const app = buildServer();
    await app.ready();
    const bootstrapMe = await app.inject({ method: "GET", url: "/api/me/profile" });
    expect(bootstrapMe.statusCode).toBe(403);
    expect(bootstrapMe.json().error.code).toBe("PORTAL_MEMBER_ONLY");

    const boot = await app.inject({
      method: "POST",
      url: "/api/auth/bootstrap",
      payload: { adminId: "xingchen", displayName: "星尘", password: "correct-horse" }
    });
    expect(boot.statusCode).toBe(200);
    const ownerCookie = cookieOf(boot);
    const anonymous = await app.inject({ method: "GET", url: "/api/me/profile" });
    expect(anonymous.statusCode).toBe(401);
    const ownerMe = await app.inject({
      method: "GET",
      url: "/api/me/profile",
      headers: { cookie: ownerCookie }
    });
    expect(ownerMe.statusCode).toBe(403);
    expect(ownerMe.json().error.code).toBe("PORTAL_MEMBER_ONLY");
    await app.close();
  }, 30000);

  it("creates a bound member, isolates the control plane, and hides members from operators", async () => {
    const { buildServer } = await import("../index.js");
    const app = buildServer();
    await app.ready();
    const boot = await app.inject({
      method: "POST",
      url: "/api/auth/bootstrap",
      payload: { adminId: "xingchen", displayName: "星尘", password: "correct-horse" }
    });
    expect(boot.statusCode).toBe(200);
    const ownerCookie = cookieOf(boot);

    const created = await app.inject({
      method: "POST",
      url: "/api/admin/admins",
      headers: { cookie: ownerCookie },
      payload: {
        adminId: "alice",
        displayName: "Alice",
        password: "member-password-1",
        role: "member",
        bound_agent_id: "agent-alice"
      }
    });
    expect(created.statusCode).toBe(200);
    expect(created.json().data.admin.role).toBe("member");
    expect(created.json().data.admin.boundAgentId).toBe("agent-alice");

    const operator = await app.inject({
      method: "POST",
      url: "/api/admin/admins",
      headers: { cookie: ownerCookie },
      payload: { adminId: "ops-one", displayName: "ops-one", password: "operator-password-1", role: "operator" }
    });
    expect(operator.statusCode).toBe(200);

    const login = await app.inject({
      method: "POST",
      url: "/api/auth/login",
      payload: { adminId: "alice", password: "member-password-1" }
    });
    expect(login.statusCode).toBe(200);
    expect(login.json().data.me.role).toBe("member");
    const memberCookie = cookieOf(login);

    const me = await app.inject({ method: "GET", url: "/api/auth/me", headers: { cookie: memberCookie } });
    expect(me.statusCode).toBe(200);
    expect(me.json().data.me.role).toBe("member");

    const profile = await app.inject({ method: "GET", url: "/api/me/profile", headers: { cookie: memberCookie } });
    expect(profile.statusCode).toBe(200);
    expect(profile.json().data.bound_agent.id).toBe("agent-alice");
    expect(profile.headers["cache-control"]).toContain("no-store");

    const tokens = await app.inject({ method: "GET", url: "/api/me/tokens", headers: { cookie: memberCookie } });
    expect(tokens.statusCode).toBe(200);
    expect(tokens.json().data.tokens).toEqual([]);

    const control = await app.inject({ method: "GET", url: "/api/admin/agents", headers: { cookie: memberCookie } });
    expect(control.statusCode).toBe(403);
    expect(control.json().error.code).toBe("FORBIDDEN_CONTROL_PLANE");

    const opsLogin = await app.inject({
      method: "POST",
      url: "/api/auth/login",
      payload: { adminId: "ops-one", password: "operator-password-1" }
    });
    expect(opsLogin.statusCode).toBe(200);
    const opsList = await app.inject({
      method: "GET",
      url: "/api/admin/admins",
      headers: { cookie: cookieOf(opsLogin) }
    });
    expect(opsList.statusCode).toBe(200);
    const opsIds = (opsList.json().data.admins as Array<{ id: string; role: string }>).map((row) => row.id);
    expect(opsIds).not.toContain("alice");
    expect(opsIds).toContain("ops-one");

    const ownerList = await app.inject({
      method: "GET",
      url: "/api/admin/admins",
      headers: { cookie: ownerCookie }
    });
    expect(ownerList.statusCode).toBe(200);
    expect((ownerList.json().data.admins as Array<{ id: string }>).some((row) => row.id === "alice")).toBe(true);

    const ordinaryRole = await app.inject({
      method: "PATCH",
      url: "/api/admin/roles/analyst",
      headers: { cookie: ownerCookie },
      payload: {
        dryRun: false,
        patch: {
          description: "Analyst ordinary table change",
          allow: {
            connections: ["mysql-aliyun"],
            tableSelectors: [
              {
                connection: "mysql-aliyun",
                schema: "dataforai",
                names: ["superstore_orders", "superstore_returns"]
              }
            ],
            tools: ["lucy_query"]
          }
        }
      }
    });
    expect(ordinaryRole.statusCode).not.toBe(409);
    expect(ordinaryRole.json().error?.code).not.toBe("BINDING_ACTIVE");

    await app.close();
  }, 30000);

  it("issues, renews and revokes a member token through the WAL port", async () => {
    const agent: {
      -readonly [K in keyof WalTokenSnapshotAgent]: WalTokenSnapshotAgent[K] extends readonly (infer T)[] ? T[] : WalTokenSnapshotAgent[K];
    } = {
      id: "agent-alice",
      name: "Alice Agent",
      enabled: true,
      roles: ["analyst"],
      holdsWaveAWrite: false,
      holdsAllEnabledWide: false,
      objectVersion: 1,
      tokens: []
    };
    const snapshot = (): WalTokenSnapshot => ({
      agents: [agent],
      roles: {
        analyst: {
          allow: {
            connections: ["mysql-aliyun"],
            tableSelectors: [{ connection: "mysql-aliyun", schema: "dataforai", names: ["superstore_orders"] }],
            tools: ["lucy_query"]
          }
        }
      }
    });
    const wal: WalTokenRoutePort = {
      async readSnapshot() {
        return snapshot();
      },
      async mutateToken(mutation) {
        if (!/^[0-9a-f]{64}$/.test(mutation.requestDigest)) {
          return { status: "unavailable", reason: "invalid_input" };
        }
        if (mutation.change.op === "issue") {
          agent.tokens = [
            ...agent.tokens,
            {
              hash: mutation.change.tokenHash,
              label: String(mutation.change.metadata?.label ?? ""),
              created: mutation.change.issuedAt,
              expires_at: mutation.change.expiresAt ?? null,
              token_hint: String(mutation.change.metadata?.token_hint ?? ""),
              device_name: mutation.change.metadata?.device_name ? String(mutation.change.metadata.device_name) : null
            }
          ];
        } else if (mutation.change.op === "renew") {
          const nextExpiry = mutation.change.expiresAt;
          agent.tokens = agent.tokens.map((token) =>
            token.hash === mutation.change.tokenHash ? { ...token, expires_at: nextExpiry } : token
          );
        } else if (mutation.change.op === "revoke") {
          agent.tokens = agent.tokens.map((token) =>
            token.hash === mutation.change.tokenHash ? { ...token, durablyRevoked: true } : token
          );
        }
        agent.objectVersion += 1;
        return {
          status: "committed",
          policyRev: 1,
          ack: null,
          result: { agentId: "agent-alice", label: "portal" }
        };
      }
    };
    const { buildServer } = await import("../index.js");
    const app = buildServer({
      splitWalWrite: {
        tokens: wal,
        roles: {} as never,
        agents: {} as never,
        templates: {} as never
      }
    });
    await app.ready();
    const boot = await app.inject({
      method: "POST",
      url: "/api/auth/bootstrap",
      payload: { adminId: "xingchen", displayName: "星尘", password: "correct-horse" }
    });
    const ownerCookie = cookieOf(boot);
    const created = await app.inject({
      method: "POST",
      url: "/api/admin/admins",
      headers: { cookie: ownerCookie },
      payload: {
        adminId: "alice",
        displayName: "Alice",
        password: "member-password-1",
        role: "member",
        bound_agent_id: "agent-alice"
      }
    });
    expect(created.statusCode).toBe(200);
    const login = await app.inject({
      method: "POST",
      url: "/api/auth/login",
      payload: { adminId: "alice", password: "member-password-1" }
    });
    const memberCookie = cookieOf(login);
    const issued = await app.inject({
      method: "POST",
      url: "/api/me/tokens",
      headers: { cookie: memberCookie },
      payload: { label: "laptop" }
    });
    expect(issued.statusCode).toBe(201);
    expect(issued.headers["cache-control"]).toContain("no-store");
    expect(issued.json().data.token).toMatch(/^[0-9a-f]{64}$/);
    expect(issued.json().data.configs.cursor.snippet).toContain("lucy-data-agent");
    const tokenId = issued.json().data.token_id as string;

    const listed = await app.inject({ method: "GET", url: "/api/me/tokens", headers: { cookie: memberCookie } });
    expect(listed.json().data.tokens).toHaveLength(1);
    expect(listed.json().data.tokens[0].token_id).toBe(tokenId);
    expect(JSON.stringify(listed.json())).not.toContain(issued.json().data.token);

    const shortened = await app.inject({
      method: "PATCH",
      url: `/api/me/tokens/${tokenId}/renew`,
      headers: { cookie: memberCookie },
      payload: { expires_at: issued.json().data.expires_at }
    });
    expect(shortened.statusCode).toBe(400);

    const renewed = await app.inject({
      method: "PATCH",
      url: `/api/me/tokens/${tokenId}/renew`,
      headers: { cookie: memberCookie },
      payload: { expires_at: new Date(Date.now() + 60 * 24 * 60 * 60 * 1000).toISOString() }
    });
    expect(renewed.statusCode).toBe(200);

    const revoked = await app.inject({
      method: "DELETE",
      url: `/api/me/tokens/${tokenId}`,
      headers: { cookie: memberCookie }
    });
    expect(revoked.statusCode).toBe(204);
    const revokedAgain = await app.inject({
      method: "DELETE",
      url: `/api/me/tokens/${tokenId}`,
      headers: { cookie: memberCookie }
    });
    expect(revokedAgain.statusCode).toBe(204);

    const unbindMissingVersion = await app.inject({
      method: "PATCH",
      url: "/api/admin/admins/alice",
      headers: { cookie: ownerCookie },
      payload: { bound_agent_id: null, impact: { confirmed: true } }
    });
    expect(unbindMissingVersion.statusCode).toBe(409);

    await app.close();
  }, 30000);
});
