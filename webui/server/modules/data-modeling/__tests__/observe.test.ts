import Fastify, { type FastifyRequest } from "fastify";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { registerObservationRoutes } from "../observe.js";
import fixtures from "./monitor.v1.examples.json" with { type: "json" };
import { sanitizeUrlForLog } from "../../../runtime/log-redaction.js";

const get = vi.hoisted(() => vi.fn());
const auth = vi.hoisted(() => vi.fn());
vi.mock("../observe-client.js", () => ({ observeGet: get }));
vi.mock("../../../auth/account-state.js", () => ({ authenticateSession: auth }));

const base = "/api/admin/data-modeling/observe";
const logs = "/runs/r_2800/tasks/unique_region/attempts/2/logs";
const session = {
  admin: { id: "ops", account_uid: "alice", role: "owner" },
  session: { jti: "secret-session" },
  authMode: "required"
};
const actions = ["product.read", "run.read", "log.read", "events.read", "lineage.read", "health.read"];
const ops = ["products", "runs", "logs", "health"].map((name) => ({
  id: "observe_" + name,
  status: "supported",
  versions: ["monitor.v1"]
}));
const example = (id: string) => structuredClone(fixtures.find((row) => row.case === id)!.body);
let app: ReturnType<typeof Fastify>;
let directory: string;
let policy: string;
let audit: string;
let scopeCalls: number;
let mutate: (body: ReturnType<typeof example>, path: string) => void;
let replyId: string;

async function configure(granted = actions, epoch = 8, file = audit) {
  await writeFile(
    policy,
    JSON.stringify({
      endpoint: "https://example.invalid",
      issuer: "lucy",
      audience: "moz-observe",
      deploymentId: "demo",
      certFile: policy,
      keyFile: policy,
      signingKeyFile: policy,
      caFile: policy,
      auditFile: file,
      users: { ops: { subject: "ops_01", actions: granted, products: ["p012"], epoch } }
    })
  );
}

beforeEach(async () => {
  directory = await mkdtemp(join(tmpdir(), "observe-"));
  policy = join(directory, "managed.json");
  audit = join(directory, "audit.jsonl");
  vi.stubEnv("LUCY_OBSERVE_CONFIG", policy);
  vi.stubEnv("LUCY_MODULE_DATA_MODELING_ENABLED", "true");
  await configure();
  auth.mockResolvedValue({ kind: "ok", admin: session.admin, claims: session.session });
  app = Fastify();
  app.addHook("onRequest", async (request: FastifyRequest) => {
    request.lucyAdmin = session as FastifyRequest["lucyAdmin"];
  });
  scopeCalls = 0;
  mutate = () => {};
  replyId = "F01.second";
  get.mockImplementation(async (_ctx, path: string) => {
    if (path === "/spi/capabilities")
      return { status: 200, body: { schema_version: "moz.capabilities.v1", operations: ops } };
    const id = path.endsWith("/scope") ? "F04.scope" : path.endsWith("/runs/r_2800") ? "F01.run" : replyId;
    const body = example(id);
    if (id === "F04.scope") {
      scopeCalls++;
      body.data!.actions = actions;
    }
    await mutate(body, path);
    return { status: fixtures.find((x) => x.case === id)!.http, body };
  });
});
afterEach(async () => {
  await app.close();
  await rm(directory, { recursive: true, force: true });
  vi.unstubAllEnvs();
  vi.clearAllMocks();
});

it("does not mount or probe when off", async () => {
  vi.stubEnv("LUCY_MODULE_DATA_MODELING_ENABLED", "false");
  registerObservationRoutes(app);
  expect((await app.inject(base + "/products")).statusCode).toBe(404);
  expect(get).not.toHaveBeenCalled();
});

it("returns only a session-bound lease and intersected actions; owner is no log grant", async () => {
  await configure(["product.read", "run.read"]);
  registerObservationRoutes(app);
  const cap = await app.inject(base + "/capabilities");
  expect(cap.json()).toMatchObject({
    enabled: true,
    actions: ["product.read", "run.read"],
    leaseMs: expect.any(Number),
    leaseId: expect.any(String)
  });
  expect(cap.body).not.toContain("ops_01");
  expect((await app.inject(base + logs)).statusCode).toBe(403);
  expect(get.mock.calls.some(([, p]) => p.includes("/runs"))).toBe(false);
});

