/**
 * REQ-0213 SC-02 / SC-03 / SC-04 (HPH-02 / HPH-03 / HPH-04) — request budget,
 * independent interactive lane and same-key coalescing for the row-policy
 * preview route. Each case pairs "constraint bites" with "legitimate user
 * still passes in one try".
 */
import { mkdtemp, rm, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import Fastify from "fastify";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  acquireInteractiveHeavyPermit,
  getHeavyWorkCapacity,
  HEAVY_MAX_RUNNING_TOTAL,
  InteractiveHeavyLane,
  interactiveHeavyMetrics,
  resetHeavyWorkCapacityForTests,
  resetInteractiveHeavyLaneForTests,
  submitHeavyWork,
  WorkloadCapacityBusyError
} from "../runtime/heavy-work-capacity.js";
import {
  InteractiveSingleFlight,
  RequestBudgetExceededError,
  REQUEST_BUDGET_MS,
  interactiveSingleFlight,
  startRequestBudget
} from "../runtime/interactive-heavy.js";
import type { RowPolicyPreviewOutcome } from "../proxy/row-policy-preview.js";

const previewDraft = vi.hoisted(() => vi.fn());

vi.mock("../proxy/row-policy-preview.js", async (importOriginal) => ({
  ...(await importOriginal<typeof import("../proxy/row-policy-preview.js")>()),
  previewRowPolicyDraft: previewDraft
}));
vi.mock("../project.js", async (importOriginal) => ({
  ...(await importOriginal<typeof import("../project.js")>()),
  resolveProjectRoot: async () => "/tmp/lucy-interactive-heavy-test"
}));

const ACCESS_YAML = `roles:
  east_role:
    permission_model_version: 2
    allow:
      connections: [warehouse]
      tools: [lucy_query]
users: []
defaults:
  deny_tools: []
`;
const HEX = (c: string) => c.repeat(64);

function fakeOutcome(): RowPolicyPreviewOutcome {
  return {
    ok: true,
    candidateDigest: HEX("a"),
    basePolicyVersion: HEX("b"),
    confirmation: {
      vocabularyVersion: "test",
      candidateDigest: HEX("a"),
      baseAccessVersion: HEX("c"),
      basePolicyVersion: HEX("b"),
      compileInputsDigest: HEX("d"),
      impactDigest: HEX("e"),
      affectedTables: [{ connectionId: "warehouse", schema: "fin", sourceName: "fin_ledger" }],
      affectedAgentIds: ["agent_a"]
    },
    tables: []
  } as unknown as RowPolicyPreviewOutcome;
}

type Authority = { config: never; raw: string; version: string } | null;

async function defaultAuthority(): Promise<Authority> {
  const { parseAccessConfigText } = await import("../proxy/identity.js");
  return { config: parseAccessConfigText(ACCESS_YAML) as never, raw: ACCESS_YAML, version: HEX("c") };
}

async function buildPreviewApp(
  options: {
    requestBudgetMs?: number;
    /** Omit → default stub; `null` → legacy profile (no readAuthority). */
    readAuthority?: (() => Promise<Authority>) & { peekVersion?: () => Promise<string | null> } | null;
  } = {}
) {
  const { registerRowPolicyRoutes } = await import("../admin/row-policy-routes.js");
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
  registerRowPolicyRoutes(
    app,
    options.readAuthority === null ? undefined : (options.readAuthority ?? defaultAuthority) as never,
    { requestBudgetMs: options.requestBudgetMs }
  );
  await app.ready();
  return app;
}

function preview(app: Awaited<ReturnType<typeof buildPreviewApp>>, payload: Record<string, unknown> = {}) {
  return app.inject({
    method: "POST",
    url: "/api/admin/roles/preview-row-policy",
    payload: {
      roleId: "east_role",
      tables: [{ connection: "warehouse", schema: "fin", name: "fin_ledger" }],
      ...payload
    }
  });
}

const tick = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

beforeEach(() => {
  previewDraft.mockReset();
  resetInteractiveHeavyLaneForTests();
  resetHeavyWorkCapacityForTests();
});

afterEach(() => {
  resetInteractiveHeavyLaneForTests();
  resetHeavyWorkCapacityForTests();
});

