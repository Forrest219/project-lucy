/**
 * REQ-0375 B3 — 作者请求预算（Spec v0.7「请求预算」）。
 *
 * 约束：
 * - 从进入准备处理器起按单调时钟计时（默认 `performance.now()`，禁止 `Date.now()`），
 *   总预算 ≤8,000 ms，覆盖校验、取原件、排队、执行与审计。
 * - 排队累计 ≤2,000 ms；作者实际执行累计 ≤5,000 ms；逐目标/按作业扣减，不重置。
 * - 重叠作业分别计费：并发排队或并发执行各自的等待/执行时长都会计入累计。
 * - 每次派发取「剩余阶段预算」与「剩余总预算」的较小者；耗尽（剩余为 0 或已超限）
 *   后不得再派发新作业。
 * - 边界语义：等于限额完成可通过（严格 `>` 才判超限）；派发前要求剩余严格 `> 0`。
 * - 直接预览沿用 3,000 ms（`preview=true`），不占用也不延长上游 120 s 硬截止。
 * - 保留既有环境变量调低能力：`LUCY_AUTHORING_QUEUE_TIMEOUT_MS`、
 *   `LUCY_AUTHORING_EXEC_TIMEOUT_MS`、`LUCY_AUTHORING_TOTAL_TIMEOUT_MS`、
 *   `LUCY_AUTHORING_PREVIEW_TIMEOUT_MS`（正整数才生效）。
 */

import {
  AUTHORING_PREPARE_TOTAL_BUDGET_MS,
  AUTHORING_PREVIEW_TIMEOUT_MS
} from "./authoring-routing.js";

export const AUTHORING_PREPARE_QUEUE_TIMEOUT_MS = 2_000;
export const AUTHORING_PREPARE_EXEC_TIMEOUT_MS = 5_000;
export { AUTHORING_PREPARE_TOTAL_BUDGET_MS, AUTHORING_PREVIEW_TIMEOUT_MS };

export type AuthoringBudgetStage = "queue" | "exec";
export type AuthoringBudgetExhaustedStage = AuthoringBudgetStage | "total";

export interface AuthoringTimeoutConfig {
  queueMs: number;
  execMs: number;
  totalMs: number;
}

function positiveIntEnv(name: string, fallback: number): number {
  const raw = process.env[name];
  if (raw === undefined || raw === "") return fallback;
  const value = Number(raw);
  return Number.isInteger(value) && value > 0 ? Math.min(value, fallback) : fallback;
}

/** 解析当前请求的三段预算（每次调用读取环境变量，保持现有调低能力）。 */
export function resolveAuthoringTimeouts(preview: boolean): AuthoringTimeoutConfig {
  const queueMs = positiveIntEnv("LUCY_AUTHORING_QUEUE_TIMEOUT_MS", AUTHORING_PREPARE_QUEUE_TIMEOUT_MS);
  const execMs = preview
    ? positiveIntEnv(
        "LUCY_AUTHORING_PREVIEW_TIMEOUT_MS",
        positiveIntEnv("LUCY_AUTHORING_EXEC_TIMEOUT_MS", AUTHORING_PREVIEW_TIMEOUT_MS)
      )
    : positiveIntEnv("LUCY_AUTHORING_EXEC_TIMEOUT_MS", AUTHORING_PREPARE_EXEC_TIMEOUT_MS);
  const totalMs = positiveIntEnv(
    "LUCY_AUTHORING_TOTAL_TIMEOUT_MS",
    preview ? AUTHORING_PREVIEW_TIMEOUT_MS : AUTHORING_PREPARE_TOTAL_BUDGET_MS
  );
  return { queueMs, execMs, totalMs };
}

/** 一个计时阶段（队列等待或实际执行）；结束（或 dispose）时结算进累计值。 */
export interface AuthoringBudgetPhase {
  readonly stage: AuthoringBudgetStage;
  readonly startedAt: number;
}

export interface AuthoringBudgetSnapshot {
  queueMs: number;
  execMs: number;
  elapsedMs: number;
  remainingQueueMs: number;
  remainingExecMs: number;
  remainingTotalMs: number;
}

const defaultNow = (): number => performance.now();

/**
 * 单请求预算：单调计时、分段累计、重叠作业分别计费。
 * 同一请求的多个目标共用同一实例；直接预览或独立调用各自持有一个实例。
 */
export class AuthoringBudget {
  readonly queueLimitMs: number;
  readonly execLimitMs: number;
  readonly totalLimitMs: number;

  private readonly clock: () => number;
  private readonly startedAt: number;
  private chargedQueueMs = 0;
  private chargedExecMs = 0;
  private halted = false;
  private readonly active = new Set<AuthoringBudgetPhase>();

  constructor(limits: AuthoringTimeoutConfig, options?: { now?: () => number }) {
    this.queueLimitMs = limits.queueMs;
    this.execLimitMs = limits.execMs;
    this.totalLimitMs = limits.totalMs;
    this.clock = options?.now ?? defaultNow;
    this.startedAt = this.clock();
  }

