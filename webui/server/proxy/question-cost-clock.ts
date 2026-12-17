/**
 * REQ-0257 — cost 专用同源单调终点锁。
 *
 * first-wins：真实 end-return / close / safety 观察点同步锁定 nowMono 与 boundary。
 * 不读取旧 trace finished.durationMs，也不在 recordAudit 时补终点。
 */
import type { CostEndBoundary } from "./question-cost-contract.js";

export class CostEndLock {
  readonly originMono: number;
  private firstEndMonoValue: number | null = null;
  private endBoundaryValue: CostEndBoundary | null = null;

  constructor(originMono: number) {
    this.originMono = originMono;
  }

  get firstEndMono(): number | null {
    return this.firstEndMonoValue;
  }

  get endBoundary(): CostEndBoundary | null {
    return this.endBoundaryValue;
  }

  lock(nowMono: number, boundary: CostEndBoundary): void {
    if (this.firstEndMonoValue !== null) return;
    if (!Number.isFinite(nowMono)) return;
    this.firstEndMonoValue = nowMono;
    this.endBoundaryValue = boundary;
  }

  elapsedMs(): number | null {
    if (this.firstEndMonoValue === null) return null;
    const elapsed = Math.round(this.firstEndMonoValue - this.originMono);
    if (!Number.isSafeInteger(elapsed) || elapsed < 0) return null;
    return elapsed;
  }
}
