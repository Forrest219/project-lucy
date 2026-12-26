import { mkdir, mkdtemp, rm, writeFile } from "node:fs/promises";
import { createHash } from "node:crypto";
import os from "node:os";
import path from "node:path";
import request from "supertest";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

let projectRoot: string;
let auditDbPath: string;
let previousRoot: string | undefined;
  let previousContentRoot: string | undefined;
let previousAuditDb: string | undefined;

function parseStoredZipEntries(zip: Buffer): Map<string, Buffer> {
  const entries = new Map<string, Buffer>();
  let offset = 0;
  while (offset + 30 <= zip.length && zip.readUInt32LE(offset) === 0x04034b50) {
    const size = zip.readUInt32LE(offset + 18);
    const nameLength = zip.readUInt16LE(offset + 26);
    const extraLength = zip.readUInt16LE(offset + 28);
    const nameStart = offset + 30;
    const dataStart = nameStart + nameLength + extraLength;
    const name = zip.subarray(nameStart, nameStart + nameLength).toString("utf8");
    entries.set(name, zip.subarray(dataStart, dataStart + size));
    offset = dataStart + size;
  }
  return entries;
}

function parseCsvLine(line: string): string[] {
  const cells: string[] = [];
  let current = "";
  let quoted = false;
  for (let index = 0; index < line.length; index += 1) {
    const char = line[index];
    if (char === '"') {
      if (quoted && line[index + 1] === '"') {
        current += '"';
        index += 1;
      } else {
        quoted = !quoted;
      }
    } else if (char === "," && !quoted) {
      cells.push(current);
      current = "";
    } else {
      current += char;
    }
  }
  cells.push(current);
  return cells;
}

beforeEach(async () => {
  vi.resetModules();
  projectRoot = await mkdtemp(path.join(os.tmpdir(), "ktx-admin-audit-"));
  await mkdir(projectRoot, { recursive: true });
  await writeFile(path.join(projectRoot, "ktx.yaml"), "connections: {}\n", "utf8");
  auditDbPath = path.join(projectRoot, "audit.sqlite");
  previousRoot = process.env.KTX_PROJECT_ROOT;
  previousContentRoot = process.env.LUCY_CONTENT_ROOT;
  previousAuditDb = process.env.LUCY_AUDIT_DB;
  process.env.KTX_PROJECT_ROOT = projectRoot;
  process.env.LUCY_CONTENT_ROOT = ".";
  process.env.LUCY_AUDIT_DB = auditDbPath;
});

afterEach(async () => {
  if (previousRoot === undefined) delete process.env.KTX_PROJECT_ROOT;
  else process.env.KTX_PROJECT_ROOT = previousRoot;
    if (previousContentRoot === undefined) delete process.env.LUCY_CONTENT_ROOT;
    else process.env.LUCY_CONTENT_ROOT = previousContentRoot;
  if (previousAuditDb === undefined) delete process.env.LUCY_AUDIT_DB;
  else process.env.LUCY_AUDIT_DB = previousAuditDb;
  delete process.env.LUCY_AUDIT_EXPORT_MAX_ROWS;
  delete process.env.LUCY_AUDIT_EXPORT_MAX_BYTES;
  await rm(projectRoot, { recursive: true, force: true });
});

describe("GET /api/admin/audit with mixed calls", () => {
  let buildServer: typeof import("../index").buildServer;

  // Seed this scenario and load the server after the isolated environment is
  // ready. Keep all HTTP requests and CSV assertions on the default test timer.
  beforeEach(async () => {
    const { writeLog } = await import("../proxy/audit");
    await writeLog({
      ts: "2026-06-21T09:00:00.000Z",
      userId: "workhorse",
      tokenLabel: "kx-readonly",
      tokenHashPrefix: "sha256:111122223333",
      client: "hermes",
      tool: "tools/list",
      outcome: "ok",
      durationMs: 3,
      requestId: "protocol-1",
      roleIds: ["kx_readonly"],
      permissionSnapshotHash: "0".repeat(64),
      effectiveTablesCount: 7,
      decisionReason: "tools_list_filtered"
    });
    await writeLog({
      ts: "2026-06-21T09:01:00.000Z",
      userId: "workhorse",
      tokenLabel: "kx-readonly",
      tokenHashPrefix: "sha256:111122223333",
      lucySessionId: "session-1",
      lucyTurnId: "turn-1",
      turnAttributionMode: "session_bound",
      turnAttributionConfidence: "high",
      lucyPlatform: "telegram",
      client: "=hermes",
      tool: "sl_query",
      tables: ["dataforai.kx_fact_financial_amount"],
      argsSummary: {
        question: "=1+1",
        note: "password=hunter2",
        token: "super-secret",
        nested: { private_key: "private123" }
      },
      outcome: "ok",
      durationMs: 42,
      queryHash: "a".repeat(64),
      queryLength: 76,
      queryOperation: "select",
      queryPreview: "select * from dataforai.kx_fact_financial_amount where id = ?",
      responseBytes: 512,
      responseRowCount: 0,
      responseColumnCount: 2,
      responseTruncated: false,
      requestId: "business-1",
      roleIds: ["kx_readonly"],
      permissionSnapshotHash: "1".repeat(64),
      effectiveTablesCount: 7,
      decisionReason: "allowed"
    });
    await writeLog({
      ts: "2026-06-21T09:02:00.000Z",
      userId: "workhorse",
      tokenLabel: "kx-readonly",
      tokenHashPrefix: "sha256:111122223333",
      client: "hermes",
      tool: "sql_execution",
      argsSummary: { sql: "select 1" },
      outcome: "denied",
      errorDetail: "password=leaked",
      durationMs: 2,
      requestId: "denied-1",
      roleIds: ["kx_readonly"],
      permissionSnapshotHash: "1".repeat(64),
      effectiveTablesCount: 7,
      decisionReason: "tool_denied"
    });

    ({ buildServer } = await import("../index"));
  });

  it("hides protocol calls by default, keeps CIO summary counts, and exports redacted rich CSV", async () => {
    const app = buildServer();
    await app.ready();
    try {
      const res = await request(app.server).get("/api/admin/audit?limit=10&since=2026-06-21T00%3A00%3A00.000Z&until=2026-07-22T00%3A00%3A00.000Z").expect(200);
      expect(res.body.ok).toBe(true);
      expect(res.body.data.total).toBe(2);
      expect(res.body.data.entries.map((entry: { tool: string }) => entry.tool)).not.toContain("tools/list");
      // summary is null by default; pass includeSummary=1 to get it (tested in admin-audit-worker-permit.test.ts)
      expect(res.body.data.summary).toBeNull();
      const business = res.body.data.entries.find((entry: { requestId: string }) => entry.requestId === "business-1");
      expect(business).toMatchObject({
        tokenLabel: "kx-readonly",
        tokenHashPrefix: "sha256:111122223333",
        lucySessionId: "session-1",
        lucyTurnId: "turn-1",
        turnAttributionMode: "session_bound",
        turnAttributionConfidence: "high",
        lucyPlatform: "telegram",
        roleIds: ["kx_readonly"],
        effectiveTablesCount: 7,
        decisionReason: "allowed",
        queryHash: "a".repeat(64),
        queryLength: 76,
        queryOperation: "select",
        responseBytes: 512,
        responseRowCount: 0,
        responseColumnCount: 2,
        responseTruncated: false,
        argsSummary: {
          question: "=1+1",
          note: "password=[REDACTED]",
          token: "[REDACTED]",
          nested: { private_key: "[REDACTED]" }
        }
      });

      const withProtocol = await request(app.server).get("/api/admin/audit?includeProtocol=true&accessGrade=all&limit=10&since=2026-06-21T00%3A00%3A00.000Z&until=2026-07-22T00%3A00%3A00.000Z").expect(200);
      expect(withProtocol.body.data.total).toBe(3);
      expect(withProtocol.body.data.entries.map((entry: { tool: string }) => entry.tool)).toContain("tools/list");
      const protocol = withProtocol.body.data.entries.find((entry: { requestId: string }) => entry.requestId === "protocol-1");
      expect(protocol.responseRowCount).toBeUndefined();
      expect(protocol.responseColumnCount).toBeUndefined();
      expect(protocol.responseTruncated).toBeUndefined();

      const csvRes = await request(app.server).get("/api/admin/audit/export?since=2026-06-21T00%3A00%3A00.000Z&until=2026-07-22T00%3A00%3A00.000Z").expect(200);
      const csv = csvRes.text;
      expect(csvRes.headers["content-disposition"]).toMatch(/audit-calls-\d{8}-\d{6}-\d{6}\.csv/);
      expect(csv).toContain("token_label");
      expect(csv).toContain("turn_attribution_mode");
      expect(csv).toContain("turn_attribution_confidence");
      expect(csv).toContain("turn_attribution_reason");
      expect(csv).toContain('"session_bound","high"');
      expect(csv).toContain("token_hash_prefix");
      expect(csv).toContain("lucy_session_id");
      expect(csv).toContain("query_hash");
      expect(csv).toContain("response_bytes");
      expect(csv).toContain("permission_snapshot_hash");
      expect(csv).toContain("decision_reason");
      expect(csv).toContain("[REDACTED]");
      expect(csv).toContain("'=hermes");
      const [csvHeaderLine, ...csvDataLines] = csv.trimEnd().split("\n");
      const csvHeaders = parseCsvLine(csvHeaderLine);
      const csvRows = csvDataLines.map(parseCsvLine);
      expect(csvHeaders.slice(0, 4)).toEqual(["id", "ts", "ts_local", "user_id"]);
      const tsIndex = csvHeaders.indexOf("ts");
      const tsLocalIndex = csvHeaders.indexOf("ts_local");
      const requestIdIndex = csvHeaders.indexOf("request_id");
      const rowCountIndex = csvHeaders.indexOf("response_row_count");
      const columnCountIndex = csvHeaders.indexOf("response_column_count");
      const truncatedIndex = csvHeaders.indexOf("response_truncated");
      const businessCsv = csvRows.find((row) => row[requestIdIndex] === "business-1");
      expect(businessCsv?.[tsIndex]).toBe("2026-06-21T09:01:00.000Z");
      expect(businessCsv?.[tsLocalIndex]).toMatch(/^\d{4}-\d{2}-\d{2} \d{2}:\d{2}:\d{2}$/);
      expect(businessCsv?.[rowCountIndex]).toBe("0");
      expect(businessCsv?.[columnCountIndex]).toBe("2");
      expect(businessCsv?.[truncatedIndex]).toBe("0");
      const csvWithProtocol = (await request(app.server)
        .get("/api/admin/audit/export?includeProtocol=true&accessGrade=all&since=2026-06-21T00%3A00%3A00.000Z&until=2026-07-22T00%3A00%3A00.000Z")
        .expect(200)).text;
      const [protocolHeaderLine, ...protocolDataLines] = csvWithProtocol.trimEnd().split("\n");
      const protocolHeaders = parseCsvLine(protocolHeaderLine);
      const protocolRows = protocolDataLines.map(parseCsvLine);
      const protocolRequestIdIndex = protocolHeaders.indexOf("request_id");
      const protocolRowCountIndex = protocolHeaders.indexOf("response_row_count");
      const protocolColumnCountIndex = protocolHeaders.indexOf("response_column_count");
      const protocolTruncatedIndex = protocolHeaders.indexOf("response_truncated");
      const protocolCsv = protocolRows.find((row) => row[protocolRequestIdIndex] === "protocol-1");
      expect(protocolCsv?.[protocolRowCountIndex]).toBe("");
      expect(protocolCsv?.[protocolColumnCountIndex]).toBe("");
      expect(protocolCsv?.[protocolTruncatedIndex]).toBe("");
      expect(csv).not.toContain("tools/list");
      expect(csv).not.toContain("super-secret");
      expect(csv).not.toContain("private123");
      expect(csv).not.toContain("hunter2");
      expect(csv).not.toContain("leaked");

      const filtered = await request(app.server).get("/api/admin/audit?sessionId=session-1&limit=10&since=2026-06-21T00%3A00%3A00.000Z&until=2026-07-22T00%3A00%3A00.000Z").expect(200);
      expect(filtered.body.data.total).toBe(1);
      expect(filtered.body.data.entries[0].requestId).toBe("business-1");

      const sources = await request(app.server)
        .get("/api/admin/audit/sources?since=2026-06-21T00%3A00%3A00.000Z&until=2026-07-22T00%3A00%3A00.000Z")
        .expect(200);
      // Lucy v0.25 / P0-4 §3.4 (E5): a table is identified by the full
      // connection / schema / table triple. This call has no recorded
      // `access_log_sources` row, so the connection is explicitly `unknown`
      // instead of a fabricated one — two connections may hold the same
      // schema.table, so a single flat name would merge them.
      expect(sources.body.data.topTables).toContainEqual({
        table: "unknown.dataforai.kx_fact_financial_amount",
        calls: 1,
        denied: 0
      });
      expect(sources.body.data.connections).toContainEqual({ connection: "unknown", calls: 1 });
    } finally {
      await app.close();
    }
  });
});

