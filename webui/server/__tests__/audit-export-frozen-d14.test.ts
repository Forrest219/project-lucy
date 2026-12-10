import { mkdir, mkdtemp, rm, writeFile } from "node:fs/promises";
import { createHash } from "node:crypto";
import os from "node:os";
import path from "node:path";
import request from "supertest";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

/**
 * REQ-0219 D14 / SC-11 — 导出不变。
 *
 * 冻结行只使用本需求之前就存在的写入字段；`GOLDEN` 哈希在改前基线
 * `434b0caa`（REQ-0218/0219 之前）上用同一份夹具生成。改后同一夹具导出的
 * 调用 CSV（含续页）与问询 CSV 文件体哈希必须相同。
 * 夹具变更时必须在基线提交上重新生成，不得在改后代码上重算。
 */
const GOLDEN = {
  callsPage1: "c450b465f66cf361d17943b7cdcacc0b29316cb3346c9cffb1390c15646e6872",
  callsPage2: "569db6ae2a629d0ab60e1e69d71ebb02b68e3432228e42b4bf69fee605391b83",
  callsPage3: "766d56a2cb78fb7b3d0eb40be3ca85159faca8ab4a692a0d8c5c5d429ce0ae18",
  turns: "12ccf7c9a57c039b5056d92822401e7efa887eea8e07e543ef43c24c583cc361"
} as const;
const CALLS_HEADER_SHA = "133b19a2989f2ed5a25d3c1c6ce26b2f44324cbc23f6e99015ef9ed876a36df8";

let projectRoot: string;
const saved: Record<string, string | undefined> = {};

function sha(text: string): string {
  return createHash("sha256").update(text, "utf8").digest("hex");
}

beforeEach(async () => {
  vi.resetModules();
  // 固定导出时间：问询行的创建／更新时间来自写入时刻。
  vi.useFakeTimers({ toFake: ["Date"] });
  vi.setSystemTime(new Date(Date.UTC(2026, 5, 22, 0, 0, 0)));
  projectRoot = await mkdtemp(path.join(os.tmpdir(), "lucy-export-frozen-"));
  await mkdir(projectRoot, { recursive: true });
  await writeFile(path.join(projectRoot, "ktx.yaml"), "connections: {}\n", "utf8");
  for (const key of ["KTX_PROJECT_ROOT", "LUCY_CONTENT_ROOT", "LUCY_AUDIT_DB"]) saved[key] = process.env[key];
  process.env.KTX_PROJECT_ROOT = projectRoot;
  process.env.LUCY_CONTENT_ROOT = ".";
  process.env.LUCY_AUDIT_DB = path.join(projectRoot, "audit.sqlite");
});

afterEach(async () => {
  vi.useRealTimers();
  for (const [key, value] of Object.entries(saved)) {
    if (value === undefined) delete process.env[key];
    else process.env[key] = value;
  }
  await rm(projectRoot, { recursive: true, force: true });
});

async function writeFrozenRows(): Promise<void> {
  const { writeLog, writeConversationTurn } = await import("../proxy/audit");
  const base = Date.UTC(2026, 5, 21, 9, 0, 0);
  const at = (seconds: number) => new Date(base + seconds * 1000).toISOString();
  for (let index = 1; index <= 5; index += 1) {
    await writeLog({
      ts: at(index * 60),
      userId: "frozen-user",
      tokenLabel: "frozen-token",
      tokenHashPrefix: "sha256:aaaabbbbcccc",
      client: "frozen-client",
      tool: index % 2 === 0 ? "lucy_query" : "lucy_read_source",
      tables: ["dataforai.superstore_orders"],
      argsSummary: { measures: ["superstore_orders.count"], note: `row ${index}` },
      outcome: index === 5 ? "error" : "ok",
      errorDetail: index === 5 ? "frozen error" : undefined,
      durationMs: 10 * index,
      requestId: `frozen-call-${index}`,
      lucyTurnId: "frozen-turn-1"
    });
  }
  // 改动前的旧行里 error_detail 可以是自由文本；现在 writeLog 会把它替换成占位（REQ-0219 D8），
  // 所以直接把基线值写回，让冻结夹具继续代表「改动前已存在的行」。
  const { getAuditDb } = await import("../admin/audit");
  (await getAuditDb()).prepare("UPDATE access_log SET error_detail = ?, error_detail_replaced = NULL WHERE request_id = ?")
    .run("frozen error", "frozen-call-5");
  await writeConversationTurn({
    turnId: "frozen-turn-1",
    userId: "frozen-user",
    questionSummary: "frozen question",
    questionSource: "reported_tool"
  });
}

