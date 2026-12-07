import {
  Callout,
  Card,
  CardBody,
  CardHeader,
  Divider,
  Grid,
  H1,
  H2,
  H3,
  Pill,
  Row,
  Stack,
  Stat,
  Table,
  Text,
  computeDAGLayout,
  useCanvasState,
  useHostTheme,
} from "cursor/canvas";
import type { Color } from "cursor/canvas";

/**
 * 依赖图（v0.13；阶段码＝Spec 头部原值）：每个框以 Spec 编号为首行追溯点，末行为 Spec 头部「阶段」原值＋测试台判定；子项用 ▸ 挂在所属 Spec 下。
 * 数据来源（v0.12，2026-12-07 22:01，分支 lucy-v0.40 @ dd28cea5 ＋ 工作区未提交改动 ＋ 活跃工作树）：
 * - REQ-0161 升 S5（PASS WITH GAP，e4d726af）；REQ-0191 SQLite r4 严格 PASS 升 S5；连接闸现行 4/5
 * - REQ-0197 Hive 已合入 dd28cea5（委托人明示准予，D10），仍 NOT RUN
 * - REQ-0213 高压加固：B1（f83fa719）8/8 PASS，未入 v0.40.0 范围单（GAP-LEDGER）
 * - REQ-0172（dcadf9a）Gate A 主体过、WRC-03 与追加负载未过；REQ-0171（750f43bc）CDP-01 BLOCKED
 * - 水位分支 39c2db18 已入 lucy-v0.40（v0.11 误写为待合入，已更正）
 */

type BatchId = "B0" | "B1" | "B2A" | "B2B" | "B3" | "B4" | "P1" | "P2";
type Work = "文书" | "重跑" | "补证" | "开发" | "决策";

const BATCHES: Array<{
  id: BatchId;
  name: string;
  color: Color;
  when: string;
  scope: string;
  exit: string;
}> = [
  {
    id: "B0",
    name: "批 0｜文书收口与入池",
    color: "gray",
    when: "立即执行（零开发）",
    scope:
      "3 条核心项已合入主干并拿干净候选绿证，Spec→S5／INDEX／池表已在工作区同步，待提交台账与 3 份 S5 收口记录并跑 pm:gaps:sync：REQ-0162（160e5945，bto-r2 全 9 项 PASS，现行 2k–5k 合同）、REQ-0196（61126d37，mssql-r1 严格 PASS）、REQ-0115（61126d37，ana-r1 严格 PASS）；GAP-CONN-PREMATURE 已清零（SQLite r4 PASS）。REQ-0192 将工作区 r3 报告提交落盘 runs/ 并确认 QLA-03 载体口径后收口。另将 2 个未入池阻塞项入池（REQ-0183 G08 泄露、REQ-0162 ≥8k 升档合同）并提交 data-sources.html 等工作区改动。",
    exit: "3 条台账提交落盘（0162／0196／0115 已 S5，仅缺提交）；0192 登记收口；GAP-CONN-PREMATURE 已清零",
  },
  {
    id: "B1",
    name: "批 1｜宽 Role 与控制面水位修复",
    color: "red",
    when: "进行中（水位分支 39c2db18 已入主干；dcadf9a 上 Gate A 主体过，WRC-03 与追加负载未过）",
    scope:
      "REQ-0172 v1.2 T5 已合入（0c4fd4cf），T6 待核。水位修复分支 39c2db18 已入 lucy-v0.40（V8 old-gen 预算、ktx 子进程收束、常驻 Manifest 共享、周期任务串行化）。单次 PATCH 剖析（2026-12-07-patch-stage-profile）证实全量读／解析／摘要配置 11 遍＋非堆滞留 ~460 MiB（即 D171-07）。dcadf9a 候选 Gate A 主体通过，WRC-03 与追加负载仍待处置。feat/req0171-wave4a（e62c2c0b）未入主干。",
    exit: "Gate A 全绿（WRC-03 权威证明、追加负载不替换）；未过则按 D1 另确权 B 段摘要化",
  },
  {
    id: "B2A",
    name: "批 2A｜波次 1 四套核心统一重跑",
    color: "orange",
    when: "批 1 后，同一干净候选（gitDirty=0），串行错峰",
    scope:
      "按 WAL 灌数错题的顺序初始化夹具（fresh 卷 → 先灌 legacy → 一次性 stage-access-wal），以 .lucy-access 计数复核就绪；依次重跑 WRC（0172）→ CDP（0171）→ RWD（0173）三套 G-SUITE；LCR（0161）已在统一候选 e59f9994 上 PASS WITH GAP 并 S5，候选变更时再重跑。全绿即宣告「波次 1 全绿」，立即解锁批 3／批 4。同镜像顺带提前开工 REQ-0202 Tier 1–2（HWS-01..05）落盘首份压测基线早排雷（不挡批 2A 出口）。",
    exit: "3 条波次 1 余量全绿（0171、0172、0173 判 S5；0161 已 S5），并撤除 0171、0173「验证后置」标记；0202 获 Tier 1–2 基线",
  },
  {
    id: "B2B",
    name: "批 2B｜同候选非核心复测",
    color: "pink",
    when: "批 2A 同候选顺带执行（紧随 2A 后）",
    scope:
      "复用批 2A 同一干净候选复测 9 条非核心：AWL（REQ-0143）、READ-RES（030-096，之后跑 030-098）、CORE-AVAILABILITY 五条（082／083／084／090／091）以及 SPX（REQ-0148 补证）。单条 FAIL 按处置单写明去向，不回滚波次 1 结论。",
    exit: "9 条逐条判 S5，或写明去向",
  },
  {
    id: "B3",
    name: "批 3｜R4 复测与准入解锁",
    color: "purple",
    when: "批 2A 出口（即 R3 出口）后；不必等 2B",
    scope:
      "REQ-0170 的 AOC 属 R4、须另授权，按进度板「待 R3 出口后执行」（提前到只等 0161 须 D8 确认）；开跑需三样：LCR-07B 证据、AOC-12 SEED 具名接受（D6）、运行镜像对齐候选。030-099 随稳定候选具名接受基线并补 SOAK。波次 1 全绿后才能给 REQ-0128、030-028 发开发授权（D7 建议现在改挂 0.45 减噪）。",
    exit: "0170 和 099 判 S5；两条 S1 有去向",
  },
  {
    id: "B4",
    name: "批 4｜规模闸与体验闸 B 档",
    color: "yellow",
    when: "批 2A 后（target-10k 冷启与 0162 2k–5k 均已落地）",
    scope:
      "target-10k 冷启与 XL=0 已由 160e5945 排雷、REQ-0162 现行 2k–5k 合同转批 0 收口。本批聚焦两道闸关门：① 规模闸：完成 ≥8k 升档合同（D4）、后台进程有界（0133/0134/0156 B 档）、0172 5k 宽角色复验，以及 REQ-0202 终验关门（补跑 Tier 3 HWS-06..07 并用锁仓候选复验 Tier 1–2，整套转 PASS 升 S5）；② 体验闸：在 target-10k 用前台浏览器复验 10 锚点（强依赖 0143，波次 1 全绿为软依赖）。",
    exit: "0202 判 S5；规模闸与体验闸全部转绿",
  },
  {
    id: "P1",
    name: "并行轨 P1｜独立小项与 0.35 补证",
    color: "green",
    when: "近清零（已完成 8/9，余 1 条）",
    scope:
      "0.35 补证（0123/030-110/030-102）已全部沉降归档，零前置 9 条全部清账。仅余 REQ-0183 待 D3 裁定（若破例修 G08，须同步补齐 G05 与 G09/G10/F06 三条 PARTIAL，或判 FAIL 转 0.45）。",
    exit: "余 1 条按 D3 裁定收口或转 0.45",
  },
  {
    id: "P2",
    name: "并行轨 P2｜连接闸",
    color: "blue",
    when: "收尾阶段（4/5 引擎严格 PASS 就绪，余 Hive）",
    scope:
      "SQL Server（0196）、ClickHouse／DuckDB（0115）已严格 PASS 并合入 61126d37；SQLite（0191）r4 严格 PASS；data-sources.html 过度承诺已在工作区清理。REQ-0197（Hive）已于 dd28cea5 合入主干（委托人明示准予，越过原纪律，记 D10），代码与夹具就位但仍 NOT RUN；HS2 实机、前台浏览器、慢查询取消与正式 UAT 未补证，其 UDS 代次依赖 0171 仍 FAIL。",
    exit: "0197 严格 PASS 后，按总册条件收口 0190",
  },
];