describe("GET /api/admin/audit", () => {
  it("filters calls, CSV, and evidence packs by user plus exact token hash prefix", async () => {
    const { writeLog } = await import("../proxy/audit");
    await writeLog({
      ts: "2026-06-21T09:00:00.000Z",
      userId: "analyst_zhang",
      tokenLabel: "shared-label",
      tokenHashPrefix: "sha256:aaaa0000",
      tool: "sl_query",
      outcome: "ok",
      durationMs: 10,
      requestId: "matching-token"
    });
    await writeLog({
      ts: "2026-06-21T09:01:00.000Z",
      userId: "analyst_zhang",
      tokenLabel: "shared-label",
      tokenHashPrefix: "sha256:bbbb1111",
      tool: "sl_query",
      outcome: "ok",
      durationMs: 11,
      requestId: "other-token"
    });
    await writeLog({
      ts: "2026-06-21T09:02:00.000Z",
      userId: "other_agent",
      tokenLabel: "shared-label",
      tokenHashPrefix: "sha256:aaaa0000",
      tool: "sl_query",
      outcome: "ok",
      durationMs: 12,
      requestId: "other-agent"
    });

    const { buildServer } = await import("../index");
    const app = buildServer();
    await app.ready();
    try {
      const filter = "user=analyst_zhang&tokenHashPrefix=sha256%3Aaaaa0000&since=2026-06-21T00%3A00%3A00.000Z&until=2026-07-22T00%3A00%3A00.000Z";
      const calls = await request(app.server).get(`/api/admin/audit?${filter}`).expect(200);
      expect(calls.body.data.total).toBe(1);
      expect(calls.body.data.entries[0].requestId).toBe("matching-token");

      const csv = await request(app.server).get(`/api/admin/audit/export?${filter}`).expect(200);
      expect(csv.text).toContain("matching-token");
      expect(csv.text).not.toContain("other-token");
      expect(csv.text).not.toContain("other-agent");

      const pack = await request(app.server)
        .get(`/api/admin/audit/export-pack?${filter}`)
        .buffer(true)
        .parse((res, callback) => {
          const chunks: Buffer[] = [];
          res.on("data", (chunk) => chunks.push(Buffer.from(chunk)));
          res.on("end", () => callback(null, Buffer.concat(chunks)));
        })
        .expect(200);
      const entries = parseStoredZipEntries(pack.body as Buffer);
      const manifestEntry = [...entries.entries()].find(([name]) => name.endsWith("manifest.json"));
      expect(manifestEntry).toBeDefined();
      const manifest = JSON.parse(manifestEntry![1].toString("utf8")) as { filter: Record<string, unknown> };
      expect(manifest.filter).toMatchObject({
        user: "analyst_zhang",
        tokenHashPrefix: "sha256:aaaa0000"
      });
    } finally {
      await app.close();
    }
  });

  it("filters callSource=playground (auto includeProtocol) vs callSource=agent", async () => {
    const { writeLog } = await import("../proxy/audit");
    await writeLog({
      ts: "2026-06-21T10:00:00.000Z",
      userId: "zhangsan",
      tool: "tools/list",
      lucyPlatform: "mcp-playground",
      outcome: "ok",
      durationMs: 5,
      requestId: "playground-1",
      decisionReason: "allowed"
    });
    await writeLog({
      ts: "2026-06-21T10:01:00.000Z",
      userId: "zhangsan",
      tool: "lucy_query",
      lucyPlatform: "telegram",
      outcome: "ok",
      durationMs: 20,
      requestId: "agent-1",
      decisionReason: "allowed"
    });
    await writeLog({
      ts: "2026-06-21T10:02:00.000Z",
      userId: "zhangsan",
      tool: "lucy_query",
      outcome: "ok",
      durationMs: 18,
      requestId: "agent-2",
      decisionReason: "allowed"
    });

    const { buildServer } = await import("../index");
    const app = buildServer();
    await app.ready();
    try {
      const W = "since=2026-06-21T00%3A00%3A00.000Z&until=2026-07-22T00%3A00%3A00.000Z";
      const defaultList = await request(app.server).get(`/api/admin/audit?limit=20&${W}`).expect(200);
      expect(defaultList.body.data.entries.map((e: { requestId: string }) => e.requestId)).not.toContain("playground-1");

      const playground = await request(app.server).get(`/api/admin/audit?callSource=playground&accessGrade=all&limit=20&${W}`).expect(200);
      expect(playground.body.data.total).toBe(1);
      expect(playground.body.data.entries[0].requestId).toBe("playground-1");
      expect(playground.body.data.entries[0].lucyPlatform).toBe("mcp-playground");

      const agentOnly = await request(app.server).get(`/api/admin/audit?callSource=agent&limit=20&${W}`).expect(200);
      const agentIds = agentOnly.body.data.entries.map((e: { requestId: string }) => e.requestId);
      expect(agentIds).toContain("agent-1");
      expect(agentIds).toContain("agent-2");
      expect(agentIds).not.toContain("playground-1");

      const exportPlayground = await request(app.server).get(`/api/admin/audit/export?callSource=playground&accessGrade=all&${W}`).expect(200);
      expect(exportPlayground.text).toContain("playground-1");
      expect(exportPlayground.text).not.toContain("agent-1");
    } finally {
      await app.close();
    }
  });

  it("lists config changes with single-admin actor notice", async () => {
    const { recordConfigChange } = await import("../admin/audit");
    await recordConfigChange({
      filePath: "webui/config/access.yaml",
      changeType: "agent.patch",
      targetId: "workhorse",
      oldSummary: { role: "old" },
      newSummary: { role: "kx_readonly" },
      diff: "- role: old\n+ role: kx_readonly\n",
      requestId: "config-1"
    });

    const { buildServer } = await import("../index");
    const app = buildServer();
    await app.ready();
    try {
      const res = await request(app.server).get("/api/admin/config-audit?targetId=workhorse").expect(200);
      expect(res.body.data.actorMode).toBe("single_local_admin");
      expect(res.body.data.actorNotice).toContain("不具备多人问责语义");
      expect(res.body.data.total).toBe(1);
      expect(res.body.data.entries[0]).toMatchObject({
        actor: "local-admin",
        filePath: "webui/config/access.yaml",
        changeType: "agent.patch",
        targetId: "workhorse",
        requestId: "config-1"
      });

      const csvRes = await request(app.server).get("/api/admin/config-audit/export.csv?targetId=workhorse").expect(200);
      expect(csvRes.headers["content-disposition"]).toMatch(/config-audit-\d{8}-\d{6}\.csv/);
      expect(csvRes.text.charCodeAt(0)).toBe(0xFEFF);
      const csvBody = csvRes.text.replace(/^\uFEFF/, "");
      const [headerLine, firstRow] = csvBody.split("\n");
      expect(headerLine).toBe("时间,操作者,来源,资产域,变更类型,目标,文件路径,写入状态,失败原因");
      expect(headerLine).not.toContain("change_type");
      expect(firstRow).toContain("本机管理员");
      expect(firstRow).toContain("workhorse");
      expect(firstRow).not.toContain("local-admin");
      expect(csvBody).not.toContain("old_summary");
      expect(csvBody).not.toContain("actor_type");

      const futureSince = new Date(Date.now() + 60_000).toISOString();
      const filtered = await request(app.server)
        .get(`/api/admin/config-audit?targetId=workhorse&since=${encodeURIComponent(futureSince)}`)
        .expect(200);
      expect(filtered.body.data.total).toBe(0);

      const pastUntil = new Date(Date.now() - 24 * 60 * 60 * 1000).toISOString();
      const untilFiltered = await request(app.server)
        .get(`/api/admin/config-audit?targetId=workhorse&until=${encodeURIComponent(pastUntil)}`)
        .expect(200);
      expect(untilFiltered.body.data.total).toBe(0);
    } finally {
      await app.close();
    }
  });
});

describe("GET /api/admin/audit/:id/sources", () => {
  it("returns structured source rows for a given access_log id", async () => {
    const { writeLog, writeAccessLogSources } = await import("../proxy/audit");
    const accessLogId = await writeLog({
      ts: "2026-06-22T09:00:00.000Z",
      userId: "workhorse",
      tool: "sl_read_source",
      outcome: "ok",
      durationMs: 5,
      requestId: "sources-detail-1"
    });
    await writeAccessLogSources(accessLogId, "2026-06-22T09:00:00.000Z", "workhorse", "sl_read_source", [{
      connectionId: "mysql-aliyun",
      schemaName: "dataforai",
      sourceName: "kx_fact_financial_amount",
      physicalTable: "dataforai.kx_fact_financial_amount",
      extractionMethod: "args_source_name",
      confidence: "high"
    }]);

    const { buildServer } = await import("../index");
    const app = buildServer();
    await app.ready();
    try {
      const res = await request(app.server).get(`/api/admin/audit/${accessLogId}/sources`).expect(200);
      expect(res.body.ok).toBe(true);
      expect(res.body.data.accessLogId).toBe(accessLogId);
      expect(res.body.data.sources).toHaveLength(1);
      expect(res.body.data.sources[0]).toMatchObject({
        userId: "workhorse",
        tool: "sl_read_source",
        connectionId: "mysql-aliyun",
        schemaName: "dataforai",
        sourceName: "kx_fact_financial_amount",
        physicalTable: "dataforai.kx_fact_financial_amount",
        extractionMethod: "args_source_name",
        confidence: "high"
      });

      const empty = await request(app.server).get(`/api/admin/audit/${accessLogId + 999}/sources`).expect(200);
      expect(empty.body.data.sources).toEqual([]);

      await request(app.server).get("/api/admin/audit/not-a-number/sources").expect(400);
    } finally {
      await app.close();
    }
  });
});

