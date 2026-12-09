// 把一次工具调用的结果分类，供「合理需求是否被拒」分析使用。纯函数，无 I/O。
//
// class:
//   ok          成功
//   denied      授权/暴露/来源校验拒绝（Access denied: <code>）——Lucy 拒绝了请求本身
//   size_limit  响应体积/行数上限（RESPONSE_TOO_LARGE 等）——整请求失败
//   upstream    上游不可用（-32003 等）
//   usage       用法/语义摩擦：调用写法不对，改写即可（缺来源前缀、度量写法、参数校验、无 join 路径）。
//               这类不是「需求被拒」，但每次都要重试，是体验成本，单独统计
//   other       其他失败

// 虽然以 "Access denied:" 开头，但本质是「调用没写全」，改写即可，归入 usage 而不是 denied。
const USAGE_DENIAL_CODES = new Set(["explicit_table_required"]);

const USAGE_PATTERNS = [
  ["count_without_source", /count_without_source/],
  ["measure_without_source", /Measure .* does not reference any source/],
  ["measure_not_predefined", /is not a pre-defined measure/],
  ["input_validation", /Input validation error/],
  ["no_join_path", /No join path/],
  ["no_matching_function", /No matching function/],
  ["source_not_found", /was not found/],
  ["detail_anchor_unresolved", /detail_anchor_unresolved/],
  ["filters_op_unsupported", /filters_op_unsupported/],
  ["client_resource_probe", /resources(\/templates)?\/list failed/]
];

export function classifyStep({ status, text = "" }) {
  const denied = text.match(/Access denied: ([A-Za-z0-9_]+)/);
  if (denied) return USAGE_DENIAL_CODES.has(denied[1]) ? { cls: "usage", code: denied[1] } : { cls: "denied", code: denied[1] };
  if (status === "completed") return { cls: "ok", code: "" };
  if (/RESPONSE_TOO_LARGE/.test(text)) return { cls: "size_limit", code: "RESPONSE_TOO_LARGE" };
  if (/-32003|upstream_unavailable/.test(text)) return { cls: "upstream", code: "upstream_unavailable" };
  for (const [name, re] of USAGE_PATTERNS) if (re.test(text)) return { cls: "usage", code: name };
  return { cls: "other", code: text.slice(0, 60).replace(/\s+/g, " ") };
}

/** 属于「Lucy 拒绝了用户的请求」的类（区别于 usage：用法摩擦）。 */
export const REJECTION_CLASSES = new Set(["denied", "size_limit", "upstream"]);
