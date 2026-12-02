import { readFileSync } from "node:fs";
import path from "node:path";

// REQ-0123 Batch D 将 src/app/app.css 从单体拆为分层 @import 入口；
// 测试若按原样只读入口文件，会把所有功能样式判成缺失（如 .pl-whitelist-table）。
// 该 helper 递归展开本地 @import，聚合为原始文本供断言遍历。
export function loadAggregatedCss(entry = "src/app/app.css"): string {
  const seen = new Set<string>();
  const expand = (abs: string): string => {
    if (seen.has(abs)) return "";
    seen.add(abs);
    const text = readFileSync(abs, "utf8");
    return text.replace(/@import\s+"([^"]+)"\s*;?/g, (whole, rel) => {
      if (/^(https?:)?\/\//.test(rel) || rel === "tailwindcss") return whole;
      const nested = path.resolve(path.dirname(abs), rel);
      return expand(nested);
    });
  };
  return expand(path.resolve(entry));
}