describe("GET /api/admin/audit/turns", () => {
  it("exports reported turn inquiries as CSV with matching filters and formula escaping", async () => {
    const { writeConversationTurn, writeAccessLogSources, writeLog } = await import("../proxy/audit");
    const now = Date.now();
    const at = (offsetMs: number) => new Date(now + offsetMs).toISOString();

    await writeConversationTurn({
      turnId: "lucy_turn_export_1",
      userId: "turn-export-user",
      questionPreview: "=SUM(A1:A2)",
      questionSummary: "export test",
      questionSource: "reported_tool"
    });
    const linkedLogId = await writeLog({
      ts: at(10_000),
      userId: "turn-export-user",
      tool: "lucy_query",
      tables: ["dataforai.superstore_orders"],
      outcome: "ok",
      durationMs: 15,
      requestId: "turn-export-call-1",
      lucyTurnId: "lucy_turn_export_1"
    });
    await writeAccessLogSources(linkedLogId, at(10_000), "turn-export-user", "lucy_query", [{
      connectionId: "demo-mysql",
      schemaName: "dataforai",
      sourceName: "superstore_orders",
      physicalTable: "dataforai.superstore_orders",
      extractionMethod: "args_source_name",
      confidence: "high"
    }]);
    await writeConversationTurn({
      turnId: "lucy_turn_export_other",
      userId: "other-user",
      questionSummary: "should not export",
      questionSource: "reported_tool"
    });

    const { buildServer } = await import("../index");
    const app = buildServer();
    await app.ready();
    try {
      const listRes = await request(app.server)
        .get("/api/admin/audit/turns?user=turn-export-user&source=reported")
        .expect(200);
      expect(listRes.body.data.total).toBe(1);
      expect(listRes.body.data.entries[0]).toMatchObject({
        id: "lucy_turn_export_1",
        source: "reported",
        businessCallCount: 1
      });

      const csvRes = await request(app.server)
        .get("/api/admin/audit/turns/export?user=turn-export-user&source=reported&bom=1")
        .expect(200);
      expect(csvRes.headers["content-type"]).toContain("text/csv");
      expect(csvRes.headers["content-disposition"]).toMatch(/audit-turns-\d{8}-\d{6}-\d{6}\.csv/);
      expect(csvRes.headers["cache-control"]).toContain("no-store");
      expect(csvRes.text.charCodeAt(0)).toBe(0xFEFF);
      const csvBody = csvRes.text.replace(/^\uFEFF/, "");
      const [headerLine, firstDataLine] = csvBody.split("\n");
      expect(headerLine).toBe("问询 ID,关联键,来源,Agent,客户端,会话 ID,开始时间,开始时间 UTC,结束时间,结束时间 UTC,问询时长,问询种类,问询摘要,关联调用数,工具调用数,涉及工具,涉及数据表,总调用耗时,最大调用耗时,慢调用数,成功次数,拒绝次数,错误次数,预算终止次数,自报客户端,自报客户端版本");
      const turnHeaders = parseCsvLine(headerLine);
      const turnCells = parseCsvLine(firstDataLine);
      expect(turnCells[turnHeaders.indexOf("开始时间")]).toMatch(/^\d{4}-\d{2}-\d{2} \d{2}:\d{2}:\d{2}$/);
      expect(turnCells[turnHeaders.indexOf("开始时间 UTC")]).toMatch(/^\d{4}-\d{2}-\d{2}T/);
      expect(turnCells[turnHeaders.indexOf("结束时间")]).toMatch(/^\d{4}-\d{2}-\d{2} \d{2}:\d{2}:\d{2}$/);
      expect(turnCells[turnHeaders.indexOf("结束时间 UTC")]).toMatch(/^\d{4}-\d{2}-\d{2}T/);
      expect(csvBody).toContain("lucy_turn_export_1");
      expect(csvBody).toContain("用户原始问询");
      expect(csvBody).toContain("lucy_query");
      expect(csvBody).toContain("dataforai.superstore_orders");
      expect(csvBody).toContain("\"'=SUM(A1:A2)\"");
      expect(csvBody).not.toContain("other-user");
      expect(csvBody).not.toContain("should not export");
    } finally {
      await app.close();
    }
  });

  it("exports CSV field metadata for access calls and turn inquiries", async () => {
    const { buildServer } = await import("../index");
    const app = buildServer();
    await app.ready();
    try {
      const calls = await request(app.server)
        .get("/api/admin/audit/export-metadata?kind=calls")
        .expect(200);
      expect(calls.headers["content-type"]).toContain("application/json");
      expect(calls.headers["content-disposition"]).toMatch(/audit-calls-fields-\d{8}-\d{6}-\d{6}\.json/);
      expect(calls.body).toMatchObject({
        schemaVersion: "audit-csv-field-metadata/v1",
        kind: "calls",
        timezone: "Asia/Shanghai",
        filenamePattern: "audit-calls-YYYYMMDD-HHmmss-000001.csv"
      });
      expect(calls.body.fields).toEqual(
        expect.arrayContaining([
          expect.objectContaining({ name: "ts", trigger: expect.stringContaining("每条") }),
          expect.objectContaining({ name: "ts_local", format: "YYYY-MM-DD HH:mm:ss" }),
          expect.objectContaining({ name: "generated_sql", trigger: expect.stringContaining("lucy_query") }),
          expect.objectContaining({ name: "call_action", label: "动作" }),
          expect.objectContaining({ name: "call_intent", label: "意图" }),
          expect.objectContaining({ name: "call_result_summary", label: "结果摘要" })
        ])
      );

      const turns = await request(app.server)
        .get("/api/admin/audit/export-metadata?kind=turns")
        .expect(200);
      expect(turns.headers["content-disposition"]).toMatch(/audit-turns-fields-\d{8}-\d{6}-\d{6}\.json/);
      expect(turns.body).toMatchObject({
        schemaVersion: "audit-csv-field-metadata/v1",
        kind: "turns",
        timezone: "Asia/Shanghai",
        filenamePattern: "audit-turns-YYYYMMDD-HHmmss-000001.csv"
      });
      expect(turns.body.fields).toEqual(
        expect.arrayContaining([
          expect.objectContaining({ name: "开始时间", format: "YYYY-MM-DD HH:mm:ss" }),
          expect.objectContaining({ name: "开始时间 UTC", description: expect.stringContaining("UTC") }),
          expect.objectContaining({ name: "来源", trigger: expect.stringContaining("reported") })
        ])
      );

      const bad = await request(app.server)
        .get("/api/admin/audit/export-metadata?kind=bad")
        .expect(400);
      expect(bad.body.error.code).toBe("ERR_INVALID_AUDIT_METADATA_KIND");
    } finally {
      await app.close();
    }
  });

  it("surfaces inferred and reported question clusters, individually and merged via source=all", async () => {
    const { writeLog, writeAccessLogSources, writeConversationTurn } = await import("../proxy/audit");
    const now = Date.now();
    const at = (offsetMs: number) => new Date(now + offsetMs).toISOString();

    // Inferred cluster: two close-together sl_read_source calls, no explicit turn id.
    const inf1 = await writeLog({ ts: at(0), userId: "turns-user", tool: "sl_read_source", tables: ["dataforai.superstore_orders"], outcome: "ok", durationMs: 1, requestId: "turns-inf-1" });
    await writeAccessLogSources(inf1, at(0), "turns-user", "sl_read_source", [{
      connectionId: "mysql-aliyun", schemaName: "dataforai", sourceName: "superstore_orders",
      physicalTable: "dataforai.superstore_orders", extractionMethod: "args_source_name", confidence: "high"
    }]);
    await writeLog({ ts: at(30_000), userId: "turns-user", tool: "sl_read_source", tables: ["dataforai.superstore_orders"], outcome: "ok", durationMs: 1, requestId: "turns-inf-2" });

    // Reported turn: lucy_begin_question is a linked call (Spec 172), plus the later query.
    await writeConversationTurn({
      turnId: "lucy_turns_test_1",
      userId: "turns-user",
      questionSummary: "reported test question",
      questionSource: "reported_tool"
    });
    await writeLog({ ts: at(50_000), userId: "turns-user", tool: "lucy_begin_question", outcome: "ok", durationMs: 1, requestId: "turns-rep-report-call", lucyTurnId: "lucy_turns_test_1" });
    await writeLog({ ts: at(60_000), userId: "turns-user", tool: "sl_query", tables: ["dataforai.superstore_returns"], outcome: "ok", durationMs: 1, requestId: "turns-rep-1", lucyTurnId: "lucy_turns_test_1" });

    const { buildServer } = await import("../index");
    const app = buildServer();
    await app.ready();
    try {
      // Spec 173: calls that already carry lucy_turn_id stay on the reported question.
      // The two reads have no turn id, so they remain one inferred question.
      const inferredRes = await request(app.server).get("/api/admin/audit/turns?user=turns-user&source=inferred").expect(200);
      expect(inferredRes.body.data.entries).toHaveLength(1);
      expect(inferredRes.body.data.entries[0]).toMatchObject({ source: "inferred", userId: "turns-user", businessCallCount: 2 });

      const reportedRes = await request(app.server).get("/api/admin/audit/turns?user=turns-user&source=reported").expect(200);
      expect(reportedRes.body.data.entries).toHaveLength(1);
      expect(reportedRes.body.data.entries[0]).toMatchObject({
        id: "lucy_turns_test_1",
        source: "reported",
        userId: "turns-user",
        businessCallCount: 2,
        questionSummary: "reported test question"
      });

      const allRes = await request(app.server).get("/api/admin/audit/turns?user=turns-user&source=all").expect(200);
      expect(allRes.body.data.total).toBe(2);
      expect(allRes.body.data.entries.map((e: { source: string }) => e.source).sort()).toEqual(["inferred", "reported"]);
      expect(allRes.body.data.summary).toEqual({
        reportedCount: 1,
        inferredCount: 1,
        reportedShare: 0.5
      });
      expect(inferredRes.body.data.summary).toEqual({
        reportedCount: 0,
        inferredCount: 1,
        reportedShare: 0
      });
      expect(reportedRes.body.data.summary).toEqual({
        reportedCount: 1,
        inferredCount: 0,
        reportedShare: 1
      });
    } finally {
      await app.close();
    }
  });

  it("returns turn detail for both inferred and reported ids, and 404s for unknown ids", async () => {
    const { writeLog, writeConversationTurn, writeAccessLogSources } = await import("../proxy/audit");
    const now = Date.now();
    const at = (offsetMs: number) => new Date(now + offsetMs).toISOString();
    const inferredLogId = await writeLog({ ts: at(0), userId: "turns-detail-user", tool: "sl_read_source", tables: ["dataforai.superstore_orders"], outcome: "ok", durationMs: 1, requestId: "turns-detail-1" });
    await writeAccessLogSources(inferredLogId, at(0), "turns-detail-user", "sl_read_source", [{
      connectionId: "demo-mysql",
      schemaName: "dataforai",
      sourceName: "superstore_orders",
      physicalTable: "dataforai.superstore_orders",
      extractionMethod: "args_source_name",
      confidence: "high"
    }]);
    // Separate user for the reported-turn case, so its access_log rows don't bleed into the
    // inferred-cluster assertion above (clustering is purely time-based per user).
    await writeConversationTurn({ turnId: "lucy_turns_detail_1", userId: "turns-detail-reported-user", questionSummary: "detail test", questionSource: "reported_tool" });
    // The report call is a linked call (Spec 172) and appears in the detail next to the query.
    await writeLog({ ts: at(5_000), userId: "turns-detail-reported-user", tool: "lucy_begin_question", outcome: "ok", durationMs: 1, requestId: "turns-detail-report-call", lucyTurnId: "lucy_turns_detail_1" });
    const linkedLogId = await writeLog({ ts: at(10_000), userId: "turns-detail-reported-user", tool: "sl_query", tables: ["dataforai.superstore_returns"], outcome: "ok", durationMs: 1, requestId: "turns-detail-linked", lucyTurnId: "lucy_turns_detail_1" });
    await writeAccessLogSources(linkedLogId, at(10_000), "turns-detail-reported-user", "sl_query", [{
      connectionId: "demo-mysql",
      schemaName: "dataforai",
      sourceName: "superstore_returns",
      physicalTable: "dataforai.superstore_returns",
      extractionMethod: "args_source_name",
      confidence: "high"
    }]);

    const { buildServer } = await import("../index");
    const app = buildServer();
    await app.ready();
    try {
      const listRes = await request(app.server).get("/api/admin/audit/turns?user=turns-detail-user&source=inferred").expect(200);
      const inferredId = listRes.body.data.entries[0].id as string;
      expect(inferredId).toMatch(/^inf_/);

      const inferredDetail = await request(app.server).get(`/api/admin/audit/turns/${inferredId}`).expect(200);
      expect(inferredDetail.body.data).toMatchObject({ id: inferredId, source: "inferred", userId: "turns-detail-user" });
      expect(inferredDetail.body.data.accessLogs).toHaveLength(1);
      expect(inferredDetail.body.data.accessLogs[0].connectionId).toBe("demo-mysql");

      const reportedDetail = await request(app.server).get("/api/admin/audit/turns/lucy_turns_detail_1").expect(200);
      expect(reportedDetail.body.data).toMatchObject({ id: "lucy_turns_detail_1", source: "reported", userId: "turns-detail-reported-user", questionSummary: "detail test" });
      expect(reportedDetail.body.data.accessLogs.map((row: { tool: string }) => row.tool)).toEqual([
        "lucy_begin_question",
        "sl_query"
      ]);
      expect(reportedDetail.body.data.accessLogs[0]).toMatchObject({
        tool: "lucy_begin_question",
        accessGrade: "ask"
      });
      expect(reportedDetail.body.data.accessLogs[1]).toMatchObject({
        connectionId: "demo-mysql",
        accessGrade: expect.any(String)
      });
      // Storyline payload keys are always mapped; empty values may be omitted as undefined.
      expect(Object.keys(reportedDetail.body.data.accessLogs[1])).toEqual(
        expect.arrayContaining(["accessGrade", "tool", "outcome", "durationMs"])
      );

      await request(app.server).get("/api/admin/audit/turns/inf_does_not_exist").expect(404);
      await request(app.server).get("/api/admin/audit/turns/lucy_does_not_exist").expect(404);
    } finally {
      await app.close();
    }
  });

  it("keeps the inferred turn id when the page window shrinks from 7 days to 1 hour", async () => {
    const { writeLog } = await import("../proxy/audit");
    const now = Date.now();
    const at = (offsetMs: number) => new Date(now + offsetMs).toISOString();
    const recentId = await writeLog({ ts: at(-5 * 60 * 1000), userId: "window-stable-user", tool: "sl_read_source", tables: ["dataforai.superstore_orders"], outcome: "ok", durationMs: 1, requestId: "window-recent-1" });
    await writeLog({ ts: at(-20 * 60 * 60 * 1000), userId: "window-stable-user", tool: "sl_read_source", tables: ["dataforai.superstore_orders"], outcome: "ok", durationMs: 1, requestId: "window-old-1" });

    const { buildServer } = await import("../index");
    const app = buildServer();
    await app.ready();
    try {
      const wide = await request(app.server).get("/api/admin/audit/turns?user=window-stable-user&source=inferred&hours=168").expect(200);
      expect(wide.body.data.entries).toHaveLength(2);
      const narrow = await request(app.server).get("/api/admin/audit/turns?user=window-stable-user&source=inferred&hours=1").expect(200);
      expect(narrow.body.data.entries).toHaveLength(1);
      expect(narrow.body.data.entries[0].id).toBe(`inf_window-stable-user_${recentId}`);
      expect(wide.body.data.entries.map((entry: { id: string }) => entry.id)).toContain(narrow.body.data.entries[0].id);
    } finally {
      await app.close();
    }
  });

  it("[v0.3] does NOT back-bind a catalog call 18ms before begin; only begin itself is bound", async () => {
    const { writeLog, writeConversationTurn, bindPriorSessionCalls } = await import("../proxy/audit");
    const beginMs = Date.now() - 30_000;
    const beginAt = new Date(beginMs).toISOString();
    await writeConversationTurn({
      turnId: "lucy_bind_18",
      userId: "bind-18-user",
      sessionId: "266fc826",
      client: "cursor-vscode",
      questionSummary: "列出可访问的表",
      questionSource: "reported_tool"
    });
    await writeLog({
      ts: new Date(beginMs - 18).toISOString(),
      userId: "bind-18-user",
      tool: "lucy_catalog",
      outcome: "ok",
      durationMs: 1,
      requestId: "bind-18-catalog",
      lucySessionId: "266fc826",
      tokenHashPrefix: "sha256:aabbccddeeff",
      turnAttributionMode: "unassigned",
      client: "cursor-vscode"
    });
    await writeLog({
      ts: beginAt,
      userId: "bind-18-user",
      tool: "lucy_begin_question",
      outcome: "ok",
      durationMs: 1,
      requestId: "bind-18-begin",
      lucySessionId: "266fc826",
      tokenHashPrefix: "sha256:aabbccddeeff",
      lucyTurnId: "lucy_bind_18",
      turnAttributionMode: "explicit",
      client: "cursor-vscode"
    });
    await bindPriorSessionCalls({
      turnId: "lucy_bind_18",
      userId: "bind-18-user",
      tokenHashPrefix: "sha256:aabbccddeeff",
      sessionId: "266fc826",
      at: beginAt
    });

    const { buildServer } = await import("../index");
    const app = buildServer();
    await app.ready();
    try {
      const reported = await request(app.server)
        .get("/api/admin/audit/turns?user=bind-18-user&source=reported")
        .expect(200);
      expect(reported.body.data.entries).toHaveLength(1);
      // v0.3: only begin event is bound; catalog 18ms before is NOT back-bound
      expect(reported.body.data.entries[0].businessCallCount).toBe(1);
      expect(reported.body.data.entries[0].client).toBe("cursor-vscode");
      expect(reported.body.data.entries[0].sessionId).toBe("266fc826");

      const calls = await request(app.server)
        .get("/api/admin/audit?user=bind-18-user&turnId=lucy_bind_18")
        .expect(200);
      const catalog = calls.body.data.entries.find((row: { requestId: string }) => row.requestId === "bind-18-catalog");
      // Catalog NOT bound to begin's turn; remains unassigned / no session_bound
      expect(catalog?.lucyTurnId ?? null).toBeFalsy();
      expect(catalog?.turnAttributionMode).not.toBe("session_bound");
    } finally {
      await app.close();
    }
  });

  it("keeps a handshake-only session as a visit and returns initialize when filtered by turn id", async () => {
    const { writeLog } = await import("../proxy/audit");
    const now = Date.now();
    const at = (offsetMs: number) => new Date(now + offsetMs).toISOString();
    await writeLog({
      ts: at(0),
      userId: "handshake-user",
      tool: "initialize",
      outcome: "ok",
      durationMs: 1,
      requestId: "hs-init",
      lucySessionId: "7bad7248",
      client: "WorkBuddy Connector"
    });
    await writeLog({
      ts: at(10),
      userId: "handshake-user",
      tool: "notifications/initialized",
      outcome: "ok",
      durationMs: 1,
      requestId: "hs-ready",
      lucySessionId: "7bad7248",
      client: "WorkBuddy Connector"
    });
    await writeLog({
      ts: at(20),
      userId: "handshake-user",
      tool: "tools/list",
      outcome: "ok",
      durationMs: 1,
      requestId: "hs-list",
      lucySessionId: "7bad7248",
      client: "WorkBuddy Connector"
    });
    await writeLog({
      ts: at(5_000),
      userId: "handshake-user",
      tool: "tools/list",
      outcome: "ok",
      durationMs: 1,
      requestId: "hs-list-again",
      lucySessionId: "7bad7248",
      client: "WorkBuddy Connector"
    });

    const { buildServer } = await import("../index");
    const app = buildServer();
    await app.ready();
    try {
      const turns = await request(app.server)
        .get("/api/admin/audit/turns?user=handshake-user&source=inferred&inquiryKind=all")
        .expect(200);
      expect(turns.body.data.entries).toHaveLength(1);
      expect(turns.body.data.entries[0]).toMatchObject({
        questionSummary: "会话建立：WorkBuddy Connector",
        client: "WorkBuddy Connector",
        sessionId: "7bad7248"
      });
      const turnId = turns.body.data.entries[0].id as string;

      const defaultCalls = await request(app.server)
        .get("/api/admin/audit?user=handshake-user")
        .expect(200);
      expect(defaultCalls.body.data.entries.map((row: { tool: string }) => row.tool)).not.toContain("tools/list");
      expect(defaultCalls.body.data.entries.map((row: { tool: string }) => row.tool)).not.toContain("initialize");

      const filtered = await request(app.server)
        .get(`/api/admin/audit?user=handshake-user&turnId=${encodeURIComponent(turnId)}&accessGrade=all`)
        .expect(200);
      const tools = filtered.body.data.entries.map((row: { tool: string }) => row.tool);
      expect(tools).toContain("initialize");
      expect(tools.filter((tool: string) => tool === "tools/list")).toHaveLength(1);
    } finally {
      await app.close();
    }
  });

  it("shows workbuddy for a lucy self-report when the User-Agent is WorkBuddy", async () => {
    const { writeLog } = await import("../proxy/audit");
    await writeLog({
      ts: new Date().toISOString(),
      userId: "wb-display-user",
      tool: "initialize",
      outcome: "ok",
      durationMs: 1,
      requestId: "wb-display-init",
      lucySessionId: "wb-display-session",
      client: "lucy",
      clientVersion: "1.0.0",
      userAgent: "WorkBuddy/5.8.3"
    });

    const { buildServer } = await import("../index");
    const app = buildServer();
    await app.ready();
    try {
      const turns = await request(app.server)
        .get("/api/admin/audit/turns?user=wb-display-user&source=inferred&inquiryKind=all")
        .expect(200);
      expect(turns.body.data.entries).toHaveLength(1);
      expect(turns.body.data.entries[0]).toMatchObject({
        client: "workbuddy",
        reportedClient: "lucy",
        reportedClientVersion: "1.0.0",
        questionSummary: "会话建立：workbuddy"
      });

      const calls = await request(app.server)
        .get("/api/admin/audit?user=wb-display-user&includeProtocol=true&accessGrade=all")
        .expect(200);
      expect(calls.body.data.entries[0]).toMatchObject({
        client: "workbuddy",
        clientVersion: "5.8.3",
        reportedClient: "lucy",
        reportedClientVersion: "1.0.0",
        userAgent: "WorkBuddy/5.8.3"
      });

      const exported = await request(app.server)
        .get("/api/admin/audit/export?user=wb-display-user&includeProtocol=true&accessGrade=all")
        .expect(200);
      const lines = exported.text.replace(/^\uFEFF/, "").trim().split("\n");
      const headers = parseCsvLine(lines[0]!);
      // B27：末尾追加了 v2p5-1 additive 列（八桶主状态等），`reported_client`
      // 不再是最后两列，但**仍然存在**且顺序不变。
      expect(headers).toContain("reported_client");
      expect(headers).toContain("reported_client_version");
      expect(headers.indexOf("reported_client")).toBeLessThan(
        headers.indexOf("reported_client_version")
      );
      expect(headers.indexOf("client")).toBeLessThan(headers.indexOf("reported_client"));
      const cells = parseCsvLine(lines[1]!);
      expect(cells[headers.indexOf("client")]).toBe("workbuddy");
      expect(cells[headers.indexOf("client_version")]).toBe("5.8.3");
      expect(cells[headers.indexOf("reported_client")]).toBe("lucy");
      expect(cells[headers.indexOf("reported_client_version")]).toBe("1.0.0");
    } finally {
      await app.close();
    }
  });

  it("packs the current turn and call CSVs so every call turn id is in the turn file", async () => {
    const { writeLog } = await import("../proxy/audit");
    const now = Date.now();
    const at = (offsetMs: number) => new Date(now + offsetMs).toISOString();
    await writeLog({
      ts: at(0),
      userId: "pack-user",
      tool: "lucy_query",
      tables: ["dataforai.superstore_orders"],
      outcome: "ok",
      durationMs: 1,
      requestId: "pack-a",
      lucySessionId: "session-a",
      client: "cursor-vscode"
    });
    await writeLog({
      ts: at(30_000),
      userId: "pack-user",
      tool: "lucy_query",
      tables: ["dataforai.superstore_orders"],
      outcome: "ok",
      durationMs: 1,
      requestId: "pack-b",
      lucySessionId: "session-b",
      client: "lucy"
    });
    await writeLog({
      ts: at(60_000),
      userId: "pack-user",
      tool: "initialize",
      outcome: "ok",
      durationMs: 1,
      requestId: "pack-hs",
      lucySessionId: "session-hs",
      client: "WorkBuddy Connector"
    });

    const { buildServer } = await import("../index");
    const app = buildServer();
    await app.ready();
    try {
      const response = await request(app.server)
        .get("/api/admin/audit/export-inquiry-pack?user=pack-user&source=inferred&inquiryKind=all")
        .buffer(true)
        .parse((res, callback) => {
          const chunks: Buffer[] = [];
          res.on("data", (chunk) => chunks.push(Buffer.from(chunk)));
          res.on("end", () => callback(null, Buffer.concat(chunks)));
        })
        .expect(200);
      expect(response.headers["content-type"]).toContain("application/zip");
      expect(response.headers["content-disposition"]).toMatch(/audit-inquiry-pack-.*\.zip/);
      const entries = parseStoredZipEntries(response.body as Buffer);
      expect([...entries.keys()]).toEqual(["turns.csv", "calls.csv"]);

      const turnLines = entries.get("turns.csv")!.toString("utf8").replace(/^\uFEFF/, "").trim().split("\n");
      const callLines = entries.get("calls.csv")!.toString("utf8").replace(/^\uFEFF/, "").trim().split("\n");
      const turnHeaders = parseCsvLine(turnLines[0]!);
      const callHeaders = parseCsvLine(callLines[0]!);
      expect(turnHeaders).toEqual(expect.arrayContaining(["问询 ID", "关联键", "问询种类", "客户端", "会话 ID"]));
      const turnSerials = new Set(turnLines.slice(1).map((line) => parseCsvLine(line)[turnHeaders.indexOf("问询 ID")]));
      const turnKeys = new Set(turnLines.slice(1).map((line) => parseCsvLine(line)[turnHeaders.indexOf("关联键")]));
      expect(turnKeys.size).toBe(3);
      const callTurnIds = new Set<string>();
      const inquiryNos = new Set<string>();
      for (const line of callLines.slice(1)) {
        const cells = parseCsvLine(line);
        for (const column of ["lucy_turn_id", "inferred_turn_id"]) {
          const value = cells[callHeaders.indexOf(column)];
          if (value) callTurnIds.add(value);
        }
        const inquiryNo = cells[callHeaders.indexOf("inquiry_no")];
        if (inquiryNo) inquiryNos.add(inquiryNo);
      }
      expect(callTurnIds).toEqual(turnKeys);
      expect(inquiryNos.size).toBeGreaterThan(0);
      for (const inquiryNo of inquiryNos) expect(turnSerials.has(inquiryNo)).toBe(true);
      expect(callLines.join("\n")).toContain("initialize");
    } finally {
      await app.close();
    }
  });

  it("lists server/discover by default and adds a linked initialize to the evidence pack", async () => {
    const { writeLog } = await import("../proxy/audit");
    const ts = new Date().toISOString();
    await writeLog({
      ts,
      userId: "pack-handshake-user",
      tool: "server/discover",
      outcome: "error",
      errorDetail: "upstream_status=400",
      durationMs: 7,
      requestId: "pack-discover"
    });
    await writeLog({
      ts,
      userId: "pack-handshake-user",
      tool: "initialize",
      outcome: "ok",
      durationMs: 1,
      requestId: "pack-init",
      lucySessionId: "sess-pack",
      client: "cursor-vscode",
      lucyTurnId: "lucy_pack_handshake",
      turnAttributionMode: "session_bound"
    });
    await writeLog({
      ts,
      userId: "pack-handshake-user",
      tool: "lucy_query",
      tables: ["invest.fact_company"],
      outcome: "ok",
      durationMs: 1,
      requestId: "pack-query",
      lucySessionId: "sess-pack",
      client: "cursor-vscode",
      lucyTurnId: "lucy_pack_handshake",
      turnAttributionMode: "session_bound"
    });

    const { buildServer } = await import("../index");
    const app = buildServer();
    await app.ready();
    try {
      const calls = await request(app.server).get("/api/admin/audit?user=pack-handshake-user").expect(200);
      const tools = calls.body.data.entries.map((row: { tool: string }) => row.tool);
      // Spec 189 §4.2 / §5.3: `server/*` methods are protocol events, so the
      // default audit view hides them like it hides the handshake.
      expect(tools).not.toContain("server/discover");
      expect(tools).not.toContain("initialize");

      // …but the raw protocol rows stay auditable.
      const withProtocol = await request(app.server)
        .get("/api/admin/audit?user=pack-handshake-user&includeProtocol=true&accessGrade=all")
        .expect(200);
      const protocolTools = withProtocol.body.data.entries.map((row: { tool: string }) => row.tool);
      expect(protocolTools).toContain("server/discover");
      expect(protocolTools).toContain("initialize");

      const response = await request(app.server)
        .get("/api/admin/audit/export-pack?user=pack-handshake-user")
        .buffer(true)
        .parse((res, callback) => {
          const chunks: Buffer[] = [];
          res.on("data", (chunk) => chunks.push(Buffer.from(chunk)));
          res.on("end", () => callback(null, Buffer.concat(chunks)));
        })
        .expect(200);
      const entries = parseStoredZipEntries(response.body as Buffer);
      const manifest = JSON.parse(entries.get("manifest.json")!.toString("utf8")) as { linkedHandshakeRowCount: number };
      expect(manifest.linkedHandshakeRowCount).toBe(1);
      const callCsv = entries.get("access_log.csv")!.toString("utf8");
      expect(callCsv).toContain("initialize");
      expect(callCsv).toContain("lucy_query");
    } finally {
      await app.close();
    }
  });

  it("includes timing enrichment and referenceLatency for turns list and detail", async () => {
    const { writeLog } = await import("../proxy/audit");
    const now = Date.now();
    const at = (offsetMs: number) => new Date(now + offsetMs).toISOString();

    await writeLog({ ts: at(0), userId: "latency-user", tool: "sl_query", tables: ["dataforai.superstore_orders"], outcome: "ok", durationMs: 500, requestId: "latency-slow" });
    await writeLog({ ts: at(30_000), userId: "latency-user", tool: "sl_read_source", tables: ["dataforai.superstore_orders"], outcome: "ok", durationMs: 10, requestId: "latency-fast-1" });
    await writeLog({ ts: at(60_000), userId: "latency-user", tool: "sl_read_source", tables: ["dataforai.superstore_orders"], outcome: "ok", durationMs: 10, requestId: "latency-fast-2" });

    const { buildServer } = await import("../index");
    const app = buildServer();
    await app.ready();
    try {
      const listRes = await request(app.server).get("/api/admin/audit/turns?user=latency-user&source=inferred&hours=24").expect(200);
      expect(listRes.body.data.referenceLatency).toMatchObject({
        windowHours: 24,
        totalCallsInWindow: 3
      });
      expect(listRes.body.data.referenceLatency.p95Ms).toBeGreaterThanOrEqual(10);
      expect(listRes.body.data.entries[0]).toMatchObject({
        turnSpanMs: expect.any(Number),
        totalCallDurationMs: expect.any(Number),
        maxCallDurationMs: expect.any(Number),
        slowCallCount: expect.any(Number),
        outcomeSummary: expect.objectContaining({ ok: expect.any(Number) })
      });

      const turnId = listRes.body.data.entries[0].id as string;
      const detailRes = await request(app.server).get(`/api/admin/audit/turns/${turnId}?hours=24`).expect(200);
      expect(detailRes.body.data.referenceLatency).toMatchObject({ windowHours: 24, p95Ms: expect.any(Number) });
      expect(detailRes.body.data.accessLogs[0]).toMatchObject({
        durationMs: expect.any(Number),
        isSlowCall: expect.any(Boolean)
      });
    } finally {
      await app.close();
    }
  });
});