describe("SC-02 — request budget (preview route)", () => {
  it("default budget stays strictly below the 60 s gateway timeout", () => {
    expect(REQUEST_BUDGET_MS).toBe(25_000);
    expect(REQUEST_BUDGET_MS).toBeLessThan(60_000);
  });

  it("over budget → 408 REQUEST_BUDGET_EXCEEDED with Retry-After + request id, and the computation unwinds", async () => {
    let unwound = false;
    previewDraft.mockImplementation(async (request: { clientGone?: () => boolean }) => {
      // Cooperative compute: polls the same abort probe the real walk uses.
      while (!request.clientGone?.()) await tick(5);
      unwound = true;
      const { RowPolicyPreviewAbortedError } = await import("../proxy/row-policy-preview.js");
      throw new RowPolicyPreviewAbortedError();
    });
    const app = await buildPreviewApp({ requestBudgetMs: 60 });
    try {
      const res = await preview(app);
      expect(res.statusCode).toBe(408);
      expect(res.headers["retry-after"]).toBe("5");
      const body = res.json();
      expect(body.ok).toBe(false);
      expect(body.error.code).toBe("REQUEST_BUDGET_EXCEEDED");
      expect(body.error.requestId).toBeTruthy();
      expect(res.headers["x-request-id"]).toBe(body.error.requestId);
      expect(body.error.message).toContain(body.error.requestId);
      // Resources released: compute stopped, permit returned, no flight left.
      await vi.waitFor(() => expect(unwound).toBe(true));
      await vi.waitFor(() => expect(interactiveHeavyMetrics().running).toBe(0));
      expect(interactiveSingleFlight.inflightCount()).toBe(0);
    } finally {
      await app.close();
    }
  });

  it("legitimate single preview passes in one try, well inside the budget", async () => {
    previewDraft.mockResolvedValue(fakeOutcome());
    const app = await buildPreviewApp({ requestBudgetMs: 5_000 });
    try {
      const res = await preview(app);
      expect(res.statusCode).toBe(200);
      expect(res.json().data.ok).toBe(true);
      expect(previewDraft).toHaveBeenCalledTimes(1);
      expect(interactiveHeavyMetrics()).toMatchObject({ running: 0, waiting: 0, busyRejections: 0 });
    } finally {
      await app.close();
    }
  });
});

describe("SC-03 — independent interactive lane", () => {
  it("lane full → 429 WORKLOAD_CAPACITY_BUSY + Retry-After; admitted request still 200; audit/schema classes untouched", async () => {
    resetInteractiveHeavyLaneForTests({ maxRunning: 1, maxWaiting: 0 });
    let release!: () => void;
    const gate = new Promise<void>((resolve) => (release = resolve));
    previewDraft.mockImplementation(async () => {
      await gate;
      return fakeOutcome();
    });
    const app = await buildPreviewApp();
    try {
      const admitted = preview(app, { roleId: "role_one" });
      await vi.waitFor(() => expect(previewDraft).toHaveBeenCalledTimes(1));

      const rejected = await preview(app, { roleId: "role_two" });
      expect(rejected.statusCode).toBe(429);
      expect(rejected.headers["retry-after"]).toBe("1");
      expect(rejected.json().error.code).toBe("WORKLOAD_CAPACITY_BUSY");
      expect(previewDraft).toHaveBeenCalledTimes(1);

      // The three existing heavy classes are not charged and not blocked.
      expect(getHeavyWorkCapacity().ticketCounts().runningTotal).toBe(0);
      await expect(
        submitHeavyWork({ class: "schema_discovery", identity: "t", run: async () => "ok" })
      ).resolves.toBe("ok");

      release();
      expect((await admitted).statusCode).toBe(200);
      await vi.waitFor(() => expect(interactiveHeavyMetrics().running).toBe(0));
    } finally {
      release();
      await app.close();
    }
  });

  it("existing classes saturating HEAVY_MAX_RUNNING_TOTAL do not block the interactive lane", async () => {
    previewDraft.mockResolvedValue(fakeOutcome());
    const holds: Array<() => void> = [];
    const heavy = [
      submitHeavyWork({ class: "audit_rebuild", identity: "t", run: () => new Promise<void>((r) => holds.push(r)) }),
      submitHeavyWork({ class: "audit_export", identity: "t", run: () => new Promise<void>((r) => holds.push(r)) })
    ];
    expect(HEAVY_MAX_RUNNING_TOTAL).toBe(2);
    await vi.waitFor(() => expect(getHeavyWorkCapacity().ticketCounts().runningTotal).toBe(2));
    const app = await buildPreviewApp();
    try {
      expect((await preview(app)).statusCode).toBe(200);
    } finally {
      holds.forEach((r) => r());
      await Promise.all(heavy);
      await app.close();
    }
  });

  it("single user, serial previews: zero 429", async () => {
    previewDraft.mockResolvedValue(fakeOutcome());
    const app = await buildPreviewApp();
    try {
      for (let i = 0; i < 6; i += 1) expect((await preview(app)).statusCode).toBe(200);
    } finally {
      await app.close();
    }
  });

  it("lane limits: 2 running + 8 waiting, the 11th is rejected; wait deadline rejects with busy", async () => {
    const lane = new InteractiveHeavyLane({ maxRunning: 2, maxWaiting: 8, waitDeadlineMs: 5_000 });
    const running = await Promise.all([lane.acquire(), lane.acquire()]);
    const waiters = Array.from({ length: 8 }, () => lane.acquire());
    expect(lane.metrics()).toMatchObject({ running: 2, waiting: 8 });
    await expect(lane.acquire()).rejects.toBeInstanceOf(WorkloadCapacityBusyError);
    running[0]!.release();
    (await waiters[0]!).release();
    running[1]!.release();
    for (const w of waiters.slice(1)) (await w).release();
    expect(lane.metrics()).toMatchObject({ running: 0, waiting: 0 });

    const short = new InteractiveHeavyLane({ maxRunning: 1, maxWaiting: 1, waitDeadlineMs: 30 });
    const held = await short.acquire();
    await expect(short.acquire()).rejects.toBeInstanceOf(WorkloadCapacityBusyError);
    held.release();
    expect(short.metrics()).toMatchObject({ running: 0, waiting: 0 });
  });
});

