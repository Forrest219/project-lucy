import { createHash } from "node:crypto";
import { lstat, readFile } from "node:fs/promises";
import path from "node:path";
import { parse } from "yaml";
import { stableJson } from "../config-digest.js";
import { safeReadSecretPasswordBytesIfExists, ForbiddenPathError } from "../fs-safe.js";
import type { ConnectionInfo } from "../model.js";
import type { DetailExecutionUnsupportedOptionKey } from "./detail-execution-diagnostics.js";
import { classifyPlainMysqlConnectionFamily } from "./plain-mysql-detail-routing.js";

export type PlainMysqlTlsConfig = {
  ca?: Buffer;
  cert?: Buffer;
  key?: Buffer;
  minVersion?: string;
  maxVersion?: string;
  rejectUnauthorized: true;
  servername: string;
};

export type PlainMysqlConnectionSnapshot = {
  connectionId: string;
  physicalTable: string;
  database: string;
  table: string;
  host: string;
  port: number;
  user: string;
  password: string;
  ssl: PlainMysqlTlsConfig | null;
  charset?: string;
  timezone?: string;
  digest: string;
};

export type PlainMysqlConnectionSnapshotResult =
  | { status: "ok"; snapshot: PlainMysqlConnectionSnapshot }
  | { status: "not_applicable" }
  | {
      status: "unavailable";
      reason:
        | "connection_database_invalid"
        | "physical_source_invalid"
        | "source_not_enabled"
        | "config_conflict"
        | "config_invalid"
        | "config_drift"
        | "unsupported_option"
        | "file_ref_missing"
        | "env_ref_missing";
      /** Controlled option-key enum, only when reason is `unsupported_option`. */
      optionKey?: DetailExecutionUnsupportedOptionKey;
    };

const IDENTIFIER = /^[A-Za-z_$][A-Za-z0-9_$]*$/;
const SUPPORTED_TLS_KEYS = new Set([
  "ssl", "tls", "sslmode", "ssl_mode",
  "ssl_ca", "ssl_cert", "ssl_key", "ca", "cert", "key",
  "rejectUnauthorized", "ssl_reject_unauthorized", "minVersion", "maxVersion",
  "ssl_min_version", "ssl_max_version"
]);
const UNSUPPORTED_TRANSPORT_KEYS = ["socket", "socket_path", "url", "dsn", "insecure"] as const;

/** Static controlled IANA timezone map (no-DST fixed offsets only). Case-sensitive. */
const CONTROLLED_IANA_TIMEZONE_MAP: ReadonlyMap<string, string> = new Map([
  ["UTC", "Z"],
  ["Etc/UTC", "Z"],
  ["Asia/Shanghai", "+08:00"],
  ["Asia/Hong_Kong", "+08:00"],
  ["Asia/Macau", "+08:00"],
  ["Asia/Taipei", "+08:00"],
  ["Asia/Singapore", "+08:00"],
  ["Asia/Kuala_Lumpur", "+08:00"],
  ["Asia/Tokyo", "+09:00"],
  ["Asia/Seoul", "+09:00"],
  ["Asia/Kolkata", "+05:30"],
  ["Asia/Calcutta", "+05:30"]
]);

function transportOptionKey(key: (typeof UNSUPPORTED_TRANSPORT_KEYS)[number]): DetailExecutionUnsupportedOptionKey {
  return key === "socket" || key === "socket_path" ? "socket" : key;
}

function unsupportedOption(optionKey: DetailExecutionUnsupportedOptionKey): PlainMysqlConnectionSnapshotResult {
  return { status: "unavailable", reason: "unsupported_option", optionKey };
}

function record(value: unknown): value is Record<string, unknown> {
  return Boolean(value) && typeof value === "object" && !Array.isArray(value);
}

function normalizedString(value: unknown): string | undefined {
  return typeof value === "string" && value.trim() ? value.trim() : undefined;
}

function sha256(value: string | Buffer): string {
  return createHash("sha256").update(value).digest("hex");
}