describe("POST /api/admin/audit/conversation-turns/purge", () => {
  it("purges expired conversation turn previews via the admin API", async () => {
    const { writeConversationTurn } = await import("../proxy/audit");
    await writeConversationTurn({ turnId: "lucy_purge_api_1", userId: "purge-user", questionPreview: "preview", questionSummary: "summary", questionSource: "reported_tool" });

    const { buildServer } = await import("../index");
    const app = buildServer();
    await app.ready();
    try {
      const dryRun = await request(app.server)
        .post("/api/admin/audit/conversation-turns/purge")
        .send({ retentionDays: 0, dryRun: true })
        .expect(200);
      expect(dryRun.body.data).toEqual({ scanned: 1, purged: 0 });

      const real = await request(app.server)
        .post("/api/admin/audit/conversation-turns/purge")
        .send({ retentionDays: 0 })
        .expect(200);
      expect(real.body.data).toEqual({ scanned: 1, purged: 1 });
    } finally {
      await app.close();
    }
  });
});

describe("GET /api/admin/audit/query-artifacts", () => {
  it("decrypts cold-store SQL by requestId and records forensic access", async () => {
    process.env.LUCY_AUDIT_QUERY_KEY = "admin-audit-forensics-key";
    process.env.LUCY_AUDIT_COLD_DIR = path.join(projectRoot, "cold");

    const { writeQueryArtifact } = await import("../audit/query-artifact-store");
    const { writeLog } = await import("../proxy/audit");
    const written = await writeQueryArtifact({
      kind: "generated_sql",
      tool: "lucy_query",
      requestId: "forensic-req-1",
      plaintext: "SELECT SUM(sales) FROM orders"
    });
    expect(written).not.toBeNull();
    await writeLog({
      ts: "2026-08-20T10:00:00.000Z",
      userId: "analyst",
      tool: "lucy_query",
      outcome: "ok",
      durationMs: 12,
      requestId: "forensic-req-1",
      queryHash: written!.queryHash,
      queryArtifactRef: written!.ref,
      queryPreview: "SELECT SUM(sales) FROM orders WHERE id = ?",
    });

    const { buildServer } = await import("../index");
    const app = buildServer();
    await app.ready();
    try {
      const list = await request(app.server).get("/api/admin/audit?includeProtocol=1&since=2026-08-01T00%3A00%3A00.000Z&until=2026-09-01T00%3A00%3A00.000Z").expect(200);
      const entry = list.body.data.entries.find((row: { requestId: string }) => row.requestId === "forensic-req-1");
      expect(entry.queryArtifactRef).toBe(written!.ref);
      expect(list.body.data.entries.every((row: { plaintext?: string }) => row.plaintext === undefined)).toBe(true);

      const viewed = await request(app.server)
        .get("/api/admin/audit/query-artifacts?requestId=forensic-req-1")
        .expect(200);
      expect(viewed.body.data.plaintext).toBe("SELECT SUM(sales) FROM orders");
      expect(viewed.body.data.kind).toBe("generated_sql");

      const { getAuditDb } = await import("../admin/audit");
      const db = await getAuditDb();
      const access = db
        .prepare("SELECT outcome, artifact_ref FROM query_artifact_access_log ORDER BY id DESC LIMIT 1")
        .get() as { outcome: string; artifact_ref: string };
      expect(access.outcome).toBe("ok");
      expect(access.artifact_ref).toBe(written!.ref);
    } finally {
      await app.close();
      delete process.env.LUCY_AUDIT_QUERY_KEY;
      delete process.env.LUCY_AUDIT_COLD_DIR;
    }
  });
});

