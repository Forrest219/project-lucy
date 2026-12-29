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
export const MAX_PREVIEW_LIMIT = 50;
export const DEFAULT_PREVIEW_LIMIT = 20;
export const DEFAULT_CAPABILITIES_TIMEOUT_MS = 2_000;

export interface DataModelingModuleSettings {
  managed_batch_v1?: { enabled?: boolean };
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
  return raw === "true" || raw === "1";
}

export function resolveDataModelingEndpoint(options: DataModelingConfigOptions = {}): string | undefined {
  const fromConfig = options.config?.modules?.data_modeling?.endpoint?.trim();
  if (fromConfig) return fromConfig.replace(/\/+$/, "");
  const env = options.env ?? process.env;
  const fromEnv = env.LUCY_MODULE_DATA_MODELING_ENDPOINT?.trim();
  return fromEnv ? fromEnv.replace(/\/+$/, "") : undefined;
}

export function resolveDataModelingBearerToken(options: DataModelingConfigOptions = {}): string | undefined {
  const fromConfig = options.config?.modules?.data_modeling?.bearerToken?.trim();
  if (fromConfig) return fromConfig;
  const env = options.env ?? process.env;
  const fromEnv = env.LUCY_MODULE_DATA_MODELING_TOKEN?.trim();
  return fromEnv || undefined;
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
  /** Optional peer declaration only. Authorization also requires the bound MCP session. */
  managed_batch_v1?: boolean;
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
      typeof body.schema_version !== "string" ||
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
    if (!handoffVersions.includes(requiredHandoff)) {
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
