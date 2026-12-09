// 用受治理的度量（lucy_query）现算真值，避免把会变的数字写死在 profile 里。
// spec.kind：scalar＝单个度量的第一格；top＝按维度取前 n 个维度值；group＝维度值→度量值映射。
//
// profile.truth.pinSource＝true 时给查询补 sourceName（取第一个度量的 source 前缀）。lucy-ops 的治理投影源
// 只有带 sourceName 才会物化快照，不带则静默返回空表的 0（见 ops-stats 的 O-nosource 守护）；真值必须走物化路径。
export function pinSourceArgs(profile, args) {
  if (!profile.truth?.pinSource || args.sourceName || args.source) return args;
  const first = args.measures?.[0];
  const name = typeof first === "string" ? first.split(".")[0] : undefined;
  return name ? { ...args, sourceName: name } : args;
}

export async function metricValue(session, profile, spec) {
  const r = await session.call("lucy_query", { connectionId: profile.connectionId, ...pinSourceArgs(profile, spec.args) });
  if (!r.rows) throw new Error(`真值查询失败（${JSON.stringify(spec.args.measures ?? spec.args.dimensions).slice(0, 80)}）：${r.denied ?? r.text.slice(0, 120)}`);
  if (spec.kind === "scalar") return Number(r.rows[0]?.[0] ?? NaN);
  const dim = spec.args.dimensions[0].field.split(".").pop();
  const di = r.headers.indexOf(dim);
  if (spec.kind === "top") return r.rows.slice(0, spec.n ?? 1).map((x) => String(x[di]));
  const mi = r.headers.findIndex((_, i) => i !== di);
  return Object.fromEntries(r.rows.map((x) => [String(x[di]), Number(x[mi])]));
}

export async function loadMetrics(session, profile) {
  const counts = {};
  for (const [name, spec] of Object.entries(profile.truth.metrics)) counts[name] = await metricValue(session, profile, spec);
  return counts;
}