async function exportPages(app: { server: import("node:http").Server }): Promise<{ bodies: string[]; cursors: number }> {
  const bodies: string[] = [];
  let cursor: string | undefined;
  let cursors = 0;
  for (let page = 0; page < 5; page += 1) {
    const response = await request(app.server)
      .get(`/api/admin/audit/export?user=frozen-user&limit=2&includeProtocol=true&accessGrade=all${cursor ? `&cursor=${cursor}` : ""}`)
      .expect(200);
    bodies.push(response.text);
    cursor = response.headers["x-lucy-export-next-cursor"];
    if (!cursor) break;
    cursors += 1;
  }
  return { bodies, cursors };
}

describe("REQ-0219 D14 — export unchanged (SC-11)", () => {
  it("frozen pre-change rows export byte-identical calls CSV (with cursor pages) and turns CSV", async () => {
    await writeFrozenRows();
    const { buildServer } = await import("../index");
    const app = buildServer();
    await app.ready();
    try {
      const { bodies, cursors } = await exportPages(app);
      expect(cursors).toBe(2);
      expect(bodies).toHaveLength(3);
      const turns = await request(app.server)
        .get("/api/admin/audit/turns/export?user=frozen-user&source=reported")
        .expect(200);
      const actual = {
        callsPage1: sha(bodies[0] ?? ""),
        callsPage2: sha(bodies[1] ?? ""),
        callsPage3: sha(bodies[2] ?? ""),
        turns: sha(turns.text)
      };
      if (process.env.CAPTURE_EXPORT_GOLDEN === "1") {
        // 在基线提交上采集时由调用方记录；此处只输出以便人工抄录。
        process.stdout.write(`GOLDEN ${JSON.stringify(actual)} HEADER ${sha((bodies[0] ?? "").split("\n")[0] ?? "")}\n`);
        return;
      }
      expect(actual).toEqual(GOLDEN);
      expect(sha((bodies[0] ?? "").split("\n")[0] ?? "")).toBe(CALLS_HEADER_SHA);
    } finally {
      await app.close();
    }
  });

  it("rows written with REQ-0219 fields keep the same calls CSV column set", async () => {
    await writeFrozenRows();
    const { writeLog } = await import("../proxy/audit");
    await writeLog({
      ts: new Date(Date.UTC(2026, 5, 21, 10, 0, 0)).toISOString(),
      userId: "frozen-user",
      tool: "lucy_query",
      outcome: "ok",
      durationMs: 5,
      requestId: "new-field-call",
      operationId: "mcp_new_field_op",
      ingressKind: "tools_call",
      attempts: [{ target: "KTX", via: "direct", result: "sent" }],
      sqlText: "SELECT leak_probe_sql",
      sqlOriginalBytes: 20,
      sqlSha256: "a".repeat(64),
      responseColumnsJson: JSON.stringify([{ name: "leak_probe_col", type: "INT" }]),
      nextStepKind: "empty_result"
    } as Parameters<typeof writeLog>[0]);
    const { buildServer } = await import("../index");
    const app = buildServer();
    await app.ready();
    try {
      const response = await request(app.server)
        .get("/api/admin/audit/export?user=frozen-user&includeProtocol=true&accessGrade=all")
        .expect(200);
      const header = response.text.split("\n")[0] ?? "";
      expect(sha(header)).toBe(CALLS_HEADER_SHA);
      for (const forbidden of ["operation_id", "ingress_kind", "attempts", "args_exec", "sql_text", "sql_sent", "sql_original_bytes", "sql_sha256", "response_columns_json", "next_step_kind"]) {
        expect(header.split(",")).not.toContain(forbidden);
      }
      for (const probe of ["leak_probe_sql", "leak_probe_col"]) {
        expect(response.text).not.toContain(probe);
      }
    } finally {
      await app.close();
    }
  });
});
