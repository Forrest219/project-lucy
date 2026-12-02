/**
 * P1-37 U1 — 描述索引缓存：命中不读内容；任何文件变化下一次调用即生效；缓存与未缓存读取逐项等价。
 */
import { mkdir, mkdtemp, rm, unlink, utimes, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  descriptionIndexCacheStats,
  descriptionIndexKey,
  loadDescriptionIndexes,
  loadDescriptionIndexesUncached,
  resetDescriptionIndexCacheForTests
} from "../proxy/source-descriptions";

const CONN = "conn-a";
let root: string;
let layer: string;

const manifest = (desc: string) => [
  "tables:",
  "  orders:",
  "    table: dataforai.orders",
  "    descriptions:",
  `      db: ${desc}`
].join("\n") + "\n";

const overlay = (grain: string) => `name: orders\ntable: dataforai.orders\ngrain:\n  - ${grain}\n`;

async function writeManifest(desc: string): Promise<string> {
  const file = path.join(layer, CONN, "_schema", "dataforai.yaml");
  await mkdir(path.dirname(file), { recursive: true });
  await writeFile(file, manifest(desc));
  return file;
}

beforeEach(async () => {
  root = await mkdtemp(path.join(os.tmpdir(), "lucy-desc-cache-"));
  layer = path.join(root, "semantic-layer");
  resetDescriptionIndexCacheForTests();
});

afterEach(async () => {
  await rm(root, { recursive: true, force: true });
});

const descOf = async (scope = [CONN]) => (await loadDescriptionIndexes(layer, scope)).manifestIndex.get("conn-a.dataforai.orders")?.descriptionDb;

describe("描述索引缓存", () => {
  it("第二次调用命中缓存；结果与未缓存读取逐项等价", async () => {
    await writeManifest("订单");
    await writeFile(path.join(layer, CONN, "orders.yaml"), overlay("order_id"));
    const first = await loadDescriptionIndexes(layer, [CONN]);
    const second = await loadDescriptionIndexes(layer, [CONN]);
    expect(descriptionIndexCacheStats()).toMatchObject({ hits: 1, misses: 1 });
    const fresh = await loadDescriptionIndexesUncached(layer, [CONN]);
    for (const got of [first, second]) {
      expect([...got.manifestIndex]).toEqual([...fresh.manifestIndex]);
      expect([...got.overlayIndex]).toEqual([...fresh.overlayIndex]);
      expect([...got.failedConnections]).toEqual([...fresh.failedConnections]);
    }
  });

  it("文件内容变化（大小不同）下一次调用即读到新内容", async () => {
    await writeManifest("订单");
    expect(await descOf()).toBe("订单");
    await writeManifest("订单明细（新口径）");
    expect(await descOf()).toBe("订单明细（新口径）");
    expect(descriptionIndexCacheStats().misses).toBe(2);
  });

  it("同样大小的原地改写（只有 mtime 变）也会失效", async () => {
    const file = await writeManifest("AAAA");
    expect(await descOf()).toBe("AAAA");
    await writeFile(file, manifest("BBBB"));
    const future = new Date(Date.now() + 5000);
    await utimes(file, future, future);
    expect(await descOf()).toBe("BBBB");
  });

  it("新增、删除 overlay 立即反映", async () => {
    await writeManifest("订单");
    const before = await loadDescriptionIndexes(layer, [CONN]);
    expect(before.overlayIndex.size).toBe(0);
    const overlayFile = path.join(layer, CONN, "orders.yaml");
    await writeFile(overlayFile, overlay("order_id"));
    expect((await loadDescriptionIndexes(layer, [CONN])).overlayIndex.size).toBe(1);
    await unlink(overlayFile);
    expect((await loadDescriptionIndexes(layer, [CONN])).overlayIndex.size).toBe(0);
  });

  it("删除 manifest 后不会回放旧缓存", async () => {
    const file = await writeManifest("订单");
    expect(await descOf()).toBe("订单");
    await unlink(file);
    expect(await descOf()).toBeUndefined();
  });

  it("不同连接范围各自缓存，互不串用", async () => {
    await writeManifest("订单");
    await loadDescriptionIndexes(layer, [CONN]);
    await loadDescriptionIndexes(layer, ["conn-b"]);
    expect(descriptionIndexCacheStats().entries).toBe(2);
    expect(await descOf(["conn-b"])).toBeUndefined();
  });

  it("调用方改动返回的索引不会污染缓存", async () => {
    await writeManifest("订单");
    const first = await loadDescriptionIndexes(layer, [CONN]);
    first.manifestIndex.clear();
    first.failedConnections.add("x");
    const second = await loadDescriptionIndexes(layer, [CONN]);
    expect(second.manifestIndex.size).toBe(1);
    expect(second.failedConnections.size).toBe(0);
  });
});

