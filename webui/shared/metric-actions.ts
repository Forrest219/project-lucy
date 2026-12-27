export const metricActions = {
  "draft.create": "新建草稿", "draft.update": "编辑草稿", "draft.import": "批量导入草稿",
  "binding.apply": "调整绑定", certify: "认证", uncertify: "取消认证", "certified.update": "维护已认证指标",
  deprecate: "废弃", restore: "恢复为草稿", "deprecated.update": "维护已废弃指标", move: "移动或重命名",
  delete: "删除", "receipt.read": "查阅操作回执"
} as const;
export type MetricAction = keyof typeof metricActions;
export const metricActionNames = Object.keys(metricActions) as MetricAction[];
export function metricActionTuple(key: MetricAction) {
  return { capability_id: "metric." + key, action: key.split(".").at(-1)!, view: key === "receipt.read" ? "receipt" : "change" };
}