type Item = {
  id: string;
  title: string;
  dev: string;
  uat: string;
  blocker: string;
  exit: string;
  work: Work;
  batch: BatchId;
  core: boolean;
};

const ITEMS: Item[] = [
  { id: "REQ-0192", title: "MCP 查数 limit 分档", dev: "S4", uat: "INDEX 仍为 NOT PASS", blocker: "r3 报告（PASS WITH FINDINGS，漂移归 REQ-0205）在工作区未提交；QLA-03 载体口径待确认", exit: "提交落盘 r3 报告、确认载体口径后登记 INDEX 并收口", work: "文书", batch: "B0", core: false },
  { id: "REQ-0172", title: "宽角色去笛卡尔积", dev: "S4", uat: "WRC FAIL（dcadf9a）", blocker: "dcadf9a 上 Gate A 五次冷启 24/24 写请求、窗口内零替换，WRC-01／02 与 WRC-07 PASS；WRC-03 暖预览缺权威证明（BLOCKED）；追加负载仍两次 RSS 替换；水位分支 39c2db18 已入主干", exit: "补 WRC-03 权威证明；同编排对照追加负载替换；WRC-04–06 统一复验", work: "重跑", batch: "B2A", core: true },
  { id: "REQ-0171", title: "控制面与数据面隔离", dev: "S4", uat: "CDP FAIL（750f43bc）", blocker: "CDP-06／07 PASS；CDP-01 注入面 BLOCKED（ACCESS_GUARD_SYNC_UNAVAILABLE，独立缺陷待排期）；CDP-08 宽 Role 预览仍触发替换；四套全量受 seed↔WAL 兼容 gap 阻断；Wave 4a e62c2c0b 未入主干", exit: "排期修 access-guard sync 缺陷，按 WAL 错题顺序重跑 CDP 全套", work: "重跑", batch: "B2A", core: true },
  { id: "REQ-0173", title: "运行路径去重", dev: "S4", uat: "RWD FAIL", blocker: "RWD-D0 和 ops 写窗触发替换及 lucy_catalog 403；ops 写窗全量重编译已并入本条，403（D171-02）待复验", exit: "批 1 确认 T5/T6 不覆盖 ops 写窗，在本条内处理后重跑 RWD 全量", work: "重跑", batch: "B2A", core: true },
  { id: "REQ-0143", title: "授权写入不拖死进程", dev: "S4", uat: "AWL FAIL", blocker: "替换风暴（与 0172 同根）；171-F SC-04/07", exit: "重跑 AWL，判 S5 或 superseded", work: "重跑", batch: "B2B", core: false },
  { id: "REQ-030-096", title: "交互读韧性", dev: "S4.2", uat: "READ-RES FAIL", blocker: "须在 0171 分进程候选上复测；20 路同发 P50 268 ms，上限 200 ms", exit: "G1/G2/09-C–F/SC-10 封存", work: "重跑", batch: "B2B", core: false },
  { id: "REQ-030-098", title: "默认采用业务上下文", dev: "S4.1", uat: "PASS WITH GAP", blocker: "等 030-096 封存", exit: "双宿主 live/PERF/MIX", work: "重跑", batch: "B2B", core: false },
  { id: "REQ-030-082", title: "探针纯内存", dev: "S4", uat: "CORE-AVAIL FAIL", blocker: "livez 1215 ms，上限 1000 ms；进程模型已被 0171 改变", exit: "STD-02 livez ≤ 1000 ms", work: "重跑", batch: "B2B", core: false },
  { id: "REQ-030-083", title: "重任务容量控制", dev: "S4", uat: "CORE-AVAIL FAIL", blocker: "同上", exit: "完整 F62", work: "重跑", batch: "B2B", core: false },
  { id: "REQ-030-084", title: "关停排空", dev: "S4", uat: "CORE-AVAIL FAIL", blocker: "同上", exit: "完整 F63", work: "重跑", batch: "B2B", core: false },
  { id: "REQ-030-090", title: "热重载在途保护", dev: "S4", uat: "CORE-AVAIL FAIL", blocker: "跨进程重载屏障缺口（REQ-0204）未经实跑", exit: "完整 F69 矩阵", work: "重跑", batch: "B2B", core: false },
  { id: "REQ-030-091", title: "语义写入有界等待", dev: "S5.func（缺证）", uat: "CORE-AVAIL FAIL", blocker: "同上", exit: "F70 单独判定", work: "补证", batch: "B2B", core: false },
  { id: "REQ-0148", title: "发布后装载新口径", dev: "S5.func（缺证）", uat: "BLOCKED（取证缺口）", blocker: "Wave B 有 SPX-04 浏览器结果，跑次未归档可核验的前台与分列计时；需稳定 target-3m 栈", exit: "SPX-04 前台与 API 分列计时归档", work: "补证", batch: "B2B", core: false },
  { id: "REQ-0170", title: "企业三档角色", dev: "S4", uat: "NOT PASS（55181）", blocker: "AOC-06 PASS WITH GAP、AOC-17 PASS；AOC-18 仍依赖 LCR-07B（复探 404）；AOC-12 SEED 待具名接受；运行镜像未对齐；AOC 属 R4 须另授权", exit: "LCR-07B 夹具补齐＋AOC-12 具名接受＋镜像对齐后跑 AOC 全套（提前须 D8）", work: "重跑", batch: "B3", core: false },
  { id: "REQ-030-099", title: "MCP 问询性能基准", dev: "S4", uat: "SEED_ONLY", blocker: "需稳定候选；SOAK 未跑", exit: "LATEST.json 具名接受并补 SOAK", work: "重跑", batch: "B3", core: false },
  { id: "REQ-0128", title: "query-bind 失败追溯", dev: "S1", uat: "—", blocker: "终稿未确权；波次 1 全绿前不得发开发授权", exit: "终稿、授权、开发、UAT（或按 D7 转 0.45）", work: "开发", batch: "B3", core: false },
  { id: "REQ-030-028", title: "物理新鲜度合同", dev: "S1", uat: "—", blocker: "同上；Hive 零全表扫边界依赖 0197", exit: "终稿、授权、开发、UAT（或按 D7 转 0.45）", work: "开发", batch: "B3", core: false },
  { id: "REQ-0202", title: "503／504 高水位压测基准", dev: "S3", uat: "NOT RUN", blocker: "target-3m 隔离夹具预检通过；Gate A 主体已在 dcadf9a 通过，待批 2A 最终冻结镜像；Tier 3 前置已畅通", exit: "批 2A 同镜像提前跑 Tier 1–2 落首份 runs/ 基线；批 4 补 Tier 3 并全套复验升 S5", work: "重跑", batch: "B4", core: true },
  { id: "REQ-0183", title: "MCP 明细 grain 诚实", dev: "S4", uat: "NOT PASS", blocker: "G05 空列拒绝；G08 secret_grain 泄露；另 3 条 PARTIAL（G09/G10/F06）", exit: "按 D3 裁定破例修复＋补齐 3 条 PARTIAL，或转 0.45", work: "决策", batch: "P1", core: false },
  { id: "REQ-0197", title: "Hive 实机认证", dev: "S3（已合入 dd28cea5）", uat: "NOT RUN", blocker: "代码已入主干（委托人明示准予，越过原「批 2A 前不得合入」纪律，见 D10）；HS2 实机、前台浏览器、慢查询取消与正式 UAT 未补证；强依赖 0171 UDS 代次契约（0171 仍 FAIL）", exit: "HS2 实机＋前台浏览器＋慢查询取消跑次出严格 PASS，支持矩阵 planned 转 verified", work: "补证", batch: "P2", core: true },
  { id: "REQ-0213", title: "高压稳定性加固（伞形 12 项）", dev: "S3（B1 已落地）", uat: "NOT PASS（B1 f83fa719：8/8 PASS；HWS-01 树峰值 612.25 MiB FAIL）", blocker: "池目标 v0.40.0 但未入 v0.40.0-scope（GAP-LEDGER 红）；B1 候选分支未入主干；B2 确权口径与 REQ-0171 修订不一致（D9）", exit: "入范围单、裁定 B2 后经 D171-07 闭环 HWS-01；B3／B4 逐批确权后跑 HPH-05–10", work: "开发", batch: "B4", core: true },
  { id: "REQ-0190", title: "连接闸伞形总册", dev: "S1", uat: "由子项承载", blocker: "0196／0115／0191 已严格 PASS；0197 已合入、待严格 PASS；相关文档提交待做", exit: "0197 严格 PASS 且手册改动提交后直接闭口", work: "文书", batch: "P2", core: true },
];