function buildRouteConnection(
  connectionId: string,
  raw: Record<string, unknown>
): Pick<ConnectionInfo, "id" | "origin" | "driver" | "engine" | "wireProtocol" | "database" | "enabledTables"> {
  const driver = normalizedString(raw.driver)?.toLowerCase();
  const explicitEngine = normalizedString(raw.engine ?? raw.dialect ?? raw.database_engine)?.toLowerCase();
  const engine = explicitEngine ?? (driver === "mysql" ? "mysql" : driver);
  const explicitWire = normalizedString(raw.wire_protocol ?? raw.protocol)?.toLowerCase();
  const wireProtocol: ConnectionInfo["wireProtocol"] =
    explicitWire === "mysql" || explicitWire === "mysql-wire"
      ? "mysql"
      : explicitWire === "postgres" || explicitWire === "postgresql"
        ? "postgres"
        : explicitWire === "sqlserver" || explicitWire === "mssql"
          ? "sqlserver"
          : explicitWire === "oracle"
            ? "oracle"
            : explicitWire === "clickhouse"
              ? "clickhouse"
              : explicitWire === "duckdb"
                ? "duckdb"
                : explicitWire === "native"
                  ? "native"
                  : engine === "doris" || engine === "starrocks" || driver === "mysql"
                    ? "mysql"
                    : "unknown";
  const database = normalizedString(raw.database ?? raw.db ?? raw.dbname);
  const enabledTables = Array.isArray(raw.enabled_tables)
    ? raw.enabled_tables.filter((entry): entry is string => typeof entry === "string")
    : [];
  return {
    id: connectionId,
    driver: normalizedString(raw.driver),
    engine,
    wireProtocol,
    database,
    enabledTables
  };
}

type TlsParseResult =
  | { ok: true; ssl: PlainMysqlTlsConfig | null; materialDigests: string[] }
  | {
      ok: false;
      reason: "unsupported_option" | "file_ref_missing" | "config_conflict";
      optionKey?: DetailExecutionUnsupportedOptionKey;
    };

async function readTlsMaterial(
  projectRoot: string,
  value: unknown
): Promise<
  | { ok: true; bytes: Buffer }
  | { ok: false; reason: "unsupported_option" | "file_ref_missing"; optionKey?: DetailExecutionUnsupportedOptionKey }
> {
  if (typeof value !== "string" || !value.trim()) {
    return { ok: false, reason: "unsupported_option", optionKey: "tls_material" };
  }
  const text = value.trim();
  if (text.startsWith("-----BEGIN ")) {
    return { ok: true, bytes: Buffer.from(text, "utf8") };
  }
  const ref = text.startsWith("file:") ? text.slice("file:".length).trim() : text;
  if (!ref) return { ok: false, reason: "unsupported_option", optionKey: "tls_material" };
  const resolved = path.isAbsolute(ref) ? path.resolve(ref) : path.resolve(projectRoot, ref);
  if (!path.isAbsolute(ref)) {
    const relative = path.relative(path.resolve(projectRoot), resolved);
    if (relative.startsWith("..") || path.isAbsolute(relative)) {
      return { ok: false, reason: "unsupported_option", optionKey: "tls_material" };
    }
  }
  try {
    const stat = await lstat(resolved);
    if (stat.isSymbolicLink() || !stat.isFile()) {
      return { ok: false, reason: "unsupported_option", optionKey: "tls_material" };
    }
    return { ok: true, bytes: await readFile(resolved) };
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === "ENOENT") {
      return { ok: false, reason: "file_ref_missing" };
    }
    return { ok: false, reason: "unsupported_option", optionKey: "tls_material" };
  }
}

