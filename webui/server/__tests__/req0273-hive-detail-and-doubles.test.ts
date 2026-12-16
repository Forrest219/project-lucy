/**
 * REQ-0273 SQL-07 — Hive 明细查询适配与隔离替身单测。
 *
 * 验证两件事：
 * 1. 无 measures 的 Hive 明细查询（measures: [], dimensions: [...]）由 Lucy 适配层注入
 *    `_lucy_detail_count`，在保持 `predefinedMeasuresOnly: true` 不变的前提下，
 *    使 KTX semantic-query 正常编译并携带 `NOT (field IN (...))` 与分区谓词。
 * 2. 隔离替身（假编译输出 + 假 JDBC worker 计数）：
 *    - 合法 Hive 明细 SQL 通过 AST 检查与分区守门，触发 1 次 JDBC；
 *    - 丢弃 NOT、丢弃强制谓词、篡改 OR/AND 分组优先级、缺失分区谓词全部 fail-closed，
 *      且 `jdbcInvokeCount === 0`。
 */
import { mkdtemp, mkdir, rm, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import {
  adaptHiveDetailQueryForCompiler,
  HIVE_DETAIL_COUNT_MEASURE_NAME
} from "../hive/row-policy.js";
import { createProductionHiveContext } from "../hive/production-context.js";
import { handleHiveMcpTool } from "../hive/mcp-bridge.js";
import type { HiveJdbcWorker } from "../hive/jdbc-worker.js";
import type { HiveCompileOptions, HiveCompileResult } from "../hive/compile-bridge.js";
import type { HivePartitionProfile } from "../hive/partition-profile.js";
import type { HiveConnection } from "../hive/config.js";

const tempDirs: string[] = [];

afterEach(async () => {
  while (tempDirs.length > 0) {
    const dir = tempDirs.pop()!;
    await rm(dir, { recursive: true, force: true });
  }
});

const TEST_HIVE_CONNECTION: HiveConnection = {
  id: "uat_hive",
  host: "127.0.0.1",
  port: 10000,
  database: "lucy_hive_demo",
  auth: "none",
  enabled: true,
  enabledTables: ["lucy_hive_demo.uat_rp_sql_fact"]
} as unknown as HiveConnection;

async function createMinimalHiveProject(): Promise<string> {
  const dir = await mkdtemp(path.join(os.tmpdir(), "lucy-req0273-hive-"));
  tempDirs.push(dir);
  const connDir = path.join(dir, "config", "semantic-layer", "uat_hive");
  await mkdir(path.join(connDir, "_schema"), { recursive: true });

  await writeFile(
    path.join(connDir, "_schema", "lucy_hive_demo.yaml"),
    [
      "schema: lucy_hive_demo",
      "tables:",
      "  lucy_hive_demo_uat_rp_sql_fact:",
      "    table: lucy_hive_demo.uat_rp_sql_fact",
      "    partition_keys:",
      "      - name: batch",
      "        position: 0",
      "        type: string",
      "    columns:",
      "      - name: row_id",
      "        type: bigint",
      "      - name: channel_name",
      "        type: string",
      "      - name: account_id",
      "        type: string",
      "      - name: region",
      "        type: string",
      "      - name: team",
      "        type: string",
      "      - name: batch",
      "        type: string",
      "      - name: secret_col",
      "        type: string"
    ].join("\n"),
    "utf8"
  );

  await writeFile(
    path.join(connDir, "lucy_hive_demo_uat_rp_sql_fact.yaml"),
    [
      "name: lucy_hive_demo_uat_rp_sql_fact",
      "column_overrides:",
      "  - name: secret_col",
      "    visibility: hidden",
      "measures:",
      "  - name: row_cnt",
      "    expr: count(lucy_hive_demo_uat_rp_sql_fact.row_id)"
    ].join("\n"),
    "utf8"
  );

  return dir;
}

function makeCountingWorker(): { worker: HiveJdbcWorker; getCount: () => number } {
  let count = 0;
  const worker: HiveJdbcWorker = {
    kind: "synthetic",
    execute: async () => {
      count += 1;
      return {
        ok: true,
        value: {
          columns: [
            { name: "row_id", type: "bigint" },
            { name: HIVE_DETAIL_COUNT_MEASURE_NAME, type: "bigint" }
          ],
          rows: [{ row_id: "1", [HIVE_DETAIL_COUNT_MEASURE_NAME]: "1" }],
          truncated: false,
          canceled: false,
          terminalState: "completed"
        }
      };
    }
  };
  return { worker, getCount: () => count };
}

describe("REQ-0273 SQL-07 — Hive 明细适配与隔离替身", () => {
  it("adaptHiveDetailQueryForCompiler: 仅对无 measures 的单源明细查询注入 _lucy_detail_count，且跳过 hidden 列", () => {
    const compilerSources = [
      {
        name: "lucy_hive_demo_uat_rp_sql_fact",
        table: "lucy_hive_demo.uat_rp_sql_fact",
        columns: [
          { name: "secret_col", type: "string", visibility: "hidden" },
          { name: "row_id", type: "bigint" },
          { name: "channel_name", type: "string" }
        ],
        measures: [{ name: "row_cnt", expr: "count(lucy_hive_demo_uat_rp_sql_fact.row_id)" }]
      }
    ];

    const detail = adaptHiveDetailQueryForCompiler({
      query: {
        measures: [],
        dimensions: [{ field: "lucy_hive_demo_uat_rp_sql_fact.row_id" }],
        filters: ["lucy_hive_demo_uat_rp_sql_fact.batch = '1'"],
        segments: [],
        order_by: [],
        limit: 50,
        include_empty: true
      },
      compilerSources
    });

    expect(detail.adapted).toBe(true);
    expect(detail.query.measures).toEqual([
      `lucy_hive_demo_uat_rp_sql_fact.${HIVE_DETAIL_COUNT_MEASURE_NAME}`
    ]);
    expect(detail.query.dimensions).toEqual([{ field: "lucy_hive_demo_uat_rp_sql_fact.row_id" }]);
    const injectedMeasure = (detail.compilerSources[0]!.measures as Array<{ name: string; expr: string }>).find(
      (m) => m.name === HIVE_DETAIL_COUNT_MEASURE_NAME
    );
    expect(injectedMeasure).toEqual({
      name: HIVE_DETAIL_COUNT_MEASURE_NAME,
      expr: "count(lucy_hive_demo_uat_rp_sql_fact.row_id)"
    });
    // Does not mutate original compilerSources
    expect(compilerSources[0]!.measures).toHaveLength(1);

    // Hidden column as first dimension must NOT be adapted
    const hiddenAnchor = adaptHiveDetailQueryForCompiler({
      query: {
        measures: [],
        dimensions: [{ field: "lucy_hive_demo_uat_rp_sql_fact.secret_col" }],
        filters: [],
        segments: [],
        order_by: [],
        limit: 50,
        include_empty: true
      },
      compilerSources
    });
    expect(hiddenAnchor.adapted).toBe(false);
  });

  it("隔离替身: 合法 Hive 明细 + NOT IN / OR 强制谓词 + 分区过滤通过并执行 1 次 JDBC", async () => {
    const projectRoot = await createMinimalHiveProject();
    const seenCompileInputs: HiveCompileOptions[] = [];
    const bareSql = `SELECT lucy_hive_demo_uat_rp_sql_fact.row_id AS row_id,
      COUNT(lucy_hive_demo_uat_rp_sql_fact.row_id) AS _lucy_detail_count
      FROM lucy_hive_demo.uat_rp_sql_fact AS lucy_hive_demo_uat_rp_sql_fact
      WHERE lucy_hive_demo_uat_rp_sql_fact.batch = '1'
      GROUP BY lucy_hive_demo_uat_rp_sql_fact.row_id
      LIMIT 50`;
    const forcedSql = `SELECT lucy_hive_demo_uat_rp_sql_fact.row_id AS row_id,
      COUNT(lucy_hive_demo_uat_rp_sql_fact.row_id) AS _lucy_detail_count
      FROM lucy_hive_demo.uat_rp_sql_fact AS lucy_hive_demo_uat_rp_sql_fact
      WHERE ((NOT (lucy_hive_demo_uat_rp_sql_fact.channel_name IN ('GDT', 'OCEAN'))) OR (lucy_hive_demo_uat_rp_sql_fact.account_id = 'xxxxx'))
        AND lucy_hive_demo_uat_rp_sql_fact.batch = '1'
      GROUP BY lucy_hive_demo_uat_rp_sql_fact.row_id
      LIMIT 50`;

    let callIdx = 0;
    const fakeCompile = async (input: HiveCompileOptions): Promise<HiveCompileResult> => {
      seenCompileInputs.push(input);
      callIdx += 1;
      return { ok: true, sql: callIdx === 1 ? bareSql : forcedSql, dialect: "hive", columns: [], plan: {}, durationMs: 1 };
    };

    const ctx = createProductionHiveContext({ compile: fakeCompile });
    const compiled = await ctx.compiledSqlForCall({
      tool: "lucy_query",
      connectionId: "uat_hive",
      connection: TEST_HIVE_CONNECTION,
      projectRoot,
      args: {
        measures: [],
        dimensions: [{ field: "lucy_hive_demo_uat_rp_sql_fact.row_id" }],
        filters: [{ field: "lucy_hive_demo_uat_rp_sql_fact.batch", op: "eq", value: "1" }],
        limit: 50
      },
      authority: {
        physicalTables: ["lucy_hive_demo.uat_rp_sql_fact"],
        predefinedMeasuresOnly: true,
        forcedFilters: {
          or: [
            {
              and: [
                {
                  field: "lucy_hive_demo_uat_rp_sql_fact.channel_name",
                  op: "not_in",
                  values: ["GDT", "OCEAN"]
                }
              ]
            },
            {
              and: [
                {
                  field: "lucy_hive_demo_uat_rp_sql_fact.account_id",
                  op: "eq",
                  value: "xxxxx"
                }
              ]
            }
          ]
        }
      },
      maxRows: 50
    });

    expect(compiled.ok).toBe(true);
    if (!compiled.ok) return;
    expect(seenCompileInputs).toHaveLength(2);
    const secondInput = seenCompileInputs[1]!;
    expect(secondInput.policy.predefinedMeasuresOnly).toBe(true);
    expect((secondInput.query as { measures: string[] }).measures).toEqual([
      `lucy_hive_demo_uat_rp_sql_fact.${HIVE_DETAIL_COUNT_MEASURE_NAME}`
    ]);

    const { worker, getCount } = makeCountingWorker();
    const res = await handleHiveMcpTool({
      tool: "lucy_query",
      connectionId: "uat_hive",
      compiledSql: compiled.sql,
      agentCompiledSql: compiled.agentCompiledSql,
      profilesByPhysicalTable: compiled.profilesByPhysicalTable,
      jdbcWorker: worker
    });
    expect(res.handled).toBe(true);
    if (!res.handled) return;
    expect(res.result.ok).toBe(true);
    expect(getCount()).toBe(1);
  });

  it("隔离替身: 丢弃 NOT / 丢弃强制谓词 / 篡改分组优先级 / 缺失分区谓词均 fail-closed 且 jdbcInvokeCount=0", async () => {
    const projectRoot = await createMinimalHiveProject();
    const profiles = new Map<string, HivePartitionProfile>([
      [
        "lucy_hive_demo.uat_rp_sql_fact",
        { status: "partitioned", keys: [{ name: "batch", position: 0, type: "string" }] }
      ]
    ]);
    const bareSql = `SELECT lucy_hive_demo_uat_rp_sql_fact.row_id AS row_id,
      COUNT(lucy_hive_demo_uat_rp_sql_fact.row_id) AS _lucy_detail_count
      FROM lucy_hive_demo.uat_rp_sql_fact AS lucy_hive_demo_uat_rp_sql_fact
      WHERE lucy_hive_demo_uat_rp_sql_fact.batch = '1'
      GROUP BY lucy_hive_demo_uat_rp_sql_fact.row_id
      LIMIT 50`;

    const forcedFilters = {
      or: [
        {
          and: [
            {
              field: "lucy_hive_demo_uat_rp_sql_fact.channel_name",
              op: "not_in" as const,
              values: ["GDT", "OCEAN"]
            }
          ]
        },
        {
          and: [
            {
              field: "lucy_hive_demo_uat_rp_sql_fact.account_id",
              op: "eq" as const,
              value: "xxxxx"
            }
          ]
        }
      ]
    };

    const badCompileCases: Array<{ name: string; sql: string; expectedReason: string }> = [
      {
        name: "dropped NOT",
        sql: `SELECT lucy_hive_demo_uat_rp_sql_fact.row_id FROM lucy_hive_demo.uat_rp_sql_fact AS lucy_hive_demo_uat_rp_sql_fact
              WHERE ((lucy_hive_demo_uat_rp_sql_fact.channel_name IN ('GDT', 'OCEAN')) OR (lucy_hive_demo_uat_rp_sql_fact.account_id = 'xxxxx'))
                AND lucy_hive_demo_uat_rp_sql_fact.batch = '1' LIMIT 50`,
        expectedReason: "hive_sql_forced_predicate_missing"
      },
      {
        name: "removed forced predicate",
        sql: `SELECT lucy_hive_demo_uat_rp_sql_fact.row_id FROM lucy_hive_demo.uat_rp_sql_fact AS lucy_hive_demo_uat_rp_sql_fact
              WHERE lucy_hive_demo_uat_rp_sql_fact.batch = '1' LIMIT 50`,
        expectedReason: "hive_sql_forced_predicate_missing"
      },
      {
        name: "altered grouping precedence (OR leaks outside AND)",
        sql: `SELECT lucy_hive_demo_uat_rp_sql_fact.row_id FROM lucy_hive_demo.uat_rp_sql_fact AS lucy_hive_demo_uat_rp_sql_fact
              WHERE NOT (lucy_hive_demo_uat_rp_sql_fact.channel_name IN ('GDT', 'OCEAN'))
                 OR lucy_hive_demo_uat_rp_sql_fact.account_id = 'xxxxx'
                AND lucy_hive_demo_uat_rp_sql_fact.batch = '1' LIMIT 50`,
        expectedReason: "hive_sql_forced_predicate_missing"
      }
    ];

    for (const tc of badCompileCases) {
      const { getCount } = makeCountingWorker();
      let idx = 0;
      const ctx = createProductionHiveContext({
        compile: async () => {
          idx += 1;
          return { ok: true, sql: idx === 1 ? bareSql : tc.sql, dialect: "hive", columns: [], plan: {}, durationMs: 1 };
        }
      });

      const compiled = await ctx.compiledSqlForCall({
        tool: "lucy_query",
        connectionId: "uat_hive",
        connection: TEST_HIVE_CONNECTION,
        projectRoot,
        args: {
          measures: [],
          dimensions: [{ field: "lucy_hive_demo_uat_rp_sql_fact.row_id" }],
          filters: [{ field: "lucy_hive_demo_uat_rp_sql_fact.batch", op: "eq", value: "1" }],
          limit: 50
        },
        authority: {
          physicalTables: ["lucy_hive_demo.uat_rp_sql_fact"],
          predefinedMeasuresOnly: true,
          forcedFilters
        },
        maxRows: 50
      });
      expect(compiled.ok, `case=${tc.name}`).toBe(false);
      if (!compiled.ok) {
        expect(compiled.reason, `case=${tc.name}`).toBe(tc.expectedReason);
      }
      expect(getCount(), `jdbcInvokeCount for ${tc.name}`).toBe(0);
    }

    // Missing partition predicate → partition gate fails closed with jdbcInvokeCount: 0
    const { worker, getCount } = makeCountingWorker();
    const missingPart = await handleHiveMcpTool({
      tool: "lucy_query",
      connectionId: "uat_hive",
      compiledSql: `SELECT lucy_hive_demo_uat_rp_sql_fact.row_id FROM lucy_hive_demo.uat_rp_sql_fact AS lucy_hive_demo_uat_rp_sql_fact
                    WHERE ((NOT (lucy_hive_demo_uat_rp_sql_fact.channel_name IN ('GDT', 'OCEAN'))) OR (lucy_hive_demo_uat_rp_sql_fact.account_id = 'xxxxx'))
                    LIMIT 50`,
      profilesByPhysicalTable: profiles,
      jdbcWorker: worker
    });
    expect(missingPart.handled).toBe(true);
    if (missingPart.handled) {
      expect(missingPart.result.ok).toBe(false);
      expect(missingPart.payload.reason).toBe("hive_partition_predicate_required");
      expect(missingPart.payload.jdbcInvokeCount).toBe(0);
    }
    expect(getCount()).toBe(0);
  });
});