const CLEARED: string[][] = [
  ["REQ-0187 ·核心", "B 档体验总册", "批 0", "S5（文书收口）", "2026-12-07 收口记录（总册绿 ≠ 消费者 PASS）"],
  ["REQ-0129", "行权限配置 Phase 0", "P1", "S5（补证 PASS）", "2026-12-07 rp-bs-lean 前台分列计时"],
  ["REQ-0130", "行权限任务向导", "P1", "S5（补证 PASS）", "2026-12-07 rp-bs-lean 前台分列计时"],
  ["REQ-030-101", "启用表三态诚实", "P1", "S5（PASS WITH FINDINGS）", "2026-12-07 etl-supp（F1 为其他套件陈旧夹具）"],
  ["REQ-0123", "设计系统强制落地（0.35）", "P1", "S5（补证 PASS，已沉降）", "2026-12-07 ds123-supp，已移入 archive.md"],
  ["REQ-030-110", "语义层 source 写接口诚实（0.35）", "P1", "S5（PASS WITH FINDINGS，已沉降）", "2026-12-07 swh06-supp，已移入 archive.md（F1/F2 待评估）"],
  ["REQ-0167", "持续感知 WebUI 开关", "P1", "S5（UAT PASS 收口）", "2026-12-07 dws-r4 空 SQLite 显式 0 计数＋前台分列计时"],
  ["REQ-030-102", "假活状态自愈与探针一致性（0.35）", "P1", "S5（补证 PASS，已沉降）", "2026-12-07 p181-supp 隔离栈真实假活＋前台就绪耗时，已移入 archive.md"],
  ["REQ-0185", "本机 Docker 重建可靠性（工程门禁）", "P1", "S5（冷／温实测出口）", "2026-12-07 干净 worktree 冷构建 342.5s／默认 300s 温缓存 131.9s 双通过"],
  ["REQ-0161", "正式 Role lucy_config（核心）", "批 2A", "S5（PASS WITH GAP）", "2026-12-07 统一候选 e59f9994 LCR-R0–11 全过；AC11 委托人具名接受；G1 为 LCR-10 空集成立；已合入 e4d726af"],
  ["REQ-0191", "SQLite 闭环（连接闸）", "P2", "S5（严格 PASS，r4）", "2026-12-07 codex-sqlite-r4，干净候选 f47fbcdb，SQLITE-R0–08 全过"],
  ["REQ-0162", "大批量选表写韧性（核心）", "批 0", "S5（bto-r2 PASS）", "2026-12-07 bto-r2 target-10k 2C/4Gi 全 9 项 PASS；收口记录待提交"],
  ["REQ-0196", "SQL Server 闭环（核心）", "批 0", "S5（mssql-r1 严格 PASS）", "2026-12-07 mssql-r1 干净候选严格 PASS；已合入 61126d37；收口记录待提交"],
  ["REQ-0115", "ClickHouse／DuckDB（核心）", "批 0", "S5（ana-r1 严格 PASS）", "2026-12-07 ana-r1 双引擎严格 PASS；已合入 61126d37；收口记录待提交"],
];

