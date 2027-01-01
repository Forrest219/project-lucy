/**
 * Lucy v0.25 P1-3 — 访问关系图图例。
 *
 * Authority: REQ-0400 `docs/specs/lucy-20270101-access-map-evidence-spec.md`
 *   - 实心带宽 = 访问路径数（普通带 accent；重复调用不放大）
 *   - 虚线轮廓 = 授权余量（示意宽度、封顶；正常态才称闲置授权）
 *   - 虚线中线 = 当前差异未确认（需复核；不叠加确证措辞）
 *   - 实线轮廓 = 确凿越权（调用当时授权亦不覆盖）
 *   - 审计不可用：图例随数据切换为「授权仅示意」，不呈现闲置/风险/余量结论
 *   - 授权部分缺失：授权余量与闲置清单暂停判定
 *
 * Forbidden：授权路径宽度主释义；深色内核主释义。
 */
import type { AccessMapMeta } from "./AccessMapTypes";
import type { AccessMapEvidenceMode } from "./accessMapEvidence";

export type AccessMapLegendMetaProps = {
  meta: AccessMapMeta;
};

export type AccessMapLegendProps = {
  /** 整体证据模式；缺省为正常态（保持旧调用兼容）。 */
  mode?: AccessMapEvidenceMode;
};

/**
 * 图例短行：正常态恰好四项；降级态随数据切换。
 */
export function AccessMapLegend({ mode = "ok" }: AccessMapLegendProps = {}) {
  if (mode === "access_unknown" || mode === "grant_unavailable") {
    return (
      <div
        className="flex flex-wrap items-center gap-x-4 gap-y-1 text-xs text-fg-muted"
        data-testid="access-map-legend"
        data-evidence-mode={mode}
      >
        <span
          className="flex items-center gap-1"
          data-testid="access-map-legend-grant-schematic"
        >
          <span
            className="inline-block h-2 w-6 border border-dashed border-fg-muted bg-fg-muted/10"
            aria-hidden="true"
          />
          授权仅示意（示意宽度，封顶，不与实心带同尺度）
        </span>
        <span
          className="flex items-center gap-1"
          data-testid="access-map-legend-access-unknown"
        >
          审计数据不可用：访问情况未知，不呈现风险或余量结论
        </span>
      </div>
    );
  }

  const idleItem =
    mode === "grant_partial" ? (
      <span
        className="flex items-center gap-1"
        data-testid="access-map-legend-idle-paused"
      >
        <span
          className="inline-block h-2 w-6 border border-dashed border-fg-muted bg-fg-muted/10"
          aria-hidden="true"
        />
        授权余量暂停判定（授权部分缺失，恢复后重算）
      </span>
    ) : (
      <span className="flex items-center gap-1" data-testid="access-map-legend-idle">
        <span
          className="inline-block h-2 w-6 border border-dashed border-fg-muted bg-fg-muted/10"
          aria-hidden="true"
        />
        虚线轮廓 = 闲置授权（示意宽度，封顶，不与实心带同尺度）
      </span>
    );

  return (
    <div
      className="flex flex-wrap items-center gap-x-4 gap-y-1 text-xs text-fg-muted"
      data-testid="access-map-legend"
      data-evidence-mode={mode}
    >
      <span className="flex items-center gap-1" data-testid="access-map-legend-width">
        {/* 与图中普通实心带一致：实色 accent（白底 5.82:1），不叠透明度。 */}
        <span className="inline-block h-2 w-6 rounded-sm bg-accent" aria-hidden="true" />
        流带宽度 = 访问路径数
      </span>
      {idleItem}
      <span className="flex items-center gap-1" data-testid="access-map-legend-review">
        {/* 与图中需复核带一致：浅 warning 带（bg-warning/30）＋ warning-strong 虚线中线。 */}
        <span className="relative inline-block h-2 w-6 bg-warning/30" aria-hidden="true">
          <span className="absolute inset-x-0 top-1/2 border-t-2 border-dashed border-warning-strong" />
        </span>
        虚线 = 需复核
      </span>
      <span className="flex items-center gap-1" data-testid="access-map-legend-confirmed">
        {/* 与图中确凿越权带一致：浅 danger-strong 带＋ danger-strong 实线轮廓。 */}
        <span
          className="inline-block h-2 w-6 border-2 border-danger-strong bg-danger-strong/30"
          aria-hidden="true"
        />
        实线 = 确凿越权
      </span>
    </div>
  );
}

/**
 * 图例元信息（chart-first Spec §5.4）。
 */
export function AccessMapLegendMeta({ meta }: AccessMapLegendMetaProps) {
  return (
    <div className="flex flex-wrap items-center gap-x-4 gap-y-1 text-xs text-fg-muted">
      <span data-testid="access-map-legend-trust">关联口径：已确认关联</span>
      <span className="notranslate" translate="no" data-testid="access-map-legend-window">
        统计窗口：{meta.window.startIso} ~ {meta.window.endIso}
      </span>
    </div>
  );
}
