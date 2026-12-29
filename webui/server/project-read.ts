/**
 * Lightweight project root / ktx.yaml connection reader.
 *
 * Kept free of the write/audit/permission module graph so short-lived helper
 * processes (the diagnostic collector worker) can resolve the project and read
 * its connection list without loading Fastify routes, the ACL compiler or the
 * audit store. `project.ts` re-exports these functions; callers keep using
 * `./project.js` unchanged.
 */
import { access } from "node:fs/promises";
import path from "node:path";
import { readCatalogYaml } from "./catalog-yaml-cache";
import { resolveMcpEndpoint } from "./runtime-config";
import type { ConnectionInfo, ProjectInfo } from "./model";
import { schemaInferredFromEnabledTable } from "../src/lib/enabled-table-identity.js";
import { ProjectError } from "./project-error.js";

export { ProjectError } from "./project-error.js";

export type ProjectOptions = {
  projectRoot?: string;
  argv?: string[];
  cwd?: string;
  env?: NodeJS.ProcessEnv;
};

export function valueAsRecord(value: unknown): Record<string, unknown> {
  return value && typeof value === "object" && !Array.isArray(value) ? (value as Record<string, unknown>) : {};
}

export function stringArray(value: unknown): string[] {
  return Array.isArray(value) ? value.filter((item): item is string => typeof item === "string") : [];
}

export function passwordSource(value: unknown): ConnectionInfo["passwordSource"] | undefined {
  if (typeof value !== "string" || value.length === 0) {
    return undefined;
  }
  if (value.startsWith("file:")) {
    return "file";
  }
  if (value.startsWith("env:") || value.includes("${")) {
    return "env";
  }
  return "inline";
}

export function normalizedString(value: unknown): string | undefined {
  return typeof value === "string" && value.trim() ? value.trim().toLowerCase() : undefined;
}

export function displayString(value: unknown): string | undefined {
  if (typeof value === "string") {
    const trimmed = value.trim();
    return trimmed.length > 0 ? trimmed : undefined;
  }
  if (typeof value === "number" && Number.isFinite(value)) {
    return String(value);
  }
  return undefined;
}

export function connectionEngine(conn: Record<string, unknown>): string | undefined {
  const explicit = normalizedString(conn.engine ?? conn.dialect ?? conn.database_engine);
  const driver = normalizedString(conn.driver);
  if (explicit) return explicit;
  if (!driver) return undefined;
  if (["doris", "apache-doris"].includes(driver)) return "doris";
  if (["starrocks", "starrocks-mysql"].includes(driver)) return "starrocks";
  if (driver.includes("postgres")) return "postgres";
  if (driver.includes("mysql")) return "mysql";
  if (driver.includes("clickhouse")) return "clickhouse";
  if (driver.includes("duckdb")) return "duckdb";
  return driver;
}

export function wireProtocol(conn: Record<string, unknown>, engine?: string): ConnectionInfo["wireProtocol"] {
  const explicit = normalizedString(conn.wire_protocol ?? conn.protocol);
  if (explicit === "mysql" || explicit === "mysql-wire") return "mysql";
  if (explicit === "postgres" || explicit === "postgresql") return "postgres";
  if (explicit === "sqlserver" || explicit === "mssql") return "sqlserver";
  if (explicit === "oracle") return "oracle";
  if (explicit === "clickhouse") return "clickhouse";
  if (explicit === "duckdb") return "duckdb";
  if (explicit === "native") return "native";
  const driver = normalizedString(conn.driver);
  if (engine === "doris" || engine === "starrocks") return "mysql";
  if (driver?.includes("mysql")) return "mysql";
  if (driver?.includes("postgres")) return "postgres";
  if (driver?.includes("sqlserver") || driver?.includes("mssql")) return "sqlserver";
  if (driver?.includes("oracle")) return "oracle";
  if (driver?.includes("clickhouse")) return "clickhouse";
  if (driver?.includes("duckdb")) return "duckdb";
  return "unknown";
}

export function booleanValue(value: unknown): boolean | undefined {
  if (typeof value === "boolean") return value;
  if (typeof value === "string") {
    const normalized = value.trim().toLowerCase();
    if (["true", "yes", "1"].includes(normalized)) return true;
    if (["false", "no", "0"].includes(normalized)) return false;
  }
  return undefined;
}