  /** 当前单调时钟读数（ms）。 */
  now(): number {
    return this.clock();
  }

  /** 自预算建立起的总耗时（包含校验、取原件、排队、执行与审计）。 */
  elapsedMs(): number {
    return Math.max(0, this.clock() - this.startedAt);
  }

  private activeElapsed(stage: AuthoringBudgetStage): number {
    const now = this.clock();
    let total = 0;
    for (const phase of this.active) {
      if (phase.stage !== stage) continue;
      total += Math.max(0, now - phase.startedAt);
    }
    return total;
  }

  /** 排队累计：已结算 + 仍在等待的作业（重叠作业分别计费）。 */
  queueChargedMs(): number {
    return this.chargedQueueMs + this.activeElapsed("queue");
  }

  /** 执行累计：已结算 + 仍在执行的作业（重叠作业分别计费）。 */
  execChargedMs(): number {
    return this.chargedExecMs + this.activeElapsed("exec");
  }

  remainingQueueMs(): number {
    return Math.max(0, this.queueLimitMs - this.queueChargedMs());
  }

  remainingExecMs(): number {
    return Math.max(0, this.execLimitMs - this.execChargedMs());
  }

  remainingTotalMs(): number {
    return Math.max(0, this.totalLimitMs - this.elapsedMs());
  }

  /** 开始排队阶段（进入队列时调用）。 */
  beginQueue(): AuthoringBudgetPhase {
    const phase: AuthoringBudgetPhase = { stage: "queue", startedAt: this.clock() };
    this.active.add(phase);
    return phase;
  }

  /**
   * 开始执行阶段；若作业曾排队，先结算排队阶段。
   * 每次派发取剩余执行预算与剩余总预算的较小者，由调用方用 `dispatchBudgetMs()` 计算。
   */
  beginExec(queuePhase?: AuthoringBudgetPhase): AuthoringBudgetPhase {
    if (queuePhase) this.endPhase(queuePhase);
    const phase: AuthoringBudgetPhase = { stage: "exec", startedAt: this.clock() };
    this.active.add(phase);
    return phase;
  }

  /** 结算并移除一个阶段；重复调用幂等。 */
  endPhase(phase: AuthoringBudgetPhase | undefined): void {
    if (!phase || !this.active.has(phase)) return;
    this.active.delete(phase);
    const elapsed = Math.max(0, this.clock() - phase.startedAt);
    if (phase.stage === "queue") this.chargedQueueMs += elapsed;
    else this.chargedExecMs += elapsed;
  }

  /** 由不回报阶段明细的执行者（如测试替身）按墙钟耗时扣减累计预算。 */
  chargeExternal(stage: AuthoringBudgetStage, ms: number): void {
    if (!Number.isFinite(ms) || ms <= 0) return;
    if (stage === "queue") this.chargedQueueMs += ms;
    else this.chargedExecMs += ms;
  }

  /** 结算所有未结束阶段（测试重置用），避免阶段泄漏到后续快照。 */
  dispose(): void {
    for (const phase of [...this.active]) this.endPhase(phase);
  }

  /** 队列等待阶段的派发时限：剩余排队预算与剩余总预算的较小者。 */
  queueBudgetMs(): number {
    return Math.min(this.remainingQueueMs(), this.remainingTotalMs());
  }

  /** 执行阶段的派发时限：剩余执行预算与剩余总预算的较小者。 */
  dispatchBudgetMs(): number {
    return Math.min(this.remainingExecMs(), this.remainingTotalMs());
  }

  /** 超时/取消后标记预算终止：此后禁止派发新作业（即使数值恰好等于限额）。 */
  halt(): void {
    this.halted = true;
  }

  trackingPhase(): boolean {
    return this.active.size > 0;
  }

  isHalted(): boolean {
    return this.halted;
  }

  /** 派发新作业前的闸门：未超限、未终止且三段预算均有剩余。 */
  canDispatch(): boolean {
    return (
      !this.halted &&
      this.exceeded() === null &&
      this.remainingTotalMs() > 0 &&
      this.remainingExecMs() > 0 &&
      this.remainingQueueMs() > 0
    );
  }

  /**
   * 严格超限判定：等于限额完成仍可通过；任一阶段严格超过限额返回该阶段，否则 null。
   */
  exceeded(): AuthoringBudgetExhaustedStage | null {
    if (this.elapsedMs() > this.totalLimitMs) return "total";
    if (this.execChargedMs() > this.execLimitMs) return "exec";
    if (this.queueChargedMs() > this.queueLimitMs) return "queue";
    return null;
  }

  snapshot(): AuthoringBudgetSnapshot {
    return {
      queueMs: this.queueChargedMs(),
      execMs: this.execChargedMs(),
      elapsedMs: this.elapsedMs(),
      remainingQueueMs: this.remainingQueueMs(),
      remainingExecMs: this.remainingExecMs(),
      remainingTotalMs: this.remainingTotalMs()
    };
  }
}
