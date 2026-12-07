/**
 * REQ-0213 B2 / D171-07 — the single-authority-read reuse is WAL-only. In legacy
 * (non-WAL) mode the Agent read endpoints keep resolving permissions through the
 * override-aware loader (`LUCY_ACCESS_CONFIG_PATH`), i.e. what the Proxy enforces.
 */
import { mkdir, mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import Fastify, { type FastifyInstance } from "fastify";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { createEmptyAuditDbStub } from "./helpers/audit-db-stub.js";

vi.mock("../admin/audit.js", () => ({
  getAuditDb: vi.fn(() => createEmptyAuditDbStub()),
  recordConfigChange: vi.fn(async () => 1),
  updateConfigChangeStatus: vi.fn(async () => undefined),
  registerAgentAuditRoutes: vi.fn(),
  registerAuditRoutes: vi.fn()
}));

const accessYaml = (tool: string) => `roles:
  analyst:
    allow:
      tools: [${tool}]
users:
  - id: agent-1
    name: Agent 1
    role: analyst
    enabled: true
    tokens: []
`;

let projectRoot: string;
const prevEnv: Record<string, string | undefined> = {};
const ENV_KEYS = ["KTX_PROJECT_ROOT", "LUCY_CONTENT_ROOT", "LUCY_ACCESS_CONFIG_PATH"] as const;

beforeEach(async () => {
  projectRoot = await mkdtemp(path.join(tmpdir(), "lucy-d171-07-legacy-"));
  await mkdir(path.join(projectRoot, "webui", "config"), { recursive: true });
  await writeFile(path.join(projectRoot, "ktx.yaml"), "connections: {}\n", "utf8");
  await writeFile(path.join(projectRoot, "webui", "config", "access.yaml"), accessYaml("wiki_search"), "utf8");
  const overridePath = path.join(projectRoot, "override-access.yaml");
  await writeFile(overridePath, accessYaml("lucy_catalog"), "utf8");
  for (const key of ENV_KEYS) prevEnv[key] = process.env[key];
  process.env.KTX_PROJECT_ROOT = projectRoot;
  process.env.LUCY_CONTENT_ROOT = ".";
  process.env.LUCY_ACCESS_CONFIG_PATH = overridePath;
});

afterEach(async () => {
  for (const key of ENV_KEYS) {
    if (prevEnv[key] === undefined) delete process.env[key];
    else process.env[key] = prevEnv[key];
  }
  await rm(projectRoot, { recursive: true, force: true });
});

async function buildApp(): Promise<FastifyInstance> {
  const { registerAgentRoutes } = await import("../admin/agents.js");
  const app = Fastify();
  app.addHook("onRequest", async (request) => {
    request.lucyAdmin = { session: null, admin: null, stateUnavailable: false, authMode: "open" };
  });
  registerAgentRoutes(app);
  await app.ready();
  return app;
}

describe("D171-07 legacy mode keeps LUCY_ACCESS_CONFIG_PATH", () => {
  it("Agent GET and effective-permissions resolve against the override, not the project file", async () => {
    const app = await buildApp();
    try {
      const effective = await app.inject({ method: "GET", url: "/api/admin/agents/agent-1/effective-permissions" });
      expect(effective.statusCode, effective.payload.slice(0, 300)).toBe(200);
      expect(JSON.parse(effective.payload).data.tools).toEqual(["lucy_catalog"]);

      const detail = await app.inject({ method: "GET", url: "/api/admin/agents/agent-1" });
      expect(detail.statusCode, detail.payload.slice(0, 300)).toBe(200);
      expect(JSON.parse(detail.payload).data.agent.effectivePermissions.tools).toEqual(["lucy_catalog"]);
    } finally {
      await app.close();
    }
  });
});
