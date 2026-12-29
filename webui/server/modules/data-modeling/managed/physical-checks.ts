import {
  type ActualReadSnapshot,
  type ManagedFailure,
  type ManagedProductRegistration,
  type ManagedSubmissionInput
} from "./contracts.js";
import {
  fail,
  isPlainObject
} from "./authority.js";
import { digest } from "../managed-batch";
import { parse as parseYaml } from "yaml";

export function verifyActualReads(
  submission: ManagedSubmissionInput,
  registration: ManagedProductRegistration,
  actual: ActualReadSnapshot
): { ok: true; warnings: string[] } | ManagedFailure {
  const bundle = submission.bundle;
  const contract = registration.contract;

  if (
    contract.product_id !== registration.product_id ||
    contract.revision_id !== registration.revision_id ||
    contract.engine !== "mysql" ||
    bundle.target_storage.engine !== contract.engine ||
    actual.target.engine !== contract.engine
  ) {
    return fail("stale", "target_engine_mismatch");
  }
  if (
    registration.connection_id !== bundle.target_storage.connection_id ||
    actual.target.connection_id !== registration.connection_id
  ) {
    return fail("stale", "target_connection_mismatch");
  }
  if (
    registration.database !== bundle.target_storage.schema ||
    actual.target.schema !== registration.database ||
    contract.schema !== registration.database
  ) {
    return fail("stale", "target_schema_mismatch");
  }
  if (
    actual.target.views.length !== bundle.target_storage.views.length ||
    contract.views.length !== bundle.target_storage.views.length ||
    new Set(actual.target.views.map((view) => view.name)).size !== actual.target.views.length
  ) {
    return fail("stale", "target_views_mismatch");
  }

  const contractByLogical = new Map(contract.views.map((view) => [view.logical_id, view]));
  const actualByName = new Map(actual.target.views.map((view) => [view.name, view]));
  if (
    contractByLogical.size !== contract.views.length ||
    actualByName.size !== actual.target.views.length
  ) {
    return fail("stale", "target_views_mismatch");
  }

  for (const bundleView of bundle.target_storage.views) {
    const contractView = contractByLogical.get(bundleView.logical_id);
    if (!contractView || contractView.name !== bundleView.name) {
      return fail("stale", "target_view_mismatch");
    }
    if (digest(contractView.grain) !== digest(bundleView.grain)) {
      return fail("stale", "grain_mismatch");
    }
    const readView = actualByName.get(bundleView.name);
    if (!readView || readView.columns.length !== contractView.columns.length) {
      return fail("stale", "target_columns_mismatch");
    }
    const actualColumns = new Map(readView.columns.map((column) => [column.name, column]));
    const contractColumns = new Map(contractView.columns.map((column) => [column.name, column]));
    if (
      actualColumns.size !== readView.columns.length ||
      contractColumns.size !== contractView.columns.length
    ) {
      return fail("stale", "target_columns_mismatch");
    }
    for (const column of contractView.columns) {
      const real = actualColumns.get(column.name);
      if (!real || real.type !== column.type || real.nullable !== column.nullable) {
        return fail("stale", "target_columns_mismatch");
      }
    }
    for (const column of readView.columns) {
      if (!contractColumns.has(column.name)) return fail("stale", "target_columns_mismatch");
    }
    for (const grain of bundleView.grain) {
      if (!actualColumns.has(grain) || !contractColumns.has(grain)) {
        return fail("stale", "grain_mismatch");
      }
    }
    for (const key of bundleView.row_policy_inheritance.preserved_keys) {
      if (!actualColumns.has(key)) return fail("stale", "preserved_key_missing_in_target");
    }

    let overlay: unknown;
    try {
      overlay = parseYaml(submission.overlays[bundleView.overlay_file]);
    } catch {
      return fail("invalid", "overlay_invalid_yaml");
    }
    if (!isPlainObject(overlay)) return fail("invalid", "overlay_invalid_yaml");
    if (overlay.name !== bundleView.name) return fail("invalid", "overlay_view_mismatch");
    if (!Array.isArray(overlay.grain) || digest(overlay.grain) !== digest(bundleView.grain)) {
      return fail("invalid", "overlay_grain_mismatch");
    }
    if (
      !Array.isArray(overlay.columns) ||
      overlay.columns.length !== contractView.columns.length
    ) {
      return fail("invalid", "overlay_column_order_mismatch");
    }
    for (let index = 0; index < overlay.columns.length; index += 1) {
      const column = overlay.columns[index];
      const expected = contractView.columns[index];
      if (
        !isPlainObject(column) ||
        typeof column.name !== "string" ||
        column.name !== expected.name
      ) {
        return fail("invalid", "overlay_column_order_mismatch");
      }
      if (column.expr !== undefined) return fail("invalid", "overlay_derived_column_not_allowed");
      if (column.type !== undefined && column.type !== expected.type) {
        return fail("invalid", "overlay_column_type_mismatch");
      }
    }
  }

  const policyById = new Map(registration.sources.map((source) => [source.source_id, source]));
  const targetById = new Map(registration.source_targets.map((target) => [target.source_id, target]));
  if (
    policyById.size !== registration.sources.length ||
    targetById.size !== registration.source_targets.length ||
    actual.sources.length !== policyById.size
  ) {
    return fail("stale", "source_reads_mismatch");
  }
  const actualSources = new Map(actual.sources.map((source) => [source.source_id, source]));
  if (
    actualSources.size !== actual.sources.length ||
    actualSources.size !== policyById.size
  ) {
    return fail("stale", "source_reads_mismatch");
  }

  for (const [sourceId, policy] of policyById) {
    const registrationTarget = targetById.get(sourceId);
    const readSource = actualSources.get(sourceId);
    if (!registrationTarget || !readSource) return fail("stale", "source_reads_mismatch");
    if (
      readSource.connection_id !== registrationTarget.connection_id ||
      readSource.schema !== registrationTarget.schema ||
      readSource.table !== registrationTarget.table
    ) {
      return fail("stale", "source_reads_mismatch");
    }
    const readColumns = new Set(readSource.columns.map((column) => column.name));
    if (readColumns.size !== readSource.columns.length) {
      return fail("stale", "source_reads_mismatch");
    }
    for (const key of policy.keys) {
      if (!readColumns.has(key)) return fail("stale", "source_policy_key_missing");
    }
  }

  const { quality, warnings } = bundle.evidence_summary.batch;
  if (quality === "WARN") {
    const approved = new Set(contract.approved_warning_codes ?? []);
    if (warnings.length === 0 || approved.size === 0 || warnings.some((code) => !approved.has(code))) {
      return fail("invalid", "warning_not_approved");
    }
  } else if (warnings.length !== 0) {
    return fail("invalid", "warning_payload_invalid");
  }

  return { ok: true, warnings: [...warnings] };
}
