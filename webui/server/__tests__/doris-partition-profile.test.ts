import { readFileSync } from "node:fs";
import path from "node:path";
import { describe, expect, it, vi } from "vitest";
import {
  DORIS_PARTITION_PROFILE_STATEMENT_TIMEOUT_MS,
  parseDorisDdlPartitionProfile,
  readPartitionProfile
} from "../hive/doris-partition-profile";
import type { SqlResult } from "../ktx";

const fixtures = path.join(__dirname, "fixtures", "doris-show-create");

function ddl(name: string): string {
  return readFileSync(path.join(fixtures, `${name}.sql`), "utf8");
}

type SessionDeps = Parameters<typeof readPartitionProfile>[0];

/** One-shot session stub whose single `run` answer is programmed by the test. */
function sessionOf(
  runImpl: (sql: string, options?: { timeoutMs?: number }) => Promise<SqlResult>
): SessionDeps {
  const run = vi.fn(runImpl);
  return { run } as unknown as SessionDeps;
}

function okResult(rows: unknown[][]): SqlResult {
  return {
    ok: true,
    exitCode: 0,
    stdout: "",
    stderr: "",
    latencyMs: 1,
    command: "mysql SHOW",
    args: [],
    json: { headers: ["Table", "Create Table"], rows }
  };
}

function failedResult(stderr: string, errno?: number): SqlResult {
  const error = new Error(stderr) as Error & { errno?: number };
  if (errno !== undefined) error.errno = errno;
  return {
    ok: false,
    exitCode: 1,
    stdout: "",
    stderr,
    latencyMs: 1,
    command: "mysql SHOW",
    args: [],
    json: null,
    error
  } as SqlResult & { error?: Error };
}

describe("REQ-0222 DDL partition profile (SC-01)", () => {
  it("single-level dt fixture → partitioned with ordered keys", () => {
    const profile = parseDorisDdlPartitionProfile(ddl("hive-partitioned-single-dt"));
    expect(profile).toEqual({
      status: "partitioned",
      keys: [{ name: "dt", position: 0, type: "string" }]
    });
  });

  it("unpartitioned fixture → unpartitioned", () => {
    const profile = parseDorisDdlPartitionProfile(ddl("hive-unpartitioned"));
    expect(profile).toEqual({ status: "unpartitioned", keys: [] });
  });

  it("two-level dt,hh fixture keeps order", () => {
    const profile = parseDorisDdlPartitionProfile(ddl("hive-partitioned-two-level-dt-hh"));
    expect(profile).toEqual({
      status: "partitioned",
      keys: [
        { name: "dt", position: 0, type: "string" },
        { name: "hh", position: 1, type: "string" }
      ]
    });
  });

  it("backtick-escaped names and parenthesized comments keep keys intact", () => {
    const profile = parseDorisDdlPartitionProfile(ddl("hive-column-comment-with-parens"));
    expect(profile).toEqual({
      status: "partitioned",
      keys: [{ name: "dt`x", position: 0, type: "int" }]
    });
  });

  it("PARTITIONED BY text inside string literals is ignored", () => {
    const profile = parseDorisDdlPartitionProfile(ddl("hive-fake-partitioned-by-in-strings"));
    expect(profile).toEqual({
      status: "partitioned",
      keys: [{ name: "dt", position: 0, type: "string" }]
    });
  });

  it("empty partitioned table (no partition rows) stays partitioned", () => {
    const ddlText =
      "CREATE TABLE `t`(`c` int)\nPARTITIONED BY (`dt` string)\nROW FORMAT SERDE 'x'\nSTORED AS PARQUET";
    const profile = parseDorisDdlPartitionProfile(ddlText);
    expect(profile).toEqual({
      status: "partitioned",
      keys: [{ name: "dt", position: 0, type: "string" }]
    });
  });

  it("missing type defaults through buildHivePartitionProfile", () => {
    const profile = parseDorisDdlPartitionProfile(
      "CREATE TABLE `t`(`c` int)\nPARTITIONED BY (`dt`)\nROW FORMAT SERDE 'x'"
    );
    expect(profile).toEqual({
      status: "partitioned",
      keys: [{ name: "dt", position: 0, type: "string" }]
    });
  });
});

