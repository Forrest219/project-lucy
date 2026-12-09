/**
 * REQ-0228 A1.1 — `lucy_ops_runtime_status` 的项目录与读取（只做 peek，无副作用）。
 *
 * 不得：向 KTX 发 `initialize`／`tools/list`、访问客户库、写诊断文件、输出路径或
 * `ktx.yaml` 摘要。依赖经 `RuntimeStatusDeps` 注入，便于故障注入与零副作用断言。
 */
import type { ExecutionRuntimeReloadStatus } from "../../admin/mcp-runtime-reload.js";
import type { ProbeItemDef, ProbeRawRead } from "./odc.js";

export interface RuntimeStatusDeps {
  projectRoot: string;
  now: () => Date;
  isReady: () => boolean;
  lifecyclePhase: () => string;
  revision: () => { gitSha: string; gitDirty: boolean };
  /** 当前 `ktx.yaml` 摘要；不可读须抛出（→ `summary_unreadable`）。 */
  readDigest: (projectRoot: string) => Promise<string>;
  readReload: (projectRoot: string, currentDigest: string) => Promise<ExecutionRuntimeReloadStatus>;
}

export async function defaultRuntimeStatusDeps(projectRoot: string): Promise<RuntimeStatusDeps> {
  const [{ isWebuiReady }, { getProcessLifecyclePhase }, { loadRuntimeRevision }, { readKtxYamlDigest }, { readReloadState }] =
    await Promise.all([
      import("../../runtime/readiness.js"),
      import("../../runtime/process-drain.js"),
      import("../../lucy-revision.js"),
      import("../../mcp-runtime-state.js"),
      import("../../admin/mcp-runtime-reload.js")
    ]);
  return {
    projectRoot,
    now: () => new Date(),
    isReady: isWebuiReady,
    lifecyclePhase: getProcessLifecyclePhase,
    revision: loadRuntimeRevision,
    readDigest: readKtxYamlDigest,
    readReload: readReloadState
  };
}

export const RUNTIME_STATUS_ITEM_IDS = ["readiness", "version", "image_digest", "execution_layer", "audit_coverage"] as const;

async function readExecutionLayer(deps: RuntimeStatusDeps): Promise<ProbeRawRead> {
  let digest: string;
  try {
    digest = await deps.readDigest(deps.projectRoot);
  } catch {
    // 当前摘要不可读：不得沿用旧 activation。
    return { outcome: "unreadable", reasons: ["summary_unreadable"] };
  }
  const status = await deps.readReload(deps.projectRoot, digest);
  const asOf = deps.now().toISOString();
  const verification = status.verification;
  const reasons: string[] = [];
  let attention = false;
  if (status.activation === "reload_required") {
    reasons.push("reload_required");
    attention = true;
  }
  if (status.reload.state === "failed") {
    reasons.push("reload_failed");
    attention = true;
  }
  const data = {
    activation: status.activation,
    reload_state: status.reload.state,
    verification_state: verification.state
  };
  if (verification.state === "verified" && verification.digest === digest) {
    return {
      outcome: "value",
      as_of: asOf,
      finding: attention ? "attention" : "normal",
      coverage: "observed",
      ...(reasons.length > 0 ? { reasons } : {}),
      data
    };
  }
  if (verification.state === "failed") {
    return { outcome: "value", as_of: asOf, finding: "attention", coverage: "partial", reasons: [...reasons, "verification_failed"], data };
  }
  if (verification.state === "verified" && verification.digest !== undefined && verification.checkedAt) {
    // 验证存在但绑定的是旧摘要：交付并标明旧验证，降为 partial。
    return {
      outcome: "value",
      as_of: asOf,
      finding: "attention",
      coverage: "partial",
      reasons,
      data,
      stale: { kind: "stale_verification", verified_at: verification.checkedAt }
    };
  }
  return { outcome: "value", as_of: asOf, finding: "attention", coverage: "partial", reasons: [...reasons, "unverified"], data };
}

export function runtimeStatusDefs(deps: RuntimeStatusDeps): ProbeItemDef[] {
  return [
    {
      id: "readiness",
      sourceKind: "live_process",
      read: async () => {
        const ready = deps.isReady();
        const phase = deps.lifecyclePhase();
        return {
          outcome: "value",
          as_of: deps.now().toISOString(),
          finding: ready && phase === "SERVING" ? "normal" : "attention",
          data: { ready, phase }
        };
      }
    },
    {
      id: "version",
      sourceKind: "process_identity",
      read: async () => {
        const revision = deps.revision();
        return {
          outcome: "value",
          as_of: deps.now().toISOString(),
          finding: "normal",
          data: { git_sha: revision.gitSha, git_dirty: revision.gitDirty }
        };
      }
    },
    {
      id: "image_digest",
      sourceKind: "none",
      read: async () => ({ outcome: "unreadable", reasons: ["source_not_defined"] })
    },
    {
      id: "execution_layer",
      sourceKind: "persisted_state",
      coverageSensitive: true,
      verificationBound: true,
      read: () => readExecutionLayer(deps)
    },
    {
      id: "audit_coverage",
      sourceKind: "none",
      coverageSensitive: true,
      // A1 只登记：计量范围未定义（Spec §1.3 P-05），字段由 A3 依 REQ-0220 补齐。
      read: async () => ({ outcome: "unreadable", reasons: ["scope_not_defined"] })
    }
  ];
}