async function parseTlsOptions(
  projectRoot: string,
  raw: Record<string, unknown>,
  host: string
): Promise<TlsParseResult> {
  for (const key of Object.keys(raw)) {
    if (/^(ssl|tls)/i.test(key) && !SUPPORTED_TLS_KEYS.has(key)) {
      return { ok: false, reason: "unsupported_option", optionKey: "ssl_option" };
    }
  }
  for (const key of UNSUPPORTED_TRANSPORT_KEYS) {
    if (raw[key] !== undefined && raw[key] !== null && raw[key] !== false) {
      return { ok: false, reason: "unsupported_option", optionKey: transportOptionKey(key) };
    }
  }

  const sslRaw = raw.ssl;
  const tlsRaw = raw.tls;
  if (sslRaw !== undefined && tlsRaw !== undefined && stableJson(sslRaw) !== stableJson(tlsRaw)) {
    return { ok: false, reason: "config_conflict" };
  }
  const combined = sslRaw !== undefined ? sslRaw : tlsRaw;
  const combinedSourceKey: DetailExecutionUnsupportedOptionKey = sslRaw !== undefined ? "ssl" : "tls";

  let enabled: boolean | undefined;
  let objectCa: unknown;
  let objectCert: unknown;
  let objectKey: unknown;
  let minVersion: string | undefined;
  let maxVersion: string | undefined;

  if (typeof combined === "boolean") {
    enabled = combined;
  } else if (typeof combined === "string") {
    const token = combined.trim().toLowerCase();
    if (["true", "yes", "1", "required", "require", "verify-ca", "verify_ca", "verify-full", "verify_identity", "verify-identity", "prefer", "preferred"].includes(token)) {
      enabled = true;
    } else if (["false", "no", "0", "disable", "disabled"].includes(token)) {
      enabled = false;
    } else {
      return { ok: false, reason: "unsupported_option", optionKey: combinedSourceKey };
    }
  } else if (record(combined)) {
    for (const key of Object.keys(combined)) {
      if (!["ca", "cert", "key", "rejectUnauthorized", "minVersion", "maxVersion"].includes(key)) {
        return { ok: false, reason: "unsupported_option", optionKey: "ssl_option" };
      }
    }
    if (combined.rejectUnauthorized !== undefined && combined.rejectUnauthorized !== true) {
      return { ok: false, reason: "unsupported_option", optionKey: "reject_unauthorized" };
    }
    objectCa = combined.ca;
    objectCert = combined.cert;
    objectKey = combined.key;
    minVersion = normalizedString(combined.minVersion ?? raw.ssl_min_version);
    maxVersion = normalizedString(combined.maxVersion ?? raw.ssl_max_version);
    enabled = true;
  } else if (combined !== undefined) {
    return { ok: false, reason: "unsupported_option", optionKey: combinedSourceKey };
  }
  minVersion ??= normalizedString(raw.ssl_min_version);
  maxVersion ??= normalizedString(raw.ssl_max_version);

  const sslModeRaw = raw.sslmode ?? raw.ssl_mode;
  if (sslModeRaw !== undefined) {
    if (typeof sslModeRaw !== "string" || !sslModeRaw.trim()) {
      return { ok: false, reason: "unsupported_option", optionKey: "sslmode" };
    }
    const mode = sslModeRaw.trim().toLowerCase().replaceAll("_", "-");
    let modeEnabled: boolean;
    if (["disable", "disabled"].includes(mode)) modeEnabled = false;
    else if (["prefer", "preferred", "require", "required", "verify-ca", "verify-full", "verify-identity"].includes(mode)) modeEnabled = true;
    else return { ok: false, reason: "unsupported_option", optionKey: "sslmode" };
    if (enabled !== undefined && enabled !== modeEnabled) {
      return { ok: false, reason: "config_conflict" };
    }
    enabled = modeEnabled;
  }

  if (enabled === undefined) enabled = false;
  const rejectUnauthorizedRaw = raw.rejectUnauthorized ?? raw.ssl_reject_unauthorized;
  if (enabled && rejectUnauthorizedRaw !== undefined && rejectUnauthorizedRaw !== true) {
    return { ok: false, reason: "unsupported_option", optionKey: "reject_unauthorized" };
  }
  if (!enabled) {
    if (objectCa !== undefined || objectCert !== undefined || objectKey !== undefined
      || raw.ssl_ca !== undefined || raw.ssl_cert !== undefined || raw.ssl_key !== undefined
      || raw.ca !== undefined || raw.cert !== undefined || raw.key !== undefined) {
      return { ok: false, reason: "config_conflict" };
    }
    return { ok: true, ssl: null, materialDigests: [] };
  }

  const rawCa = objectCa ?? raw.ssl_ca ?? raw.ca;
  const rawCert = objectCert ?? raw.ssl_cert ?? raw.cert;
  const rawKey = objectKey ?? raw.ssl_key ?? raw.key;
  let ca: Buffer | undefined;
  let cert: Buffer | undefined;
  let key: Buffer | undefined;
  let caDigest = "";
  let certDigest = "";
  let keyDigest = "";
  if (rawCa !== undefined) {
    const parsed = await readTlsMaterial(projectRoot, rawCa);
    if (!parsed.ok) return parsed;
    ca = parsed.bytes;
    caDigest = sha256(parsed.bytes);
  }
  if (rawCert !== undefined) {
    const parsed = await readTlsMaterial(projectRoot, rawCert);
    if (!parsed.ok) return parsed;
    cert = parsed.bytes;
    certDigest = sha256(parsed.bytes);
  }
  if (rawKey !== undefined) {
    const parsed = await readTlsMaterial(projectRoot, rawKey);
    if (!parsed.ok) return parsed;
    key = parsed.bytes;
    keyDigest = sha256(parsed.bytes);
  }
  if (minVersion && !/^TLSv1(?:\.[0-9])?$/.test(minVersion)) {
    return { ok: false, reason: "unsupported_option", optionKey: "ssl_option" };
  }
  if (maxVersion && !/^TLSv1(?:\.[0-9])?$/.test(maxVersion)) {
    return { ok: false, reason: "unsupported_option", optionKey: "ssl_option" };
  }

  return {
    ok: true,
    ssl: {
      ...(ca ? { ca } : {}),
      ...(cert ? { cert } : {}),
      ...(key ? { key } : {}),
      ...(minVersion ? { minVersion } : {}),
      ...(maxVersion ? { maxVersion } : {}),
      rejectUnauthorized: true,
      servername: host
    },
    materialDigests: [caDigest, certDigest, keyDigest]
  };
}