describe("REQ-0213 review — heavy authority read sits behind budget, lane and coalescing", () => {
  const gate = () => {
    let release!: () => void;
    const promise = new Promise<void>((resolve) => (release = resolve));
    return { promise, release };
  };

  for (const withPeek of [false, true]) {
    it(`5 concurrent same-key previews read the authority exactly once (${withPeek ? "with" : "without"} peekVersion)`, async () => {
      const g = gate();
      previewDraft.mockImplementation(async () => {
        await g.promise;
        return fakeOutcome();
      });
      const readAuthority = Object.assign(vi.fn(defaultAuthority), withPeek ? { peekVersion: vi.fn(async () => HEX("c")) } : {});
      const app = await buildPreviewApp({ readAuthority });
      try {
        const responses = Array.from({ length: 5 }, () => preview(app));
        await vi.waitFor(() => expect(previewDraft).toHaveBeenCalledTimes(1));
        await tick(50);
        g.release();
        expect((await Promise.all(responses)).map((r) => r.statusCode)).toEqual([200, 200, 200, 200, 200]);
        expect(readAuthority).toHaveBeenCalledTimes(1);
        expect(previewDraft).toHaveBeenCalledTimes(1);
      } finally {
        g.release();
        await app.close();
      }
    });
  }

  it("lane full (2 running + 8 waiting): the 11th gets 429 and never reads the authority", async () => {
    const g = gate();
    previewDraft.mockImplementation(async () => {
      await g.promise;
      return fakeOutcome();
    });
    const readAuthority = Object.assign(vi.fn(defaultAuthority), { peekVersion: vi.fn(async () => HEX("c")) });
    const app = await buildPreviewApp({ readAuthority });
    try {
      const admitted = Array.from({ length: 10 }, (_, i) => preview(app, { roleId: `role_${i}` }));
      await vi.waitFor(() => expect(interactiveHeavyMetrics()).toMatchObject({ running: 2, waiting: 8 }));
      const readsBefore = readAuthority.mock.calls.length;
      expect(readsBefore).toBe(2); // only the running flights paid for it
      const rejected = await preview(app, { roleId: "role_extra" });
      expect(rejected.statusCode).toBe(429);
      expect(rejected.json().error.code).toBe("WORKLOAD_CAPACITY_BUSY");
      expect(readAuthority.mock.calls.length).toBe(readsBefore);
      g.release();
      expect((await Promise.all(admitted)).map((r) => r.statusCode)).toEqual(Array(10).fill(200));
    } finally {
      g.release();
      await app.close();
    }
  });

  it("peekVersion → null answers 503 without taking a permit or reading the authority", async () => {
    const readAuthority = Object.assign(vi.fn(defaultAuthority), { peekVersion: vi.fn(async () => null) });
    const app = await buildPreviewApp({ readAuthority });
    try {
      const res = await preview(app);
      expect(res.statusCode).toBe(503);
      expect(res.json().error.code).toBe("ACCESS_AUTHORITY_UNAVAILABLE");
      expect(readAuthority).not.toHaveBeenCalled();
      expect(previewDraft).not.toHaveBeenCalled();
    } finally {
      await app.close();
    }
  });

  it("a real authority read returning null inside the flight still answers 503", async () => {
    const app = await buildPreviewApp({ readAuthority: Object.assign(vi.fn(async () => null)) });
    try {
      const res = await preview(app);
      expect(res.statusCode).toBe(503);
      expect(previewDraft).not.toHaveBeenCalled();
    } finally {
      await app.close();
    }
  });

  it("an advanced authority version does not join the older flight", async () => {
    const g = gate();
    previewDraft.mockImplementation(async () => {
      await g.promise;
      return fakeOutcome();
    });
    let version = HEX("c");
    const readAuthority = Object.assign(vi.fn(defaultAuthority), { peekVersion: vi.fn(async () => version) });
    const app = await buildPreviewApp({ readAuthority });
    try {
      const first = preview(app);
      await vi.waitFor(() => expect(previewDraft).toHaveBeenCalledTimes(1));
      version = HEX("f");
      const second = preview(app);
      await vi.waitFor(() => expect(previewDraft).toHaveBeenCalledTimes(2));
      g.release();
      expect([(await first).statusCode, (await second).statusCode]).toEqual([200, 200]);
    } finally {
      g.release();
      await app.close();
    }
  });

  it("legacy profile: a changed access.yaml during an in-flight preview is not served from the stale flight", async () => {
    const dir = await mkdtemp(path.join(os.tmpdir(), "lucy-legacy-flight-"));
    const file = path.join(dir, "access.yaml");
    const previous = process.env.LUCY_ACCESS_CONFIG_PATH;
    process.env.LUCY_ACCESS_CONFIG_PATH = file;
    await writeFile(file, ACCESS_YAML, "utf8");
    const g = gate();
    previewDraft.mockImplementation(async () => {
      await g.promise;
      return fakeOutcome();
    });
    const app = await buildPreviewApp({ readAuthority: null });
    try {
      const first = preview(app);
      await vi.waitFor(() => expect(previewDraft).toHaveBeenCalledTimes(1));
      await writeFile(file, ACCESS_YAML.replace("east_role", "west_role"), "utf8");
      const second = preview(app);
      await vi.waitFor(() => expect(previewDraft).toHaveBeenCalledTimes(2));
      // Same draft, different committed text → two flights, each on its own snapshot.
      const rolesOf = (call: number) =>
        Object.keys(previewDraft.mock.calls[call]![0].authorityBaseline.config.roles);
      expect(rolesOf(0)).toEqual(["east_role"]);
      expect(rolesOf(1)).toEqual(["west_role"]);
      g.release();
      expect([(await first).statusCode, (await second).statusCode]).toEqual([200, 200]);
    } finally {
      g.release();
      await app.close();
      if (previous === undefined) delete process.env.LUCY_ACCESS_CONFIG_PATH;
      else process.env.LUCY_ACCESS_CONFIG_PATH = previous;
      await rm(dir, { recursive: true, force: true });
    }
  });

  it("legacy profile: unchanged access.yaml still coalesces concurrent same-key previews", async () => {
    const dir = await mkdtemp(path.join(os.tmpdir(), "lucy-legacy-flight-"));
    const file = path.join(dir, "access.yaml");
    const previous = process.env.LUCY_ACCESS_CONFIG_PATH;
    process.env.LUCY_ACCESS_CONFIG_PATH = file;
    await writeFile(file, ACCESS_YAML, "utf8");
    const g = gate();
    previewDraft.mockImplementation(async () => {
      await g.promise;
      return fakeOutcome();
    });
    const app = await buildPreviewApp({ readAuthority: null });
    try {
      const responses = Array.from({ length: 3 }, () => preview(app));
      await vi.waitFor(() => expect(previewDraft).toHaveBeenCalledTimes(1));
      await tick(50);
      g.release();
      expect((await Promise.all(responses)).map((r) => r.statusCode)).toEqual([200, 200, 200]);
      expect(previewDraft).toHaveBeenCalledTimes(1);
    } finally {
      g.release();
      await app.close();
      if (previous === undefined) delete process.env.LUCY_ACCESS_CONFIG_PATH;
      else process.env.LUCY_ACCESS_CONFIG_PATH = previous;
      await rm(dir, { recursive: true, force: true });
    }
  });
});