async function hasKtxYaml(dir: string): Promise<boolean> {
  try {
    await access(path.join(dir, "ktx.yaml"));
    return true;
  } catch {
    return false;
  }
}

async function findProjectRoot(start: string): Promise<string> {
  let current = path.resolve(start);
  while (true) {
    if (await hasKtxYaml(current)) {
      return current;
    }
    const parent = path.dirname(current);
    if (parent === current) {
      throw new ProjectError(`Could not find ktx.yaml from ${start}`);
    }
    current = parent;
  }
}

function projectArg(argv: string[]): string | undefined {
  const index = argv.indexOf("--project");
  if (index >= 0) {
    return argv[index + 1];
  }
  const inline = argv.find((arg) => arg.startsWith("--project="));
  return inline?.slice("--project=".length);
}

/** The HTTP shell may need to check access policy before ktx.yaml is seeded. */
export function configuredProjectRoot(options: ProjectOptions = {}): string | undefined {
  const argv = options.argv ?? process.argv.slice(2);
  const env = options.env ?? process.env;
  const explicit = options.projectRoot ?? projectArg(argv) ?? env.KTX_PROJECT_ROOT;
  return explicit ? path.resolve(explicit) : undefined;
}

export async function resolveProjectRoot(options: ProjectOptions = {}): Promise<string> {
  const root = configuredProjectRoot(options);
  if (root) {
    if (!(await hasKtxYaml(root))) {
      throw new ProjectError(`Project root ${root} does not contain ktx.yaml`);
    }
    return root;
  }
  return findProjectRoot(options.cwd ?? process.cwd());
}

export async function readProject(projectRoot: string): Promise<ProjectInfo> {
  const config = valueAsRecord(await readCatalogYaml(path.join(projectRoot, "ktx.yaml")));
  const connectionsConfig = valueAsRecord(config.connections);
  const connections: ConnectionInfo[] = Object.entries(connectionsConfig).map(([id, raw]) => {
    const conn = valueAsRecord(raw);
    const driverName = normalizedString(conn.driver);
    const explicitSchemas = driverName === "athena" ? stringArray(conn.databases) : stringArray(conn.schemas);
    const enabledTables = stringArray(conn.enabled_tables);
    const enabledSchemas = driverName === "athena"
      ? []
      : enabledTables
          .map((table) => schemaInferredFromEnabledTable(table))
          .filter((schema): schema is string => Boolean(schema));
    const schemas = Array.from(new Set([...explicitSchemas, ...enabledSchemas])).sort();
    const engine = connectionEngine(conn);
    const readOnlyExpected = booleanValue(conn.readonly ?? conn.read_only ?? conn.readOnly) ?? true;
    const isSqlServer = driverName === "sqlserver" || driverName === "mssql";
    const isClickhouse = driverName === "clickhouse";
    return {
      id,
      ...((conn.internal === true || conn.enabled === false || (conn.purpose != null && conn.purpose !== "business"))
        ? { excludedFromBusinessCatalog: true } : {}),
      driver: typeof conn.driver === "string" ? conn.driver : undefined,
      engine,
      wireProtocol: wireProtocol(conn, engine),
      r1Target: booleanValue(conn.r1_target ?? conn.r1Target) ?? engine === "doris",
      readOnlyExpected,
      ...(isSqlServer
        ? {
            encrypt: booleanValue(conn.encrypt) ?? true,
            trustServerCertificate:
              booleanValue(conn.trustServerCertificate ?? conn.trust_server_certificate) ?? false
          }
        : {}),
      ...(isClickhouse && booleanValue(conn.ssl) !== undefined
        ? { ssl: booleanValue(conn.ssl) }
        : {}),
      passwordSource: passwordSource(conn.password),
      host: displayString(conn.host),
      port: displayString(conn.port),
      database: displayString(
        driverName === "sqlite" || driverName === "duckdb"
          ? (conn.path ?? conn.database ?? conn.db ?? conn.dbname)
          : (conn.database ?? conn.db ?? conn.dbname)
      ),
      schemas,
      enabledTables
    };
  });

  return {
    root: projectRoot,
    connections,
    ktxAvailable: true,
    mcpEndpoint: resolveMcpEndpoint()
  };
}
