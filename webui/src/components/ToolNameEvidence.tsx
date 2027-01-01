import type { ToolDisplayProjection } from "../lib/types";

/**
 * REQ-0378 — inline tool-name evidence projection.
 *
 * Display-only: renders the server-provided `ToolDisplayProjection`
 * (`displayName`, `recordedTool`, `requestedName`, `evidenceState`) and never
 * invents a requested name when `requestedNameKnown` is false.
 */
export type ToolNameEvidenceInput = {
  displayName: string;
  recordedTool?: string | null;
  requestedName?: string | null;
  requestedNameKnown?: boolean;
  evidenceState?: ToolDisplayProjection["evidenceState"];
};

export function ToolNameEvidence({
  projection,
  fallback,
  testId,
  className
}: {
  projection?: ToolNameEvidenceInput | ToolDisplayProjection | null;
  fallback?: string;
  testId?: string;
  className?: string;
}) {
  if (!projection) {
    const raw = fallback ?? "";
    return (
      <span className={className} data-testid={testId}>
        <span className="font-mono notranslate" translate="no">
          {raw || "—"}
        </span>
      </span>
    );
  }

  const displayName = projection.displayName || projection.recordedTool || fallback || "unknown";
  const requestedNameKnown = projection.requestedNameKnown === true;
  const requestedName = requestedNameKnown ? projection.requestedName ?? "" : "";
  const showRequested = requestedNameKnown && requestedName.length > 0 && requestedName !== displayName;
  const legacyMissing = !requestedNameKnown && projection.evidenceState === "legacy_mapped";
  const recordedTool = projection.recordedTool ?? null;

  return (
    <span
      className={`inline-flex flex-wrap items-center gap-1 ${className ?? ""}`}
      data-testid={testId}
      data-evidence-state={projection.evidenceState ?? undefined}
    >
      <span className="font-mono notranslate" translate="no">
        {displayName}
      </span>
      {projection.evidenceState === "unmapped" ? (
        <span className="pl-status-badge pl-status-partial">未映射</span>
      ) : null}
      {projection.evidenceState === "protocol" ? (
        <span className="pl-status-badge pl-status-neutral">协议方法</span>
      ) : null}
      {projection.evidenceState === "non_mcp" ? (
        <span className="pl-status-badge pl-status-neutral notranslate" translate="no">
          非 MCP
        </span>
      ) : null}
      {showRequested ? (
        <span className="text-xs text-fg-muted" data-testid={testId ? `${testId}-requested` : undefined}>
          实际请求{" "}
          <span className="font-mono notranslate" translate="no">
            {requestedName}
          </span>
        </span>
      ) : null}
      {legacyMissing ? (
        <>
          <span
            className="text-xs text-fg-muted"
            data-testid={testId ? `${testId}-requested-missing` : undefined}
          >
            原始请求名未记录
          </span>
          {recordedTool ? (
            <span className="text-xs text-fg-muted">
              记录值{" "}
              <span className="font-mono notranslate" translate="no">
                {recordedTool}
              </span>
            </span>
          ) : null}
        </>
      ) : null}
    </span>
  );
}