describe("REQ-0213 review round 2", () => {
  async function trackUnhandled<T>(run: () => Promise<T>): Promise<{ unhandled: unknown[]; result: T }> {
    const unhandled: unknown[] = [];
    const listener = (reason: unknown) => unhandled.push(reason);
    process.on("unhandledRejection", listener);
    try {
      const result = await run();
      await tick(30); // let any dangling rejection surface
      return { unhandled, result };
    } finally {
      process.off("unhandledRejection", listener);
    }
  }

  it("an already-cancelled subscriber neither starts compute nor leaves a flight nor an unhandled rejection", async () => {
    const flights = new InteractiveSingleFlight();
    const compute = vi.fn(async () => "x");
    const budget = startRequestBudget(10_000);
    budget.abortClientGone();
    const { unhandled, result } = await trackUnhandled(() =>
      flights.run("k", budget.signal, compute).then(() => "resolved", () => "rejected")
    );
    expect(result).toBe("rejected");
    expect(unhandled).toEqual([]);
    expect(compute).not.toHaveBeenCalled();
    expect(flights.inflightCount()).toBe(0);
    budget.dispose();
  });

  it("a subscriber that aborts right after the flight starts leaves no unhandled rejection", async () => {
    const flights = new InteractiveSingleFlight();
    const budget = startRequestBudget(10_000);
    const compute = (signal: AbortSignal) =>
      new Promise<string>((_, reject) => signal.addEventListener("abort", () => reject(signal.reason)));
    const { unhandled, result } = await trackUnhandled(async () => {
      const pending = flights.run("k", budget.signal, compute).then(() => "resolved", () => "rejected");
      budget.abortClientGone();
      return pending;
    });
    expect(result).toBe("rejected");
    expect(unhandled).toEqual([]);
    await vi.waitFor(() => expect(flights.inflightCount()).toBe(0));
    budget.dispose();
  });

  it("a peekVersion that never resolves answers 408 on time and takes no permit", async () => {
    const readAuthority = Object.assign(vi.fn(defaultAuthority), { peekVersion: vi.fn(() => new Promise<string | null>(() => undefined)) });
    const app = await buildPreviewApp({ readAuthority, requestBudgetMs: 50 });
    try {
      const started = Date.now();
      const res = await preview(app);
      expect(Date.now() - started).toBeLessThan(2_000);
      expect(res.statusCode).toBe(408);
      expect(res.json().error.code).toBe("REQUEST_BUDGET_EXCEEDED");
      expect(res.headers["retry-after"]).toBe("5");
      expect(readAuthority).not.toHaveBeenCalled();
      expect(previewDraft).not.toHaveBeenCalled();
      expect(interactiveHeavyMetrics().running).toBe(0);
    } finally {
      await app.close();
    }
  });
});

