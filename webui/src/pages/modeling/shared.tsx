import { useEffect, useState, type ReactNode } from "react";
import * as Tooltip from "@radix-ui/react-tooltip";
import { RefreshCw } from "lucide-react";
import { Link, useLocation, useNavigate } from "react-router-dom";
import { AsyncRegion, Button, PageHeader, StatusPill } from "../../components/ui";
import { retryObservation, useObservationCapabilities } from "./capabilities";
import { id } from "./contracts";
import type { ObservationError } from "./useObservation";

export const link = "text-accent hover:underline font-medium";
export const panel = "rounded-lg border border-border-default bg-bg-surface p-4 shadow-card min-w-0 space-y-3";
export const muted = "text-xs text-fg-muted";
const dateOptions = {
  year: "numeric", month: "2-digit", day: "2-digit", hour: "2-digit", minute: "2-digit", second: "2-digit", hourCycle: "h23"
} as const;
const formatter = new Intl.DateTimeFormat("zh-CN", dateOptions);
const offset = new Intl.DateTimeFormat("zh-CN", { timeZoneName: "shortOffset" });
export function when(value?: string | null) {
  return value ? formatter.format(new Date(value)) : "未知";
}
export function Updated({ query }: { query: Query<unknown> }) {
  const value = query.observedAt;
  if (!value || query.error) return null;
  const zone = offset.formatToParts(new Date(value)).find(part => part.type === "timeZoneName")?.value;
  return <time dateTime={value} className={muted}>观测于 {when(value)}{zone && `（${zone}）`}</time>;
}

export function sourceName(kind: string) {
  return kind === "worker" ? "加工执行器" : kind;
}

export const labels: Record<string, string> = {
  failed: "失败", succeeded: "成功", running: "运行中", queued: "排队中", cancelled: "已取消", skipped: "已跳过",
  fresh: "正常", stale_warn: "临近超时", stale_error: "已超时", staged: "待审批", published: "已发布", rejected: "已驳回",
  PASS: "通过", FAIL: "未通过", BLOCKED: "已阻断", UNKNOWN: "未知", production: "生产", sandbox: "沙箱", unknown: "未知",
  draft: "草稿", building: "构建中", in_review: "审核中", scheduled_paused: "调度暂停", prod_ready: "生产就绪",
  degraded: "已降级", blocked: "已阻断", confirmed: "已确认", scheduled: "计划调度", manual: "手动", handoff: "交接"
};

export function Status({ value }: { value?: string | null }) {
  const key = value ?? "unknown";
  const tone = ["failed", "stale_error", "FAIL", "blocked", "BLOCKED", "rejected"].includes(key) ? "danger"
    : ["succeeded", "published", "PASS", "fresh"].includes(key) ? "success"
    : ["staged", "stale_warn", "degraded"].includes(key) ? "warning"
    : ["running", "queued", "sandbox"].includes(key) ? "info" : "neutral";
  return <StatusPill tone={tone}>{Object.hasOwn(labels, key) ? labels[key] : "未知"}</StatusPill>;
}

function Retry({ after = 0, reload, reset }: { after?: number; reload: () => void; reset?: boolean }) {
  const [now, setNow] = useState(Date.now);
  useEffect(() => {
    if (after <= now) return;
    const timer = window.setTimeout(() => setNow(Date.now()), 1000);
    return () => window.clearTimeout(timer);
  }, [after, now]);
  return <Button size="sm" disabled={after > now} onClick={reload}>
    {after > now ? `${Math.ceil((after - now) / 1000)} 秒后重试` : reset ? "返回首页" : "重新读取"}
  </Button>;
}

export function ObservationPage({ resource, target, children }: {
  resource: "products" | "runs"; target?: string; children: ReactNode;
}) {
  const cap = useObservationCapabilities();
  const location = useLocation();
  const allowed = cap.enabled && cap.leaseId && cap.actions.includes("product.read")
    && (resource === "products" || cap.actions.includes("run.read"));
  const title = resource === "products" ? "数据产品" : "加工运行";
  return <section className="pl-page-stack notranslate min-w-0 text-sm" translate="no">
    <AsyncRegion label={title} status={cap.pending ? "pending" : "success"}>
      {allowed && (!target || id.safeParse(target).success)
        ? <div className="pl-page-stack min-w-0" key={cap.leaseId + location.key}>{children}</div>
        : <>
          <PageHeader title={title} description={cap.message ?? (allowed ? "不存在或不可见" :
            "当前功能未启用或没有访问权限，请联系管理员。")} />
          <div className="flex items-center gap-4">
            <Link className={link} to="/overview">返回系统概览</Link>
            {cap.loginRequired ? <Link className={link} to="/login">重新登录</Link>
              : cap.message && <Retry after={cap.retryAt} reload={retryObservation} />}
          </div>
        </>}
    </AsyncRegion>
  </section>;
}