type Tone = "done" | "fail" | "test" | "dev";

type GNode = {
  id: string;
  kind: "spec" | "sub" | "unfiled" | "gate";
  spec: string; // 首行：Spec 编号（子项用 ▸ 挂在所属 Spec 下；闸口写闸口名）
  name: string; // 次行：短名
  stage?: string; // Spec 头部「阶段」原值（* 表示工作区未提交）
  verdict?: string; // 测试台判定
  tone?: Tone; // 状态着色：done 已 S5｜fail 测试台 FAIL／NOT PASS 返工｜test 验收中、BLOCKED 或 S5.func 缺证｜dev S0–S3
  deps?: string; // 闸口：判定所依赖的 Spec 编号
  batch?: BatchId;
  emphasis?: boolean;
};

const NODES: GNode[] = [
  { id: "wr", kind: "sub", spec: "REQ-0172 ▸ Plan v1.2", name: "WRC01 修复＋水位分支", stage: "Plan v1.2", verdict: "水位已入主干", tone: "test", batch: "B1" },
  { id: "ag", kind: "sub", spec: "REQ-0171 ▸ D171-01／05", name: "守卫与注入面缺陷", stage: "已修", verdict: "待实机复验", tone: "test", batch: "B1" },
  { id: "f07b", kind: "sub", spec: "REQ-0161 ▸ LCR-07B", name: "故障注入夹具", stage: "缺夹具", verdict: "BLOCKED", tone: "dev", batch: "B1" },
  { id: "k10", kind: "spec", spec: "REQ-0186", name: "target-10k 规模夹具", stage: "S5", verdict: "PASS", tone: "done" },
  { id: "c10k", kind: "sub", spec: "REQ-0186 ▸ b1 冷启遗留", name: "target-10k 冷启稳定", stage: "已排雷", verdict: "160e5945", tone: "done" },
  { id: "u8k", kind: "unfiled", spec: "待入池 ▸ 挂靠 REQ-0162", name: "≥8k 升档合同", stage: "无 Spec 编号", verdict: "D4 待决", tone: "dev", batch: "B4" },
  { id: "s02", kind: "sub", spec: "REQ-0191 ▸ SQLITE-02", name: "只读徽标前台复验", stage: "修复已合入", verdict: "r4 PASS", tone: "done", batch: "P2" },
  { id: "r212", kind: "spec", spec: "REQ-0212", name: "明细依赖同步", stage: "S0", verdict: "无 Spec", tone: "dev", batch: "P2" },
  { id: "0172", kind: "spec", spec: "REQ-0172", name: "宽角色去笛卡尔积", stage: "S4", verdict: "WRC FAIL", tone: "fail", batch: "B2A" },
  { id: "0171", kind: "spec", spec: "REQ-0171", name: "控制面与数据面隔离", stage: "S4", verdict: "CDP FAIL", tone: "fail", batch: "B2A" },
  { id: "0173", kind: "spec", spec: "REQ-0173", name: "运行路径去重", stage: "S4", verdict: "RWD FAIL", tone: "fail", batch: "B2A" },
  { id: "0161", kind: "spec", spec: "REQ-0161", name: "lucy_config 控制面 Role", stage: "S5", verdict: "PASS WITH GAP", tone: "done", batch: "B2A" },
  { id: "0143", kind: "spec", spec: "REQ-0143", name: "授权写入不拖死进程", stage: "S4", verdict: "AWL FAIL", tone: "fail", batch: "B2B" },
  { id: "0148", kind: "spec", spec: "REQ-0148", name: "发布后装载新口径", stage: "S5.func", verdict: "SPX BLOCKED", tone: "test", batch: "B2B" },
  { id: "096", kind: "spec", spec: "REQ-030-096", name: "交互读韧性", stage: "S4.2", verdict: "READ-RES FAIL", tone: "fail", batch: "B2B" },
  { id: "098", kind: "spec", spec: "REQ-030-098", name: "默认采用业务上下文", stage: "S4.1", verdict: "PASS WITH GAP", tone: "test", batch: "B2B" },
  { id: "082", kind: "spec", spec: "REQ-030-082", name: "探针纯内存", stage: "S4", verdict: "CORE-AVAIL FAIL", tone: "fail", batch: "B2B" },
  { id: "083", kind: "spec", spec: "REQ-030-083", name: "重任务容量控制", stage: "S4", verdict: "CORE-AVAIL FAIL", tone: "fail", batch: "B2B" },
  { id: "084", kind: "spec", spec: "REQ-030-084", name: "关停排空", stage: "S4", verdict: "CORE-AVAIL FAIL", tone: "fail", batch: "B2B" },
  { id: "090", kind: "spec", spec: "REQ-030-090", name: "热重载在途保护", stage: "S4", verdict: "CORE-AVAIL FAIL", tone: "fail", batch: "B2B" },
  { id: "091", kind: "spec", spec: "REQ-030-091", name: "语义写入有界等待", stage: "S5.func", verdict: "CORE-AVAIL FAIL", tone: "test", batch: "B2B" },
  { id: "w1", kind: "gate", spec: "闸口 ▸ 波次 1 全绿", name: "批 2A 出口｜准入解锁", deps: "REQ-0171·0172·0173·0161" },
  { id: "0170", kind: "spec", spec: "REQ-0170", name: "企业三档角色", stage: "S4", verdict: "AOC NOT PASS", tone: "fail", batch: "B3" },
  { id: "099", kind: "spec", spec: "REQ-030-099", name: "MCP 问询性能基准", stage: "S4", verdict: "SEED_ONLY", tone: "test", batch: "B3" },
  { id: "0128", kind: "spec", spec: "REQ-0128", name: "query-bind 失败追溯", stage: "S1", verdict: "未授权", tone: "dev", batch: "B3" },
  { id: "028", kind: "spec", spec: "REQ-030-028", name: "物理新鲜度合同", stage: "S1", verdict: "未授权", tone: "dev", batch: "B3" },
  { id: "0187", kind: "spec", spec: "REQ-0187", name: "B 档体验总册", stage: "S5", verdict: "PASS（总册）", tone: "done" },
  { id: "ux", kind: "gate", spec: "闸口 ▸ 体验闸 B 档复验", name: "10 锚点｜target-10k", deps: "REQ-0186·0187·0143", batch: "B4" },
  { id: "0162", kind: "spec", spec: "REQ-0162", name: "大批量选表写韧性", stage: "S5*", verdict: "PASS（未提交）", tone: "done", batch: "B0" },
  { id: "0202", kind: "spec", spec: "REQ-0202", name: "503／504 压测基准", stage: "S3", verdict: "NOT RUN", tone: "dev", batch: "B4" },
  { id: "0191", kind: "spec", spec: "REQ-0191", name: "SQLite 闭环", stage: "S5", verdict: "PASS", tone: "done", batch: "P2" },
  { id: "0196", kind: "spec", spec: "REQ-0196", name: "SQL Server 闭环", stage: "S5*", verdict: "严格 PASS（未提交）", tone: "done", batch: "B0" },
  { id: "0115", kind: "spec", spec: "REQ-0115", name: "ClickHouse／DuckDB", stage: "S5*", verdict: "严格 PASS（未提交）", tone: "done", batch: "B0" },
  { id: "0197", kind: "spec", spec: "REQ-0197", name: "Hive 实机认证（已合入）", stage: "S3", verdict: "NOT RUN", tone: "dev", batch: "P2" },
  { id: "0213", kind: "spec", spec: "REQ-0213", name: "高压稳定性加固（伞形）", stage: "S3", verdict: "NOT PASS", tone: "dev", batch: "B4" },
  { id: "0190", kind: "spec", spec: "REQ-0190", name: "连接闸伞形总册", stage: "S1", verdict: "由子项承载", tone: "dev", batch: "P2", emphasis: true },
];

