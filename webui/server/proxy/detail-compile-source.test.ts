import { beforeEach, describe, expect, it, vi } from "vitest";
const state = vi.hoisted(() => ({ files: {} as Record<string, unknown>, current: true }));
vi.mock("./acl.js", () => ({ committedSourceMap: vi.fn(), resolveCanonicalSourceKey: vi.fn(async () => ({ connectionId: "c", sourceName: "t", schema: "s", physicalTable: "s.t" })) }));
vi.mock("../publish-authority.js", () => ({ comparePublishAuthority: vi.fn(() => state.current ? "match" : "mismatch"), expectationFromProof: vi.fn(), readPublishAuthority: vi.fn(async () => ({ state: "proven" })), readVerifiedCoveredBytes: vi.fn(async (_root: string, _proof: unknown, path: string) => path in state.files ? { state: "ok", bytes: Buffer.from(JSON.stringify(state.files[path])) } : { state: "absent" }) }));
vi.mock("./field-exposure.js", () => ({ admitToolsCallEntry: vi.fn(() => ({ allow: true })), loadServingGeneration: vi.fn(async () => ({ generationId: "g", exposureLedgersBySource: new Map() })) }));
import { publishedPlainDetailCompileSource, publishedPartitionProfile, publishedPartitionKeysVisible, type DetailGrainView } from "./detail-grain.js";
const sourcePath = "semantic-layer/c/_schema/s.yaml", overlayPath = "semantic-layer/c/t.yaml";
const view = { projectRoot: "/test", executionSource: { connectionId: "c", sourceName: "t" }, proof: { coveredFiles: { [sourcePath]: true, [overlayPath]: true } }, sourceMap: {}, exposureSnapshot: { generationId: "g", exposureLedgersBySource: new Map() } } as unknown as DetailGrainView;
beforeEach(() => { state.current = true; state.files = { [sourcePath]: { tables: { t: { table: "s.t", grain: ["id"], columns: [{ name: "id", type: "bigint" }, { name: "duplicate", type: "string" }] } } } }; });
describe("published plain source compile input", () => {
  it("uses verified publication bytes and complete grain", async () => {
    expect(await publishedPlainDetailCompileSource(view)).toEqual({ name: "t", table: "s.t", grain: ["id"], columns: [{ name: "id", type: "number" }, { name: "duplicate", type: "string" }], joins: [], measures: [] });
  });
  it("requires plan equality for published optional segments and relationships", async () => {
    state.files[overlayPath] = { segments: [{ name: "active", expr: "id > 0" }], joins: [{ to: "other", on: "t.id = other.id" }] };
    expect(await publishedPlainDetailCompileSource(view)).toBeNull();
    expect(await publishedPlainDetailCompileSource(view, "verified")).toMatchObject({ requiredPlan: "verified", joins: [] });
    state.files[overlayPath] = { segments: [{ name: "active" }], where: "id > 0" };
    expect(await publishedPlainDetailCompileSource(view, "verified")).toBeNull();
  });
  it("keeps physical rows available with unrequested measures and identity column annotations", async () => {
    const baseline = await publishedPlainDetailCompileSource(view);
    expect(baseline).toMatchObject({ grain: ["id"], measures: [],
      columns: [{ name: "id", type: "number" }, { name: "duplicate", type: "string" }] });
    for (const length of [0, 1, 29]) {
      state.files[overlayPath] = { grain: ["id"],
        column_overrides: [{ name: "id", descriptions: { db: "identifier" } }, { name: "duplicate", descriptions: { ai: "physical value" } }],
        measures: Array.from({ length }, (_, i) => ({ name: `count_${i}`, expr: "count(id)" })) };
      expect(await publishedPlainDetailCompileSource(view)).toEqual(baseline);
    }
    state.files[overlayPath] = { columns: [{ name: "id", type: "time" }] };
    expect(await publishedPlainDetailCompileSource(view)).toBeNull();
    state.files[overlayPath] = { columns: [{ name: "duplicate" }, { name: "duplicate" }] };
    expect(await publishedPlainDetailCompileSource(view)).toBeNull();
    state.files[overlayPath] = { column_overrides: [{ name: "duplicate", visibility: "hidden" }] };
    expect(await publishedPlainDetailCompileSource(view)).toBeNull();
  });
  it("rejects calculated or hidden overlay, source SQL, invalid type and a changed generation", async () => {
    state.files[overlayPath] = { columns: [{ name: "duplicate", expr: "other" }] }; expect(await publishedPlainDetailCompileSource(view)).toBeNull();
    state.files[overlayPath] = { exclude_columns: ["duplicate"] }; expect(await publishedPlainDetailCompileSource(view)).toBeNull();
    delete state.files[overlayPath]; const table = (state.files[sourcePath] as { tables: { t: { sql?: string; columns: Array<{type: string}> } } }).tables.t; table.sql = "SELECT 1"; expect(await publishedPlainDetailCompileSource(view)).toBeNull();
    delete table.sql; table.columns[0]!.type = "unknown_type"; expect(await publishedPlainDetailCompileSource(view)).toBeNull();
    table.columns[0]!.type = "bigint"; state.current = false; expect(await publishedPlainDetailCompileSource(view)).toBeNull();
  });
});

describe("partition evidence from the serving publication", () => {
  it("observes changed keys without rebuilding the policy source map and falls back safely", async () => {
    const table = (state.files[sourcePath] as { tables: { t: Record<string, unknown> } }).tables.t;
    expect((await publishedPartitionProfile(view)).status).toBe("unknown");
    table.partition_keys = [{ name: "dt", position: 0, type: "string" }];
    expect(await publishedPartitionProfile(view)).toEqual({ status: "partitioned", keys: table.partition_keys });
    table.partition_keys = [];
    expect((await publishedPartitionProfile(view)).status).toBe("unpartitioned");
    table.partition_keys = [{ name: "dt", position: 1 }];
    expect((await publishedPartitionProfile(view)).status).toBe("unknown");
    table.partition_keys = [{ name: "dt" }];
    state.current = false;
    expect((await publishedPartitionProfile(view)).status).toBe("unknown");
    state.current = true; table.table = "s.other";
    expect((await publishedPartitionProfile(view)).status).toBe("unknown");
  });
});

describe("partition key visibility", () => {
  it("does not disclose keys hidden by a verified semantic overlay", async () => {
    const profile = { status: "partitioned" as const, keys: [{ name: "dt", position: 0, type: "string" }] };
    expect(await publishedPartitionKeysVisible(view, profile)).toBe(true);
    state.files[overlayPath] = { exclude_columns: ["DT"] };
    expect(await publishedPartitionKeysVisible(view, profile)).toBe(false);
    state.files[overlayPath] = { exclude_columns: "dt" };
    expect(await publishedPartitionKeysVisible(view, profile)).toBe(false);
    delete state.files[overlayPath]; state.current = false;
    expect(await publishedPartitionKeysVisible(view, profile)).toBe(false);
  });
});
