/**
 * REQ-0213 SC-02 / SC-03 / SC-04 — templates/batch under the request budget,
 * the independent interactive lane and same-key coalescing.
 */
import { mkdir, mkdtemp, rm, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import Fastify from "fastify";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { registerRowPolicyTemplateRoutes } from "../admin/routes/row-policy.js";
import * as rowPolicyCatalog from "../proxy/row-policy-catalog.js";
import {
  interactiveHeavyMetrics,
  resetInteractiveHeavyLaneForTests
} from "../runtime/heavy-work-capacity.js";
import { interactiveSingleFlight } from "../runtime/interactive-heavy.js";

vi.mock("../admin/audit.js", () => ({
  getAuditDb: vi.fn(() => ({
    prepare: vi.fn(() => ({ get: vi.fn(() => undefined), all: vi.fn(() => []), run: vi.fn() })),
    exec: vi.fn(),
    pragma: vi.fn()
  })),
  recordConfigChange: vi.fn(async () => 1),
  updateConfigChangeStatus: vi.fn(async () => {}),
  registerAgentAuditRoutes: vi.fn(),
  registerAuditRoutes: vi.fn()
}));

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
`;
const FIN_LEDGER_OVERLAY_YAML = `columns:
  - name: region
measures:
  - name: total_sales
`;
const ACCESS_YAML = `row_policy_templates:
  by_region:
    description: 按大区限定行
    predicates:
      - field: region
        op: eq
        value: East
roles:
  east_role:
    permission_model_version: 2
    allow:
      connections: [warehouse]
      tools: [lucy_query]
users:
  - id: agent_a
    name: Agent A
    roles: [east_role]
    enabled: true
    tokens: []
defaults:
  deny_tools: []
`;

let projectRoot: string;
let previousRoot: string | undefined;
let previousContentRoot: string | undefined;

async function makeProject(): Promise<string> {
  const root = await mkdtemp(path.join(os.tmpdir(), "lucy-interactive-heavy-batch-"));
  await mkdir(path.join(root, "webui", "config"), { recursive: true });
  await mkdir(path.join(root, "semantic-layer", "warehouse", "_schema"), { recursive: true });
  await writeFile(path.join(root, "ktx.yaml"), KTX_YAML, "utf8");
  await writeFile(path.join(root, "webui", "config", "access.yaml"), ACCESS_YAML, "utf8");
  await writeFile(path.join(root, "semantic-layer", "warehouse", "_schema", "fin.yaml"), FIN_SCHEMA_YAML, "utf8");
  await writeFile(path.join(root, "semantic-layer", "warehouse", "fin_ledger.yaml"), FIN_LEDGER_OVERLAY_YAML, "utf8");
  return root;
}

async function buildApp(options: { requestBudgetMs?: number } = {}) {
  const app = Fastify();
  app.addHook("onRequest", async (request) => {
    request.lucyAdmin = {
      session: null,
      admin: {
        id: "admin_a",
        account_uid: "uid_admin_a",
        display_name: "Admin A",
        role: "owner",
        enabled: true,
        created_at: "2026-01-01T00:00:00.000Z"
      },
      stateUnavailable: false,
      authMode: "required"
    };
  });
  registerRowPolicyTemplateRoutes(app, options);
  await app.ready();
  return app;
}

const table = { connectionId: "warehouse", schema: "fin", sourceName: "fin_ledger" };
const otherTable = { connectionId: "warehouse", schema: "fin", sourceName: "fin_budget" };
const batch = (app: Awaited<ReturnType<typeof buildApp>>, tables = [table]) =>
  app.inject({ method: "POST", url: "/api/admin/row-policy/templates/batch", payload: { tables } });
const tick = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

/** Slow the (shared, once-per-source) field-catalog load so requests overlap. */
function slowCatalog(ms: number) {
  const original = rowPolicyCatalog.loadSourceFieldCatalogWithProvenance;
  return vi
    .spyOn(rowPolicyCatalog, "loadSourceFieldCatalogWithProvenance")
    .mockImplementation(async (...args: Parameters<typeof original>) => {
      await tick(ms);
      return original(...args);
    });
}

beforeEach(async () => {
  previousRoot = process.env.KTX_PROJECT_ROOT;
  previousContentRoot = process.env.LUCY_CONTENT_ROOT;
  process.env.LUCY_CONTENT_ROOT = ".";
  projectRoot = await makeProject();
  process.env.KTX_PROJECT_ROOT = projectRoot;
  resetInteractiveHeavyLaneForTests();
});

afterEach(async () => {
  if (previousRoot === undefined) delete process.env.KTX_PROJECT_ROOT;
  else process.env.KTX_PROJECT_ROOT = previousRoot;
  if (previousContentRoot === undefined) delete process.env.LUCY_CONTENT_ROOT;
  else process.env.LUCY_CONTENT_ROOT = previousContentRoot;
  await rm(projectRoot, { recursive: true, force: true });
  vi.restoreAllMocks();
  resetInteractiveHeavyLaneForTests();
});

describe("templates/batch — REQ-0213", () => {
  it("SC-02: over budget → 408 REQUEST_BUDGET_EXCEEDED + Retry-After + request id; permit and flight released", async () => {
    slowCatalog(250);
    const app = await buildApp({ requestBudgetMs: 40 });
    try {
      const res = await batch(app);
      expect(res.statusCode).toBe(408);
      expect(res.headers["retry-after"]).toBe("5");
      const body = res.json();
      expect(body.error.code).toBe("REQUEST_BUDGET_EXCEEDED");
      expect(body.error.requestId).toBeTruthy();
      expect(res.headers["x-request-id"]).toBe(body.error.requestId);
      // The computation stops at its next cooperative check and frees the lane.
      await vi.waitFor(() => expect(interactiveHeavyMetrics().running).toBe(0), { timeout: 3_000 });
      expect(interactiveSingleFlight.inflightCount()).toBe(0);
    } finally {
      await app.close();
    }
  });

  it("SC-02/legit: a normal batch passes in one try inside the default budget", async () => {
    const app = await buildApp();
    try {
      const res = await batch(app);
      expect(res.statusCode).toBe(200);
      expect(res.json().data.items).toBeTruthy();
      expect(interactiveHeavyMetrics()).toMatchObject({ running: 0, waiting: 0, busyRejections: 0 });
    } finally {
      await app.close();
    }
  });

  it("SC-03: lane full → 429 WORKLOAD_CAPACITY_BUSY + Retry-After; admitted batch still 200", async () => {
    resetInteractiveHeavyLaneForTests({ maxRunning: 1, maxWaiting: 0 });
    slowCatalog(150);
    const app = await buildApp();
    try {
      const admitted = batch(app, [table]);
      await vi.waitFor(() => expect(interactiveHeavyMetrics().running).toBe(1));
      const rejected = await batch(app, [otherTable]);
      expect(rejected.statusCode).toBe(429);
      expect(rejected.headers["retry-after"]).toBe("1");
      expect(rejected.json().error.code).toBe("WORKLOAD_CAPACITY_BUSY");
      expect((await admitted).statusCode).toBe(200);
    } finally {
      await app.close();
    }
  });

  it("SC-04: 5 concurrent same-key batches compute once and all get 200", async () => {
    const spy = slowCatalog(120);
    const app = await buildApp();
    try {
      const responses = Array.from({ length: 5 }, () => batch(app));
      const results = await Promise.all(responses);
      expect(results.map((r) => r.statusCode)).toEqual([200, 200, 200, 200, 200]);
      expect(spy).toHaveBeenCalledTimes(1);
      const first = JSON.stringify(results[0]!.json());
      expect(results.every((r) => JSON.stringify(r.json()) === first)).toBe(true);
    } finally {
      await app.close();
    }
  });

  it("SC-04: different table sets never merge", async () => {
    const spy = slowCatalog(60);
    const app = await buildApp();
    try {
      const results = await Promise.all([batch(app, [table]), batch(app, [otherTable])]);
      expect(results.map((r) => r.statusCode)).toEqual([200, 200]);
      expect(spy.mock.calls.length).toBeGreaterThanOrEqual(2);
    } finally {
      await app.close();
    }
  });
});
