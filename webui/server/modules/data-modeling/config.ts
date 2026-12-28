/**
 * M0 — Neutral Data Modeling Module Switch & SPI Capabilities Handshake.
 *
 * Strictly `false` by default (`modules.data_modeling.enabled`).
 * When disabled: zero tool registration, zero external engine probes, zero core overhead.
 * Customer-visible messages never hardcode external engine codenames.
 */

export const DATA_HANDOFF_PREPARE_TOOL = "data_handoff_prepare";
export const DATA_MODELING_STATUS_TOOL = "data_modeling_status";
export const DATA_MODELING_PREVIEW_TOOL = "data_modeling_preview";
export const GOV_STAGING_SUBMIT_TOOL = "gov_staging_submit";
export const DATA_MODELING_PUBLISHER_GRANT = "data_modeling_publisher";
export const HANDOFF_SCHEMA_VERSION = "lucy-to-moz.handoff.v1";
export const PUBLISH_SCHEMA_VERSION = "moz-to-lucy.publish.v1";
export const PREVIEW_SCHEMA_VERSION = "moz.preview.v1";
export const MODEL_HANDOFF = "modeling.handoff.v1";
export const MODEL_PREVIEW = "modeling.preview.v1";
export const MODEL_PUBLISH = "modeling.publish.v1";
export const MODEL_PROFILE = "neutral-v1";
export const ORIGINAL_NAMESPACE = "moz";
export const ORIGINAL_CAPABILITIES = "moz.capabilities.v1";
export const ORIGINAL_SYNC = "lucy_sync_state";

export function neutralWrites(options: DataModelingConfigOptions = {}): boolean {
  return (options.env ?? process.env).DW_NEUTRAL_WRITES === "1";
}

export function publishingCapabilities(base: unknown): Record<string, unknown> {
  const caps = isRecord(base) ? base : {};
  if (!isDataModelingEnabled()) return caps;
  const versions = [{schema_version: PUBLISH_SCHEMA_VERSION, key_namespace: ORIGINAL_NAMESPACE}];
  if (neutralWrites()) versions.push({schema_version: MODEL_PUBLISH, key_namespace: "modeling"});
  return {...caps, experimental: {
    ...(isRecord(caps.experimental) ? caps.experimental : {}),
    "modeling.publish": versions
  }};
}

export const MAX_PREVIEW_LIMIT = 50;
export const DEFAULT_PREVIEW_LIMIT = 20;
export const DEFAULT_CAPABILITIES_TIMEOUT_MS = 2_000;

export interface DataModelingModuleSettings {
  enabled?: boolean;
  endpoint?: string;
  bearerToken?: string;
  timeoutMs?: number;
}

export interface DataModelingRuntimeConfig {
  modules?: {
    data_modeling?: DataModelingModuleSettings;
  };
}

export interface DataModelingConfigOptions {
  config?: DataModelingRuntimeConfig;
  env?: NodeJS.ProcessEnv;
}

/**
 * Resolves `modules.data_modeling.enabled`.
 * Default is strictly `false`.
 * Explicit boolean in `config.modules.data_modeling.enabled` takes precedence,
 * followed by `LUCY_MODULE_DATA_MODELING_ENABLED=true|1`.
 */
export function isDataModelingEnabled(options: DataModelingConfigOptions = {}): boolean {
  const configured = options.config?.modules?.data_modeling?.enabled;
  if (typeof configured === "boolean") {
    return configured;
  }
  const env = options.env ?? process.env;
  const raw = env.LUCY_MODULE_DATA_MODELING_ENABLED?.trim().toLowerCase();
  if (env.DW_MODULE_ENABLED != null) {
    return env.DW_MODULE_ENABLED === "1" && (raw === undefined || raw === "true" || raw === "1");
  }
  return raw === "true" || raw === "1";
}

function originalEndpoint(env: NodeJS.ProcessEnv) {
  const fromEnv = env.LUCY_MODULE_DATA_MODELING_ENDPOINT?.trim();
  return fromEnv?.replace(/\/+$/, "");
}