describe("Spec 125 generated_sql hot store", () => {
  it("returns generatedSql on list and CSV without requiring cold-store key", async () => {
    const { writeLog } = await import("../proxy/audit");
    await writeLog({
      ts: "2026-08-21T10:00:00.000Z",
      userId: "analyst",
      tool: "lucy_query",
      outcome: "ok",
      durationMs: 9,
      requestId: "gen-sql-req-1",
      generatedSql: "SELECT SUM(sales) AS total FROM dataforai.superstore_orders",
      queryHash: "b".repeat(64),
      queryLength: 58,
      queryOperation: "select"
    });
    await writeLog({
      ts: "2026-08-21T10:01:00.000Z",
      userId: "attacker",
      tool: "lucy_query",
      outcome: "denied",
      durationMs: 2,
      requestId: "raw-deny-req-1",
      queryPreview: "select * from secret where id = ?",
      decisionReason: "raw_query_forbidden"
    });

    const { buildServer } = await import("../index");
    const app = buildServer();
    await app.ready();
    try {
      const list = await request(app.server).get("/api/admin/audit?includeProtocol=1&since=2026-08-01T00%3A00%3A00.000Z&until=2026-09-01T00%3A00%3A00.000Z").expect(200);
      const okRow = list.body.data.entries.find((row: { requestId: string }) => row.requestId === "gen-sql-req-1");
      const denyRow = list.body.data.entries.find((row: { requestId: string }) => row.requestId === "raw-deny-req-1");
      expect(okRow.generatedSql).toBe("SELECT SUM(sales) AS total FROM dataforai.superstore_orders");
      expect(denyRow.generatedSql).toBeUndefined();

      const csv = await request(app.server).get("/api/admin/audit/export?includeProtocol=1&since=2026-08-01T00%3A00%3A00.000Z&until=2026-09-01T00%3A00%3A00.000Z").expect(200);
      expect(csv.text).toContain("generated_sql");
      expect(csv.text).toContain("SELECT SUM(sales) AS total FROM dataforai.superstore_orders");
    } finally {
      await app.close();
    }
  });
});

