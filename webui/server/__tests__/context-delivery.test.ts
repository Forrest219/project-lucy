/**
 * REQ-030-114 Lane B 地基单测 — 预算边界／目录形状／contextTask 解析／存储往返。
 * 对应 Spec「附带预算与测量边界」v1.0 定稿表与 QCD-05a／05b 的判定口径。
 */
import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { afterAll, describe, expect, it } from "vitest";
import {
  buildBusinessContextBlock,
  buildDirectoryBlock,
  CONTEXT_DELIVERY_BUDGETS,
  loadTasks,
  resolveContextTask,
  saveTasks,
  taskFilePath,
  upsertTask,
  validateTaskInput,
  withdrawTask
} from "../proxy/context-delivery.js";

const storeDir = mkdtempSync(path.join(tmpdir(), "qcd-store-"));
afterAll(() => {
  rmSync(storeDir, { recursive: true, force: true });
});

const item = (ref: string, body: string, version = "v1") => ({ ref, kind: "semantic" as const, version, body });

describe("REQ-030-114 context-delivery foundation", () => {
  it("budget table matches the frozen v1.0 spec values", () => {
    expect(CONTEXT_DELIVERY_BUDGETS).toEqual({ B_BYTES: 8192, N_ITEMS: 2, D_MS: 500 });
  });

  it("QCD-05a: whole-item omission at B-1/B/B+1, no truncation", () => {
    const base = 100;
    const budgetB = base + CONTEXT_DELIVERY_BUDGETS.B_BYTES;
    const probe = buildBusinessContextBlock([item("w", "")], { originalResponseBytes: base });
    const baseBytes = probe.bytes; // 空 body 的整块字节数（含 "body":"" 9 字节）
    const padLen = CONTEXT_DELIVERY_BUDGETS.B_BYTES - baseBytes; // 增量字节恰为 B（body L → 块 106−9+L）
    const mk = (delta: number) => item("w", "x".repeat(Math.max(0, padLen + delta)));
    const under = buildBusinessContextBlock([mk(-1)], { originalResponseBytes: base });
    expect(under.status).toBe("complete");
    expect(under.block).not.toBeNull();
    const exact = buildBusinessContextBlock([mk(0)], { originalResponseBytes: base });
    expect(exact.status).toBe("complete");
    const over = buildBusinessContextBlock([mk(1)], { originalResponseBytes: base });
    expect(over.status).toBe("partial");
    expect(over.block).not.toBeNull();
    expect(JSON.parse(over.block!)).toEqual({ businessContext: { items: [], status: "partial" } });
    expect(over.omittedRefs).toEqual(["w"]);
  });

  it("QCD-05b: N=2 with dedup; duplicates do not occupy extra slots", () => {
    const result = buildBusinessContextBlock([item("w", "W-body"), item("t", "T-body"), item("u", "U-body")]);
    expect(result.status).toBe("partial");
    expect(result.deliveredRefs).toEqual(["w", "t"]);
    expect(result.omittedRefs).toEqual(["u"]);
    const dup = buildBusinessContextBlock([item("w", "W-body", "v1"), item("w", "W-body", "v1"), item("t", "T-body")]);
    expect(dup.deliveredRefs).toEqual(["w", "t"]);
    expect(dup.status).toBe("complete");
  });

  it("directory block carries only id/label/scope/purpose/version and omits wholly", () => {
    const tasks = [
      { id: "backlog", label: "积压晨检", scope: "北辰区", purpose: "判断积压是否需要转交复核", version: 3, objects: [{ kind: "skill" as const, ref: "s1" }], createdAt: "", updatedAt: "" }
    ];
    const dir = buildDirectoryBlock(tasks);
    expect(dir.block).toContain("\"id\":\"backlog\"");
    expect(dir.block).not.toContain("objects");
    expect(dir.block).not.toContain("threshold");
    const empty = buildDirectoryBlock([]);
    expect(empty.block).toBeNull();
  });

  it("contextTask resolution: absent / unknown / ok", () => {
    const input = validateTaskInput({ id: "backlog", label: "L", scope: "S", purpose: "P", objects: [{ kind: "skill", ref: "s1" }] });
    expect(input.ok).toBe(true);
    const tasks = upsertTask([], input.task);
    expect(resolveContextTask(tasks, undefined, "a")).toEqual({ kind: "absent" });
    expect(resolveContextTask(tasks, "", "a")).toEqual({ kind: "absent" });
    expect(resolveContextTask(tasks, "nope", "a")).toEqual({ kind: "unknown" });
    const ok = resolveContextTask(tasks, "backlog", "a");
    expect(ok.kind).toBe("ok");
  });

  it("task store round-trip and version bump on re-publish", async () => {
    await saveTasks(storeDir, "demo-mysql", "src_a", []);
    const file = taskFilePath(storeDir, "demo-mysql", "src_a");
    expect(readFileSync(file, "utf8")).toContain("\"version\": 1");
    const input = validateTaskInput({ id: "backlog", label: "L", scope: "S", purpose: "P", objects: [{ kind: "wiki", ref: "w1" }] });
    expect(input.ok).toBe(true);
    let tasks = await loadTasks(storeDir, "demo-mysql", "src_a");
    tasks = upsertTask(await tasks, input.task);
    tasks = upsertTask(await tasks, input.task);
    const stored = await tasks;
    expect(stored[0].version).toBe(2);
    await saveTasks(storeDir, "demo-mysql", "src_a", stored);
    const reloaded = await loadTasks(storeDir, "demo-mysql", "src_a");
    expect(reloaded[0].version).toBe(2);
    const withdrawn = withdrawTask(tasks, "backlog");
    expect(withdrawn.removed?.id).toBe("backlog");
    expect(withdrawn.tasks).toHaveLength(0);
  });

  it("publish validation rejects empty objects and malformed ids", () => {
    const bad = validateTaskInput({ id: "", label: "", scope: "", purpose: "", objects: [] });
    expect(bad.ok).toBe(false);
    expect(bad.errors.length).toBeGreaterThanOrEqual(4);
    const badKind = validateTaskInput({ id: "ok", label: "L", scope: "S", purpose: "P", objects: [{ kind: "secret", ref: "x" }] });
    expect(badKind.ok).toBe(false);
  });
});
