import { describe, expect, it, vi } from "vitest";
import { publishedPlainDetailColumns, type DetailGrainView } from "../proxy/detail-grain.js";
import { parseYamlOffMainThread } from "../yaml-parse-async.js";

const read = vi.hoisted(() => vi.fn());
vi.mock("../publish-authority.js", () => ({ readVerifiedCoveredBytes: read }));
vi.mock("../proxy/acl.js", () => ({
  resolveCanonicalSourceKey: async () => ({
    connectionId: "demo", schema: "main", sourceName: "orders", physicalTable: "orders"
  })
}));
vi.mock("../yaml-parse-async.js", async (original) => {
  const mod = await original<typeof import("../yaml-parse-async.js")>();
  return { ...mod, parseYamlOffMainThread: vi.fn(mod.parseYamlOffMainThread) };
});

const view = {
  executionSource: { connectionId: "demo", sourceName: "orders" },
  projectRoot: "/fixture",
  proof: { coveredFiles: { "semantic-layer/demo/_schema/main.yaml": "proof" } }
} as unknown as DetailGrainView;
const yaml = "tables: { orders: { table: orders, columns: [id, region] } }\n";
const pad = "#" + "测".repeat(48000) + "\n";
const content = (text: string) => ({ state: "ok", bytes: Buffer.from(text) });

describe("REQ-0310 published detail YAML", () => {
  it("uses byte size, keeps small reads local, and verifies the bytes on every call", async () => {
    vi.clearAllMocks();
    read.mockResolvedValueOnce(content(yaml)).mockResolvedValueOnce(content(pad + yaml))
      .mockResolvedValueOnce({ state: "unavailable", reason: "covered_blob_bytes_mismatch" });
    const columns = new Set(["id", "region"]);
    expect(await publishedPlainDetailColumns(view)).toEqual(columns);
    expect(parseYamlOffMainThread).not.toHaveBeenCalled();
    expect(await publishedPlainDetailColumns(view)).toEqual(columns);
    expect(parseYamlOffMainThread).toHaveBeenCalledTimes(1);
    await expect(publishedPlainDetailColumns(view)).rejects.toThrow();
    expect(read).toHaveBeenCalledTimes(3);
    expect(parseYamlOffMainThread).toHaveBeenCalledTimes(1);
  });
  it("retains document errors and never retries a failed worker on the main thread", async () => {
    read.mockReset();
    read.mockResolvedValueOnce(content("tables: [")).mockResolvedValueOnce(content(pad + "tables: ["))
      .mockResolvedValueOnce(content(pad + yaml));
    expect(await publishedPlainDetailColumns(view)).toBeNull();
    expect(await publishedPlainDetailColumns(view)).toBeNull();
    vi.mocked(parseYamlOffMainThread).mockRejectedValueOnce(new Error("worker stopped"));
    await expect(publishedPlainDetailColumns(view)).rejects.toThrow("worker stopped");
  });
});
