import { useQuery, useQueryClient } from "@tanstack/react-query";
import { useEffect, useMemo, useRef } from "react";
import { ApiError, apiPost } from "./apiClient";
import type { TableGrant } from "./rolePermissionDraft";

/**
 * Lucy v0.25 (L25-14 §3.2 / §14.2) — the final-row-constraint preview (R2).
 *
 * Authority: docs/specs/lucy-20261022-v2p5-row-permission-management-spec.md
 *   §3.2, §14.2.1 (预览确认合同), §9 (V08–V13).
 *
 * The preview is read-only. It is the ONE place the Admin and the save entry
 * point get their confirmation from, so both use the SAME query key: React Query
 * de-duplicates them into a single request and the confirmation can never drift
 * away from the preview the user actually saw.
 */

/** The DNF predicate shape the preview returns. */
export type RowPolicyPreviewPredicate = {
  field: string;
  op: "eq" | "in";
  value?: string | number | boolean;
  values?: Array<string | number | boolean>;
};

/** The DNF grant shape the preview returns. */
export type RowPolicyPreviewGrant =
  | { kind: "all" }
  | { kind: "scoped"; digest?: string; orArms?: RowPolicyPreviewPredicate[][] }
  | null
  | undefined;

export type RowPolicyPreviewEntry = {
  requested: { connection: string; schema: string; name: string };
  catalog: {
    status: string;
    catalogLoaded: boolean;
    stage?: string;
    reason?: string;
    manifestPathDigest?: string;
    manifestContentDigest?: string;
    overlayContentDigest?: string;
    catalogCapability?: string;
    catalogCapabilityReason?: string;
  };
  preview?: {
    effectiveRowGrant?: RowPolicyPreviewGrant;
    roleIds?: string[];
    finalRowsByAgent?: Array<{ agentId: string; finalRows: RowPolicyPreviewGrant }>;
    displayShape?: string;
  };
  error?: { code: string; message: string; reason: string };
};

/**
 * Spec §14.2.1 — the save confirmation.
 *
 * It is signed only when EVERY affected table produced its final row
 * constraints, and it binds five independent digests that must never be
 * compared across levels.
 */
export type RowPolicyPreviewConfirmation = {
  vocabularyVersion: string;
  candidateDigest: string;
  baseAccessVersion: string;
  basePolicyVersion: string;
  compileInputsDigest: string;
  impactDigest: string;
  affectedTables: Array<{ connectionId: string; schema: string; sourceName: string }>;
  affectedAgentIds: string[];
  /**
   * REQ-0172 (B-1) — the optional preview proof: minted by a successful
   * COMPLETE preview that declared its write operation, echoed VERBATIM into
   * the save body. Absent → the save takes the legacy strict recompute.
   */
  previewProof?: string;
};

/** REQ-0172 (B-1) — the write operation a preview proof binds. */
export type RowPolicyPreviewOperation = "role.create" | "role.patch" | "role.delete" | "role.copy";

/** REQ-0294 Track A — disabled Agent skipped during role row-policy preview. */
export type RowPolicyDisabledSkippedAgent = {
  agentId: string;
  agentName: string;
};

export type RowPolicyPreviewResponse = {
  /** False when at least one table could not be previewed. */
  ok: boolean;
  /** Digest of the in-memory candidate the preview was computed from. */
  candidateDigest: string;
  /** The policy version the preview was based on. */
  basePolicyVersion: string;
  /** REQ-0294 Track A — count & sorted list of disabled Agents skipped at the source. */
  disabledSkippedCount?: number;
  disabledSkippedAgents?: RowPolicyDisabledSkippedAgent[];
  /** The save confirmation — present only when every affected table succeeded. */
  confirmation?: RowPolicyPreviewConfirmation;
  /**
   * Confirmation-only mode: the first confirming-rejecting table — the same
   * snapshot the strict recompute reports. Absent in display mode / fully
   * successful previews.
   */
  failure?: {
    table: { connection: string; schema: string; name: string };
    error: { code: string; message: string; reason: string };
  };
  /**
   * Per-table display outcomes. EMPTY when the request opted into
   * `confirmationOnly` (the page-level save flow consumes only
   * `ok` / `confirmation`); always populated by the default display mode.
   */
  tables: RowPolicyPreviewEntry[];
};

/**
 * The preview query.
 *
 * The row-policy panel and the save entry point both use this hook. The key
 * binds the mode: a display request (`requestedOnly`) and a save confirmation
 * (`confirmationOnly`) never share a response.
 */
