/** Pure receipts do not have the session tool projection. Keep the fallback name-free. */
export function fieldDiscoveryAction(parameter: "filters[].field" | "dimensions[].field" | "measures"): string {
  const kind = parameter === "measures" ? "已声明指标名" : "可用字段名";
  return `停止猜测字段或指标名。先复用该来源的可见定义，或从本会话 tools/list 选择可见的来源定义工具读取。仅用返回的${kind}修正 ${parameter}。无法确认时停止重试并说明缺口。`;
}