const EDGES: Array<{ from: string; to: string; soft?: boolean }> = [
  { from: "wr", to: "0172" },
  { from: "wr", to: "0171" },
  { from: "wr", to: "0173" },
  { from: "wr", to: "0143" },
  { from: "wr", to: "0148", soft: true },
  { from: "ag", to: "0171" },
  { from: "f07b", to: "0170" },
  { from: "0161", to: "0170" },
  { from: "0171", to: "0143" },
  { from: "0171", to: "096" },
  { from: "096", to: "098" },
  { from: "0171", to: "082", soft: true },
  { from: "0171", to: "083", soft: true },
  { from: "0171", to: "084", soft: true },
  { from: "0171", to: "090", soft: true },
  { from: "0171", to: "091", soft: true },
  { from: "0171", to: "099", soft: true },
  { from: "0171", to: "w1" },
  { from: "0172", to: "w1" },
  { from: "0173", to: "w1" },
  { from: "0161", to: "w1" },
  { from: "w1", to: "0128" },
  { from: "w1", to: "028" },
  { from: "w1", to: "0170" },
  { from: "w1", to: "ux", soft: true },
  { from: "w1", to: "0202" },
  { from: "k10", to: "0162" },
  { from: "c10k", to: "0162", soft: true },
  { from: "u8k", to: "0162", soft: true },
  { from: "k10", to: "0202" },
  { from: "c10k", to: "0202", soft: true },
  { from: "0162", to: "0202" },
  { from: "k10", to: "ux" },
  { from: "c10k", to: "ux", soft: true },
  { from: "0143", to: "ux" },
  { from: "0187", to: "ux" },
  { from: "s02", to: "0191" },
  { from: "r212", to: "0191", soft: true },
  { from: "0191", to: "0190" },
  { from: "0196", to: "0190" },
  { from: "0115", to: "0190" },
  { from: "0197", to: "0190" },
  { from: "0171", to: "0197" },
  { from: "0197", to: "028", soft: true },
  { from: "0171", to: "0213", soft: true },
  { from: "0213", to: "0202", soft: true },
];

