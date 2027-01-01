/**
 * REQ-0393 (A1, ADJ-036): MCP authoring tools for personal static HTML report hosting.
 * Strictly gated by `isAppHostingEnabled()` AND explicit role tool allowlist (never wildcard).
 */

import { isAppHostingEnabled, isSplitTopologyBlocked } from "./config.js";
import { getAppHostingService } from "./runtime.js";
import { DEFAULT_STATIC_SALES_TEMPLATE } from "./template-sanitizer.js";

export const APP_CAPTURE_PREPARE_TOOL = "app_capture_prepare";
export const APP_SNAPSHOT_APPLY_TOOL = "app_snapshot_apply";
export const APP_SNAPSHOT_PUBLISH_TOOL = "app_snapshot_publish";

export const APP_HOSTING_MCP_TOOLS = [
  APP_CAPTURE_PREPARE_TOOL,
  APP_SNAPSHOT_APPLY_TOOL,
  APP_SNAPSHOT_PUBLISH_TOOL
] as const;

export function isAppHostingMcpTool(name: string): boolean {
  return (
    name === APP_CAPTURE_PREPARE_TOOL ||
    name === APP_SNAPSHOT_APPLY_TOOL ||
    name === APP_SNAPSHOT_PUBLISH_TOOL
  );
}

export function appHostingToolBuilders(): Array<{ name: string; build: () => Record<string, unknown> }> {
  if (!isAppHostingEnabled() || isSplitTopologyBlocked()) return [];
  return [
    {
      name: APP_CAPTURE_PREPARE_TOOL,
      build: () => ({
        name: APP_CAPTURE_PREPARE_TOOL,
        description:
          "Request or execute a personal-hosting controlled data capture. Step 1 (no correlation_id): creates an in-memory consent request only (zero DB reads) and returns correlationId; omit optional scope parameters to use the default authorized release scope (source_key='demo-mysql.superstore_orders', region='East', current 2026-12-01..2026-12-30, previous 2026-11-01..2026-11-30). Step 2 (after author approves in /apps): pass correlation_id to execute the single atomic 3-receipt capture.",
        inputSchema: {
          type: "object",
          properties: {
            purpose: {
              type: "string",
              enum: ["personal_hosting"],
              description: "Required. Must be 'personal_hosting' (only call when the user explicitly requests hosting a personal static HTML report in Lucy)."
            },
            source_key: {
              type: "string",
              description: "Optional authorized release source key. Omit to use default 'demo-mysql.superstore_orders'. Do not invent unverified source names."
            },
            region: {
              type: "string",
              description: "Optional authorized region filter. Omit to use default 'East'."
            },
            current_start: {
              type: "string",
              description: "Optional YYYY-MM-DD current period start. Omit to use default '2026-12-01'."
            },
            current_end: {
              type: "string",
              description: "Optional YYYY-MM-DD current period end. Omit to use default '2026-12-30'."
            },
            previous_start: {
              type: "string",
              description: "Optional YYYY-MM-DD previous period start. Omit to use default '2026-11-01'."
            },
            previous_end: {
              type: "string",
              description: "Optional YYYY-MM-DD previous period end. Omit to use default '2026-11-30'."
            },
            correlation_id: {
              type: "string",
              description: "Omit on Step 1. Pass the author-approved correlationId (cid_...) on Step 2 to execute the atomic 3-receipt capture."
            }
          },
          required: ["purpose"]
        }
      })
    },
    {
      name: APP_SNAPSHOT_APPLY_TOOL,
      build: () => ({
        name: APP_SNAPSHOT_APPLY_TOOL,
        description:
          "Validate a pure-static 4-slot HTML template against a completed capture group. Must run dry_run=true first to obtain plan_id, then dry_run=false with matching plan_id to persist an immutable personal draft.",
        inputSchema: {
          type: "object",
          properties: {
            operation_id: { type: "string" },
            capture_group_id: { type: "string" },
            title: { type: "string" },
            template_html: { type: "string" },
            dry_run: { type: "boolean" },
            plan_id: { type: "string" }
          },
          required: ["operation_id", "capture_group_id", "title", "dry_run"]
        }
      })
    },
    {
      name: APP_SNAPSHOT_PUBLISH_TOOL,
      build: () => ({
        name: APP_SNAPSHOT_PUBLISH_TOOL,
        description:
          "Preview or submit an immutable personal report draft to pending author confirmation (never activates directly; the author must confirm in /apps/:slug).",
        inputSchema: {
          type: "object",
          properties: {
            operation_id: { type: "string" },
            report_id: { type: "string" },
            dry_run: { type: "boolean" },
            plan_id: { type: "string" }
          },
          required: ["operation_id", "report_id", "dry_run"]
        }
      })
    }
  ];
}

export async function dispatchAppHostingMcpTool(input: {
  toolName: string;
  agentId: string;
  args: Record<string, unknown>;
  projectRootOverride?: string;
}): Promise<{ isError: boolean; payload: Record<string, unknown> }> {
  if (!isAppHostingEnabled() || isSplitTopologyBlocked()) {
    return {
      isError: true,
      payload: { ok: false, code: "APP_HOSTING_DISABLED", message: "个人静态报告托管未启用" }
    };
  }
  const service = await getAppHostingService(input.projectRootOverride);
  const a = input.args;

  if (input.toolName === APP_CAPTURE_PREPARE_TOOL) {
    const correlationId = typeof a.correlation_id === "string" ? a.correlation_id.trim() : "";
    if (correlationId) {
      const res = service.executeApprovedCapture({
        agentId: input.agentId,
        correlationId
      });
      return { isError: !res.ok, payload: res as Record<string, unknown> };
    }
    const res = service.requestCaptureCandidate({
      agentId: input.agentId,
      purpose: String(a.purpose ?? ""),
      sourceKey: String(a.source_key ?? "demo-mysql.superstore_orders"),
      region: String(a.region ?? "East"),
      currentPeriod: {
        start: String(a.current_start ?? "2026-12-01"),
        end: String(a.current_end ?? "2026-12-30")
      },
      previousPeriod: {
        start: String(a.previous_start ?? "2026-11-01"),
        end: String(a.previous_end ?? "2026-11-30")
      }
    });
    return { isError: !res.ok, payload: res as Record<string, unknown> };
  }

  if (input.toolName === APP_SNAPSHOT_APPLY_TOOL) {
    const res = await service.applySnapshotDraft({
      agentId: input.agentId,
      operationId: String(a.operation_id ?? ""),
      captureGroupId: String(a.capture_group_id ?? ""),
      title: String(a.title ?? "销售概览"),
      templateHtml: typeof a.template_html === "string" && a.template_html.trim() ? a.template_html : DEFAULT_STATIC_SALES_TEMPLATE,
      dryRun: a.dry_run !== false,
      planId: typeof a.plan_id === "string" ? a.plan_id : undefined
    });
    return { isError: !res.ok, payload: res as Record<string, unknown> };
  }

  if (input.toolName === APP_SNAPSHOT_PUBLISH_TOOL) {
    const res = service.publishDraftForConfirmation({
      agentId: input.agentId,
      operationId: String(a.operation_id ?? ""),
      reportId: String(a.report_id ?? ""),
      dryRun: a.dry_run !== false,
      planId: typeof a.plan_id === "string" ? a.plan_id : undefined
    });
    return { isError: !res.ok, payload: res as Record<string, unknown> };
  }

  return {
    isError: true,
    payload: { ok: false, code: "UNKNOWN_APP_TOOL", message: `未知托管工具: ${input.toolName}` }
  };
}
