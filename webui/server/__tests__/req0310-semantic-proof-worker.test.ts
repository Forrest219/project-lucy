import type { WorkerOptions } from "node:worker_threads";
import { expect, it, vi } from "vitest";
import { buildProofGraph, loadProofProjection } from "../semantic-proof-worker.js";
import { buildSourceGraph, nodeHash } from "../semantic-source-graph.js";
import { OFF_THREAD_YAML_THRESHOLD_BYTES as threshold } from "../yaml-parse-async.js";

const starts = vi.hoisted(() => vi.fn());
vi.mock("node:worker_threads", async (original) => {
  const threads = await original<typeof import("node:worker_threads")>();
  return {
    ...threads,
    Worker: class extends threads.Worker {
      constructor(url: URL, options: WorkerOptions) {
        const loader = new URL("./fixtures/proof-projection-loader.mjs", import.meta.url);
        super(url, { ...options, execArgv: ["--import", loader.href] });
        starts();
      }
    }
  };
});

function manifest(bytes: number) {
  const raw = "tables:\n  订单: {table: dw.orders}\n#";
  return new Map([["semantic-layer/db/_schema/t.yaml", Buffer.from(raw + "x".repeat(bytes - Buffer.byteLength(raw)))]]);
}

it("uses actual bytes at the 128 KiB boundary and leaves small graphs synchronous", async () => {
  const before = starts.mock.calls.length;
  expect((await buildProofGraph(manifest(threshold - 1))).sources.has("db/订单")).toBe(true);
  expect(starts).toHaveBeenCalledTimes(before);
  for (const bytes of [threshold, threshold + 1]) {
    await expect(buildProofGraph(manifest(bytes), 0)).rejects.toThrow("timeout");
    expect((await buildProofGraph(manifest(bytes))).sources.has("db/订单")).toBe(true);
  }
});

it("offloads many short overlays, retaining strict YAML, byte slices, issues and cyclic dependencies", async () => {
  const files = new Map<string, Buffer>();
  for (let i = 0; i < 256; i++) files.set("semantic-layer/db/t" + i + ".yaml", Buffer.from("table: dw.t" + i));
  files.set("semantic-layer/db/_schema/a.yaml", Buffer.from("tables: {订单: {table: dw.orders}}"));
  files.set("semantic-layer/db/订单.yaml", Buffer.from("!!joins: [{to: t0}]!!").subarray(2, -2));
  files.set("semantic-layer/db/t0.yaml", Buffer.from("table: x\nfilter: 订单.id"));
  files.set("semantic-layer/db/other.yml", Buffer.from("table: y\njoins: [{to: missing}]"));
  files.set("semantic-layer/bad/invalid.yaml", Buffer.from("name: ["));
  await expect(buildProofGraph(files, 0)).rejects.toThrow("timeout");
  const expected = buildSourceGraph(files);
  const graph = await buildProofGraph(files);
  expect(graph.sources).toEqual(expected.sources);
  expect(graph.invalid).toEqual(new Set(["bad"]));
  expect(graph.closure("db/订单")).toEqual(["db/t0", "db/订单"]);
  expect(graph.closure("db/other")).toEqual(["db/missing", "db/other"]);
  expect(graph.closure("absent")).toEqual(["absent"]);
  for (const [key, node] of graph.sources) expect(nodeHash(node)).toBe(nodeHash(expected.sources.get(key)!));
});

it("projects the requested directory from the immutable view and surfaces loader errors", async () => {
  const files = manifest(threshold);
  files.set("semantic-layer/db2/订单.yaml", Buffer.from("##table: 订单##").subarray(2, -2));
  files.set("semantic-layer/db21/other.yaml", Buffer.from("table: other"));
  const expected = [{ name: "订单.yaml", yaml: "table: 订单" }];
  await expect(loadProofProjection(files, "db2")).resolves.toEqual(expected);
  await expect(loadProofProjection(files, "missing")).rejects.toThrow("semantic_proof_worker_failed");
  await expect(loadProofProjection(files, "db2")).resolves.toEqual(expected);
});

it("bounds the queue, expires waiting and active work separately and recovers after worker exit", async () => {
  const files = manifest(threshold);
  const active = loadProofProjection(files, "stall", Date.now() + 200);
  const timeout = expect(active).rejects.toThrow("timeout");
  const waiting = loadProofProjection(files, "db", Date.now() + 20);
  const rest = Array.from({ length: 18 }, () => loadProofProjection(files, "empty"));
  await expect(loadProofProjection(files, "empty")).rejects.toThrow("busy");
  await expect(waiting).rejects.toThrow("timeout");
  await timeout;
  expect((await Promise.all(rest)).flat()).toEqual([]);
  const crash = loadProofProjection(files, "crash");
  const next = buildProofGraph(files);
  await expect(crash).rejects.toThrow("semantic_proof_worker_exit:11");
  expect((await next).sources.has("db/订单")).toBe(true);
});