/**
 * Read one authoritative `ktx.yaml` snapshot for a plain MySQL detail request.
 * The returned digest covers the raw connection block, credential file bytes
 * and TLS material bytes; any change invalidates the binding.
 */
export async function readPlainMysqlDetailConnection(input: {
  projectRoot: string;
  connectionId: string;
  physicalTable: string;
  onConfigDigest?: (digest: string) => void;
}): Promise<PlainMysqlConnectionSnapshotResult> {
  let configText: string;
  try {
    configText = await readFile(path.join(input.projectRoot, "ktx.yaml"), "utf8");
  } catch {
    return { status: "unavailable", reason: "config_invalid" };
  }
  input.onConfigDigest?.(sha256(configText));
  let config: unknown;
  try {
    config = parse(configText);
  } catch {
    return { status: "unavailable", reason: "config_invalid" };
  }
  const connections = record(config) && record(config.connections) ? config.connections : undefined;
  if (!connections) return { status: "unavailable", reason: "config_invalid" };
  const rawConnection = connections[input.connectionId];
  if (rawConnection === undefined) return { status: "not_applicable" };
  if (!record(rawConnection)) return { status: "unavailable", reason: "config_invalid" };

  const routeConnection = buildRouteConnection(input.connectionId, rawConnection);
  const family = classifyPlainMysqlConnectionFamily(routeConnection, rawConnection);
  if (family.status === "not_applicable") return { status: "not_applicable" };
  if (family.status === "unavailable") return { status: "unavailable", reason: family.reason };

  const identifiers = input.physicalTable.split(".");
  if (identifiers.length !== 2 || identifiers.some((part) => !IDENTIFIER.test(part))) {
    return { status: "unavailable", reason: "physical_source_invalid" };
  }
  if (identifiers[0] !== family.database || !routeConnection.enabledTables.includes(input.physicalTable)) {
    return { status: "unavailable", reason: "source_not_enabled" };
  }

  for (const key of UNSUPPORTED_TRANSPORT_KEYS) {
    if (rawConnection[key] !== undefined && rawConnection[key] !== null && rawConnection[key] !== false) {
      return unsupportedOption(transportOptionKey(key));
    }
  }

  const host = typeof rawConnection.host === "string" ? rawConnection.host.trim() : "";
  if (!host) return { status: "unavailable", reason: "config_invalid" };
  const rawPort = rawConnection.port ?? 3306;
  const port = typeof rawPort === "number" ? rawPort : Number(String(rawPort).trim());
  if (!Number.isInteger(port) || port < 1 || port > 65535) {
    return { status: "unavailable", reason: "config_invalid" };
  }
  const userValue = rawConnection.username ?? rawConnection.user;
  const user = typeof userValue === "string" ? userValue.trim() : "";
  if (!user) return { status: "unavailable", reason: "config_invalid" };

  const passwordValue = rawConnection.password;
  if (typeof passwordValue !== "string" || !passwordValue.trim()) {
    return unsupportedOption("password");
  }
  let passwordBytes: Buffer | null;
  if (passwordValue.startsWith("file:")) {
    const passwordRef = passwordValue.slice("file:".length).trim();
    try {
      const relative = path.isAbsolute(passwordRef)
        ? path.relative(path.resolve(input.projectRoot), passwordRef)
        : passwordRef;
      passwordBytes = await safeReadSecretPasswordBytesIfExists(
        input.projectRoot,
        relative.replaceAll(path.sep, "/")
      );
    } catch (error) {
      if (error instanceof ForbiddenPathError) {
        return unsupportedOption("password");
      }
      return { status: "unavailable", reason: "file_ref_missing" };
    }
    if (passwordBytes === null) return { status: "unavailable", reason: "file_ref_missing" };
  } else {
    const envMatch = passwordValue.trim().match(/^\$\{([A-Za-z_][A-Za-z0-9_]*)\}$/);
    const envName = passwordValue.startsWith("env:")
      ? passwordValue.slice("env:".length).trim()
      : envMatch ? envMatch[1]! : "";
    if (!envName || !/^[A-Za-z_][A-Za-z0-9_]*$/.test(envName)) {
      return unsupportedOption("password");
    }
    const secret = process.env[envName];
    if (secret === undefined || secret.length === 0) {
      return { status: "unavailable", reason: "env_ref_missing" };
    }
    passwordBytes = Buffer.from(secret, "utf8");
  }

  const tls = await parseTlsOptions(input.projectRoot, rawConnection, host);
  if (!tls.ok) {
    return {
      status: "unavailable",
      reason: tls.reason,
      ...(tls.optionKey ? { optionKey: tls.optionKey } : {})
    };
  }

  // Prove the endpoint/credential snapshot came from one stable ktx.yaml read.
  try {
    const latestText = await readFile(path.join(input.projectRoot, "ktx.yaml"), "utf8");
    if (latestText !== configText) return { status: "unavailable", reason: "config_drift" };
  } catch {
    return { status: "unavailable", reason: "config_drift" };
  }

  const charset = normalizedString(rawConnection.charset ?? rawConnection.character_set);
  if (charset && !/^[A-Za-z0-9_]+$/.test(charset)) {
    return unsupportedOption("charset");
  }
  const rawTimezone = normalizedString(rawConnection.timezone ?? rawConnection.time_zone);
  let timezone: string | undefined;
  if (rawTimezone) {
    const token = rawTimezone.toLowerCase();
    if (token === "local") timezone = "local";
    else if (token === "z" || token === "utc") timezone = "Z";
    else if (/^[+-](?:0\d|1[0-4]):[0-5]\d$/.test(token)) timezone = token;
    else {
      const mapped = CONTROLLED_IANA_TIMEZONE_MAP.get(rawTimezone);
      if (mapped !== undefined) timezone = mapped;
      else return unsupportedOption("timezone");
    }
  }

  const digest = sha256(stableJson({
    connectionId: input.connectionId,
    physicalTable: input.physicalTable,
    rawConnection,
    passwordSha256: sha256(passwordBytes),
    tlsMaterialDigests: tls.materialDigests,
    tlsEnabled: tls.ssl !== null
  }));

  return {
    status: "ok",
    snapshot: {
      connectionId: input.connectionId,
      physicalTable: input.physicalTable,
      database: family.database,
      table: identifiers[1]!,
      host,
      port,
      user,
      password: passwordBytes.toString("utf8"),
      ssl: tls.ssl,
      ...(charset ? { charset } : {}),
      ...(timezone ? { timezone } : {}),
      digest
    }
  };
}

