// 对照真值：每分区行数。优先直查对照库（mysql 命令行，口令只读自环境变量），
// 没有对照库访问时回退到 profile 里声明的静态值（夹具是确定性的），并在报告里标明来源。
// 两种来源都可用但不一致 → 夹具漂移，直接报错，不带病跑。
import { execFileSync } from "node:child_process";

export function loadTruth(profile, env = process.env) {
  const t = profile.truth ?? {};
  const fixed = t.expectedPartitionCounts ?? {};
  const pw = t.passwordEnv ? env[t.passwordEnv] : "";
  if (!t.partitionCountSql || !pw) {
    if (!Object.keys(fixed).length) throw new Error("没有可用真值：既无对照库口令环境变量，也未在 profile.truth.expectedPartitionCounts 声明静态值");
    return { counts: fixed, source: "static(profile)" };
  }
  let out;
  try {
    out = execFileSync(
      t.client ?? "mysql",
      [`-h${t.host ?? "127.0.0.1"}`, `-P${t.port ?? 9030}`, `-u${env[t.userEnv] ?? t.user ?? "root"}`, `-p${pw}`, "-N", "-B", "-e", t.partitionCountSql],
      { encoding: "utf8", stdio: ["ignore", "pipe", "ignore"], timeout: 60_000 }
    ).trim();
  } catch (e) {
    throw new Error(`对照库直查失败（${t.client ?? "mysql"} ${t.host ?? "127.0.0.1"}:${t.port ?? 9030}）：${e.code ?? e.status ?? "error"}`);
  }
  const counts = Object.fromEntries(out.split("\n").map((l) => l.split("\t")).map(([k, n]) => [k, Number(n)]));
  if (Object.keys(fixed).length) {
    const drift = Object.keys({ ...fixed, ...counts }).filter((k) => fixed[k] !== counts[k]);
    if (drift.length) throw new Error(`夹具漂移：对照库与 profile 声明不一致（${drift.map((k) => `${k}: db=${counts[k]} profile=${fixed[k]}`).join("; ")}）`);
  }
  return { counts, source: "db(direct)" };
}
