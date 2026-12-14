import { splitCatalogDatabase } from "../catalog-database.js";
import type { ConnectionInfo } from "../model.js";

type RouteConnection = Pick<ConnectionInfo, "id" | "origin" | "driver" | "engine" | "wireProtocol" | "database" | "enabledTables">;

export type PlainDorisDetailRoute =
  | { status: "not_applicable" }
  | { status: "unavailable"; reason: "connection_database_invalid" | "physical_source_invalid" | "catalog_mismatch" | "source_not_enabled" }
  | { status: "ok"; kind: "external_catalog"; catalog: string; schema: string }
  | { status: "ok"; kind: "native_doris"; schema: string };

const IDENTIFIER = /^[A-Za-z_$][A-Za-z0-9_$]*$/;
const normalized = (value: string | undefined): string => value?.trim().toLowerCase() ?? "";

/** Resolve only an already authorized, publication-bound plain physical source.
 * A connection's default schema is not a restriction on its enabled sources.
 * Legacy mysql/catalog.database is retained; plain mysql/database is NOT Doris.
 * An unavailable supported family must fail, never return grouped detail rows. */
export function resolvePlainDorisDetailRoute(
  connection: RouteConnection,
  physicalTable: string
): PlainDorisDetailRoute {
  const engine = normalized(connection.engine);
  const driver = normalized(connection.driver);
  const explicitDoris = engine === "doris" || engine === "apache-doris";
  const wire = connection.wireProtocol ?? (["mysql", "doris", "apache-doris"].includes(driver) ? "mysql" : "unknown");
  if (connection.origin === "hive" || wire !== "mysql" || !["mysql", "doris", "apache-doris"].includes(driver)
    || (!explicitDoris && engine !== "mysql" && engine !== "")) return { status: "not_applicable" };

  const scope = splitCatalogDatabase(connection.database);
  if (!scope && !explicitDoris) return { status: "not_applicable" };
  if (!scope && !IDENTIFIER.test(connection.database?.trim() ?? "")) {
    return { status: "unavailable", reason: "connection_database_invalid" };
  }

  const identifiers = physicalTable.split(".");
  if (identifiers.some((part) => !IDENTIFIER.test(part))
    || (scope ? ![2, 3].includes(identifiers.length) : identifiers.length !== 2)) {
    return { status: "unavailable", reason: "physical_source_invalid" };
  }
  if (scope && identifiers.length === 3 && identifiers[0] !== scope.catalog) {
    return { status: "unavailable", reason: "catalog_mismatch" };
  }
  // Exact publication identity remains bound to the current enabled set. Do
  // not broaden this to an unqualified table-name or default-schema match.
  if (!connection.enabledTables.includes(physicalTable)) {
    return { status: "unavailable", reason: "source_not_enabled" };
  }
  const schema = identifiers.at(-2)!;
  return scope
    ? { status: "ok", kind: "external_catalog", catalog: scope.catalog, schema }
    : { status: "ok", kind: "native_doris", schema };
}