describe("process drain", () => {
  it("stopSchedulingForProcessDrain fails interactive waiters and refuses new admissions with busy", async () => {
    resetInteractiveHeavyLaneForTests({ maxRunning: 1, maxWaiting: 2 });
    const held = await acquireInteractiveHeavyPermit();
    const waiter = acquireInteractiveHeavyPermit();
    getHeavyWorkCapacity().stopSchedulingForProcessDrain();
    await expect(waiter).rejects.toBeInstanceOf(WorkloadCapacityBusyError);
    await expect(acquireInteractiveHeavyPermit()).rejects.toBeInstanceOf(WorkloadCapacityBusyError);
    held.release();
  });
});

describe("SC-04 — same-key coalescing (preview route)", () => {
  it("5 concurrent same-key previews compute once; each gets its own previewProof", async () => {
    let release!: () => void;
    const gate = new Promise<void>((resolve) => (release = resolve));
    previewDraft.mockImplementation(async () => {
      await gate;
      return fakeOutcome();
    });
    const app = await buildPreviewApp();
    try {
      const responses = Array.from({ length: 5 }, () => preview(app, { operation: "role.patch" }));
      await vi.waitFor(() => expect(previewDraft).toHaveBeenCalledTimes(1));
      await tick(50); // let every request join the flight
      release();
      const results = await Promise.all(responses);
      expect(results.map((r) => r.statusCode)).toEqual([200, 200, 200, 200, 200]);
      expect(previewDraft).toHaveBeenCalledTimes(1);
      // The shared computation never mints (no `proof` handed to the walk).
      expect(previewDraft.mock.calls[0]![0].proof).toBeUndefined();
      const proofs = results.map((r) => r.json().data.confirmation.previewProof as string);
      expect(proofs.every((p) => typeof p === "string" && p.length > 0)).toBe(true);
      expect(new Set(proofs).size).toBe(5);
    } finally {
      release();
      await app.close();
    }
  });

  it("different keys never merge (different Role / different mode)", async () => {
    previewDraft.mockResolvedValue(fakeOutcome());
    const app = await buildPreviewApp();
    try {
      await Promise.all([
        preview(app, { roleId: "role_one" }),
        preview(app, { roleId: "role_two" }),
        preview(app, { roleId: "role_one", requestedOnly: true })
      ]);
      expect(previewDraft).toHaveBeenCalledTimes(3);
    } finally {
      await app.close();
    }
  });

  it("legitimate single request with an operation still gets exactly one previewProof", async () => {
    previewDraft.mockResolvedValue(fakeOutcome());
    const app = await buildPreviewApp();
    try {
      const res = await preview(app, { operation: "role.patch" });
      expect(res.statusCode).toBe(200);
      expect(res.json().data.confirmation.previewProof).toMatch(/^[A-Za-z0-9_-]{43}$/);
    } finally {
      await app.close();
    }
  });

  it("requestedOnly display never mints, even when merged", async () => {
    previewDraft.mockResolvedValue({ ...fakeOutcome(), confirmation: undefined });
    const app = await buildPreviewApp();
    try {
      const res = await preview(app, { requestedOnly: true, operation: "role.patch" });
      expect(res.statusCode).toBe(200);
      expect(res.json().data.confirmation).toBeUndefined();
    } finally {
      await app.close();
    }
  });
});