it("binds the attempt, audits before delivering and keeps the scope off wire", async () => {
  registerObservationRoutes(app);
  const res = await app.inject(base + logs + "?level=warn_error&cursor=secretCursor");
  expect(res.statusCode).toBe(200);
  expect(res.json().data.entries[0].message).toBe("唯一性检查失败");
  expect(res.headers["cache-control"]).toBe("no-store");
  expect(res.json().scope).toBeUndefined();
  expect(scopeCalls).toBe(2);
  const record = await readFile(audit, "utf8");
  expect(record).toContain("req_02");
  expect(record).toContain("unique_region");
  expect(record).not.toMatch(/secret|唯一性检查失败/);
});

it.each(["product", "attempt", "source", "host", "session", "unsafe", "schema", "operation", "forged error"])(
  "fails closed on %s mismatch",
  async (kind) => {
    registerObservationRoutes(app);
    if (kind === "operation") replyId = "F01.runs";
    if (kind === "forged error") replyId = "F03.NOT_FOUND";
    mutate = async (body, path) => {
      if (path.endsWith("/scope") && scopeCalls === 2 && kind === "source") body.scope!.source_epoch++;
      if (!path.endsWith("/logs")) return;
      if (kind === "product") body.data!.product_id = "p017";
      if (kind === "attempt") body.data!.attempt = 1;
      if (kind === "unsafe") body.data!.entries![0].message = "api_key=secret";
      if (kind === "host") await configure(actions, 9);
      if (kind === "session") auth.mockResolvedValue({ kind: "none" });
      if (kind === "schema") Object.assign(body, { extra: true });
      if (kind === "forged error") body.error!.code = "CAPABILITY_REQUIRED";
    };
    const res = await app.inject(base + logs);
    expect(res.statusCode).toBe(["source", "host"].includes(kind) ? 403 : kind === "session" ? 401 : 502);
    expect(res.body).not.toMatch(/secret|唯一性检查失败/);
  }
);

it("blocks data on inaccessible audit path and still allows summaries", async () => {
  await configure(actions, 8, directory);
  registerObservationRoutes(app);
  expect((await app.inject(base + logs)).json().error.code).toBe("AUDIT_UNAVAILABLE");
  expect((await app.inject(base + "/runs/r_2800")).statusCode).toBe(200);
});

it("rejects arbitrary parameters, invalid windows, duplicate keys and unknown attempts", async () => {
  registerObservationRoutes(app);
  for (const path of [
    "/products?q=secret",
    "/runs?from=2026-01-01T00:00:00Z",
    "/runs?limit=10&limit=5",
    logs + "?url=https://example.invalid"
  ]) {
    expect((await app.inject(base + path)).statusCode).toBe(400);
    expect(sanitizeUrlForLog(base + path)).not.toContain("?");
  }
  expect((await app.inject(base + logs.replace("/2/", "/3/"))).statusCode).toBe(404);
  expect(get.mock.calls.some(([, p]) => p.includes("/logs"))).toBe(false);
});

it("does not issue a delegated scope request to a legacy SPI", async () => {
  registerObservationRoutes(app);
  get.mockResolvedValueOnce({
    status: 200,
    body: {
      schema_version: "moz.capabilities.v1",
      operations: [
        { id: "observe_products", status: "supported", versions: ["legacy"] },
        { id: "observe_runs", status: "supported", versions: ["monitor.v1"] }
      ]
    }
  });
  const res = await app.inject(base + "/capabilities");
  expect(res.json()).toMatchObject({ enabled: false, actions: [] });
  expect(scopeCalls).toBe(0);
});

it("redacts trace and log privileges independently of the upstream response", async () => {
  await configure(["product.read", "run.read"]);
  registerObservationRoutes(app);
  const res = await app.inject(base + "/runs/r_2800");
  expect(res.json().data).toMatchObject({ trace_id: null, events: [], link_state: "restricted" });
  expect(res.json().data.tasks[0].attempts[0].log_availability).toBe("restricted");
  expect((await app.inject(base + "/runs?trace_id=tr_2800")).statusCode).toBe(403);
});

it("passes percent encoding only as a header, with no query or audit copy", async () => {
  registerObservationRoutes(app);
  replyId = "F05.products";
  const search = encodeURIComponent("区域");
  const res = await app.inject({ url: base + "/products", headers: { "x-observe-search": search } });
  expect(res.statusCode).toBe(200);
  expect(get.mock.calls.find(([, path]) => path === "/monitor/v1/products")?.[3]).toBe(search);
  expect(get.mock.calls.some(([, path]) => path.includes(search))).toBe(false);
  expect((await app.inject({ url: base + "/products", headers: { "x-observe-search": "%09" } })).statusCode).toBe(
    400
  );
});