export type PlainMysqlFamilyLookup =
  | { status: "ok"; database: string }
  | { status: "not_applicable" }
  | { status: "unavailable"; reason: "connection_database_invalid" | "config_conflict" | "config_invalid" };

/** Read only the raw connection family signals before publication work. */
export async function readPlainMysqlConnectionFamily(
  projectRoot: string,
  connectionId: string,
  onConfigDigest?: (digest: string) => void
): Promise<PlainMysqlFamilyLookup> {
  let config: unknown;
  let configText: string;
  try {
    configText = await readFile(path.join(projectRoot, "ktx.yaml"), "utf8");
    config = parse(configText);
  } catch {
    return { status: "unavailable", reason: "config_invalid" };
  }
  const connections = record(config) && record(config.connections) ? config.connections : undefined;
  if (!connections) return { status: "unavailable", reason: "config_invalid" };
  const rawConnection = connections[connectionId];
  if (rawConnection === undefined) return { status: "not_applicable" };
  if (!record(rawConnection)) return { status: "unavailable", reason: "config_invalid" };
  const routeConnection = buildRouteConnection(connectionId, rawConnection);
  const family = classifyPlainMysqlConnectionFamily(routeConnection, rawConnection);
  if (family.status === "not_applicable") return { status: "not_applicable" };
  if (family.status === "unavailable") {
    onConfigDigest?.(sha256(configText));
    return family;
  }
  return { status: "ok", database: family.database };
}
