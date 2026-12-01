// REQ-0151 SC-04 结构性证明（代码路径断言形态）：
// GET /api/admin/roles/:roleId 关键 handler 不得同步执行全量 Skill／Wiki／上下文清单扫描；
// 全量扫描只允许出现在第二路径（context-access）handler 内。
import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";

const source = readFileSync(new URL("../../server/admin/roles.ts", import.meta.url), "utf8");

/** 提取某个路由注册点到下一个 `app.` 注册点之间的 handler 源码切片。 */
function handlerSlice(routeMarker: string): string {
  const start = source.indexOf(routeMarker);
  if (start < 0) throw new Error(`route marker not found: ${routeMarker}`);
  const next = source.indexOf("\n  // ", start + routeMarker.length);
  return source.slice(start, next < 0 ? source.length : next);
}

const FORBIDDEN = ["loadAllSkills(", "loadAllSkillsFresh(", "listContextInventory("];

describe("REQ-0151 SC-04 key role read path", () => {
  it("关键 GET handler 不调用全量 Skill／Wiki／上下文清单扫描", () => {
    const slice = handlerSlice('app.get<{ Params: { roleId: string } }>("/api/admin/roles/:roleId"');
    for (const call of FORBIDDEN) {
      expect(slice).not.toContain(call);
    }
    expect(slice).not.toContain("skillAccess");
    expect(slice).not.toContain("wikiAccess");
    expect(slice).not.toContain("contextPolicyVersion");
  });

  it("第二路径 context-access 走 enrichment 快照缓存（REQ-0151 v1.5）", () => {
    const slice = handlerSlice('"/api/admin/roles/:roleId/context-access"');
    // v1.5 方案 a — handler 常态只读 mtime 检活快照；全量扫描收敛到快照重建（context-inventory.ts）。
    expect(slice).toContain("loadEnrichmentSnapshot(");
    expect(slice).not.toContain("loadAllSkillsFresh(");
    expect(slice).not.toContain("listContextInventory(");
    expect(slice).toContain("skillAccess");
    expect(slice).toContain("wikiAccess");
  });
});