type Query<T> = {
  loading: boolean; data?: T; error?: ObservationError; partial?: boolean;
  observedAt?: string; reload: () => void;
  sources?: { source_kind: string; collected_at: string | null; availability: string }[];
};
export function Result<T>({ query, label, children, reset, valid }: {
  query: Query<T>; label: string; children: (data: T) => ReactNode; reset?: () => void; valid?: (data: T) => boolean;
}) {
  const { loading, error, data, partial } = query;
  return <AsyncRegion label={label} status={loading && !data ? "pending" : "success"} minHeight={160}>
    {error ? <div className="pl-panel flex items-center gap-3 text-danger-strong" role="alert">
      {error.message}<Retry after={error.retryAt} reset={error.reset} reload={error.reset && reset ? reset : query.reload} />
    </div> : data && (!valid || valid(data)) ? <>
      {partial && <div role="status" className="rounded-md bg-warning-soft p-3 text-warning-strong">
        部分来源不可用或摘要已过期，请核对采集时间。
        {query.sources?.map(source => <span className="ml-3" key={source.source_kind}>
          {sourceName(source.source_kind)} · {source.availability === "available" || source.availability === "stale"
            ? "采集于 " + when(source.collected_at) : "不可用"}
        </span>)}
      </div>}
      {children(data)}
    </> : !loading && <div role="alert" className="flex items-center gap-3 text-danger-strong">
      响应无法核验，请重新读取。<Retry reload={query.reload} />
    </div>}
  </AsyncRegion>;
}

export function ObservationHeader({ title, identity, description, resource, query, refresh = query.reload }: {
  title: string; identity?: string; description?: string; resource?: "products" | "runs";
  query: Query<unknown>; refresh?: () => void;
}) {
  const label = resource === "runs" ? "刷新运行摘要" : "刷新" + title;
  // On failure the region owns recovery, including any server retry delay.
  return <PageHeader title={identity ? <span className="break-all">{title} · {identity}</span> : title}
    backAction={resource && <Back resource={resource} />} description={description}
    actions={!query.error && (!resource || !query.data || identity) && <Tooltip.Provider delayDuration={200}>
      <Tooltip.Root>
        <Tooltip.Trigger asChild>
          <Button size="sm" variant="ghost" className="pl-icon-btn size-8 p-0" aria-label={label}
            loading={query.loading} onClick={refresh}>
            <RefreshCw size={16} aria-hidden="true" />
          </Button>
        </Tooltip.Trigger>
        <Tooltip.Portal>
          <Tooltip.Content side="bottom" className="pl-metric-tooltip" sideOffset={4}>{label}</Tooltip.Content>
        </Tooltip.Portal>
      </Tooltip.Root>
    </Tooltip.Provider>} />;
}

function Back({ resource }: { resource: "products" | "runs" }) {
  const location = useLocation();
  const navigate = useNavigate();
  const text = resource === "products" ? "返回数据产品" : "返回加工运行";
  return location.state?.from === resource
    ? <Button size="sm" variant="ghost" onClick={() => navigate(-1)}>← {text}</Button>
    : <Link to={"/modeling/" + resource} className={link}>← {text}</Link>;
}

export function Pager({ cursors, setCursors, next, logs = false }: {
  cursors: string[]; setCursors: (value: string[]) => void; next?: string | null; logs?: boolean;
}) {
  if (!next && !cursors.length) return null;
  return <div className="flex items-center justify-end gap-3 p-2">
    <span className={muted}>第 {cursors.length + 1} 页</span>
    <Button size="sm" disabled={!cursors.length} onClick={() => setCursors(cursors.slice(0, -1))}>上一页</Button>
    <Button size="sm" disabled={!next} onClick={() => next && setCursors([...cursors, next])}>{logs ? "继续读取" : "下一页"}</Button>
  </div>;
}
