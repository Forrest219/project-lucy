import { mkdir, mkdtemp, rm, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import type { MysqlDetailConnectionOptions, MysqlResultField } from "./detail-fetch-mysql.js";

export type PlainMysqlDetailFixture = {
  projectRoot: string;
  manifestLogicalPath: string;
  overlayLogicalPath: string;
  manifestYaml: string;
  overlayYaml: string;
  cleanup: () => Promise<void>;
};

const FIXTURE_PROBE_ROW = [
  "8.0.36",
  "MySQL Community Server - GPL",
  "6f9f0d0e-3b0a-11ee-9a6a-0242ac120002",
  "tblu",
  "",
  "SYSTEM",
  "utf8mb4",
  "utf8mb4_0900_ai_ci"
];

const FIXTURE_METADATA_ROWS = [
  ["id", "bigint", "bigint", "YES", null, null, 0, null, 1],
  ["start_time", "date", "date", "YES", null, null, 0, null, 2],
  ["app_name", "varchar", "varchar(64)", "YES", null, null, 0, 64, 3],
  ["expr_flag", "varchar", "varchar(64)", "YES", null, null, 0, 64, 4]
];

export const FIXTURE_FIELDS: MysqlResultField[] = [
  { name: "start_time", columnType: 0x0a },
  { name: "app_name", columnType: 0xfd }
];

export const FIXTURE_ROWS: Array<Array<string | null>> = [
  ["2026-09-01", "A"],
  ["2026-09-01", "A"],
  ["2026-09-02", "B"],
  [null, null],
  [null, null]
];

/** Offline temp project root + synthetic ktx.yaml / manifest / overlay text. */
export async function createPlainMysqlDetailFixture(): Promise<PlainMysqlDetailFixture> {
  const projectRoot = await mkdtemp(path.join(os.tmpdir(), "lucy-mysql-raw-detail-"));
  await mkdir(path.join(projectRoot, ".ktx", "secrets"), { recursive: true });
  await writeFile(path.join(projectRoot, ".ktx", "secrets", "tblu-password"), "fixture-secret\n", "utf8");
  await writeFile(path.join(projectRoot, "ktx.yaml"), [
    "connections:",
    "  tblu:",
    "    driver: mysql",
    "    host: db.internal",
    "    port: 3307",
    "    database: tblu",
    "    username: lucy_readonly",
    "    password: file:.ktx/secrets/tblu-password",
    "    timezone: Asia/Shanghai",
    "    enabled_tables:",
    "      - tblu.qm_dau_weather_month",
    ""
  ].join("\n"), "utf8");
  const manifestYaml = [
    "tables:",
    "  qm:",
    "    table: tblu.qm_dau_weather_month",
    "    grain:",
    "      - id",
    "    columns:",
    "      - name: id",
    "        type: bigint",
    "        nullable: true",
    "      - name: start_time",
    "        type: date",
    "        nullable: true",
    "      - name: app_name",
    "        type: varchar(64)",
    "        nullable: true",
    "      - name: expr_flag",
    "        type: varchar(64)",
    "        expr: \"UPPER(app_name)\"",
    ""
  ].join("\n");
  const overlayYaml = [
    "columns:",
    "  - name: overlay_year",
    "    type: int",
    "    expr: \"YEAR(start_time)\"",
    ""
  ].join("\n");
  return {
    projectRoot,
    manifestLogicalPath: "semantic-layer/tblu/_schema/tblu.yaml",
    overlayLogicalPath: "semantic-layer/tblu/qm.yaml",
    manifestYaml,
    overlayYaml,
    cleanup: () => rm(projectRoot, { recursive: true, force: true })
  };
}

type StubCall = { phase: "execute" | "prepare" | "statement"; sql: string; values: unknown[] };
type StubOutcome = { fields?: Array<{ name: string; columnType: number }>; rows?: unknown[][] };

export type DeterministicMysqlConnectionStub = {
  createConnectionImpl: NonNullable<MysqlDetailConnectionOptions["createConnectionImpl"]>;
  options: Array<Record<string, unknown>>;
  calls: StubCall[];
  destroyed: number;
};

/** Deterministic mysql2 driver stub: no sockets, no network, fixed fields/rows. */
export function createDeterministicMysqlConnectionFactory(): DeterministicMysqlConnectionStub {
  const stub: DeterministicMysqlConnectionStub = {
    createConnectionImpl: (() => undefined) as unknown as NonNullable<
      MysqlDetailConnectionOptions["createConnectionImpl"]
    >,
    options: [],
    calls: [],
    destroyed: 0
  };

  const emitOutcome = (
    outcome: StubOutcome,
    emit: (event: string, ...args: unknown[]) => void
  ): void => {
    if (outcome.fields) emit("fields", outcome.fields);
    for (const row of outcome.rows ?? []) emit("result", row);
    emit("end");
  };

  const defaultOutcome = (call: StubCall, connectionOptions: Record<string, unknown>): StubOutcome => {
    if (call.phase === "prepare") return {};
    if (call.sql.startsWith("SELECT VERSION()")) {
      const configured = typeof connectionOptions.timezone === "string" ? connectionOptions.timezone : "";
      const timeZone = configured === "" || configured === "local" ? "SYSTEM" : configured;
      const probeRow = FIXTURE_PROBE_ROW.map((value, index) => (index === 5 ? timeZone : value));
      return {
        fields: probeRow.map((_, index) => ({ name: `p${index}`, columnType: 0xfd })),
        rows: [probeRow]
      };
    }
    if (call.sql.startsWith("SELECT ? AS `lucy_param_probe`")) {
      return { fields: [{ name: "lucy_param_probe", columnType: 0xfd }], rows: [["lucy-param-probe"]] };
    }
    if (call.sql.includes("information_schema.COLUMNS")) {
      return {
        fields: FIXTURE_METADATA_ROWS[0]!.map((_, index) => ({ name: `m${index}`, columnType: 0xfd })),
        rows: FIXTURE_METADATA_ROWS
      };
    }
    return { fields: FIXTURE_FIELDS, rows: FIXTURE_ROWS };
  };

  const factory = ((connectionOptions: Record<string, unknown>) => {
    const options = connectionOptions;
    stub.options.push(options);
    const listeners: Record<string, Array<(...args: unknown[]) => void>> = {};
    const on = (event: string, handler: (...args: unknown[]) => void) => {
      (listeners[event] ??= []).push(handler);
    };
    const emit = (event: string, ...args: unknown[]) => {
      for (const handler of [...(listeners[event] ?? [])]) handler(...args);
    };
    const command = (call: StubCall) => {
      const commandListeners: Record<string, Array<(...args: unknown[]) => void>> = {};
      const c = {
        on(event: string, handler: (...args: unknown[]) => void) {
          (commandListeners[event] ??= []).push(handler);
          return c;
        }
      };
      const emitCommand = (event: string, ...args: unknown[]) => {
        for (const handler of [...(commandListeners[event] ?? [])]) handler(...args);
      };
      queueMicrotask(() => emitOutcome(defaultOutcome(call, options), emitCommand));
      return c;
    };
    const connection = {
      on,
      once(event: string, handler: (...args: unknown[]) => void) {
        const wrapped = (...args: unknown[]) => {
          listeners[event] = (listeners[event] ?? []).filter((item) => item !== wrapped);
          handler(...args);
        };
        on(event, wrapped);
      },
      destroy() {
        stub.destroyed += 1;
      },
      execute(executeOptions: Record<string, unknown>) {
        const call: StubCall = {
          phase: "execute",
          sql: String(executeOptions.sql),
          values: Array.isArray(executeOptions.values) ? executeOptions.values as unknown[] : []
        };
        stub.calls.push(call);
        return command(call);
      },
      prepare(sql: string, callback: (err: unknown, statement?: unknown) => void) {
        const call: StubCall = { phase: "prepare", sql: String(sql), values: [] };
        stub.calls.push(call);
        queueMicrotask(() => {
          callback(null, {
            execute(parameters: ReadonlyArray<unknown>) {
              const statementCall: StubCall = {
                phase: "statement",
                sql: call.sql,
                values: Array.isArray(parameters) ? [...parameters] : []
              };
              stub.calls.push(statementCall);
              return command(statementCall);
            }
          });
        });
      }
    };
    queueMicrotask(() => emit("connect"));
    return connection;
  }) as unknown as DeterministicMysqlConnectionStub["createConnectionImpl"];
  stub.createConnectionImpl = factory;
  return stub;
}