const NODE_W = 216;
const NODE_H = 64;

function useBatchColor() {
  const theme = useHostTheme();
  return (b?: BatchId) => {
    const batch = BATCHES.find((x) => x.id === b);
    return batch ? theme.category[batch.color] : theme.stroke.secondary;
  };
}

function textWidth(s: string, px: number) {
  let w = 0;
  for (let i = 0; i < s.length; i++) w += s.charCodeAt(i) > 255 ? px : px * 0.58;
  return w;
}

function useToneFill() {
  const theme = useHostTheme();
  return (t?: Tone) => {
    if (t === "done") return theme.diff.stripAdded;
    if (t === "fail") return theme.diff.stripRemoved;
    if (t === "test") return theme.fill.primary;
    return theme.fill.tertiary;
  };
}

function DependencyGraph() {
  const theme = useHostTheme();
  const batchColor = useBatchColor();
  const toneFill = useToneFill();
  const layout = computeDAGLayout({
    nodes: NODES.map((n) => ({ id: n.id })),
    edges: EDGES.map((e) => ({ from: e.from, to: e.to })),
    direction: "horizontal",
    nodeWidth: NODE_W,
    nodeHeight: NODE_H,
    rankGap: 48,
    nodeGap: 10,
    padding: 16,
  });
  const byId = new Map(NODES.map((n) => [n.id, n]));
  const soft = new Set(EDGES.filter((e) => e.soft).map((e) => `${e.from}>${e.to}`));

  return (
    <svg viewBox={`0 0 ${layout.width} ${layout.height}`} width="100%" style={{ display: "block" }}>
      <defs>
        <marker id="arrow" viewBox="0 0 8 8" refX="7" refY="4" markerWidth="6" markerHeight="6" orient="auto">
          <path d="M0,0 L8,4 L0,8 z" fill={theme.text.tertiary} />
        </marker>
      </defs>
      {layout.edges.map((e) => {
        const mid = (e.sourceX + e.targetX) / 2;
        const isSoft = soft.has(`${e.from}>${e.to}`);
        return (
          <path
            key={`${e.from}>${e.to}`}
            d={`M ${e.sourceX} ${e.sourceY} C ${mid} ${e.sourceY}, ${mid} ${e.targetY}, ${e.targetX} ${e.targetY}`}
            fill="none"
            stroke={theme.text.tertiary}
            strokeOpacity={isSoft ? 0.55 : 0.85}
            strokeWidth={1.2}
            strokeDasharray={isSoft ? "4 3" : undefined}
            markerEnd="url(#arrow)"
          />
        );
      })}
      {layout.nodes.map((pos) => {
        const n = byId.get(pos.id)!;
        const isGate = n.kind === "gate";
        const dashed = n.kind === "sub" || n.kind === "unfiled";
        const badgeW = n.stage ? textWidth(n.stage, 10.5) + 12 : 0;
        return (
          <g key={n.id} transform={`translate(${pos.x},${pos.y})`}>
            <rect
              width={NODE_W}
              height={NODE_H}
              rx={6}
              fill={dashed ? theme.bg.editor : theme.fill.secondary}
              stroke={isGate || n.emphasis ? theme.accent.primary : theme.stroke.primary}
              strokeWidth={isGate || n.emphasis ? 1.5 : 1}
              strokeDasharray={dashed ? "4 3" : undefined}
            />
            {n.batch ? <rect x={1} y={8} width={3} height={NODE_H - 16} rx={1.5} fill={batchColor(n.batch)} /> : null}
            <text x={12} y={18} fontSize={12} fontWeight={700} fill={theme.text.primary}>
              {n.spec}
            </text>
            <text x={12} y={33} fontSize={11} fill={theme.text.secondary}>
              {n.name}
            </text>
            {isGate ? (
              <text x={12} y={51} fontSize={10.5} fill={theme.text.tertiary}>
                {`依赖 ${n.deps ?? ""}`}
              </text>
            ) : (
              <g>
                <rect x={12} y={40} width={badgeW} height={16} rx={3} fill={toneFill(n.tone)} stroke={theme.stroke.secondary} strokeWidth={0.5} />
                <text x={12 + badgeW / 2} y={52} fontSize={10.5} fontWeight={600} textAnchor="middle" fill={theme.text.primary}>
                  {n.stage ?? ""}
                </text>
                <text x={12 + badgeW + 6} y={52} fontSize={10.5} fill={theme.text.secondary}>
                  {n.verdict ?? ""}
                </text>
              </g>
            )}
          </g>
        );
      })}
    </svg>
  );
}

function StatusLegend() {
  const theme = useHostTheme();
  const toneFill = useToneFill();
  const items: Array<{ tone: Tone; label: string }> = [
    { tone: "done", label: "S5 已收口（有证）" },
    { tone: "fail", label: "测试台 FAIL／NOT PASS 返工" },
    { tone: "test", label: "验收中、BLOCKED 或 S5.func 缺证" },
    { tone: "dev", label: "S0–S3 未到验收" },
  ];
  return (
    <Row gap={14} wrap>
      {items.map((i) => (
        <Row key={i.tone} gap={6} align="center">
          <div style={{ width: 14, height: 10, borderRadius: 2, background: toneFill(i.tone), border: `1px solid ${theme.stroke.secondary}` }} />
          <Text size="small" tone="secondary">
            {i.label}
          </Text>
        </Row>
      ))}
      <Text size="small" tone="tertiary">
        * ＝工作区未提交或台账未齐
      </Text>
    </Row>
  );
}

function BatchLegend() {
  const batchColor = useBatchColor();
  return (
    <Row gap={14} wrap>
      {BATCHES.map((b) => (
        <Row key={b.id} gap={6} align="center">
          <div style={{ width: 10, height: 10, borderRadius: 2, background: batchColor(b.id) }} />
          <Text size="small" tone="secondary">
            {b.name}
          </Text>
        </Row>
      ))}
    </Row>
  );
}