describe("描述反向索引（REQ-0173 T03／SC-03）", () => {
  const CONN_A = "conn-a";
  const CONN_B = "conn-b";
  const CONN_C = "conn-c";
  const CONN_D = "conn-d";
  const pad = (value: number): string => String(value).padStart(4, "0");
  const generatedNames = Array.from({ length: 200 }, (_, index) => `src-${pad(index + 1)}`);
  const physicalOf = (name: string): string => `f_phys_${name.slice("src-".length)}`;

  const manifestYaml = (entries: { name: string; table: string; desc?: string }[]): string =>
    [
      "tables:",
      ...entries.flatMap((entry) => [
        `  ${entry.name}:`,
        `    table: ${entry.table}`,
        ...(entry.desc === undefined ? [] : ["    descriptions:", `      db: ${entry.desc}`])
      ])
    ].join("\n") + "\n";

  const bareOverlay = (name: string, table: string): string =>
    `name: ${name}\ntable: ${table}\ngrain:\n  - id\n`;

  const writeSchema = async (
    conn: string,
    schemaFile: string,
    entries: { name: string; table: string; desc?: string }[]
  ): Promise<void> => {
    const file = path.join(layer, conn, "_schema", `${schemaFile}.yaml`);
    await mkdir(path.dirname(file), { recursive: true });
    await writeFile(file, manifestYaml(entries));
  };

  const writeOverlay = async (conn: string, fileName: string, contents: string): Promise<void> => {
    const dir = path.join(layer, conn);
    await mkdir(dir, { recursive: true });
    await writeFile(path.join(dir, `${fileName}.yaml`), contents);
  };

  /**
   * 精确 spy：只归因「receiver 是本用例连接描述索引键空间」的 `.keys()` 调用。
   * 反向索引构建不得对 Manifest 索引做任何逐项全扫（SC-03）；一旦回退为逐 Overlay 扫描，
   * 本计数随 Overlay 数量增长而非恒为零，测试即失败。
   *
   * 取证时序（T03 review 修正）：@vitest/spy 的 mockRestore() 会清空 mock.instances，
   * 必须在 spy 激活期内浅拷贝 receivers，restore 后再对保存的 receivers 计数。
   */
  const manifestKeyScansDuring = async <T>(
    prefixes: string[],
    action: () => Promise<T>
  ): Promise<{ result: T; scans: number }> => {
    const spy = vi.spyOn(Map.prototype, "keys");
    let result: T;
    let receivers: unknown[];
    try {
      result = await action();
      receivers = spy.mock.instances.slice();
    } finally {
      spy.mockRestore();
    }
    const scans = receivers.filter(
      (receiver) =>
        receiver instanceof Map &&
        [...receiver.keys()].some(
          (key) => typeof key === "string" && prefixes.some((prefix) => key.startsWith(prefix))
        )
    ).length;
    return { result, scans };
  };

  it("200 个无显式 Schema 的健康 Overlay：零 Manifest 索引全扫，同名跨 Schema／跨连接与显式 Schema 语义等价", async () => {
    await writeSchema(CONN_A, "dataforai", [
      ...generatedNames.map((name, index) => ({
        name,
        table: physicalOf(name),
        desc: `来源 ${index + 1}`
      })),
      { name: "shared", table: "f_shared_a", desc: "共享来源" }
    ]);
    await writeSchema(CONN_A, "billing", [{ name: "shared", table: "f_shared_b" }]);
    await writeSchema(CONN_B, "dataforai", [
      ...generatedNames.map((name) => ({ name, table: physicalOf(name) })),
      { name: "shared", table: "f_shared_b" }
    ]);
    await writeSchema(CONN_B, "billing", [{ name: "billing_only", table: "f_billing_only" }]);
    for (const conn of [CONN_A, CONN_B]) {
      for (const name of generatedNames) {
        await writeOverlay(conn, name, bareOverlay(name, physicalOf(name)));
      }
      await writeOverlay(conn, "shared", bareOverlay("shared", "f_shared"));
    }
    await writeOverlay(
      CONN_A,
      "src-explicit",
      "name: src-explicit\ntable: analytics.f_explicit\ngrain:\n  - explicit_marker\n"
    );

    const { result: built, scans } = await manifestKeyScansDuring(["conn-a.", "conn-b."], () =>
      loadDescriptionIndexesUncached(layer, [CONN_A, CONN_B])
    );
    expect(scans).toBe(0);
    expect(built.failedConnections.size).toBe(0);
    expect(built.failedSourceKeys.size).toBe(0);

    const expectedManifestKeys = [
      ...generatedNames.map((name) => descriptionIndexKey(CONN_A, "dataforai", name)),
      descriptionIndexKey(CONN_A, "dataforai", "shared"),
      descriptionIndexKey(CONN_A, "billing", "shared"),
      ...generatedNames.map((name) => descriptionIndexKey(CONN_B, "dataforai", name)),
      descriptionIndexKey(CONN_B, "dataforai", "shared"),
      descriptionIndexKey(CONN_B, "billing", "billing_only")
    ];
    expect([...built.manifestIndex.keys()].sort()).toEqual([...expectedManifestKeys].sort());

    const expectedOverlayKeys = [
      ...generatedNames.map((name) => descriptionIndexKey(CONN_A, "dataforai", name)),
      descriptionIndexKey(CONN_A, "dataforai", "shared"),
      descriptionIndexKey(CONN_A, "billing", "shared"),
      descriptionIndexKey(CONN_A, "analytics", "src-explicit"),
      ...generatedNames.map((name) => descriptionIndexKey(CONN_B, "dataforai", name)),
      descriptionIndexKey(CONN_B, "dataforai", "shared")
    ];
    expect([...built.overlayIndex.keys()].sort()).toEqual([...expectedOverlayKeys].sort());

    // 跨连接不串：conn-b 的 billing 无 shared，不得挂同名键。
    expect(built.overlayIndex.has(descriptionIndexKey(CONN_B, "billing", "shared"))).toBe(false);
    // 显式 Schema 原样优先：manifest 未登记也按声明落位，且不追加反向索引候选。
    const explicit = built.overlayIndex.get(descriptionIndexKey(CONN_A, "analytics", "src-explicit"));
    expect(explicit?.boundPhysicalTable).toBe("analytics.f_explicit");
    expect(explicit?.grain).toEqual(["explicit_marker"]);

    const firstName = generatedNames[0]!;
    expect(built.manifestIndex.get(descriptionIndexKey(CONN_A, "dataforai", firstName))?.descriptionDb).toBe("来源 1");
    expect(built.overlayIndex.get(descriptionIndexKey(CONN_A, "dataforai", firstName))?.boundPhysicalTable).toBe(physicalOf(firstName));

    // 输出顺序语义：同名跨 Schema 的 overlay 键序保持 manifest 遍历顺序。
    const inManifestOrder = [...built.manifestIndex.keys()].filter(
      (key) => key.startsWith(`${CONN_A}.`) && key.endsWith(".shared")
    );
    const inOverlayOrder = [...built.overlayIndex.keys()].filter(
      (key) => key.startsWith(`${CONN_A}.`) && key.endsWith(".shared")
    );
    expect(inManifestOrder.length).toBeGreaterThan(1);
    expect(inOverlayOrder).toEqual(inManifestOrder);
  });

  it("损坏 Overlay：已知来源按连接＋来源落 failedSourceKeys，未知来源整连接 fail-closed，且无全扫", async () => {
    await writeSchema(CONN_C, "dataforai", [
      { name: "orders", table: "f_orders", desc: "订单" },
      { name: "refunds", table: "f_refunds" }
    ]);
    await writeSchema(CONN_C, "billing", [{ name: "orders", table: "b_orders" }]);
    await writeSchema(CONN_D, "dataforai", [{ name: "orders", table: "f_orders" }]);
    const corrupt = (name: string) => `name: ${name}\ntable: [unclosed\n`;
    await writeOverlay(CONN_C, "orders", corrupt("orders"));
    await writeOverlay(CONN_D, "ghost", corrupt("ghost"));

    const { result: built, scans } = await manifestKeyScansDuring(["conn-c.", "conn-d."], () =>
      loadDescriptionIndexesUncached(layer, [CONN_C, CONN_D])
    );
    expect(scans).toBe(0);

    // 损坏且来源已知：按 manifest 已登记的同名键逐 schema 精确落位（含同名跨 Schema）。
    const expectedFailedKeys = [...built.manifestIndex.keys()].filter(
      (key) => key.startsWith(`${CONN_C}.`) && key.endsWith(".orders")
    );
    expect(expectedFailedKeys.length).toBeGreaterThan(1);
    expect([...built.failedSourceKeys].sort()).toEqual([...expectedFailedKeys].sort());
    expect(built.failedConnections.has(CONN_C)).toBe(false);
    // 损坏且来源未知：连接级 fail-closed，不产生来源级键。
    expect(built.failedConnections.has(CONN_D)).toBe(true);
    expect([...built.failedSourceKeys].some((key) => key.startsWith(`${CONN_D}.`))).toBe(false);
    // 健康分支不受影响。
    expect(built.manifestIndex.has(descriptionIndexKey(CONN_C, "dataforai", "refunds"))).toBe(true);
  });

  it("spy 自校准：匹配键空间的 .keys() 记为一次扫描，无关 Map 不计入", async () => {
    const { scans } = await manifestKeyScansDuring(["conn-a.", "conn-b."], async () => {
      new Map<string, number>([["conn-a.dataforai.orders", 1]]).keys();
      new Map<string, number>([["unrelated.key-space", 1]]).keys();
    });
    expect(scans).toBe(1);
  });
});
