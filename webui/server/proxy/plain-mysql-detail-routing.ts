import { splitCatalogDatabase } from "../catalog-database.js";
import type { ConnectionInfo } from "../model.js";

type RouteConnection = Pick<
  ConnectionInfo,
  "id" | "origin" | "driver" | "engine" | "wireProtocol" | "database" | "enabledTables"
>;

export type PlainMysqlRouteFailure =
  | "connection_database_invalid"
  | "physical_source_invalid"
  | "source_not_enabled"
  | "config_conflict";

export type PlainMysqlConnectionFamily =
  | { status: "not_applicable" }
  | { status: "unavailable"; reason: Extract<PlainMysqlRouteFailure, "connection_database_invalid" | "config_conflict"> }
  | { status: "ok"; database: string };

export type PlainMysqlDetailRoute =
  | { status: "not_applicable" }
  | { status: "unavailable"; reason: PlainMysqlRouteFailure }
  | { status: "ok"; database: string; table: string; physicalTable: string };

const IDENTIFIER = /^[A-Za-z_$][A-Za-z0-9_$]*$/;

function normalized(value: unknown): string {
  return typeof value === "string" ? value.trim().toLowerCase() : "";
}

function normalizeEngine(value: string): string {
  const token = normalized(value);
  if (token === "apache-doris") return "doris";
  if (token === "starrocks-mysql") return "starrocks";
  return token;
}

function normalizeProtocol(value: string): string {
  const token = normalized(value);
  return token === "mysql-wire" ? "mysql" : token;
}

/** Collect every explicitly configured declaration for the given keys. */
function explicitDeclarations(
  raw: Record<string, unknown> | undefined,
  keys: readonly string[]
): { values: string[]; invalid: boolean } {
  const values: string[] = [];
  if (!raw) return { values, invalid: false };
  for (const key of keys) {
    if (!Object.prototype.hasOwnProperty.call(raw, key)) continue;
    const value = raw[key];
    if (value === undefined || value === null) continue;
    if (typeof value !== "string") return { values, invalid: true };
    const trimmed = value.trim();
    if (trimmed) values.push(trimmed);
  }
  return { values, invalid: false };
}

/**
 * Classify whether a connection is a plain single-database MySQL candidate.
 *
 * Explicit Doris/StarRocks/other engines and legacy `catalog.database` scopes
 * are not applicable and stay on their existing routes. Conflicting signals on
 * a driver=mysql connection are a candidate with an explicit configuration
 * failure — they must never silently fall back to grouped detail rows.
 */
export function classifyPlainMysqlConnectionFamily(
  connection: RouteConnection,
  rawConnection?: Record<string, unknown>
): PlainMysqlConnectionFamily {
  if (connection.origin === "hive") return { status: "not_applicable" };

  const driver = normalized(rawConnection?.driver ?? connection.driver);
  if (driver !== "mysql") return { status: "not_applicable" };

  const rawEngine = explicitDeclarations(rawConnection, ["engine", "dialect", "database_engine"]);
  const rawProtocol = explicitDeclarations(rawConnection, ["wire_protocol", "protocol"]);
  const engines = new Set(rawEngine.values.map(normalizeEngine));
  const protocols = new Set(rawProtocol.values.map(normalizeProtocol));
  if (connection.wireProtocol) protocols.add(normalizeProtocol(connection.wireProtocol));
  if (rawEngine.invalid || rawProtocol.invalid || engines.size > 1 || protocols.size > 1) {
    return { status: "unavailable", reason: "config_conflict" };
  }
  const engine = engines.size ? [...engines][0] : connection.engine && normalizeEngine(connection.engine);
  if (engine === "doris" || engine === "starrocks") {
    if (!rawConnection || engines.size) return { status: "not_applicable" };
  }
  if ((engine && engine !== "mysql") || (protocols.size && !protocols.has("mysql"))) {
    return { status: "unavailable", reason: "config_conflict" };
  }

  const database = typeof connection.database === "string" ? connection.database.trim() : "";
  if (!database || splitCatalogDatabase(database)) {
    // Without a configured single database (or with legacy Doris/external
    // catalog `catalog.database` scope) this is not a plain MySQL candidate.
    return { status: "not_applicable" };
  }
  if (!IDENTIFIER.test(database)) {
    return { status: "unavailable", reason: "connection_database_invalid" };
  }
  return { status: "ok", database };
}

/**
 * Resolve only an already authorized, publication-bound plain MySQL source.
 * Requires exact `database.table` equality with the configured single database
 * and the enabled table set; never matches a suffix or another database.
 */
export function resolvePlainMysqlDetailRoute(
  connection: RouteConnection,
  physicalTable: string,
  rawConnection?: Record<string, unknown>
): PlainMysqlDetailRoute {
  const family = classifyPlainMysqlConnectionFamily(connection, rawConnection);
  if (family.status === "not_applicable") return { status: "not_applicable" };
  if (family.status === "unavailable") return { status: "unavailable", reason: family.reason };

  const identifiers = typeof physicalTable === "string" ? physicalTable.split(".") : [];
  if (identifiers.length !== 2 || identifiers.some((part) => !IDENTIFIER.test(part))) {
    return { status: "unavailable", reason: "physical_source_invalid" };
  }
  if (identifiers[0] !== family.database) {
    return { status: "unavailable", reason: "source_not_enabled" };
  }
  if (!connection.enabledTables.includes(physicalTable)) {
    return { status: "unavailable", reason: "source_not_enabled" };
  }
  return {
    status: "ok",
    database: family.database,
    table: identifiers[1]!,
    physicalTable
  };
}
