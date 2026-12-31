#!/usr/bin/env node
/**
 * 脚手架：一键生成符合 lint:spec-docs 形态规范的 Plan（docs/plans/）或 Roadmap 文档（docs/roadmap/），
 * 并自动登记进对应 README.md 索引表。
 *
 * 用法：
 *   npm run new:plan -- <slug> [--title "中文标题"] [--date YYYYMMDD]
 *   npm run new:roadmap -- <slug> [--title "中文标题"] [--date YYYYMMDD]
 */
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const REPO_ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const SLUG_RE = /^[a-z0-9]+(?:-[a-z0-9]+)*$/;
const VERSION_SEGMENT_RE = /^v\d+p\d+$/i;

function todayYyyymmdd() {
  const now = new Date();
  const yyyy = String(now.getFullYear());
  const mm = String(now.getMonth() + 1).padStart(2, "0");
  const dd = String(now.getDate()).padStart(2, "0");
  return `${yyyy}${mm}${dd}`;
}

function formatDate(yyyymmdd) {
  return `${yyyymmdd.slice(0, 4)}-${yyyymmdd.slice(4, 6)}-${yyyymmdd.slice(6, 8)}`;
}

function parseArgs(argv) {
  const opts = { kind: null, slug: null, title: null, date: todayYyyymmdd() };
  for (let i = 0; i < argv.length; i += 1) {
    const arg = argv[i];
    if (arg === "--kind" && argv[i + 1]) opts.kind = argv[++i];
    else if (arg.startsWith("--kind=")) opts.kind = arg.slice("--kind=".length);
    else if (arg === "--title" && argv[i + 1]) opts.title = argv[++i];
    else if (arg.startsWith("--title=")) opts.title = arg.slice("--title=".length);
    else if (arg === "--date" && argv[i + 1]) opts.date = argv[++i];
    else if (arg.startsWith("--date=")) opts.date = arg.slice("--date=".length);
    else if (!arg.startsWith("-") && !opts.slug) opts.slug = arg;
  }
  return opts;
}

function insertIntoIndex(indexRel, entryLine) {
  const abs = path.join(REPO_ROOT, indexRel);
  if (!existsSync(abs)) return;
  const text = readFileSync(abs, "utf8");
  const lines = text.split("\n");
  const sepIdx = lines.findIndex((line) => /^\|---\|---\|/.test(line.trim()));
  if (sepIdx >= 0) {
    lines.splice(sepIdx + 1, 0, entryLine);
    writeFileSync(abs, lines.join("\n"), "utf8");
  } else {
    writeFileSync(abs, `${text.trimEnd()}\n${entryLine}\n`, "utf8");
  }
}

function main() {
  const opts = parseArgs(process.argv.slice(2));
  if (opts.kind !== "plan" && opts.kind !== "roadmap") {
    console.error("Usage: node scripts/new-doc.mjs --kind <plan|roadmap> <slug> [--title \"...\"] [--date YYYYMMDD]");
    process.exit(2);
  }
  if (!opts.slug || !SLUG_RE.test(opts.slug)) {
    console.error("Error: <slug> 须只包含小写字母、数字和连字符（例如 row-policy-perf）。");
    process.exit(2);
  }
  if (!/^\d{8}$/.test(opts.date)) {
    console.error("Error: --date 须为 YYYYMMDD（8 位数字）。");
    process.exit(2);
  }
  const badVer = opts.slug.split("-").find((part) => VERSION_SEGMENT_RE.test(part));
  if (opts.kind === "plan" && badVer) {
    console.error(`Error: Plan slug 不得包含版本段「${badVer}」，请将版本号写入文档头部元数据。`);
    process.exit(2);
  }

  const isoDate = formatDate(opts.date);
  const title = opts.title || opts.slug;
  const dirRel = opts.kind === "plan" ? "docs/plans" : "docs/roadmap";
  const indexRel = `${dirRel}/README.md`;
  const filename =
    opts.kind === "plan"
      ? `lucy-${opts.date}-${opts.slug}-plan.md`
      : `lucy-${opts.date}-${opts.slug}.md`;
  const targetRel = path.posix.join(dirRel, filename);
  const targetAbs = path.join(REPO_ROOT, targetRel);

  if (existsSync(targetAbs)) {
    console.error(`Error: 文件已存在：${targetRel}`);
    process.exit(1);
  }

  mkdirSync(path.join(REPO_ROOT, dirRel), { recursive: true });

  const alignment = [
    "| 适用域 | 待填 |",
    "| 对齐依据 | 待填 |"
  ].join("\n");
  const content =
    opts.kind === "plan"
      ? `# ${title}

| 字段 | 内容 |
|---|---|
| 文档类型 | 实施 Plan |
| 版本 / 日期 | v0.1 / ${isoDate} |
${alignment}
| 状态 | S1｜v0.1 草案（待评审；未获开发授权；≠ 功能合同收口；≠ UAT PASS；≠ 可上线） |
| 授权边界 | 仅方案起草与评审；未获委托人开发授权前不得修改运行代码 |
| 验收 | 按对应 Spec 与测试台套件验收；UAT PASS ≠ 功能合同收口 ≠ 可上线 |

## 目标

（写明本 Plan 要达成的核心目标与范围边界。）

## 开工前置

1. 对应需求已入常青需求池并完成 Spec 终稿确权。
2. 已获得委托人明示开发授权。

## 实施步骤

1. Step 1：……

## 验收

- 单测与门禁命令：\`npm run lint:spec-suite\`
- 按[最小充分验收范围](../governance/spec-and-ledger-governance.md#acceptance-scope)引用本条 SC，列出成功、适用的拒绝与合法恢复。普通 MCP 默认采用 mip local，复用功能跑次做局部计时对照。
- 按[资源与夹具](../qa/uat/scale-baseline.md#new-contracts)选型，普通功能默认 2C/4Gi、lean，小批量自建或复用。
<!-- 仅追加故障演练、专项 MIP 或跨 Spec 联验时，引用风险、受影响路径、证据缺口、最小用例和阻断依据。与配对 UAT 同步。 -->

## 完成定义

- 本条出口的验收项具备可复核证据，开发台／测试台／常青池同码镜像一致。

## 风险

- （列出关键风险与回滚／止损手段。）
`
      : `# ${title}

| 字段 | 内容 |
|---|---|
| 文档类型 | 路线图／治理编排文档（不是功能 Spec，不授权实现） |
| 版本 / 日期 | v0.1 / ${isoDate} |
${alignment}
| 状态 | 生效中（${isoDate}）。≠ 开发授权；≠ 功能合同收口；≠ UAT PASS；≠ 可上线 |
| 授权边界 | 本文件仅做方向／排期／进度编排，不替代单条需求的终稿确权、开发授权或 UAT 判定 |

## 概览

（写明本治理／路线图／进度板文档的定位与适用范围。）
`;

  writeFileSync(targetAbs, content, "utf8");
  const indexLine = `| [${title}](${filename}) | ${opts.kind === "plan" ? "S1｜v0.1 草案；未获开发授权；≠ 可上线。" : `v0.1（${isoDate}）；≠ 开发授权；≠ 可上线。`} |`;
  insertIntoIndex(indexRel, indexLine);

  console.log("请填写适用域、依据文件链接与条件字段。登记要求见 docs/governance/spec-and-ledger-governance.md#alignment，模板占位不能通过检查。");
  console.log(`Created: ${targetRel}`);
  console.log(`Indexed: ${indexRel}`);
  console.log(`Verify:  node scripts/lint-spec-docs.mjs --file ${targetRel}`);
}

main();