const WORK_TONE: Record<Work, "success" | "warning" | "danger" | "info" | "neutral"> = {
  文书: "success",
  补证: "info",
  重跑: "neutral",
  开发: "warning",
  决策: "danger",
};

function ItemTable() {
  const [filter, setFilter] = useCanvasState<BatchId | "ALL">("batch-filter", "ALL");
  const filterBatches = BATCHES.filter((b) => ITEMS.some((i) => i.batch === b.id));
  const rows = ITEMS.filter((i) => filter === "ALL" || i.batch === filter);
  return (
    <Stack gap={10}>
      <Row gap={6} wrap>
        <Pill active={filter === "ALL"} onClick={() => setFilter("ALL")}>
          全部在途 {ITEMS.length}
        </Pill>
        {filterBatches.map((b) => (
          <Pill key={b.id} active={filter === b.id} onClick={() => setFilter(b.id)}>
            {b.name.split("｜")[0]} {ITEMS.filter((i) => i.batch === b.id).length}
          </Pill>
        ))}
      </Row>
      <Table
        headers={["稳定 ID", "条目", "开发台", "测试台", "卡点", "到 S5 还要", "工作类型"]}
        rows={rows.map((i) => [
          `${i.id}${i.core ? " ·核心" : ""}`,
          i.title,
          i.dev,
          i.uat,
          i.blocker,
          i.exit,
          i.work,
        ])}
        rowTone={rows.map((i) => WORK_TONE[i.work])}
        striped
      />
      <Text size="small" tone="tertiary">
        行首圆点表示工作类型：绿＝文书，蓝＝补证，灰＝只重跑，黄＝需开发，红＝先要裁定。批 1 为前置修复工程（不单独占条目），出口归属批 2A。
      </Text>
    </Stack>
  );
}

const DECISIONS: string[][] = [
  ["D1", "Gate A 后续路径：水位修复 39c2db18 已入主干（路径一已走）；dcadf9a 上 Gate A 主体（WRC-01／02）通过，但 WRC-03 缺权威证明、追加负载仍两次替换。仍需裁定：在现行水位修复上继续补证，还是直接确权 B 段预览摘要化（改变 preview 合同）", "若 WRC-03 与追加负载补证仍不过，B 段摘要化须另确权；不确权则批 1 无法出口", "批 1"],
  ["D2", "批 2A 干净候选基线范围：lucy-v0.40 HEAD（61126d37）已合入 T5＋D171-05＋0162＋0196＋0115（另有未合入水位与 Wave 4a 分支）——直接以主干叠加水位修复出候选（修订 closure Plan D 步范围），或回切窄基线另出候选", "关系到批 2A 失败归因粒度与重跑轮次；现行 closure Plan D 步仍写只含宽 Role 写路径修复", "批 1"],
  ["D3", "REQ-0183 G08 泄露：破例豁免 0.40 准入纪律入池修复（并补齐 G05/G09/G10/F06），或判 FAIL 转 0.45", "范围单属仅复测不开发；波次 1 未绿前修非核心代码须明示豁免", "P1"],
  ["D4", "REQ-0162 ≥8k 升档合同入池立项（现行 2k–5k 合同已 PASS 待批 0 收口）", "核心方向要求先入池再写 Spec；不立项，规模闸永远到不了绿", "批 4"],
  ["D5", "选项 A 已在干净候选 r4 严格 PASS，同步索引、纯明细和 SQLITE-02 徽标均通过", "REQ-0212 继续跟踪", "P2"],
  ["D6", "REQ-0170 AOC-12 SEED 具名接受", "不接受，AOC 全套无法判定", "批 3"],
  ["D7", "REQ-0128、030-028 是否现在即改挂 0.45（推荐立即改挂）", "波次 1 全绿前不能授权开发，锁仓前大概率来不及，尽早改挂可减噪", "批 3"],
  ["D8", "REQ-0170 的 AOC 是否提前到「0161 过即开跑」，不等批 2A 全部出口", "作战进度板现行口径是 R4 另授权、待 R3 出口后执行；提前须你确认并同步修订进度板，不裁定则按现行口径", "批 3"],
  ["D9", "REQ-0213 入 0.40 范围单，并裁定 B2（D171-07 闭环）的代码授权。REQ-0171 Spec 修订（未提交）写「委托人已明示确权 B2」，REQ-0213 Spec 写「B2–B4 待逐批明示确权」，两份文件不一致", "池目标 v0.40.0 却未入范围单（雷达 GAP-LEDGER 红）；B2 直接决定 HWS-01 能否闭环", "批 4（B2 先行）"],
  ["D10", "追认 REQ-0197 越序合入（dd28cea5）：委托人 2026-12-07 已明示准予本次代码合入（0197 Spec 头部）。是否记为 0.40 纪律例外，并要求 0197 严格 PASS 前 0190 不得闭口", "原计划 §2 与 §7 规定批 2A 判定完成前不得合入；主干现已含 Hive 代码，其 UDS 依赖 0171 仍 FAIL", "P2"],
];