describe("single-flight semantics", () => {
  it("a departing subscriber does not cancel the others; all gone aborts the computation", async () => {
    const flights = new InteractiveSingleFlight();
    let aborted = false;
    let release!: () => void;
    const gate = new Promise<void>((resolve) => (release = resolve));
    let computeCalls = 0;
    const compute = async (signal: AbortSignal) => {
      computeCalls += 1;
      signal.addEventListener("abort", () => (aborted = true));
      await gate;
      return "shared";
    };
    const a = startRequestBudget(10_000);
    const b = startRequestBudget(10_000);
    const first = flights.run("k", a.signal, compute);
    const second = flights.run("k", b.signal, compute);
    a.abortClientGone();
    await expect(first).rejects.toBeTruthy();
    expect(aborted).toBe(false);
    release();
    await expect(second).resolves.toBe("shared");
    expect(computeCalls).toBe(1);
    a.dispose();
    b.dispose();

    const c = startRequestBudget(10_000);
    const d = startRequestBudget(10_000);
    let release2!: () => void;
    const gate2 = new Promise<void>((resolve) => (release2 = resolve));
    const slow = async (signal: AbortSignal) => {
      signal.addEventListener("abort", () => (aborted = true));
      await gate2;
      return "x";
    };
    const p1 = flights.run("k2", c.signal, slow);
    const p2 = flights.run("k2", d.signal, slow);
    await tick(5); // computation has started
    c.abortClientGone();
    d.abortClientGone();
    await expect(p1).rejects.toBeTruthy();
    await expect(p2).rejects.toBeTruthy();
    expect(aborted).toBe(true);
    expect(flights.inflightCount()).toBe(0);
    release2();
    c.dispose();
    d.dispose();
  });

  it("budget expiry surfaces RequestBudgetExceededError to the subscriber", async () => {
    const flights = new InteractiveSingleFlight();
    const budget = startRequestBudget(20);
    await expect(
      flights.run("slow", budget.signal, (signal) => new Promise((_, reject) => signal.addEventListener("abort", () => reject(signal.reason))))
    ).rejects.toBeInstanceOf(RequestBudgetExceededError);
    budget.dispose();
  });
});
