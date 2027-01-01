/**
 * REQ-0228 A1.5／A1.7（SC-14／SC-10 路由组件／SC-12）：
 * - 默认用量谓词不回归：探针调用与既有控制面调用同口径计入默认榜；
 * - 「不含控制面调用榜」的排除集＝`CONTROL_PLANE_TOOLS` 登记名的**显式集合**（Skill／Wiki 文本与登记表零漂移）；
 * - Skill／Wiki 混合问题路由文案存在，且各份拷贝字节一致。
 */
import Database from "better-sqlite3";
import { readFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";
import { CONTROL_PLANE_TOOL_NAMES } from "../ops/control-plane";
import { hasEffectiveControlPlaneWriteGrant } from "../ops/ops-grants";
import {
  accessGrade,
  defaultUsageConditionSql,
  defaultUsageExcluded
} from "../proxy/usage-classification";
import { isEvalProbeCall } from "../proxy/usage-classification";

const repoRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../../..");
const read = (rel: string) => readFileSync(path.join(repoRoot, rel), "utf8");

const SKILL_COPIES = [
  "skills/lucy-ops/ops-questioning.md",
  "config/skills/lucy-ops/ops-questioning.md",
  "webui/config/ops-evidence/skills/lucy-ops/ops-questioning.md"
];
const SKILL_REF_COPIES = [
  "skills/lucy-ops/ops-questioning-diagnostics.md",
  "config/skills/lucy-ops/ops-questioning-diagnostics.md",
  "webui/config/ops-evidence/skills/lucy-ops/ops-questioning-diagnostics.md"
];
const SKILL_AUTHORING_COPIES = [
  "skills/lucy-ops/asset-authoring.md",
  "config/skills/lucy-ops/asset-authoring.md",
  "webui/config/ops-evidence/skills/lucy-ops/asset-authoring.md"
];
const WIKI_COPIES = [
  "wiki/lucy-ops/ops-questioning.md",
  "config/wiki/lucy-ops/ops-questioning.md",
  "webui/config/ops-evidence/wiki/lucy-ops/ops-questioning.md"
];
const WIKI_REF_COPIES = [
  "wiki/lucy-ops/ops-questioning-diagnostics-and-boards.md",
  "config/wiki/lucy-ops/ops-questioning-diagnostics-and-boards.md",
  "webui/config/ops-evidence/wiki/lucy-ops/ops-questioning-diagnostics-and-boards.md"
];
const readBundle = (entry: string, ref: string) => `${read(entry)}\n${read(ref)}`;

const PROBES = ["lucy_ops_runtime_status", "lucy_ops_publish_status"];

describe("A1.5 默认用量不回归（谓词不改、探针沿同一口径）", () => {
  it("探针与既有控制面调用在默认用量里同等计入，分级同为 control", () => {
    for (const tool of [...PROBES, "lucy_ops_concept_list", "lucy_ops_connection_tables"]) {
      expect(accessGrade(tool)).toBe("control");
      expect(defaultUsageExcluded({ tool, args_summary: null, eval_mark: false } as never)).toBe(false);
      expect(isEvalProbeCall({ tool, args_summary: null, eval_mark: false } as never)).toBe(false);
    }
  });

  it("默认用量谓词本身不含任何按工具名的控制面排除（谓词未被改动）", () => {
    const sql = defaultUsageConditionSql().sql;
    expect(sql).not.toMatch(/lucy_ops/);
    for (const name of CONTROL_PLANE_TOOL_NAMES) expect(sql).not.toContain(name);
  });

  it("探针工具 ID 在 ops_calls 明细里可见、可过滤（登记名 ⊂ 控制面登记集合）", () => {
    for (const tool of PROBES) expect(CONTROL_PLANE_TOOL_NAMES).toContain(tool);
  });
});

function exclusionList(markdown: string): string[] {
  const start = markdown.indexOf("<!-- control-plane-tools:start -->");
  const end = markdown.indexOf("<!-- control-plane-tools:end -->");
  expect(start).toBeGreaterThan(-1);
  expect(end).toBeGreaterThan(start);
  // The delimited block is exclusively the explicit list. Compare every
  // entry, including neutral aliases and any unexpected new namespace.
  return [...markdown.slice(start, end).matchAll(/`([^`\n]+)`/g)].map((match) => match[1]!);
}

describe("A1.5／A1.7 Skill 与 Wiki 路由文案（含 REQ-0374 入口＋引用拆分）", () => {
  it("各份 Skill 拷贝字节一致、各份 Wiki 拷贝字节一致（含引用与作者指引）", () => {
    for (const copy of SKILL_COPIES) expect(read(copy)).toBe(read(SKILL_COPIES[0]!));
    for (const copy of SKILL_REF_COPIES) expect(read(copy)).toBe(read(SKILL_REF_COPIES[0]!));
    for (const copy of SKILL_AUTHORING_COPIES) expect(read(copy)).toBe(read(SKILL_AUTHORING_COPIES[0]!));
    for (const copy of WIKI_COPIES) expect(read(copy)).toBe(read(WIKI_COPIES[0]!));
    for (const copy of WIKI_REF_COPIES) expect(read(copy)).toBe(read(WIKI_REF_COPIES[0]!));
  });

  it("排除集＝CONTROL_PLANE_TOOLS 登记名的显式集合（入口＋引用合集零漂移，不用 LIKE）", () => {
    for (const text of [
      readBundle(SKILL_COPIES[0]!, SKILL_REF_COPIES[0]!),
      readBundle(WIKI_COPIES[0]!, WIKI_REF_COPIES[0]!)
    ]) {
      expect(exclusionList(text).sort()).toEqual([...CONTROL_PLANE_TOOL_NAMES].sort());
      expect(text).not.toMatch(/LIKE\s+'lucy_ops_/i);
    }
  });

  it("榜名分离：保留「业务用量」＝默认榜并披露含控制面调用；新增独立命名的「不含控制面调用榜」", () => {
    for (const text of [
      readBundle(SKILL_COPIES[0]!, SKILL_REF_COPIES[0]!),
      readBundle(WIKI_COPIES[0]!, WIKI_REF_COPIES[0]!)
    ]) {
      expect(text).toContain("含控制面调用");
      expect(text).toContain("不含控制面调用榜");
      expect(text).toContain("不可算");
      // W1 聚合已丢工具维度，不得用于该榜。
      expect(text).toMatch(/W1[^\n]*不得[^\n]*(该榜|不含控制面调用榜)/);
    }
  });

  it("混合问题路由：拆成统计子答案＋活态子答案，缺一半披露「另一半未取」，不合成单一数", () => {
    for (const text of [
      readBundle(SKILL_COPIES[0]!, SKILL_REF_COPIES[0]!),
      readBundle(WIKI_COPIES[0]!, WIKI_REF_COPIES[0]!)
    ]) {
      for (const probe of PROBES) expect(text).toContain(probe);
      expect(text).toContain("另一半未取");
      expect(text).toContain("as_of");
      expect(text).toMatch(/unready[^\n]*不是[^\n]*正常/);
      expect(text).toMatch(/pending_total[^\n]*null[^\n]*不是 ?0/);
    }
  });

  it("Skill 的 front matter 与既有触发／角色字段不被破坏，入口显式指向引用文件", () => {
    const text = read(SKILL_COPIES[0]!);
    expect(text.startsWith("---\n")).toBe(true);
    expect(text).toMatch(/^name: ops-questioning$/m);
    expect(text).toMatch(/^roles_allowed: \[lucy_ops_reader\]$/m);
    expect(text).toContain("ops-questioning-diagnostics");
    const refText = read(SKILL_REF_COPIES[0]!);
    expect(refText).toMatch(/^name: ops-questioning-diagnostics$/m);
    expect(refText).toMatch(/^status: published$/m);
    expect(refText).toMatch(/^roles_allowed: \[lucy_ops_reader\]$/m);
  });
});

describe("SC-14 ③ 「不含控制面调用榜」固定流水（排除集取自 Skill 入口＋引用文本）", () => {
  function board(extra: Array<[string, string]> = []): Array<{ agent_id: string; calls: number }> {
    const names = exclusionList(readBundle(SKILL_COPIES[0]!, SKILL_REF_COPIES[0]!));
    const db = new Database(":memory:");
    db.exec("CREATE TABLE ops_calls (agent_id TEXT, tool TEXT)");
    const insert = db.prepare("INSERT INTO ops_calls VALUES (?, ?)");
    const rows: Array<[string, string]> = [
      // 仅轮询探针的 Agent
      ...Array.from({ length: 5 }, (): [string, string] => ["poller", "lucy_ops_runtime_status"]),
      ...Array.from({ length: 3 }, (): [string, string] => ["poller", "lucy_ops_publish_status"]),
      // 业务与轮询混跑
      ...Array.from({ length: 4 }, (): [string, string] => ["mixed", "lucy_query"]),
      ...Array.from({ length: 2 }, (): [string, string] => ["mixed", "lucy_catalog"]),
      ...Array.from({ length: 6 }, (): [string, string] => ["mixed", "lucy_ops_runtime_status"]),
      // 既有控制面调用
      ...Array.from({ length: 2 }, (): [string, string] => ["config_agent", "lucy_ops_connection_tables"]),
      ...Array.from({ length: 1 }, (): [string, string] => ["config_agent", "lucy_ops_concept_list"]),
      ...extra
    ];
    for (const row of rows) insert.run(...row);
    const placeholders = names.map(() => "?").join(", ");
    return db
      .prepare(`SELECT agent_id, COUNT(*) AS calls FROM ops_calls WHERE tool NOT IN (${placeholders}) GROUP BY agent_id ORDER BY agent_id`)
      .all(...names) as Array<{ agent_id: string; calls: number }>;
  }

  it("仅轮询 Agent 不出榜；混跑 Agent 只算业务调用；既有控制面调用被排除", () => {
    expect(board()).toEqual([{ agent_id: "mixed", calls: 6 }]);
  });

  it("通配符负控：名称相近但非控制面的工具不被误排除（_ 不是通配）", () => {
    const rows = board([["near", "lucy_opsXruntime_status"], ["near", "lucy_ops"], ["near", "lucy_ops_other"]]);
    expect(rows).toContainEqual({ agent_id: "near", calls: 3 });
  });

  it("默认榜（谓词不改）仍把探针与控制面调用计入——与过滤榜的差值正好是控制面调用数", () => {
    const db = new Database(":memory:");
    db.exec("CREATE TABLE ops_calls (agent_id TEXT, tool TEXT, args_summary TEXT, eval_mark INTEGER, outcome TEXT, ingress_kind TEXT, error_detail TEXT)");
    const insert = db.prepare("INSERT INTO ops_calls (agent_id, tool, args_summary, eval_mark, outcome) VALUES (?, ?, NULL, 0, 'ok')");
    for (const tool of ["lucy_query", ...PROBES, "lucy_ops_connection_tables"]) insert.run("a", tool);
    const total = db
      .prepare(`SELECT COUNT(*) AS n FROM ops_calls WHERE ${defaultUsageConditionSql().sql}`)
      .get() as { n: number };
    expect(total.n).toBe(4);
  });
});

describe("A1.4 只读探针授予不触发首次写权转换（REQ-0161 谓词）", () => {
  it("仅含两个探针的授予不是有效写权；同角色再加写工具才是", () => {
    const probeOnly = {
      probe: {
        allow: {
          ops: [
            { tools: ["lucy_ops_runtime_status"], asset_kinds: ["governance"], instance_scope: "read_only" },
            { tools: ["lucy_ops_publish_status"], asset_kinds: ["publish"], instance_scope: "read_only" }
          ]
        }
      }
    };
    expect(hasEffectiveControlPlaneWriteGrant({ roles: probeOnly }, ["probe"], null)).toBe(false);
    expect(
      hasEffectiveControlPlaneWriteGrant(
        {
          roles: {
            ...probeOnly,
            writer: { allow: { ops: [{ tools: ["lucy_ops_concept_set_canonical"], asset_kinds: ["governance"] }] } }
          }
        },
        ["probe", "writer"],
        null
      )
    ).toBe(true);
  });
});