describe("Spec 137 audit evidence pack", () => {
  it("exports normalized filters, completeness evidence, maintenance events, and valid SHA-256 values", async () => {
    const { writeAccessLogSources, writeAuthFailureLog, writeLog } = await import("../proxy/audit");
    const snapshotHash = "c".repeat(64);
    const logId = await writeLog({
      ts: "2026-09-02T10:00:00.000Z",
      userId: "audit-user",
      lucySessionId: "pack-session-1",
      lucyTurnId: "pack-turn-1",
      turnAttributionMode: "session_bound",
      turnAttributionConfidence: "high",
      lucyPlatform: "mcp-playground",
      clientIp: "10.0.0.8",
      deviceName: "audit-mac",
      tool: "lucy_query",
      argsSummary: { question: "legacy question", intentSummary: "legacy summary" },
      outcome: "ok",
      durationMs: 12,
      requestId: "pack-query-1",
      generatedSql: "SELECT 1 AS n",
      responseRowCount: 0,
      responseColumnCount: 1,
      responseTruncated: false,
      policyVersion: "d".repeat(64),
      capabilityDigest: "e".repeat(64),
      permissionSnapshotHash: snapshotHash,
      permissionSnapshot: {
        hash: snapshotHash,
        rolesJson: [{ id: "audit-role" }],
        resolvedJson: { tools: ["lucy_query"] },
        capabilityDigest: "e".repeat(64),
        toolClassificationVersion: "v1"
      }
    });
    const unknownLogId = await writeLog({
      ts: "2026-09-02T10:00:30.000Z",
      userId: "audit-user",
      lucySessionId: "pack-session-1",
      turnAttributionMode: "unassigned",
      turnAttributionConfidence: "none",
      turnAttributionReason: "turn_attribution_rejected",
      lucyPlatform: "mcp-playground",
      clientIp: "10.0.0.8",
      deviceName: "audit-mac",
      tool: "lucy_query",
      outcome: "ok",
      durationMs: 1,
      requestId: "pack-query-unknown",
      permissionSnapshotHash: snapshotHash
    });
    await writeAccessLogSources(logId, "2026-09-02T10:00:00.000Z", "audit-user", "lucy_query", [{
      connectionId: "warehouse",
      schemaName: "fin",
      sourceName: "ledger",
      physicalTable: "fin.ledger",
      extractionMethod: "explicit",
      confidence: "high"
    }]);
    await writeAccessLogSources(unknownLogId, "2026-09-02T10:00:30.000Z", "audit-user", "lucy_query", [{
      connectionId: "warehouse",
      schemaName: "fin",
      sourceName: "ledger",
      physicalTable: "fin.ledger",
      extractionMethod: "explicit",
      confidence: "high"
    }]);
    await writeAuthFailureLog({
      ts: "2026-09-02T10:01:00.000Z",
      reason: "token_unrecognized",
      userId: "audit-user",
      clientIp: "10.0.0.8",
      requestId: "auth-fail-1"
    });

    const { buildServer } = await import("../index");
    const app = buildServer();
    await app.ready();
    try {
      await request(app.server)
        .post("/api/admin/audit/args-summary/scrub")
        .send({ dryRun: false, reason: "remove legacy question copies" })
        .expect(200);

      const exportUntil = new Date(Date.now() + 60_000).toISOString();
      const response = await request(app.server)
        .get("/api/admin/audit/export-pack")
        .query({
          user: "audit-user",
          callSource: "playground",
          clientIp: "10.0.0.8",
          deviceName: "audit-mac",
          since: "2026-09-02T00:00:00.000Z",
          until: exportUntil
        })
        .buffer(true)
        .parse((res, callback) => {
          const chunks: Buffer[] = [];
          res.on("data", (chunk) => chunks.push(Buffer.from(chunk)));
          res.on("end", () => callback(null, Buffer.concat(chunks)));
        })
        .expect(200);

      expect(response.headers["content-type"]).toContain("application/zip");
      expect(response.headers["cache-control"]).toContain("no-store");
      const entries = parseStoredZipEntries(response.body as Buffer);
      expect([...entries.keys()]).toEqual(expect.arrayContaining([
        "access_log.csv",
        "access_log_sources.csv",
        "permission_snapshots.jsonl",
        "auth_failure_log.csv",
        "audit_maintenance_log.jsonl",
        "manifest.json"
      ]));
      const manifest = JSON.parse(entries.get("manifest.json")!.toString("utf8")) as {
        appVersion: string;
        includeProtocol: boolean;
        filter: Record<string, unknown>;
        completeness: { complete: boolean };
        files: Array<{ name: string; sha256: string; filterScope: string }>;
      };
      expect(manifest.appVersion).toBe((await import("../lucy-version.js")).resolveLucyVersion());
      expect(manifest.includeProtocol).toBe(true);
      expect(manifest.filter).toMatchObject({
        user: "audit-user",
        callSource: "playground",
        clientIp: "10.0.0.8",
        deviceName: "audit-mac",
        includeProtocol: true
      });
      expect(manifest.completeness.complete).toBe(true);
      for (const file of manifest.files) {
        expect(file.filterScope).toBeTruthy();
        expect(createHash("sha256").update(entries.get(file.name)!).digest("hex")).toBe(file.sha256);
      }
      expect(entries.get("auth_failure_log.csv")!.toString("utf8")).toContain("auth-fail-1");
      expect(entries.get("audit_maintenance_log.jsonl")!.toString("utf8")).toContain("access_log_args_summary_scrub");
      expect(entries.get("access_log.csv")!.toString("utf8")).not.toContain("legacy question");
      expect(entries.get("access_log.csv")!.toString("utf8")).not.toContain("legacy summary");
      const accessCsv = entries.get("access_log.csv")!.toString("utf8");
      const [accessHeaderLine, ...accessDataLines] = accessCsv.trimEnd().split("\n");
      const accessHeaders = parseCsvLine(accessHeaderLine);
      const accessRows = accessDataLines.map(parseCsvLine);
      const accessRequestIdIndex = accessHeaders.indexOf("request_id");
      const modeIndex = accessHeaders.indexOf("turn_attribution_mode");
      const confidenceIndex = accessHeaders.indexOf("turn_attribution_confidence");
      const reasonIndex = accessHeaders.indexOf("turn_attribution_reason");
      const accessRowCountIndex = accessHeaders.indexOf("response_row_count");
      const accessTruncatedIndex = accessHeaders.indexOf("response_truncated");
      const attributedRow = accessRows.find((row) => row[accessRequestIdIndex] === "pack-query-1");
      const unknownRow = accessRows.find((row) => row[accessRequestIdIndex] === "pack-query-unknown");
      expect(attributedRow?.[modeIndex]).toBe("session_bound");
      expect(attributedRow?.[confidenceIndex]).toBe("high");
      expect(attributedRow?.[accessRowCountIndex]).toBe("0");
      expect(attributedRow?.[accessTruncatedIndex]).toBe("0");
      expect(unknownRow?.[modeIndex]).toBe("unassigned");
      expect(unknownRow?.[confidenceIndex]).toBe("none");
      expect(unknownRow?.[reasonIndex]).toBe("turn_attribution_rejected");
      expect(unknownRow?.[accessTruncatedIndex]).toBe("");
    } finally {
      await app.close();
    }
  });

  it("rejects an export that exceeds the configured size limit", async () => {
    // REQ-0314 T8: the old 10,000-row hard cap is replaced by a 64 MiB size guard.
    process.env.LUCY_AUDIT_EXPORT_MAX_BYTES = "1";
    const { writeLog } = await import("../proxy/audit");
    for (const requestId of ["limit-1", "limit-2"]) {
      await writeLog({
        ts: "2026-09-02T10:00:00.000Z",
        userId: "limit-user",
        tool: "lucy_read_source",
        outcome: "ok",
        durationMs: 1,
        requestId
      });
    }
    const { buildServer } = await import("../index");
    const app = buildServer();
    await app.ready();
    try {
      const response = await request(app.server).get("/api/admin/audit/export-pack").expect(413);
      expect(response.body.error.code).toBe("ERR_AUDIT_EXPORT_TOO_LARGE");
      expect(response.headers["cache-control"]).toContain("no-store");
    } finally {
      await app.close();
    }
  });

  it("requires a reason before applying historical scrub", async () => {
    const { buildServer } = await import("../index");
    const app = buildServer();
    await app.ready();
    try {
      const response = await request(app.server)
        .post("/api/admin/audit/args-summary/scrub")
        .send({ dryRun: false })
        .expect(400);
      expect(response.body.error.code).toBe("ERR_SCRUB_REASON_REQUIRED");
    } finally {
      await app.close();
    }
  });

  it("fills inferred_turn_id on call list/CSV when lucy_turn_id is empty", async () => {
    const { writeLog, rebuildInferredTurns } = await import("../proxy/audit");
    const ts = new Date().toISOString();
    const id = await writeLog({
      ts,
      userId: "inferred-join-user",
      tool: "lucy_query",
      tables: ["dataforai.superstore_orders"],
      outcome: "ok",
      durationMs: 12,
      requestId: "inf-join-1"
    });
    await rebuildInferredTurns("inferred-join-user", { lookbackHours: 24, gapMs: 120_000 });

    const { buildServer } = await import("../index");
    const app = buildServer();
    await app.ready();
    try {
      const list = await request(app.server)
        .get("/api/admin/audit?user=inferred-join-user&includeProtocol=true")
        .expect(200);
      const entry = list.body.data.entries.find((row: { id: number }) => row.id === id);
      expect(entry?.lucyTurnId).toBeUndefined();
      expect(entry?.inferredTurnId).toMatch(/^inf_/);

      const csv = await request(app.server)
        .get("/api/admin/audit/export?user=inferred-join-user&includeProtocol=true")
        .expect(200);
      const lines = String(csv.text).trim().split("\n");
      const headers = parseCsvLine(lines[0]!);
      expect(headers).toContain("inferred_turn_id");
      const row = parseCsvLine(lines[1]!);
      expect(row[headers.indexOf("lucy_turn_id")]).toBe("");
      expect(row[headers.indexOf("inferred_turn_id")]).toMatch(/^inf_/);

      const filtered = await request(app.server)
        .get(`/api/admin/audit?key=${encodeURIComponent(entry.inferredTurnId)}&includeProtocol=true`)
        .expect(200);
      expect(filtered.body.data.entries.some((row: { id: number }) => row.id === id)).toBe(true);
    } finally {
      await app.close();
    }
  });

  it("turn export reconciles linkedCallCount with outcomes and includes table_forbidden tables", async () => {
    const { writeLog, rebuildInferredTurns } = await import("../proxy/audit");
    const base = Date.now();
    const at = (offsetMs: number) => new Date(base + offsetMs).toISOString();
    await writeLog({
      ts: at(0),
      userId: "reconcile-user",
      tool: "lucy_query",
      tables: ["dataforai.superstore_orders"],
      outcome: "ok",
      durationMs: 10,
      requestId: "rec-ok"
    });
    await writeLog({
      ts: at(1_000),
      userId: "reconcile-user",
      tool: "lucy_query",
      outcome: "denied",
      decisionReason: "table_forbidden:dataforai.superstore_people",
      durationMs: 2,
      requestId: "rec-deny"
    });
    await writeLog({
      ts: at(2_000),
      userId: "reconcile-user",
      tool: "lucy_catalog",
      outcome: "ok",
      durationMs: 1,
      requestId: "rec-catalog"
    });
    await rebuildInferredTurns("reconcile-user", { lookbackHours: 24, gapMs: 120_000 });

    const { buildServer } = await import("../index");
    const app = buildServer();
    await app.ready();
    try {
      const turns = await request(app.server)
        .get("/api/admin/audit/turns?user=reconcile-user&source=inferred")
        .expect(200);
      expect(turns.body.data.entries).toHaveLength(1);
      const entry = turns.body.data.entries[0];
      expect(entry.linkedCallCount).toBe(3);
      expect(entry.businessCallCount).toBe(2);
      // Spec 162 修订：legacy 四桶 = 成功 / 拒绝 / 错误 / **预算终止**。
      expect(entry.outcomeSummary).toEqual({ ok: 2, denied: 1, error: 0, budgetStop: 0 });
      expect(
        entry.outcomeSummary.ok
        + entry.outcomeSummary.denied
        + entry.outcomeSummary.error
        + entry.outcomeSummary.budgetStop
      ).toBe(
        entry.linkedCallCount
      );
      expect(entry.sources.map((s: { physicalTable: string }) => s.physicalTable)).toContain(
        "dataforai.superstore_people"
      );

      const csv = await request(app.server)
        .get("/api/admin/audit/turns/export?user=reconcile-user&source=inferred")
        .expect(200);
      const lines = String(csv.text).replace(/^\uFEFF/, "").trim().split("\n");
      const headers = parseCsvLine(lines[0]!);
      expect(headers).toContain("关联调用数");
      expect(headers).toContain("工具调用数");
      const row = parseCsvLine(lines[1]!);
      expect(Number(row[headers.indexOf("关联调用数")])).toBe(3);
      expect(Number(row[headers.indexOf("工具调用数")])).toBe(2);
      expect(Number(row[headers.indexOf("成功次数")])).toBe(2);
      expect(Number(row[headers.indexOf("拒绝次数")])).toBe(1);
      expect(row[headers.indexOf("涉及数据表")]).toContain("superstore_people");
    } finally {
      await app.close();
    }
  });
});