function originalToken(env: NodeJS.ProcessEnv) {
  const fromEnv = env.LUCY_MODULE_DATA_MODELING_TOKEN?.trim();
  return fromEnv || undefined;
}

function connection(options: DataModelingConfigOptions) {
  const explicit = options.config?.modules?.data_modeling;
  if (explicit?.endpoint !== undefined || explicit?.bearerToken !== undefined) {
    const endpoint = explicit.endpoint?.trim().replace(/\/+$/, "");
    return {endpoint: endpoint || undefined, token: endpoint ? explicit.bearerToken?.trim() : undefined};
  }
  const env = options.env ?? process.env;
  const oldEndpoint = originalEndpoint(env);
  const oldToken = originalToken(env);
  if (env.DW_MODULE_ENDPOINT !== undefined || env.DW_SPI_TOKEN !== undefined) {
    const endpoint = env.DW_MODULE_ENDPOINT?.trim().replace(/\/+$/, "");
    const token = env.DW_SPI_TOKEN?.trim();
    if (!endpoint || !token || ((oldEndpoint || oldToken) &&
        (oldEndpoint !== endpoint || oldToken !== token))) return {};
    return {endpoint, token};
  }
  return {endpoint:oldEndpoint, token:oldEndpoint ? oldToken : undefined};
}

export function resolveDataModelingEndpoint(options: DataModelingConfigOptions = {}): string | undefined {
  return connection(options).endpoint;
}

export function resolveDataModelingBearerToken(options: DataModelingConfigOptions = {}): string | undefined {
  return connection(options).token;
}

export function resolveDataModelingTimeoutMs(options: DataModelingConfigOptions = {}): number {
  const fromConfig = options.config?.modules?.data_modeling?.timeoutMs;
  if (typeof fromConfig === "number" && Number.isFinite(fromConfig) && fromConfig > 0) {
    return Math.min(10_000, Math.floor(fromConfig));
  }
  const env = options.env ?? process.env;
  const raw = Number(env.LUCY_MODULE_DATA_MODELING_TIMEOUT_MS);
  if (Number.isFinite(raw) && raw > 0) {
    return Math.min(10_000, Math.floor(raw));
  }
  return DEFAULT_CAPABILITIES_TIMEOUT_MS;
}

export interface DataModelingCapabilitiesPayload {
  schema_version: string;
  engines: Array<Record<string, unknown>>;
  sources: Array<Record<string, unknown>>;
  operations: Array<Record<string, unknown>>;
  handoff_schema_versions: string[];
  publish_schema_versions: string[];
  errors: string[];
  [key: string]: unknown;
}

export type CapabilitiesProbeResult =
  | {
      ok: true;
      status: "ready";
      probed: true;
      durationMs: number;
      capabilities: DataModelingCapabilitiesPayload;
    }
  | {
      ok: false;
      status: "disabled" | "degraded" | "incompatible";
      probed: boolean;
      durationMs: number;
      reason: string;
      message: string;
      httpStatus?: number;
      supportedHandoffVersions?: string[];
    };

export interface ProbeCapabilitiesOptions extends DataModelingConfigOptions {
  fetchImpl?: typeof fetch;
  requiredHandoffSchemaVersion?: string;
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return Boolean(value) && typeof value === "object" && !Array.isArray(value);
}

/**
 * Probes external data-modeling engine `GET /spi/capabilities` with a bounded timeout.
 *
 * Guarantees:
 * - Never executes network I/O when `modules.data_modeling.enabled` is `false`.
 * - Never throws; unreachable, timed-out, or schema-mismatched engines degrade only
 *   this module without impacting Lucy health probes or core data-QA paths.
 */
