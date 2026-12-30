import { mkdir, mkdtemp, rm, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { describe, expect, it, vi } from "vitest";
import { buildSourceGraph, checkSourceEdits } from "../semantic-source-graph";
import { digest, expectedHash } from "../semantic-execution-root";
import {
  executionRevision,
  readSettlement,
  stageExecutionChange,
  verifySources
} from "../semantic-execution-proof";

const manifest = "semantic-layer/db/_schema/dw.yaml";
const overlay = "semantic-layer/db/fact.yaml";
const base = "tables:\n  fact: {table: dw.fact}\n  other: {table: dw.other}\n";
const files = new Map([
  [manifest, Buffer.from(base)],
  [overlay, Buffer.from("name: fact\ngrain: [id]")]
]);
describe("REQ-0363 proposed identities", () => {
  it("rejects new orphans, aliases, ambiguous bases and unresolved joins but admits a repair", () => {
    const edit = (targetPath: string, text: string | null) => checkSourceEdits(files, [{ targetPath, text }]);
    expect(edit(manifest, base.replace("fact:", "renamed:"))).toMatch(/主定义/);
    expect(edit(manifest, base.replace("dw.fact", "dw.x"))).toMatch(/物理映射/);
    expect(edit(manifest.replace("dw", "other"), base)).toMatch(/不唯一/);
    expect(edit(overlay.replace("fact", "alias"), "name: fact\ngrain: [id]")).toMatch(/不唯一/);
    expect(edit(overlay, "name: fact\njoins: [{to: missing}]")).toMatch(/关联目标/);
    expect(edit(overlay, "name: fact\nmeasures: [")).toMatch(/解析/);
    expect(edit(overlay.replace("fact", "other"), "name: other\ntable: dw.fact")).toBeNull();
    expect(edit(overlay.replace("fact", "independent"), "name: independent\nsql: select 1")).toBeNull();
    const old = new Map(files);
    old.delete(manifest);
    expect(checkSourceEdits(old, [{ targetPath: overlay, text: null }])).toBeNull();
    expect(checkSourceEdits(old, [{ targetPath: manifest, text: base }])).toBeNull();
    expect(
      checkSourceEdits(old, [{ targetPath: overlay.replace("fact", "ok"), text: "name: ok\ntable: db.ok" }])
    ).toBeNull();
  });
  it("computes the whole cycle without treating unrelated neighbours as dependencies", () => {
    const cycle = new Map(files);
    cycle.set(overlay, Buffer.from("name: fact\njoins: [{to: other}]"));
    cycle.set(overlay.replace("fact", "other"), Buffer.from("name: other\njoins: [{to: fact}]"));
    expect(buildSourceGraph(cycle).closure("db/other")).toEqual(["db/fact", "db/other"]);
  });
});
const keys = Array.from({ length: 11 }, (_, i) => ["a", "b", "c", "d"][Math.min(i, 3)] + "/s" + i);
const yaml = (name: string) => "name: " + name + "\ntable: dw." + name + "\nmeasures: []";
const tree = new Map(keys.map((k) => ["semantic-layer/" + k + ".yaml", Buffer.from(yaml(k.split("/")[1]))]));
const project = async (_: unknown, { connectionId }: { connectionId: string }) =>
  keys
    .filter((k) => k.startsWith(connectionId + "/"))
    .map((k) => ({ name: k.split("/")[1], yaml: yaml(k.split("/")[1]) }));
const read = async (_: string, args: Record<string, unknown>) => ({
  ok: true as const,
  payload: { sourceName: args.sourceName, yaml: yaml(String(args.sourceName)) }
});
const miss = { ok: false as const, kind: "error" as const, detail: "missing", missingCandidate: true };
describe("REQ-0363 readback and retirement", () => {
  it.each([[0], [5], [10], [3, 9]])(
    "continues through source failure at %s",
    async (...positions: number[]) => {
      const results = await verifySources(
        tree,
        keys,
        [],
        Date.now() + 5000,
        project,
        async (tool, args) =>
          positions.some((i) => keys[i] === args.connectionId + "/" + args.sourceName)
            ? miss
            : read(tool, args),
        () => {}
      );
      expect(Object.values(results).filter((r) => r.status === "confirmed")).toHaveLength(
        11 - positions.length
      );
      for (const index of positions) expect(results[keys[index]].status).toBe("failed");
    }
  );
  it("requires both an absent member and a healthy control on the same connection", async () => {
    const run = (data: Map<string, Buffer>, intent: string[], candidate: boolean) =>
      verifySources(
        data,
        ["d/gone"],
        intent,
        Date.now() + 5000,
        project,
        async (tool, args) =>
          args.sourceName === "gone" ? { ...miss, missingCandidate: candidate } : read(tool, args),
        () => {}
      );
    expect((await run(tree, ["d/gone"], true))["d/gone"].status).toBe("retired");
    expect((await run(tree, [], true))["d/gone"].status).toBe("pending");
    expect((await run(tree, ["d/gone"], false))["d/gone"].status).toBe("pending");
    const dirty = new Map(tree);
    dirty.set("semantic-layer/d/gone.yaml", Buffer.from("name: gone\ngrain: [id]"));
    expect((await run(dirty, ["d/gone"], true))["d/gone"].status).toBe("failed");
    const result = await verifySources(
      new Map(),
      ["d/gone"],
      ["d/gone"],
      Date.now() + 5000,
      async () => [],
      async () => miss,
      () => {}
    );
    expect(result["d/gone"].status).toBe("pending");
  });
  it.each([
    "name: s0\nmeasures: [",
    "name: other",
    "name: s0\ntable: dw.s0\nmeasures: [{name: old, expr: count(*)}]"
  ])("rejects stale or malformed bodies", async (text) => {
    const results = await verifySources(
      tree,
      keys,
      [],
      Date.now() + 5000,
      project,
      async () => ({ ok: true, payload: { sourceName: "s0", yaml: text } }),
      () => {}
    );
    expect(results["a/s0"].status).toBe("failed");
  });
  it("keeps unattempted sources pending on deadline", async () => {
    const results = await verifySources(tree, keys, [], 0, project, read, () => {});
    expect(Object.values(results).every((r) => r.status === "pending")).toBe(true);
  });
  it("protects a failed connection and preserves independent ones", async () => {
    const results = await verifySources(
      tree,
      keys,
      [],
      Date.now() + 5000,
      async (p, o) => {
        if (o.connectionId === "d") throw Error("connection invalid");
        return project(p, o);
      },
      read,
      () => {}
    );
    expect(Object.values(results).filter((r) => r.status === "confirmed")).toHaveLength(3);
  });
});

describe("REQ-0363 deadline exhaustion", () => {
  it("stops at the shared deadline mid-batch and leaves unattempted sources pending", async () => {
    let clock = 1_000_000;
    const now = vi.spyOn(Date, "now").mockImplementation(() => clock);
    try {
      const deadline = clock + 5000;
      let reads = 0;
      let seenDeadline: number | undefined;
      const results = await verifySources(
        tree,
        keys,
        [],
        deadline,
        project,
        async (tool, args, end) => {
          reads += 1;
          seenDeadline = end;
          const result = await read(tool, args);
          if (reads === 2) clock += 10_000;
          return result;
        },
        () => {}
      );
      expect(seenDeadline).toBe(deadline);
      expect(reads).toBe(2);
      expect(results[keys[0]].status).toBe("confirmed");
      expect(results[keys[1]].status).toBe("confirmed");
      for (const key of keys.slice(2))
        expect(results[key]).toMatchObject({ status: "pending", reason: "未取得完整读回" });
      expect(Object.values(results).some((r) => r.status === "failed")).toBe(false);
    } finally {
      now.mockRestore();
    }
  });
});

describe("REQ-0363 abnormal retirement evidence", () => {
  it("keeps a missing candidate pending on timeout or generic failure even with a healthy control", async () => {
    const files = new Map([["semantic-layer/d/keep.yaml", Buffer.from(yaml("keep"))]]);
    for (const detail of ["timeout", "upstream_error"]) {
      const results = await verifySources(
        files,
        ["d/gone"],
        ["d/gone"],
        Date.now() + 5000,
        async () => [{ name: "keep", yaml: yaml("keep") }],
        async (tool, args) =>
          args.sourceName === "keep" ? read(tool, args) : { ok: false as const, kind: "error" as const, detail },
        () => {}
      );
      expect(results["d/gone"].status).toBe("pending");
      expect(results["d/keep"].status).toBe("confirmed");
    }
  });

  it("does not retire a source that is still readable from the execution layer", async () => {
    const results = await verifySources(
      new Map(),
      ["d/gone"],
      ["d/gone"],
      Date.now() + 5000,
      async () => [],
      async () => ({ ok: true, payload: { sourceName: "gone", yaml: yaml("gone") } }),
      () => {}
    );
    expect(results["d/gone"].status).toBe("failed");
    expect(results["d/gone"].reason).toMatch(/残留/);
  });

  it("withholds retirement when the same-connection healthy control fails to read back", async () => {
    const files = new Map([["semantic-layer/d/keep.yaml", Buffer.from(yaml("keep"))]]);
    const results = await verifySources(
      files,
      ["d/gone"],
      ["d/gone"],
      Date.now() + 5000,
      async () => [{ name: "keep", yaml: yaml("keep") }],
      async (tool, args) =>
        args.sourceName === "gone" ? miss : { ok: false as const, kind: "error" as const, detail: "unavailable" },
      () => {}
    );
    expect(results["d/gone"].status).toBe("pending");
    expect(results["d/keep"].status).toBe("pending");
  });

  it("requires the fresh definition for an in-place rebuilt key instead of a retired proof", async () => {
    const rebuilt = "name: gone\ntable: dw.gone\nmeasures: [{name: fresh, expr: count(*)}]";
    const files = new Map([["semantic-layer/d/gone.yaml", Buffer.from(rebuilt)]]);
    const load = async () => [{ name: "gone", yaml: rebuilt }];
    const matching = await verifySources(
      files,
      ["d/gone"],
      ["d/gone"],
      Date.now() + 5000,
      load,
      async () => ({ ok: true, payload: { sourceName: "gone", yaml: rebuilt } }),
      () => {}
    );
    expect(matching["d/gone"]).toMatchObject({ status: "confirmed", definition: digest(rebuilt) });
    const stale = await verifySources(
      files,
      ["d/gone"],
      ["d/gone"],
      Date.now() + 5000,
      load,
      async () => ({ ok: true, payload: { sourceName: "gone", yaml: yaml("gone") } }),
      () => {}
    );
    expect(stale["d/gone"].status).toBe("failed");
  });
});

describe("REQ-0363 cross-generation execution proof", () => {
  const boot = "00000000-0000-4000-8000-000000000001";
  const configText = "connections: {}\n";
  type ProveInput = Parameters<typeof executionRevision>[1];
  const writeSettlement = async (root: string, journal: Record<string, unknown>) => {
    await mkdir(path.join(root, ".ktx-ui"), { recursive: true });
    await writeFile(
      path.join(root, ".ktx-ui", "execution-settlement.json"),
      JSON.stringify({ body: journal, checksum: digest(JSON.stringify(journal)) }),
      "utf8"
    );
  };
  const makeInput = (overrides: {
    generation?: number;
    releaseId?: string;
    manifest?: string;
    revision?: string;
    files?: Record<string, string | null>;
  } = {}) =>
    ({
      generation: overrides.generation ?? 2,
      baseline: {
        releaseId: overrides.releaseId ?? "rel-1",
        files: overrides.files ?? { "semantic-layer/db/a.yaml": "a".repeat(64) }
      },
      attempt: { consumedDigest: overrides.manifest ?? "m-1" },
      release: { semanticExecution: { revision: overrides.revision ?? "rev-1" } }
    }) as unknown as ProveInput;
  const makeView = (input: ProveInput, bootId = boot) => ({
    boot: bootId,
    request: "req-1",
    config: digest(configText),
    tree: expectedHash(input),
    generation: input.generation,
    version: "0.16.0",
    release: input.baseline.releaseId,
    manifest: input.attempt.consumedDigest
  });

  it("invalidates a settled proof when generation, release, manifest, tree, boot, config or phase changes", async () => {
    const root = await mkdtemp(path.join(os.tmpdir(), "lucy-req0363-gen-"));
    try {
      const input = makeInput();
      const view = makeView(input);
      const journal = {
        version: 1,
        releaseId: "rel-1",
        generation: 2,
        revision: "rev-1",
        sequence: 1,
        startedAt: "2026-12-30T00:00:00.000Z",
        manifest: "m-1",
        targets: ["db/a"],
        retired: [],
        results: { "db/a": { status: "confirmed", definition: digest("yaml"), dependencies: ["db/a"] } },
        phase: "settled",
        view
      };
      await writeFile(path.join(root, "ktx.yaml"), configText, "utf8");
      await writeSettlement(root, journal);
      await writeFile(path.join(root, ".ktx-ui", "execution-view.json"), JSON.stringify(view), "utf8");
      expect(await executionRevision(root, input)).toBe("rev-1:" + boot);
      expect(await executionRevision(root, input, "db/a")).toBe("rev-1:" + boot);

      expect(await executionRevision(root, makeInput({ generation: 3 }))).toBeNull();
      expect(await executionRevision(root, makeInput({ releaseId: "rel-2" }))).toBeNull();
      expect(await executionRevision(root, makeInput({ manifest: "m-2" }))).toBeNull();
      expect(await executionRevision(root, makeInput({ revision: "rev-2" }))).toBeNull();
      expect(
        await executionRevision(
          root,
          makeInput({ files: { "semantic-layer/db/a.yaml": "b".repeat(64) } })
        )
      ).toBeNull();

      await writeFile(
        path.join(root, ".ktx-ui", "execution-view.json"),
        JSON.stringify(makeView(input, "00000000-0000-4000-8000-000000000002")),
        "utf8"
      );
      expect(await executionRevision(root, input)).toBeNull();
      await writeFile(path.join(root, ".ktx-ui", "execution-view.json"), JSON.stringify(view), "utf8");
      await writeFile(path.join(root, "ktx.yaml"), "connections: {d: 1}\n", "utf8");
      expect(await executionRevision(root, input)).toBeNull();
      await writeFile(path.join(root, "ktx.yaml"), configText, "utf8");

      await writeSettlement(root, { ...journal, phase: "pending" });
      expect(await executionRevision(root, input)).toBeNull();
    } finally {
      await rm(root, { recursive: true, force: true });
    }
  });

  it("holds global proof on partial failure while scoping only to confirmed targets and dependencies", async () => {
    const root = await mkdtemp(path.join(os.tmpdir(), "lucy-req0363-scope-"));
    try {
      const input = makeInput();
      const view = makeView(input);
      const base = {
        version: 1,
        releaseId: "rel-1",
        generation: 2,
        revision: "rev-1",
        sequence: 1,
        startedAt: "2026-12-30T00:00:00.000Z",
        manifest: "m-1",
        targets: ["db/a", "db/b", "db/c"],
        retired: [],
        phase: "settled",
        view
      };
      const confirmed = (deps: string[]) => ({
        status: "confirmed",
        definition: digest("yaml"),
        dependencies: deps
      });
      await writeFile(path.join(root, "ktx.yaml"), configText, "utf8");
      await mkdir(path.join(root, ".ktx-ui"), { recursive: true });
      await writeFile(path.join(root, ".ktx-ui", "execution-view.json"), JSON.stringify(view), "utf8");
      await writeSettlement(root, {
        ...base,
        results: {
          "db/a": confirmed(["db/a"]),
          "db/b": confirmed(["db/a", "db/b"]),
          "db/c": { status: "failed", reason: "关联源未确认" }
        }
      });
      expect(await executionRevision(root, input)).toBeNull();
      expect(await executionRevision(root, input, "db/a")).toBe("rev-1:" + boot);
      expect(await executionRevision(root, input, "db/b")).toBe("rev-1:" + boot);
      expect(await executionRevision(root, input, "db/c")).toBeNull();
      expect(await executionRevision(root, input, "db/missing")).toBeNull();

      await writeSettlement(root, {
        ...base,
        results: {
          "db/a": confirmed(["db/a", "db/c"]),
          "db/c": { status: "failed", reason: "关联源未确认" }
        }
      });
      expect(await executionRevision(root, input, "db/a")).toBeNull();

      await writeSettlement(root, {
        ...base,
        results: {
          "db/a": confirmed(["db/b"]),
          "db/b": confirmed(["db/b"])
        }
      });
      expect(await executionRevision(root, input, "db/a")).toBeNull();

      await writeSettlement(root, {
        ...base,
        results: { "db/a": { status: "confirmed", dependencies: ["db/a"] } }
      });
      expect(await executionRevision(root, input, "db/a")).toBeNull();
    } finally {
      await rm(root, { recursive: true, force: true });
    }
  });

  it("carries unresolved and stale obligations into the next generation attempt", async () => {
    const root = await mkdtemp(path.join(os.tmpdir(), "lucy-req0363-stage-"));
    try {
      const bodies = { old: yaml("old"), keep: yaml("keep"), next: yaml("new") };
      const hashes = {
        old: digest(Buffer.from(bodies.old)),
        keep: digest(Buffer.from(bodies.keep)),
        next: digest(Buffer.from(bodies.next))
      };
      const blobs = path.join(root, ".ktx-ui", "publish-workbench", "blobs");
      await mkdir(blobs, { recursive: true });
      for (const name of ["old", "keep", "next"] as const)
        await writeFile(path.join(blobs, hashes[name]), bodies[name], "utf8");
      await writeFile(
        path.join(root, ".ktx-ui", "publish-workbench", "baseline.json"),
        JSON.stringify({
          version: 1,
          generation: 1,
          instanceId: "inst",
          contentRootId: "root",
          complete: true,
          confirmedAt: "2026-12-30T00:00:00.000Z",
          files: { "semantic-layer/db/old.yaml": hashes.old, "semantic-layer/db/keep.yaml": hashes.keep }
        }),
        "utf8"
      );
      await writeSettlement(root, {
        version: 1,
        releaseId: "rel-old",
        generation: 1,
        revision: "rev-old",
        sequence: 4,
        startedAt: "2026-12-30T00:00:00.000Z",
        manifest: "m-old",
        targets: ["db/old", "db/keep"],
        retired: [],
        phase: "settled",
        results: {
          "db/old": { status: "failed", reason: "尚未确认" },
          "db/keep": { status: "confirmed", definition: hashes.keep, dependencies: ["db/keep"] }
        }
      });
      await writeFile(
        path.join(root, ".ktx-ui", "semantic-execution-stale.json"),
        JSON.stringify({
          version: 1,
          sources: { "db/old": { releaseId: "rel-old", armedAt: "2026-12-30T00:00:00.000Z" } }
        }),
        "utf8"
      );
      await stageExecutionChange(root, "rel-new", {
        capturedAt: "2026-12-30T00:00:01.000Z",
        files: {
          "semantic-layer/db/old.yaml": hashes.old,
          "semantic-layer/db/keep.yaml": hashes.keep,
          "semantic-layer/db/new.yaml": hashes.next
        },
        digest: "m-new",
        baselineGeneration: 1,
        pendingDigest: "p-new"
      });
      const journal = await readSettlement(root);
      expect(journal).toMatchObject({
        phase: "pending",
        releaseId: "rel-new",
        generation: 2,
        sequence: 5,
        manifest: "m-new",
        results: {}
      });
      expect(journal?.targets.slice().sort()).toEqual(["db/new", "db/old"]);
      expect(journal?.retired).toEqual([]);
      expect(Object.keys(journal?.owners ?? {})).toEqual(["db/old"]);
    } finally {
      await rm(root, { recursive: true, force: true });
    }
  });
});

describe("REQ-0363 typed missing-source response", () => {
  it.each([
    "exact",
    "wrong-source",
    "wrong-id",
    "unknown-version",
    "multiple",
    "rpc-error",
    "text-only",
    "http-error"
  ])("checks transport, identity and exact local protocol for %s", async (mode) => {
    const { callUpstreamTool } = await import("../admin/mcp-runtime-reload.js");
    vi.stubEnv("LUCY_EXECUTION_VIEWS", "1");
    vi.stubEnv("LUCY_BUNDLED_KTX_VERSION", mode === "unknown-version" ? "other" : "0.16.0");
    vi.stubEnv("LUCY_PROXY_UPSTREAM_HOST", "127.0.0.1");
    vi.stubEnv("LUCY_PROXY_UPSTREAM_PORT", "7878");
    vi.stubEnv("KTX_MCP_PORT", "7878");
    try {
      const content = {
        type: "text",
        text: 'Semantic-layer source "' + (mode === "wrong-source" ? "other" : "gone") + '" was not found.'
      };
      const envelope = {
        jsonrpc: "2.0",
        id: mode === "wrong-id" ? "old" : "lucy-reload-verify-call",
        ...(mode === "rpc-error"
          ? { error: { message: content.text } }
          : {
              result: {
                isError: mode !== "text-only",
                content: mode === "multiple" ? [content, content] : [content]
              }
            })
      };
      vi.stubGlobal(
        "fetch",
        vi
          .fn()
          .mockResolvedValueOnce(
            Response.json(
              { jsonrpc: "2.0", id: "lucy-reload-verify-initialize", result: {} },
              { headers: { "mcp-session-id": "test" } }
            )
          )
          .mockResolvedValueOnce(new Response(null, { status: 202 }))
          .mockResolvedValueOnce(Response.json(envelope, { status: mode === "http-error" ? 503 : 200 }))
      );
      const response = await callUpstreamTool("sl_read_source", { connectionId: "d", sourceName: "gone" });
      expect(!response.ok && response.missingCandidate === true).toBe(mode === "exact");
    } finally {
      vi.unstubAllGlobals();
      vi.unstubAllEnvs();
    }
  });
});

describe("REQ-0310 large execution readback", () => {
  const names = Array.from({ length: 201 }, (_, i) => "src" + i);
  const records = names.map(name => ({ name, yaml: yaml(name) }));
  const batch = names.map(name => "a/" + name);
  it("bounds concurrent reads, accounts for every source once and isolates failures", async () => {
    const seen = new Set<unknown>();
    let active = 0;
    let peak = 0;
    const end = Date.now() + 5000;
    const results = await verifySources(new Map(), batch, [], end, async () => records, async (tool, args, deadline) => {
      expect(deadline).toBe(end);
      expect(seen.has(args.sourceName)).toBe(false);
      seen.add(args.sourceName);
      peak = Math.max(peak, ++active);
      await Promise.resolve();
      active--;
      return args.sourceName === "src97" ? miss : read(tool, args);
    }, () => {});
    expect(seen.size).toBe(batch.length);
    expect(peak).toBeGreaterThan(1);
    expect(peak).toBeLessThanOrEqual(96);
    expect(results["a/src97"].status).toBe("failed");
    expect(Object.values(results).filter(v => v.status === "confirmed")).toHaveLength(200);
  });
  it("waits for dispatched work on interruption and starts no further batch", async () => {
    let active = 0;
    let started = 0;
    await expect(verifySources(new Map(), batch, [], Date.now() + 5000, async () => records, async (tool, args) => {
      active++;
      started++;
      await new Promise(resolve => setTimeout(resolve, 10));
      active--;
      return read(tool, args);
    }, () => { if (started === 3) throw new Error("stopped"); })).rejects.toThrow("stopped");
    expect(started).toBe(3);
    expect(active).toBe(0);
  });
});

it("never confirms an unreadable connection that has no attributable source key", async () => {
  const broken = new Map([["semantic-layer/z/_schema/bad.yaml", Buffer.from("tables: [")]]);
  for (const inputs of [broken, new Map([...tree, ...broken])]) {
    await expect(verifySources(inputs, [], [], Date.now() + 5000, project, read, () => {}))
      .rejects.toThrow("execution_unattributed_connection");
  }
  const attributed = await verifySources(
    new Map([...tree, ...broken]), ["z/gone"], [], Date.now() + 5000, project, read, () => {}
  );
  expect(attributed["z/gone"].status).toBe("failed");
  expect(attributed["a/s0"].status).toBe("confirmed");
});