describe("T07 audit projection completeness (Spec §5.2)", () => {
  async function appendLedgerOperation(operationId: string): Promise<void> {
    const { getSecurityStore } = await import("../security/instance");
    const store = await getSecurityStore();
    if (!store.ok) throw new Error(store.message);
    for (const phase of ["request_admitted", "response_prepared", "response_delivered"] as const) {
      const result = store.value.appendEvent({
        eventId: `${operationId}:${phase}`,
        operationId,
        phase,
        actor: "projection-agent",
        actorType: "agent"
      });
      if (!result.ok) throw new Error(result.message);
    }
  }

  it("catches the projection up and reports complete=true, then complete=false while a projection failure persists", async () => {
    const { buildServer } = await import("../index");
    const app = buildServer();
    await app.ready();
    try {
      await appendLedgerOperation("proj-op-1");
      const { createProjectionScheduler } = await import("../security/projector");
      const { getSecurityStore } = await import("../security/instance");
      const { recordProjectionStatus } = await import("../proxy/audit-write-health");
      const { getAuditDb } = await import("../admin/audit");
      const scheduler = createProjectionScheduler({
        getStore: getSecurityStore,
        getTarget: async () => getAuditDb(),
        onStatus: recordProjectionStatus,
        debounceMs: 0
      });
      await scheduler.runNow();
      const caughtUp = await request(app.server).get("/api/admin/audit?limit=5").expect(200);
      expect(caughtUp.body.data.projection).toMatchObject({ complete: true, lag: 0, cursor: 3, latestSeq: 3 });

      // A target that rejects the next operation: events stay in the ledger, the view says so.
      (await getAuditDb()).exec(`
        CREATE TRIGGER proj_poison BEFORE INSERT ON security_operation_projection
        WHEN NEW.operation_id = 'proj-op-2'
        BEGIN SELECT RAISE(ABORT, 'injected projection failure'); END;
      `);
      await appendLedgerOperation("proj-op-2");

      await scheduler.runNow();
      const lagging = await request(app.server).get("/api/admin/audit?limit=5").expect(200);
      expect(lagging.body.data.projection).toMatchObject({ complete: false, lag: 3 });

      const pack = await request(app.server)
        .get("/api/admin/audit/export-pack")
        .buffer(true)
        .parse((res, callback) => {
          const chunks: Buffer[] = [];
          res.on("data", (chunk: Buffer) => chunks.push(chunk));
          res.on("end", () => callback(null, Buffer.concat(chunks)));
        })
        .expect(200);
      const manifest = JSON.parse(parseStoredZipEntries(pack.body as Buffer).get("manifest.json")!.toString("utf8")) as {
        completeness: { complete: boolean; projection: { complete: boolean; reason?: string } };
      };
      expect(manifest.completeness.complete).toBe(false);
      expect(manifest.completeness.projection.complete).toBe(false);

      (await getAuditDb()).exec("DROP TRIGGER proj_poison");
      await scheduler.runNow();
      const recovered = await request(app.server).get("/api/admin/audit?limit=5").expect(200);
      expect(recovered.body.data.projection).toMatchObject({ complete: true, lag: 0, cursor: 6 });
    } finally {
      await app.close();
    }
  });
});

/**
 * Spec 162 修订 / Plan S1 —— 预算终止的可观测性。
 *
 * SC-27：问询汇总有独立的「预算终止次数」列，恒等式
 *        **关联调用数 = 成功 + 拒绝 + 错误 + 预算终止**。
 * SC-28：执行结论仍以**八桶主状态**为准，四桶不是执行结论。
 * SC-25 / SC-26：导出的两种情形 —— 不带 `outcome` 参数必须包含预算终止行；
 *        显式 `outcome=ok` 只含 ok 行（显式筛选语义不被破坏）。
 */
describe("GET /api/admin/audit budget-stop observability (Spec 162 SC-25…SC-28)", () => {
  it("SC-27 / SC-28 keeps budget terminations in their own bucket and keeps the linked-call identity", async () => {
    const { writeConversationTurn, writeLog } = await import("../proxy/audit");
    const now = Date.now();
    const at = (offsetMs: number) => new Date(now + offsetMs).toISOString();

    await writeConversationTurn({
      turnId: "lucy_turn_budget_1",
      userId: "budget-user",
      questionSummary: "预算桶恒等式",
      questionSource: "reported_tool"
    });
    const rows: Array<{ tool: string; outcome: "ok" | "denied" | "error" | "budget_stop"; reason?: string }> = [
      { tool: "lucy_query", outcome: "ok" },
      { tool: "lucy_read_source", outcome: "denied" },
      { tool: "lucy_query", outcome: "error" },
      { tool: "lucy_query", outcome: "budget_stop", reason: "question_budget_exhausted" }
    ];
    for (const [index, row] of rows.entries()) {
      await writeLog({
        ts: at(index * 1_000),
        userId: "budget-user",
        tool: row.tool,
        outcome: row.outcome,
        decisionReason: row.reason,
        durationMs: 5,
        requestId: `budget-call-${index}`,
        lucyTurnId: "lucy_turn_budget_1"
      });
    }

    const { buildServer } = await import("../index");
    const app = buildServer();
    await app.ready();
    try {
      const listRes = await request(app.server)
        .get("/api/admin/audit/turns?user=budget-user&source=reported")
        .expect(200);
      const entry = listRes.body.data.entries[0];
      expect(entry.outcomeSummary).toMatchObject({ ok: 1, denied: 1, error: 1, budgetStop: 1 });
      // 恒等式：关联调用数 = 成功 + 拒绝 + 错误 + 预算终止。
      const buckets = entry.outcomeSummary;
      expect(buckets.ok + buckets.denied + buckets.error + buckets.budgetStop).toBe(entry.linkedCallCount);
      expect(entry.linkedCallCount).toBe(4);
      // 执行结论仍以八桶主状态为准（预算终止进 budget_stopped 桶，不是错误桶）。
      expect(entry.primaryStatusSummary.budget_stopped).toBe(1);

      const csvRes = await request(app.server)
        .get("/api/admin/audit/turns/export?user=budget-user&source=reported")
        .expect(200);
      const [headerLine, dataLine] = csvRes.text.replace(/^﻿/, "").split("\n");
      const headers = parseCsvLine(headerLine);
      const cells = parseCsvLine(dataLine);
      expect(cells[headers.indexOf("预算终止次数")]).toBe("1");
      expect(cells[headers.indexOf("关联调用数")]).toBe("4");
    } finally {
      await app.close();
    }
  });

  it("SC-25 / SC-26 exports budget-stop rows unless the caller asks for outcome=ok", async () => {
    const { writeLog } = await import("../proxy/audit");
    const now = Date.now();

    await writeLog({
      ts: new Date(now).toISOString(),
      userId: "export-user",
      tool: "lucy_query",
      outcome: "budget_stop",
      decisionReason: "question_budget_exhausted",
      durationMs: 5,
      requestId: "export-budget-call"
    });
    await writeLog({
      ts: new Date(now + 1_000).toISOString(),
      userId: "export-user",
      tool: "lucy_query",
      outcome: "ok",
      durationMs: 5,
      requestId: "export-ok-call"
    });

    const { buildServer } = await import("../index");
    const app = buildServer();
    await app.ready();
    try {
      const exportWin = `since=${encodeURIComponent(new Date(now - 60_000).toISOString())}&until=${encodeURIComponent(new Date(now + 60_000).toISOString())}`;
      // 无 `outcome` 参数：必须包含预算终止行。
      const all = await request(app.server)
        .get(`/api/admin/audit/export?user=export-user&${exportWin}`)
        .expect(200);
      expect(all.text).toContain("export-budget-call");
      expect(all.text).toContain("export-ok-call");

      // 显式 `outcome=ok`：只含 ok 行。
      const okOnly = await request(app.server)
        .get(`/api/admin/audit/export?user=export-user&outcome=ok&${exportWin}`)
        .expect(200);
      expect(okOnly.text).toContain("export-ok-call");
      expect(okOnly.text).not.toContain("export-budget-call");
    } finally {
      await app.close();
    }
  });
});

describe("inquiry kind filter on GET /api/admin/audit/turns", () => {
  it("hides session visits by default, returns serial numbers, and treats an illegal kind as management", async () => {
    const { writeLog, writeConversationTurn } = await import("../proxy/audit");
    const started = Date.now() - 60_000;
    const at = (offsetMs: number) => new Date(started + offsetMs).toISOString();

    await writeLog({
      ts: at(0),
      userId: "kind-unreported-user",
      tool: "lucy_query",
      tables: ["dataforai.superstore_orders"],
      outcome: "ok",
      durationMs: 1,
      requestId: "kind-unreported-1",
      lucySessionId: "sess-unreported",
      client: "cursor-vscode"
    });
    await writeLog({
      ts: at(1_000),
      userId: "kind-unreported-user",
      tool: "lucy_query",
      tables: ["dataforai.superstore_orders"],
      outcome: "ok",
      durationMs: 1,
      requestId: "kind-unreported-2",
      lucySessionId: "sess-unreported",
      client: "cursor-vscode"
    });
    await writeLog({
      ts: at(10_000),
      userId: "kind-visit-user",
      tool: "initialize",
      outcome: "ok",
      durationMs: 1,
      requestId: "kind-visit",
      lucySessionId: "sess-visit",
      client: "WorkBuddy Connector"
    });
    await writeConversationTurn({
      turnId: "lucy_kind_real",
      userId: "kind-real-user",
      questionSummary: "真实问句",
      questionSource: "reported_tool"
    });

    const { buildServer } = await import("../index");
    const app = buildServer();
    await app.ready();
    try {
      const management = await request(app.server)
        .get("/api/admin/audit/turns?hours=168")
        .expect(200);
      expect(management.body.data.entries.map((entry: { inquiryKind: string }) => entry.inquiryKind).sort())
        .toEqual(["real", "unreported_query"]);
      expect(management.body.data.total).toBe(2);
      expect(management.body.data.kindCounts).toEqual({
        real: 1,
        unreportedQuery: 1,
        sessionVisit: 1
      });

      const all = await request(app.server)
        .get("/api/admin/audit/turns?hours=168&inquiryKind=all")
        .expect(200);
      expect(all.body.data.total).toBe(3);
      expect(all.body.data.entries.map((entry: { inquiryKind: string }) => entry.inquiryKind).sort())
        .toEqual(["real", "session_visit", "unreported_query"]);
      const serials = all.body.data.entries.map((entry: { inquiryNo: number }) => entry.inquiryNo);
      expect(new Set(serials).size).toBe(3);
      for (const entry of all.body.data.entries as Array<{ inquiryNo: number; correlationKey: string; id: string }>) {
        expect(Number.isInteger(entry.inquiryNo)).toBe(true);
        expect(entry.inquiryNo).toBeGreaterThan(0);
        expect(String(entry.inquiryNo)).not.toMatch(/lucy_|inf_/);
        expect(entry.correlationKey).toMatch(/^(lucy_|inf_)/);
        expect(entry.id).toBe(entry.correlationKey);
      }

      const real = all.body.data.entries.find((entry: { inquiryKind: string }) => entry.inquiryKind === "real") as {
        inquiryNo: number;
        correlationKey: string;
      };
      expect(all.body.data.entries.some((entry: { inquiryNo: number; correlationKey: string }) =>
        entry.inquiryNo !== real.inquiryNo && entry.correlationKey.includes(String(real.inquiryNo))
      )).toBe(true);
      const bySerial = await request(app.server)
        .get(`/api/admin/audit/turns?hours=168&inquiryKind=all&turnId=${real.inquiryNo}`)
        .expect(200);
      expect(bySerial.body.data.entries).toHaveLength(1);
      expect(bySerial.body.data.entries[0].correlationKey).toBe(real.correlationKey);
      expect(bySerial.body.data.entries[0].inquiryKind).toBe("real");

      const byKey = await request(app.server)
        .get(`/api/admin/audit/turns?hours=168&inquiryKind=all&turnId=${encodeURIComponent(real.correlationKey)}`)
        .expect(200);
      expect(byKey.body.data.entries.map((entry: { correlationKey: string }) => entry.correlationKey)).toEqual([real.correlationKey]);

      const detail = await request(app.server)
        .get(`/api/admin/audit/turns/${real.inquiryNo}`)
        .expect(200);
      expect(detail.body.data.id).toBe(real.correlationKey);

      const illegal = await request(app.server)
        .get("/api/admin/audit/turns?hours=168&inquiryKind=nope")
        .expect(200);
      expect(illegal.body.data.entries.map((entry: { inquiryKind: string }) => entry.inquiryKind).sort())
        .toEqual(["real", "unreported_query"]);
      expect(illegal.body.data.total).toBe(management.body.data.total);
    } finally {
      await app.close();
    }
  });
});