export async function probeDataModelingCapabilities(
  options: ProbeCapabilitiesOptions = {}
): Promise<CapabilitiesProbeResult> {
  const startedAt = Date.now();
  if (!isDataModelingEnabled(options)) {
    return {
      ok: false,
      status: "disabled",
      probed: false,
      durationMs: 0,
      reason: "data_modeling_module_disabled",
      message: "Data modeling module is disabled."
    };
  }

  const endpoint = resolveDataModelingEndpoint(options);
  if (!endpoint) {
    return {
      ok: false,
      status: "degraded",
      probed: false,
      durationMs: Date.now() - startedAt,
      reason: "data_modeling_endpoint_not_configured",
      message: "Data modeling service endpoint is not configured."
    };
  }

  const timeoutMs = resolveDataModelingTimeoutMs(options);
  const token = resolveDataModelingBearerToken(options);
  const fetchFn = options.fetchImpl ?? globalThis.fetch;
  const requiredHandoff = options.requiredHandoffSchemaVersion ?? HANDOFF_SCHEMA_VERSION;
  const url = `${endpoint}/spi/capabilities`;

  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);

  try {
    const headers: Record<string, string> = {
      accept: "application/json"
    };
    if (neutralWrites(options)) headers["Modeling-Profile"] = MODEL_PROFILE;
    if (token) {
      headers.authorization = `Bearer ${token}`;
    }

    const response = await fetchFn(url, {
      method: "GET",
      headers,
      signal: controller.signal
    });

    const durationMs = Date.now() - startedAt;
    if (!response.ok) {
      return {
        ok: false,
        status: "degraded",
        probed: true,
        durationMs,
        httpStatus: response.status,
        reason: response.status === 401 || response.status === 403
          ? "data_modeling_auth_failed"
          : "data_modeling_engine_unavailable",
        message: response.status === 401 || response.status === 403
          ? "Data modeling service rejected credentials."
          : `Data modeling service returned HTTP ${response.status}.`
      };
    }

    let body: unknown;
    try {
      body = await response.json();
    } catch {
      return {
        ok: false,
        status: "degraded",
        probed: true,
        durationMs,
        reason: "data_modeling_invalid_capabilities",
        message: "Data modeling service returned malformed capabilities payload."
      };
    }

    if (
      !isRecord(body) ||
      (body.schema_version !== ORIGINAL_CAPABILITIES && body.schema_version !== "modeling.capabilities.v1") ||
      !Array.isArray(body.engines) ||
      !Array.isArray(body.sources) ||
      !Array.isArray(body.operations) ||
      !Array.isArray(body.handoff_schema_versions) ||
      !Array.isArray(body.publish_schema_versions) ||
      !Array.isArray(body.errors)
    ) {
      return {
        ok: false,
        status: "degraded",
        probed: true,
        durationMs,
        reason: "data_modeling_invalid_capabilities",
        message: "Data modeling service capabilities payload failed contract validation."
      };
    }

    const handoffVersions = body.handoff_schema_versions.filter(
      (v): v is string => typeof v === "string"
    );
    const supported = handoffVersions.includes(requiredHandoff) ||
      (!options.requiredHandoffSchemaVersion && neutralWrites(options) && handoffVersions.includes(MODEL_HANDOFF));
    if (!supported || handoffVersions.length !== body.handoff_schema_versions.length) {
      return {
        ok: false,
        status: "incompatible",
        probed: true,
        durationMs,
        reason: "data_modeling_schema_incompatible",
        message: "Data modeling service does not support the required handoff schema version.",
        supportedHandoffVersions: handoffVersions
      };
    }

    return {
      ok: true,
      status: "ready",
      probed: true,
      durationMs,
      capabilities: body as DataModelingCapabilitiesPayload
    };
  } catch (err) {
    const durationMs = Date.now() - startedAt;
    const isAbort =
      err instanceof Error &&
      (err.name === "AbortError" || err.message.toLowerCase().includes("abort"));
    return {
      ok: false,
      status: "degraded",
      probed: true,
      durationMs,
      reason: isAbort ? "data_modeling_probe_timeout" : "data_modeling_engine_unreachable",
      message: isAbort
        ? `Data modeling service capability probe timed out after ${timeoutMs}ms.`
        : "Data modeling service is currently unreachable."
    };
  } finally {
    clearTimeout(timer);
  }
}
