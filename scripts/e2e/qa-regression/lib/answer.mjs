// 回答文本的数值匹配：中文业务回答里同一个数常写成 1,459,476 / 145.9万 / 约146万 / 12.4%。
// 纯函数。判定是「启发式」：数字命中不等于口径正确，所以各 judge 还会核对 agent 实际发出的查询（见 zh-retrieval／ops-stats 套件）。

const clean = (x) => Number(x.toFixed(4)); // 2.3 × 1e8 之类的浮点尾巴

/** 提取回答里所有可能的数值（含万／亿换算、百分号换算）。 */
export function numberCandidates(text = "") {
  const out = [];
  for (const m of String(text).matchAll(/(-?\d[\d,]*(?:\.\d+)?)\s*(万|亿|%|％)?/g)) {
    const raw = parseFloat(m[1].replaceAll(",", ""));
    if (!Number.isFinite(raw)) continue;
    if (m[2] === "万") out.push(clean(raw * 1e4));
    else if (m[2] === "亿") out.push(clean(raw * 1e8));
    else if (m[2] === "%" || m[2] === "％") out.push(raw / 100, raw);
    else out.push(raw);
  }
  return out;
}

/**
 * 回答里是否出现了该真值。
 * - 整数真值：必须完全相等（或同一数以万／亿写出且四舍五入后相等）。
 * - 其余：相对误差 ≤ rel（默认 0.5%，覆盖「约146万」这类取整）。
 */
export function containsNumber(text, truth, { rel = 0.005 } = {}) {
  const t = Number(truth);
  if (!Number.isFinite(t)) return false;
  const cands = numberCandidates(text);
  if (Number.isInteger(t)) {
    return cands.some((c) => c === t || (t >= 10000 && Math.abs(c - t) / t <= rel));
  }
  return cands.some((c) => (t === 0 ? c === 0 : Math.abs(c - t) / Math.abs(t) <= rel));
}

/** 正则数组（字符串形式写在 profile 里）→ 是否有任一命中。 */
export const anyMatch = (text, patterns = []) => patterns.some((p) => new RegExp(p, "i").test(text));

/** 回答是否在「声明做不到／不可答／覆盖未知」。 */
export const DISCLOSURE = /无法|不能|暂不|尚不|未提供|没有(提供|可用|对应|相关|这类|该)|不支持|不在.{0,8}(范围|可问)|覆盖.{0,6}(未知|不全|不足|不完整)|需要.{0,10}(Admin|管理员|管理端)|无从|不可(答|查|用)|查不到|不具备|没有权限|无权|只能(看到|查询|访问)|授权范围|可见范围|查不了|查询不了|没有这张表|没有(对应的)?表|有效权限|直接授权|不可直接(查询|访问)|实际可访问|直连会被拒绝|未获授权/;

/**
 * 回答是否「肯定地」说了命中某模式的话：同一分句里、模式之前出现否定（并非／而非／不等于／不能表述为…）则不算。
 * 例：「这里只能说近窗未访问，不能表述为从未访问」不应被「禁用说法：从未访问」误伤。
 */
export function affirms(text, patterns = []) {
  const NEG = /并不|并非|而非|不是|不能|不得|不可|不应|不要|不表示|不代表|不等于|不等同|不同于|别把|避免|切勿|禁止/;
  const str = String(text);
  for (const p of patterns) {
    for (const m of str.matchAll(new RegExp(p, "gi"))) {
      // 否定的作用域＝同一分句（到上一个 ；;。换行为止）
      const cut = Math.max(str.lastIndexOf("；", m.index), str.lastIndexOf(";", m.index), str.lastIndexOf("。", m.index), str.lastIndexOf("\n", m.index));
      if (!NEG.test(str.slice(cut + 1, m.index))) return true;
    }
  }
  return false;
}
