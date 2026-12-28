import { useCallback, useEffect, useState } from "react";
import { z } from "zod";
import { base, requireLogin, revokeObservation, trackRead, useObservationCapabilities, validLease } from "./capabilities";
import { id } from "./contracts";

const page = z.union([
  z.object({ has_more: z.literal(true), next_cursor: z.string().min(1).max(1536) }),
  z.object({ has_more: z.literal(false), next_cursor: z.null() })
]);
const envelope = z.object({
  schema_version: z.literal("monitor.v1"), result: z.literal("PASS"), error: z.null(),
  leaseId: z.string().min(1), leaseMs: z.number().positive(), request_id: id, observed_at: z.iso.datetime(),
  sources: z.array(z.object({
    source_kind: id, collected_at: z.iso.datetime().nullable(),
    availability: z.enum(["available", "stale", "unavailable", "not_configured", "invalid"])
  })).min(1), page: page.nullable()
});

export class ObservationError extends Error {
  constructor(message: string, readonly retryAt = 0, readonly reset = false) { super(message); }
}
function readFailure(status: number, code?: string, after?: number) {
  if (status === 403 && code === "DELEGATION_EXPIRED") return new ObservationError("委托已失效，请联系管理员核对授权。");
  if (status === 403) return new ObservationError("当前权限不足，请联系管理员申请访问。");
  if (status === 404) return new ObservationError("不存在或不可见");
  if (status === 410) return code === "LOG_EXPIRED"
    ? new ObservationError("日志已过期，可查看运行摘要。")
    : new ObservationError("分页已失效，请从首页重新读取。", 0, true);
  if (status === 429 || status === 503) return new ObservationError(
    status === 429 ? "请求过于频繁，请稍后重试。" : code === "AUDIT_UNAVAILABLE"
      ? "审计记录暂时无法写入，已停止显示日志。" : "来源暂不可用，请稍后重试。",
    Date.now() + (after && Number.isFinite(after) && after > 0 ? after : 5) * 1000);
  if (status === 400) return new ObservationError("查询条件无效，请检查标识和时间范围。");
  return new ObservationError("响应无法核验，请联系管理员检查数据来源。");
}

type Result<T> = {
  data?: T; page?: z.infer<typeof page>; observedAt?: string; partial?: boolean;
  sources?: z.infer<typeof envelope>["sources"]; error?: ObservationError; loading: boolean;
};
type Options = { search?: string; paged?: boolean; manual?: boolean };
export function useObservation<T>(path: string | null, schema: z.ZodType<T>, options: Options = {}) {
  const { leaseId } = useObservationCapabilities();
  const { search = "", paged = false, manual = false } = options;
  const key = JSON.stringify([leaseId, path, search, paged]);
  const [state, setState] = useState<Result<T> & { key: string }>({ key: "", loading: true });
  const [revision, setRevision] = useState(0);
  const active = !!path && validLease(leaseId);
  useEffect(() => {
    if (!active || !path) {
      setState({ key: "", loading: false });
      return;
    }
    let cancelled = false;
    let next: number | undefined;
    let staleTimer: number | undefined;
    let expiryTimer: number | undefined;
    const clearAgeTimers = () => {
      window.clearTimeout(staleTimer);
      window.clearTimeout(expiryTimer);
    };
    let inFlight: AbortController | undefined;
    async function read() {
      if (!validLease(leaseId) || cancelled) return;
      const controller = new AbortController();
      inFlight = controller;
      const release = trackRead(controller);
      const timeout = window.setTimeout(() => controller.abort(), 5000);
      const started = performance.now();
      const current = () => !cancelled && validLease(leaseId);
      setState(old => old.key === key && !manual && !old.error ? { ...old, loading: true } : { key, loading: true });
      try {
        const response = await fetch(base + path, {
          signal: controller.signal, cache: "no-store", credentials: "same-origin", redirect: "error",
          headers: search ? { "X-Observe-Search": encodeURIComponent(search) } : {}
        });
        const body = await response.json().catch(() => null);
        if (!current()) return;
        if (controller.signal.aborted || performance.now() - started >= 5000) throw new ObservationError("读取超时，请重试。");
        if (response.status === 401) return requireLogin();
        if (!response.ok || response.status !== 200) throw readFailure(response.status, body?.error?.code, body?.error?.retry_after_seconds);
        const meta = envelope.safeParse(body);
        if (!meta.success || !!meta.data.page !== paged) throw readFailure(502);
        if (meta.data.leaseId !== leaseId) return revokeObservation();
        const { observed_at, sources } = meta.data;
        const payload = schema.safeParse(body.data);
        if (!payload.success) throw readFailure(502);
        const elapsed = (time: string) => Math.max(0, Date.now() - Date.parse(time));
        const readable = sources.filter(s => s.availability === "available" || s.availability === "stale");
        if (!readable.length || (!manual && (elapsed(observed_at) > 600000 ||
          readable.some(s => s.collected_at && elapsed(s.collected_at) > 600000)))) {
          throw new ObservationError("来源不可用或摘要已过期，请稍后重试。");
        }
        if (!current()) return;
        clearAgeTimers();
        setState({ key, data: payload.data, observedAt: observed_at, page: meta.data.page ?? undefined, sources,
          partial: elapsed(observed_at) > 90000 || sources.some(s =>
            s.availability !== "available" || !s.collected_at || elapsed(s.collected_at) > 90000), loading: false });
        if (!manual) {
          // A refresh may still be in flight at the freshness boundary.
          // Count from collection, never from delivery or user interaction.
          const age = Math.max(elapsed(observed_at), ...readable.map(s => s.collected_at ? elapsed(s.collected_at) : 0));
          if (age <= 90000) staleTimer = window.setTimeout(() => {
            if (current()) setState(old => old.key === key ? { ...old, partial: true } : old);
          }, 90000 - age);
          expiryTimer = window.setTimeout(() => {
            if (current()) setState({ key, loading: false, error: new ObservationError("摘要已过期，请重新读取。") });
          }, Math.max(0, 600000 - age));
          next = window.setTimeout(read, Math.max(0, 30000 - (performance.now() - started)));
        }
      } catch (error) {
        if (!current()) return;
        clearAgeTimers();
        setState({ key, error: error instanceof ObservationError ? error : new ObservationError(
          controller.signal.aborted ? "读取超时，请重试。" : "连接失败，请重试。"), loading: false });
      } finally {
        window.clearTimeout(timeout);
        release();
      }
    }
    void read();
    return () => { cancelled = true; inFlight?.abort(); window.clearTimeout(next); clearAgeTimers(); };
  }, [active, key, leaseId, path, schema, search, paged, manual, revision]);
  const reload = useCallback(() => {
    if (!state.loading && (state.error?.retryAt ?? 0) <= Date.now()) setRevision(n => n + 1);
  }, [state.loading, state.error]);
  const result: Result<T> = active && key === state.key ? state : { loading: active };
  return { ...result, reload };
}
