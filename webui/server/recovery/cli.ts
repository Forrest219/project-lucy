/**
 * Operator-only, never register as a WebUI or MCP tool. Run from webui using
 * node --import tsx server/recovery/cli.ts <action> <flags>. Use a private
 * backup mount outside the project, a second (independently maintained)
 * security checkpoint mount, and an offline, empty target.
 */
import { parseArgs } from "node:util";
import { readFile } from "node:fs/promises";
import path from "node:path";
import {
  captureConsistentRecoveryPoint, ConsistentRecoveryError, exportSecurityBaseline,
  RECOVERY_TASK_LEDGER_REL, restoreToIndependentVolume, verifyRecoveryExecution
} from "./consistent-recovery.js";
import { currentRecoveryAdmission } from "./admission.js";

const usage = [
  "capture --source DIR --bundle DIR --task ID [--timeout MS] [--offline]",
  "checkpoint --source DIR --baseline FILE",
  "restore --bundle DIR --target DIR [--baseline FILE --current DIR] [--owner UID]",
  "status --source DIR --task ID | status --target DIR",
  "verify --target DIR --current DIR [--agent ID] (after isolated startup and KTX activation)"
];
async function main() {
  const { values, positionals } = parseArgs({
    allowPositionals: true, strict: true,
    options: {
      source: { type: "string" }, target: { type: "string" }, current: { type: "string" },
      baseline: { type: "string" }, bundle: { type: "string" }, task: { type: "string" },
      agent: { type: "string" }, owner: { type: "string" }, timeout: { type: "string" }, offline: { type: "boolean" }
    }
  });
  function required(value?: string): string {
    if (!value?.trim()) throw new Error("required");
    return value;
  }
  if (values.task && !/^[a-zA-Z0-9_-]{1,80}$/.test(values.task)) throw new Error("task_id");
  const started = Date.now();
  switch (positionals[0]) {
    case "capture": {
      const { manifest } = await captureConsistentRecoveryPoint({
        projectRoot: required(values.source), outputDir: required(values.bundle), taskId: required(values.task),
        freezeTimeoutMs: values.timeout ? Number(values.timeout) : undefined, online: !values.offline
      });
      return { task: manifest.task_id, point: manifest.recovery_point_id, digest: manifest.integrity_digest,
        capture: "complete", duration_ms: Date.now() - started };
    }
    case "checkpoint": {
      const result = await exportSecurityBaseline({ projectRoot: required(values.source), outputPath: required(values.baseline) });
      return { checkpoint: "exported", exported_at: result.exported_at };
    }
    case "restore": {
      const result = await restoreToIndependentVolume({
        bundleDir: required(values.bundle), targetProjectRoot: required(values.target), baselinePath: values.baseline,
        currentAuthorityRoot: values.current, ownerUid: values.owner
      });
      return {
        point: result.recovery_point_id, task: result.task_id, restore: "files_verified", security: result.status,
        reason: result.reason, execution: result.execution, business: result.business, duration_ms: result.duration_ms,
        next: result.nextSteps ?? ["在独立网络启动目标服务，验证执行代次后复问原题。"]
      };
    }
    case "status": {
      if (values.target) {
        const state = await currentRecoveryAdmission(values.target);
        return { task: state.task, point: state.point, phase: state.phase, ...(state.partialReaders ? { scope: "partial" } : {}), ownerConfirmed: !!state.owner, business: "pending" };
      }
      const task = required(values.task);
      const ledger = await readFile(path.join(required(values.source), RECOVERY_TASK_LEDGER_REL), "utf8");
      const record = ledger.trim().split("\n").reverse().map(line => JSON.parse(line)).find(row => row.task_id === task);
      if (!record) throw new Error("unknown_task");
      return { task, point: record.recovery_point_id, phase: record.action, digest: record.integrity_digest };
    }
    case "verify": return verifyRecoveryExecution(required(values.target), required(values.current), values.agent);
    default: return { usage };
  }
}
main().then(receipt => console.log(JSON.stringify(receipt)), error => {
  const cause = error instanceof ConsistentRecoveryError && error.code === "RECOVERY_CAPTURE_FAILED"
    ? (error.detail as { cause?: string } | undefined)?.cause : undefined;
  const unsupported = cause === "recovery_writer_unregistered" || cause === "recovery_writer_online";
  console.error(JSON.stringify({
    code: error instanceof ConsistentRecoveryError ? error.code : "RECOVERY_NOT_CONFIRMED",
    next: cause === "recovery_wal_reader_pending"
      ? "仍有读取事务阻挡数据库检查点。请等待相关查询结束，再从独立空目录重试。"
      : unsupported
      ? "当前写入进程无法确认。请运维核对唯一实例和全部写入进程。分进程部署请先停妥所有写入进程，再用 --offline 和独立空目录重试。"
      : "按原任务核对隔离、写者、授权基线和执行代次。未完成产物请保留，另选空目录重试。"
  }));
  process.exitCode = 1;
});