describe("REQ-0222 DDL edge cases (SC-02)", () => {
  it("non-hive-shaped DDL (iceberg style PARTITION BY) → unknown", () => {
    const profile = parseDorisDdlPartitionProfile(ddl("non-hive-iceberg-style"));
    expect(profile).toEqual({ status: "unknown", keys: [] });
  });

  it("empty output → unknown", () => {
    const profile = parseDorisDdlPartitionProfile(ddl("empty-output"));
    expect(profile).toEqual({ status: "unknown", keys: [] });
  });

  it("unbalanced parentheses → unknown", () => {
    const profile = parseDorisDdlPartitionProfile(
      "CREATE TABLE `t`(`c` int)\nPARTITIONED BY (`dt` string\nROW FORMAT SERDE 'x'"
    );
    expect(profile).toEqual({ status: "unknown", keys: [] });
  });

  it("duplicate key names → unknown", () => {
    const profile = parseDorisDdlPartitionProfile(
      "CREATE TABLE `t`(`c` int)\nPARTITIONED BY (`dt` string, `dt` int)\nROW FORMAT SERDE 'x'"
    );
    expect(profile).toEqual({ status: "unknown", keys: [] });
  });

  it("null/blank DDL → unknown", () => {
    expect(parseDorisDdlPartitionProfile(null)).toEqual({ status: "unknown", keys: [] });
    expect(parseDorisDdlPartitionProfile("   ")).toEqual({ status: "unknown", keys: [] });
  });
});