export default function LucyV040S5BatchPlan() {
  const theme = useHostTheme();
  const batchColor = useBatchColor();
  return (
    <Stack gap={22}>
      <Stack gap={6}>
        <H1>v0.40 在途条目推进到 S5：依赖关系与分批计划（v0.13）</H1>
        <Text tone="secondary">
          零前置 9 条已 9/9 清账（0.35 补证 3/3 全部沉降 archive）。自 v0.11 起：REQ-0161 升 S5（PASS WITH GAP，已合入 e4d726af）；REQ-0191 SQLite r4 严格 PASS 升 S5，连接闸现行 4/5；REQ-0197 Hive 已合入 dd28cea5（委托人明示准予，越过原纪律）但仍 NOT RUN；新纳入 REQ-0213 高压加固（B1 已落地、未入范围单）；波次 1 余 0171／0172／0173 仍 FAIL（水位修复已入主干，dcadf9a 上 Gate A 主体过、WRC-03 与追加负载未过）；REQ-0162／0196／0115 台账已 S5、待提交。
        </Text>
      </Stack>

      <Grid columns={4} gap={16}>
        <Stat value="9" label="本轮已清账 S5（零前置 9/9 清零，0.35 补证全沉降）" tone="success" />
        <Stat value="1" label="批 0 待登记（0192）；0162／0196／0115 已 S5，仅待台账提交" tone="info" />
        <Stat value="12" label="压在「宽 Role／水位修复 → 批 2A(3) / 2B(9)」链上" tone="danger" />
        <Stat value="10" label="需要你裁定的决策点（D1–D10）" tone="warning" />
      </Grid>

      <Callout tone="danger" title="关键路径与分支隔离">
        水位修复 39c2db18 已入 lucy-v0.40；dcadf9a 上 Gate A 主体（WRC-01／02）通过，但 WRC-03 缺权威证明、追加负载仍两次 RSS 替换；0171（CDP-01 注入面）与 0173 仍 FAIL。须按 D1 决定是否另确权 B 段摘要化；批 2A 按 WRC → CDP → RWD 顺序在同一干净候选上复跑。REQ-0197 已越序合入主干（D10），REQ-0213 B2 授权口径待定（D9）。
      </Callout>

      <Divider />

      <H2>1. 依赖图</H2>
      <Text size="small" tone="secondary">
        从左到右是推进方向。每个框首行是 Spec 编号（REQ-xxxx；“▸” 表示挂在该 Spec 下的子项或缺陷，非独立 Spec；“待入池” 表示尚无编号），末行是 Spec 头部“阶段”原值加测试台判定，底色按判定区分。虚线框是 Spec 之下的子项或未入池项，强调描边的圆角框是闸口（行内列出判定所依赖的 Spec 编号）；实线箭头为合同／架构强前置，虚线箭头为软依赖或条件分支。左侧色条代表所属批次。
      </Text>
      <BatchLegend />
      <StatusLegend />
      <Card>
        <CardBody>
          <DependencyGraph />
        </CardBody>
      </Card>
      <Text size="small" tone="tertiary">
        依赖来源：各 Spec 正文、0.40 核心方向 §4.3／§5.5、Roadmap Checklist、G-SUITE closure Plan D 步、WRC01 Plan v1.2、0.35 遗留处置单第 7 节、REQ-0197 Plan v1.0、REQ-0212 正文。零前置 9 条已全部清账，剩余无上游依赖的 2 条条件就绪项（REQ-0192 待提交落盘 r3、REQ-0183 待 D3）不画进图里。
      </Text>

      <Divider />

      <H2>2. 分批计划</H2>
      <Grid columns={2} gap={14}>
        {BATCHES.map((b) => (
          <Card key={b.id}>
            <CardHeader trailing={<Text size="small" tone="tertiary">{b.when}</Text>}>
              <Row gap={8} align="center">
                <div style={{ width: 4, height: 16, borderRadius: 2, background: batchColor(b.id) }} />
                <span>{b.name}</span>
              </Row>
            </CardHeader>
            <CardBody>
              <Stack gap={8}>
                <Text size="small">{b.scope}</Text>
                <Text size="small" tone="secondary">
                  出口：{b.exit}
                </Text>
              </Stack>
            </CardBody>
          </Card>
        ))}
      </Grid>

      <Divider />

      <H2>3. 逐条明细（剩余在途 22 条；0192 登记后降至 21 条）</H2>
      <ItemTable />

      <H3>已清账（零前置 9 条；本轮追加 0161／0191）</H3>
      <Table headers={["稳定 ID", "条目", "原批次", "结果", "证据"]} rows={CLEARED} striped />

      <Divider />

      <H2>4. 需要你裁定的事项</H2>
      <Table headers={["编号", "事项", "为什么要你定", "影响批次"]} rows={DECISIONS} striped />

      <H3>纪律提醒</H3>
      <Stack gap={4}>
        <Text size="small" tone="secondary">
          候选隔离：批 2A 必须用同一干净候选（gitDirty=0）串行错峰跑。0162／0196／0115／0161 已入主干；0197 按委托人明示准予已入主干（例外见 D10）；其余并行开发（feat/req0171-wave4a、feat/hph-b1-int 等）一律留在独立分支，直至批 2A 判定完成（含返修候选）。
        </Text>
        <Text size="small" tone="secondary">
          禁止借绿与台账闭环：批 0 登记 REQ-0192 r3 前须先提交落盘 runs/ 并确认 QLA-03 载体口径；0162／0196／0115 的 Spec 阶段、INDEX 判定、常青池镜像已在工作区补齐，仍须提交并 pm:gaps:sync，不可只晋级支持矩阵不登测试台。
        </Text>
        <Text size="small" tone="secondary">
          复测逐条有判：0.35 补证 3 条已全部沉降归档；剩余 GAP-LEGACY-CLOSEOUT 10 条（批 2B 9 条＋批 3 030-099）与 REQ-0183 锁仓前每条都要有明确判定：PASS 记 S5，否则写明去向，不得无记录滑入下一列车。
        </Text>
        <Text size="small" tone="secondary">
          核心闸口径：REQ-0187 升 S5 只代表总册合同收口，体验闸要等批 4 的 B 档浏览器复验；REQ-0162 升 S5 只代表现行 2k–5k 合同收口，规模闸还须 ≥8k 升档、后台进程有界、0172 5k 宽角色与 REQ-0202 全套 PASS；连接闸要求严格 PASS，S5 不够；波次 1 转绿还须撤除 Spec 头部的「验证后置」标记。
        </Text>
        <Text size="small" tone="secondary">
          不改写已生效编排：与作战进度板、已确权 Plan（如 WRC01 v1.2 的 Gate A）口径不一致时，以已生效文件为准；要改，列为决策项由你确认后同步修订原文件。
        </Text>
        <Text size="small" style={{ color: theme.text.tertiary }}>
          本计划是分析产物，不构成开发授权，也不改任何 Spec 阶段。
        </Text>
      </Stack>
    </Stack>
  );
}