describe("access grade and inquiry serial on call CSV", () => {
  it("defaults to exclude_connect, labels grades, and keeps handshake rows in packs", async () => {
    const { writeLog, writeConversationTurn } = await import("../proxy/audit");
    const now = Date.now();
    const at = (offsetMs: number) => new Date(now + offsetMs).toISOString();
    await writeConversationTurn({
      turnId: "lucy_grade_real",
      userId: "grade-user",
      questionSummary: "真实问句",
      questionSource: "reported_tool"
    });
    const queryId = await writeLog({
      ts: at(0),
      userId: "grade-user",
      tool: "lucy_query",
      outcome: "ok",
      durationMs: 4,
      requestId: "grade-query",
      lucyTurnId: "lucy_grade_real",
      lucyPlatform: "cursor"
    });
    await writeLog({
      ts: at(1_000),
      userId: "grade-user",
      tool: "lucy_catalog",
      outcome: "ok",
      durationMs: 2,
      requestId: "grade-catalog",
      lucyTurnId: "lucy_grade_real"
    });
    await writeLog({
      ts: at(2_000),
      userId: "grade-user",
      tool: "custom_unknown_tool",
      outcome: "ok",
      durationMs: 1,
      requestId: "grade-unknown"
    });
    const initId = await writeLog({
      ts: at(3_000),
      userId: "grade-user",
      tool: "initialize",
      outcome: "ok",
      durationMs: 1,
      requestId: "grade-init",
      lucySessionId: "grade-session",
      client: "cursor-vscode",
      lucyTurnId: "lucy_grade_real"
    });
    await writeLog({
      ts: at(4_000),
      userId: "grade-user",
      tool: "initialize",
      outcome: "ok",
      durationMs: 1,
      requestId: "grade-visit",
      lucySessionId: "grade-visit-session",
      client: "cursor-vscode"
    });
    await writeLog({
      ts: at(5_000),
      userId: "grade-playground",
      tool: "lucy_query",
      outcome: "ok",
      durationMs: 3,
      requestId: "grade-playground-query",
      lucyPlatform: "mcp-playground"
    });

    const { buildServer } = await import("../index");
    const app = buildServer();
    await app.ready();
    try {
      const turns = await request(app.server)
        .get("/api/admin/audit/turns?user=grade-user&inquiryKind=all&hours=168")
        .expect(200);
      const real = turns.body.data.entries.find((entry: { inquiryKind: string }) => entry.inquiryKind === "real");
      const visit = turns.body.data.entries.find((entry: { inquiryKind: string }) => entry.inquiryKind === "session_visit");
      expect(real.inquiryNo).toEqual(expect.any(Number));
      expect(visit.questionSummary).toMatch(/^会话建立：/);
      expect(visit.correlationKey).toMatch(/^inf_/);

      const managementCsv = await request(app.server)
        .get("/api/admin/audit/turns/export?user=grade-user&hours=168")
        .expect(200);
      const [managementHeader, ...managementRows] = managementCsv.text.trim().split("\n");
      const managementHeaders = parseCsvLine(managementHeader!);
      expect(managementHeaders.indexOf("问询 ID")).toBe(0);
      expect(managementHeaders[1]).toBe("关联键");
      expect(managementHeaders.indexOf("问询种类")).toBe(managementHeaders.indexOf("问询摘要") - 1);
      const managementKinds = managementRows.map((line) => parseCsvLine(line)[managementHeaders.indexOf("问询种类")]);
      expect(managementKinds).toContain("真实问询");
      expect(managementKinds).not.toContain("会话访问");
      const realRow = managementRows
        .map((line) => parseCsvLine(line))
        .find((cells) => cells[managementHeaders.indexOf("关联键")] === "lucy_grade_real");
      expect(realRow?.[managementHeaders.indexOf("问询 ID")]).toBe(String(real.inquiryNo));

      const allCsv = await request(app.server)
        .get("/api/admin/audit/turns/export?user=grade-user&hours=168&inquiryKind=all")
        .expect(200);
      const [allHeader, ...allRows] = allCsv.text.trim().split("\n");
      const allHeaders = parseCsvLine(allHeader!);
      const visitRow = allRows
        .map((line) => parseCsvLine(line))
        .find((cells) => cells[allHeaders.indexOf("问询种类")] === "会话访问");
      expect(visitRow?.[allHeaders.indexOf("问询摘要")]).toMatch(/^会话建立：/);
      expect(visitRow?.[allHeaders.indexOf("关联键")]).toMatch(/^inf_/);
      expect(visitRow?.[allHeaders.indexOf("问询 ID")]).toBe(String(visit.inquiryNo));

      const gradeWinSince = encodeURIComponent(new Date(now - 60_000).toISOString());
      const gradeWinUntil = encodeURIComponent(new Date(now + 60_000).toISOString());
      const defaultCalls = await request(app.server)
        .get(`/api/admin/audit?user=grade-user&limit=20&since=${gradeWinSince}&until=${gradeWinUntil}`)
        .expect(200);
      const defaultTools = defaultCalls.body.data.entries.map((row: { tool: string }) => row.tool);
      expect(defaultTools).not.toContain("initialize");
      expect(defaultCalls.body.data.entries.find((row: { requestId: string }) => row.requestId === "grade-query")).toMatchObject({
        accessGrade: "query",
        inquiryNo: real.inquiryNo
      });
      expect(defaultCalls.body.data.entries.find((row: { requestId: string }) => row.requestId === "grade-catalog").accessGrade).toBe("browse");
      expect(defaultCalls.body.data.entries.find((row: { requestId: string }) => row.requestId === "grade-unknown").accessGrade).toBe("unclassified");

      const illegal = await request(app.server)
        .get(`/api/admin/audit?user=grade-user&accessGrade=nope&limit=20&since=${gradeWinSince}&until=${gradeWinUntil}`)
        .expect(200);
      expect(illegal.body.data.entries.map((row: { tool: string }) => row.tool)).not.toContain("initialize");
      expect(illegal.body.data.total).toBe(defaultCalls.body.data.total);

      const withHandshake = await request(app.server)
        .get(`/api/admin/audit?user=grade-user&accessGrade=all&includeProtocol=true&limit=20&since=${gradeWinSince}&until=${gradeWinUntil}`)
        .expect(200);
      const initRow = withHandshake.body.data.entries.find((row: { requestId: string }) => row.requestId === "grade-init");
      expect(initRow).toMatchObject({ tool: "initialize", accessGrade: "connect", inquiryNo: real.inquiryNo });

      const bySerial = await request(app.server)
        .get(`/api/admin/audit?user=grade-user&turnId=${real.inquiryNo}&accessGrade=query&since=${gradeWinSince}&until=${gradeWinUntil}`)
        .expect(200);
      expect(bySerial.body.data.entries.map((row: { requestId: string }) => row.requestId)).toEqual(["grade-query"]);

      const byEvent = await request(app.server)
        .get(`/api/admin/audit?user=grade-user&eventId=${initId}&accessGrade=all&includeProtocol=true&since=${gradeWinSince}&until=${gradeWinUntil}`)
        .expect(200);
      expect(byEvent.body.data.entries.map((row: { id: number }) => row.id)).toEqual([initId]);
      expect(byEvent.body.data.entries.some((row: { id: number }) => row.id === queryId)).toBe(false);

      const queryOnly = await request(app.server)
        .get(`/api/admin/audit?accessGrade=query&callSource=agent&limit=20&since=${gradeWinSince}&until=${gradeWinUntil}`)
        .expect(200);
      expect(queryOnly.body.data.entries.map((row: { requestId: string }) => row.requestId)).toContain("grade-query");
      expect(queryOnly.body.data.entries.map((row: { requestId: string }) => row.requestId)).not.toContain("grade-playground-query");
      expect(queryOnly.body.data.entries.every((row: { accessGrade: string }) => row.accessGrade === "query")).toBe(true);

      const defaultExport = await request(app.server)
        .get(`/api/admin/audit/export?user=grade-user&since=${gradeWinSince}&until=${gradeWinUntil}`)
        .expect(200);
      expect(defaultExport.text).not.toContain("initialize");
      const [callHeader, ...callRows] = defaultExport.text.trim().split("\n");
      const callHeaders = parseCsvLine(callHeader!);
      expect(callHeaders).toContain("inquiry_no");
      expect(callHeaders).toContain("lucy_turn_id");
      expect(callHeaders).toContain("inferred_turn_id");
      expect(callHeaders.indexOf("访问等级")).toBe(callHeaders.indexOf("tool") - 1);
      const queryCsv = callRows.map((line) => parseCsvLine(line)).find((cells) => cells[callHeaders.indexOf("request_id")] === "grade-query");
      expect(queryCsv?.[callHeaders.indexOf("inquiry_no")]).toBe(String(real.inquiryNo));
      expect(queryCsv?.[callHeaders.indexOf("lucy_turn_id")]).toBe("lucy_grade_real");
      expect(queryCsv?.[callHeaders.indexOf("访问等级")]).toBe("查数");
      const unknownCsv = callRows.map((line) => parseCsvLine(line)).find((cells) => cells[callHeaders.indexOf("request_id")] === "grade-unknown");
      expect(unknownCsv?.[callHeaders.indexOf("访问等级")]).toBe("未分级");
      const catalogCsv = callRows.map((line) => parseCsvLine(line)).find((cells) => cells[callHeaders.indexOf("request_id")] === "grade-catalog");
      expect(catalogCsv?.[callHeaders.indexOf("访问等级")]).toBe("浏览");

      const handshakeExport = await request(app.server)
        .get(`/api/admin/audit/export?user=grade-user&accessGrade=all&includeProtocol=true&since=${gradeWinSince}&until=${gradeWinUntil}`)
        .expect(200);
      const [handshakeHeader, ...handshakeRows] = handshakeExport.text.trim().split("\n");
      const handshakeHeaders = parseCsvLine(handshakeHeader!);
      const initCsv = handshakeRows.map((line) => parseCsvLine(line)).find((cells) => cells[handshakeHeaders.indexOf("request_id")] === "grade-init");
      expect(initCsv?.[handshakeHeaders.indexOf("tool")]).toBe("initialize");
      expect(initCsv?.[handshakeHeaders.indexOf("访问等级")]).toBe("连接");

      const listIds = defaultCalls.body.data.entries.map((row: { id: number }) => row.id).sort();
      const exportIds = callRows
        .map((line) => Number(parseCsvLine(line)[callHeaders.indexOf("id")]))
        .sort((a, b) => a - b);
      expect(exportIds).toEqual(listIds);

      const metadata = await request(app.server)
        .get("/api/admin/audit/export-metadata?kind=calls")
        .expect(200);
      expect(metadata.body.fields.map((field: { name: string }) => field.name)).toEqual(callHeaders);
      expect(metadata.body.fields.find((field: { name: string }) => field.name === "inquiry_no").label).toBe("问询 ID");
      expect(metadata.body.fields.find((field: { name: string }) => field.name === "lucy_turn_id").label).toBe("关联键");
      expect(metadata.body.fields.find((field: { name: string }) => field.name === "inferred_turn_id").label).toBe("关联键");
      const turnMetadata = await request(app.server)
        .get("/api/admin/audit/export-metadata?kind=turns")
        .expect(200);
      expect(turnMetadata.body.fields.map((field: { name: string }) => field.name)).toEqual(managementHeaders);
    } finally {
      await app.close();
    }
  });
});