describe("REQ-0222 readPartitionProfile statement handling (SC-01/SC-02)", () => {
  const target = { catalog: "hive", db: "dw", table: "detail_dt" };

  it("issues the whitelisted SHOW CREATE TABLE and parses a partitioned answer", async () => {
    const run = vi.fn(async (sql: string) => {
      expect(sql).toBe("SHOW CREATE TABLE `hive`.`dw`.`detail_dt`");
      return okResult([["detail_dt", ddl("hive-partitioned-single-dt")]]);
    });
    const deps = { run } as unknown as SessionDeps;
    const result = await readPartitionProfile(deps, target, 8000);
    expect(result.ok).toBe(true);
    if (result.ok) {
      expect(result.profile).toEqual({
        status: "partitioned",
        keys: [{ name: "dt", position: 0, type: "string" }]
      });
    }
    expect(run).toHaveBeenCalledOnce();
  });

  it("driver permission failure (errno 1142/1044) → unknown, never throws", async () => {
    const deps = sessionOf(async () => failedResult("SELECT command denied to user", 1142));
    const result = await readPartitionProfile(deps, target, 8000);
    expect(result).toEqual({
      ok: false,
      reason: "statement_failed",
      detail: "SELECT command denied to user"
    });
  });

  it("driver generic failure → unknown with reason, never throws", async () => {
    const deps = sessionOf(async () => failedResult("Unknown database 'hive'"));
    const result = await readPartitionProfile(deps, target, 8000);
    expect(result).toEqual({
      ok: false,
      reason: "statement_failed",
      detail: "Unknown database 'hive'"
    });
  });

  it("timeout failure → unknown with timeout reason", async () => {
    const deps = sessionOf(async () => failedResult("Catalog connection/query timed out"));
    const result = await readPartitionProfile(deps, target, 8000);
    expect(result).toEqual({
      ok: false,
      reason: "statement_timeout",
      detail: "Catalog connection/query timed out"
    });
  });

  it("thrown runner error → unknown with reason, never throws", async () => {
    const deps = sessionOf(async () => {
      throw new Error("ER_ACCESS_DENIED_ERROR");
    });
    const result = await readPartitionProfile(deps, target, 8000);
    expect(result).toEqual({
      ok: false,
      reason: "statement_failed",
      detail: "ER_ACCESS_DENIED_ERROR"
    });
  });

  it("statement timeout budget passed to the session run", async () => {
    const run = vi.fn(async (_sql: string, options?: { timeoutMs?: number }) => {
      expect(options?.timeoutMs).toBe(8000);
      return failedResult("timed out");
    });
    const deps = { run } as unknown as SessionDeps;
    const result = await readPartitionProfile(deps, target, 8000);
    expect(result.ok).toBe(false);
    if (!result.ok) expect(result.reason).toBe("statement_timeout");
  });

  it("aborted signal never invokes the driver", async () => {
    const controller = new AbortController();
    controller.abort();
    const run = vi.fn(async () => okResult([["detail_dt", ddl("hive-partitioned-single-dt")]]));
    const deps = { run } as unknown as SessionDeps;
    const result = await readPartitionProfile(deps, target, 8000, controller.signal);
    expect(result).toEqual({
      ok: false,
      reason: "signal_aborted",
      detail: "aborted before the statement was issued"
    });
    expect(run).not.toHaveBeenCalled();
  });

  it("signal aborted mid-flight → unknown", async () => {
    const controller = new AbortController();
    const run = vi.fn(async () => {
      controller.abort();
      return okResult([["detail_dt", ddl("hive-partitioned-single-dt")]]);
    });
    const deps = { run } as unknown as SessionDeps;
    const result = await readPartitionProfile(deps, target, 8000, controller.signal);
    expect(result).toEqual({
      ok: false,
      reason: "signal_aborted",
      detail: "aborted while the statement was in flight"
    });
  });

  it("exports the frozen 8000ms default statement timeout", () => {
    expect(DORIS_PARTITION_PROFILE_STATEMENT_TIMEOUT_MS).toBe(8000);
  });

  it("default timeout applies when budget omitted", async () => {
    const run = vi.fn(async (_sql: string, options?: { timeoutMs?: number }) => {
      expect(options?.timeoutMs).toBe(8000);
      return okResult([["dim_sim_001_stat_i_d", ddl("hive-unpartitioned")]]);
    });
    const deps = { run } as unknown as SessionDeps;
    const result = await readPartitionProfile(deps, target);
    expect(result.ok).toBe(true);
    if (result.ok) expect(result.profile).toEqual({ status: "unpartitioned", keys: [] });
  });
});

describe("REQ-0222 R1 backticked identifiers never count as DDL structure", () => {
  it("table name containing `partitioned by` on an unpartitioned table → unpartitioned", () => {
    const profile = parseDorisDdlPartitionProfile(
      "CREATE TABLE `x partitioned by y`(`c` int)\nROW FORMAT SERDE 'x'\nSTORED AS PARQUET"
    );
    expect(profile).toEqual({ status: "unpartitioned", keys: [] });
  });

  it("table name containing `partitioned by` on a partitioned table keeps the real keys", () => {
    const profile = parseDorisDdlPartitionProfile(
      "CREATE TABLE `x partitioned by y`(`c` int)\nPARTITIONED BY (`dt` string)\nROW FORMAT SERDE 'x'"
    );
    expect(profile).toEqual({
      status: "partitioned",
      keys: [{ name: "dt", position: 0, type: "string" }]
    });
  });

  it("escaped backtick and paren inside an identifier stay masked", () => {
    const profile = parseDorisDdlPartitionProfile(
      "CREATE TABLE `t`` partitioned by (`(`c` int)\nROW FORMAT SERDE 'x'"
    );
    expect(profile).toEqual({ status: "unpartitioned", keys: [] });
  });

  it("identifier holding a single quote does not open a string literal", () => {
    const profile = parseDorisDdlPartitionProfile(
      "CREATE TABLE `it's`(`c` int)\nPARTITIONED BY (`dt` string)\nROW FORMAT SERDE 'x'"
    );
    expect(profile).toEqual({
      status: "partitioned",
      keys: [{ name: "dt", position: 0, type: "string" }]
    });
  });
});