it.each([
  "F01.page1",
  "F01.page2",
  "F01.empty",
  "F03.LOG_EXPIRED",
  "F03.CURSOR_EXPIRED",
  "F03.AUDIT_UNAVAILABLE",
  "F04.RATE_LIMITED"
])("keeps provider results distinct for %s", async (id) => {
  registerObservationRoutes(app);
  replyId = id;
  const res = await app.inject(base + logs + "?level=warn_error&limit=2");
  expect(res.statusCode).toBe(fixtures.find((f) => f.case === id)!.http);
  if (res.statusCode === 200) expect(res.json().data).toEqual(example(id).data);
  else expect(res.json()).toMatchObject({ data: null, error: { code: example(id).error!.code } });
});

it("fails closed only for an ambiguous capability and its dependent operations", async () => {
  registerObservationRoutes(app);
  get.mockResolvedValueOnce({
    status: 200,
    body: {
      schema_version: "moz.capabilities.v1",
      operations: [...ops, { id: "observe_runs", status: "blocked", versions: ["monitor.v1"] }]
    }
  });
  const { actions } = (await app.inject(base + "/capabilities")).json();
  expect(actions).toContain("product.read");
  expect(actions).not.toContain("run.read");
  expect(actions).not.toContain("log.read");
});

it("counts publications only for a fully covered authorized snapshot with exact local matches", async () => {
  replyId = "F05.products";
  let known = true;
  registerObservationRoutes(app, async () => ({
    publication: () => known ? {state: "staged", batch_id: "batch_1"} : undefined
  }));
  const first = await app.inject(base + "/products");
  expect(first.statusCode).toBe(200);
  expect(first.json().data.publication_counts).toEqual({staged: 1, published: 0});
  known = false;
  expect((await app.inject(base + "/products")).json().data.publication_counts).toBeNull();
  known = true;
  mutate = (body, path) => {
    if (path.endsWith("/products")) body.page = {has_more: true, next_cursor: "c_1"};
  };
  expect((await app.inject(base + "/products")).json().data.publication_counts).toBeNull();
});

it("bounds staging lookup inside the four-second host deadline", async () => {
  registerObservationRoutes(app, async () => {
    await new Promise(resolve => setTimeout(resolve, 4600));
    return {};
  });
  const start = performance.now();
  const res = await app.inject(base + "/products");
  const elapsed = performance.now() - start;
  expect(res.statusCode).toBe(503);
  expect(res.json().error.retry_after_seconds).toBeGreaterThan(0);
  expect(Number(res.headers["retry-after"])).toBe(res.json().error.retry_after_seconds);
  expect(res.json().data).toBeFalsy();
  expect(elapsed).toBeLessThan(4300);
  expect(get.mock.calls.some(([, path]) => path.endsWith("/products"))).toBe(false);
}, 7000);

it("limits a subject to two simultaneous log reads including run resolution and releases slots", async () => {
  registerObservationRoutes(app);
  let unblock!: () => void;
  const gate = new Promise<void>(resolve => { unblock = resolve; });
  let reached = 0;
  mutate = async (_body, path) => {
    if (path.endsWith("/runs/r_2800")) {
      reached++;
      if (reached <= 2) await gate;
    }
  };
  const inFlight = [1, 2].map(async () => app.inject(base + logs));
  try {
    await vi.waitFor(() => expect(reached).toBe(2));
    const limited = await app.inject(base + logs);
    expect(limited.statusCode).toBe(429);
    expect(limited.headers["retry-after"]).toBe("3");
    expect(limited.json()).toMatchObject({ data: null, error: { code: "RATE_LIMITED", retry_after_seconds: 3 } });
    expect(reached).toBe(2);
  } finally {
    unblock();
    for (const r of await Promise.all(inFlight)) expect(r.statusCode).toBe(200);
  }
  expect((await app.inject(base + logs)).statusCode).toBe(200);
});

it("distinguishes unreadable configured policy from disabled observation", async () => {
  registerObservationRoutes(app);
  await writeFile(policy, "{");
  const res = await app.inject(base + "/capabilities");
  expect(res.statusCode).toBe(503);
  expect(res.json()).toMatchObject({ data: null, error: { code: "SOURCE_UNAVAILABLE" } });
  expect(get).not.toHaveBeenCalled();
});