export function useRowPolicyPreview(params: {
  roleId?: string;
  /** The candidate Role (draft). The preview never reads the committed Role. */
  previewRole?: unknown;
  tables: TableGrant[];
  enabled?: boolean;
  /**
   * REQ-0172 (B-1) — the intended write operation. When present, a complete
   * preview mints a `previewProof` onto the confirmation; the query key binds
   * the intent so different operations never share a cached confirmation.
   */
  operation?: RowPolicyPreviewOperation;
  /** Required exactly for `operation: "role.copy"`: the source Role id. */
  copySourceRoleId?: string;
  /**
   * Confirmation-only mode for callers that consume nothing but
   * `ok` / `confirmation` (the Role detail page's save entry). The server
   * runs the SAME complete preview but neither retains nor returns the N×M
   * per-table display structs; the key binds the mode, so a compact response
   * can never be served to a display consumer (the row-policy panel).
   */
  confirmationOnly?: boolean;
  /**
   * Display scope. The panel sets this so looking at one table does not walk
   * the role's complete grant. The response then carries no save confirmation.
   */
  requestedOnly?: boolean;
}) {
  const { roleId, previewRole, tables, enabled = true, operation, copySourceRoleId, confirmationOnly, requestedOnly } = params;
  // New-role drafts have no id yet. Display-only preview still has to validate
  // SQL on /admin/roles/new; save confirmation stays gated on a real role id.
  const previewRoleId = roleId?.trim() || (requestedOnly && !confirmationOnly ? "__draft__" : "");
  const previewTables = useMemo(
    () => tables.map((table) => ({ connection: table.connection, schema: table.schema, name: table.name })),
    [tables]
  );
  const queryKey = useMemo(
    () => ["row-policy-preview", previewRoleId, operation ?? "", copySourceRoleId ?? "", confirmationOnly === true, requestedOnly === true, previewRole ?? null, previewTables] as const,
    [previewRoleId, operation, copySourceRoleId, confirmationOnly, requestedOnly, previewRole, previewTables]
  );
  // REQ-0172 Day-0 — a draft change invalidates the query key and starts a NEW
  // candidate preview; the previous one is factually superseded (its
  // confirmation can never be reused: the key binds the candidate). Cancel the
  // stale in-flight query so the browser drops the HTTP request and the server
  // can abandon the work mid-phase (see the route's client-gone probe) instead
  // of finishing a result nobody will read. A query that is still actively
  // observed elsewhere is left untouched, and the save path always consumes the
  // CURRENT key's confirmation, so cancellation cannot bind stale evidence.
  const queryClient = useQueryClient();
  const previousKeyRef = useRef<typeof queryKey | null>(null);
  useEffect(() => {
    const previous = previousKeyRef.current;
    previousKeyRef.current = queryKey;
    if (previous === null || previous === queryKey) return;
    const staleKey = previous;
    // Defer past the commit so every observer of this hook (page + panel share
    // one key) has moved to the new key before judging the old key abandoned.
    const timer = setTimeout(() => {
      void queryClient.cancelQueries({
        queryKey: staleKey,
        exact: true,
        predicate: (query) => !query.isActive()
      });
    }, 0);
    return () => clearTimeout(timer);
  }, [queryClient, queryKey]);
  return useQuery<RowPolicyPreviewResponse>({
    queryKey,
    queryFn: async ({ signal }) => {
      try {
        return await apiPost<RowPolicyPreviewResponse>("/api/admin/roles/preview-row-policy", {
          roleId: previewRoleId,
          role: previewRole,
          tables: previewTables,
          ...(confirmationOnly ? { confirmationOnly: true } : {}),
          ...(requestedOnly ? { requestedOnly: true } : {}),
          ...(operation ? { operation, ...(copySourceRoleId ? { copySourceRoleId } : {}) } : {})
        }, { signal });
      } catch (error) {
        if (error instanceof ApiError && /\brow_policy_[a-z0-9_]+\b/.test(error.message)) {
          const reason = error.message.match(/\b(row_policy_[a-z0-9_]+)\b/)?.[1] ?? error.code;
          const tableError = { code: error.code, message: error.message, reason };
          return {
            ok: false,
            candidateDigest: "",
            basePolicyVersion: "",
            ...(confirmationOnly && previewTables[0]
              ? { failure: { table: previewTables[0], error: tableError } }
              : {}),
            tables: confirmationOnly
              ? []
              : previewTables.map((table) => ({
                  requested: table,
                  catalog: { status: "loaded", catalogLoaded: true },
                  error: tableError
                }))
          };
        }
        throw error;
      }
    },
    enabled: enabled && Boolean(previewRoleId) && previewTables.length > 0
  });
}
