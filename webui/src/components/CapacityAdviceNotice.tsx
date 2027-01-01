import type {
  CapacityAssessment,
  MultiYamlCapacityAssessment
} from "../../shared/context-capacity";

export type CapacityNoticeData = CapacityAssessment | MultiYamlCapacityAssessment | null | undefined;

function isMultiYaml(
  data: CapacityAssessment | MultiYamlCapacityAssessment
): data is MultiYamlCapacityAssessment {
  return "exceeded" in data && Array.isArray(data.exceeded);
}

/**
 * REQ-0374 G6 — 行内容量建议提示（非阻断）。
 * 仅 `state === "advise"` 时渲染；`ok` 与 `unmeasured` 不显示，不新增按钮或弹窗。
 */
export function CapacityAdviceNotice({
  capacity,
  className = ""
}: {
  capacity: CapacityNoticeData;
  className?: string;
}) {
  if (!capacity || capacity.state !== "advise") return null;

  if (isMultiYaml(capacity)) {
    return (
      <div
        className={`pl-notice text-xs ${className}`.trim()}
        data-testid="capacity-advice-notice"
        role="status"
      >
        <p className="mb-1">
          {capacity.hint ??
            `容量建议：有 ${capacity.totalExceeded} 个文件超过建议值 ${capacity.recommendTokens ?? ""} tokens（估算值）；建议入口放摘要，细节拆到引用文件或多个页面。`}
        </p>
        {capacity.exceeded.length > 0 ? (
          <ul className="list-disc pl-4 m-0" data-testid="capacity-advice-exceeded-list">
            {capacity.exceeded.slice(0, 5).map((item) => (
              <li key={item.path}>
                <code className="notranslate" translate="no">
                  {item.path}
                </code>
                （约 {item.estTokens} tokens，估算）
              </li>
            ))}
          </ul>
        ) : null}
      </div>
    );
  }

  return (
    <p
      className={`pl-notice text-xs ${className}`.trim()}
      data-testid="capacity-advice-notice"
      role="status"
    >
      {capacity.hint ??
        `容量建议：当前估算约 ${capacity.estTokens} tokens，超过建议值 ${capacity.recommendTokens ?? ""} tokens（估算值）；建议入口放摘要，细节拆到引用文件或多个页面。`}
    </p>
  );
}
