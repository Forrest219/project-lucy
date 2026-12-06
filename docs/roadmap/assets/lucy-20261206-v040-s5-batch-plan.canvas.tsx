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
 * 数据来源（v0.3，2026-12-06 晚，分支 lucy-v0.40 @ aa368ae0，含未提交工作区）：
 * - 需求台：docs/backlog/README.md 目标版本 = v0.40.0 的 32 行（去掉已绿的 REQ-0186、REQ-0191 后 30 条）
 *   ＋ v0.40.0-scope.md 统一收口清单中目标版本维持 v0.35.0 的 3 条锁仓必判补证（0123／030-110／030-102），合计 33 条
 * - 开发台：各 Spec 头部「阶段」；测试台：docs/qa/uat/INDEX.md 现行判定
 * - 依赖：Spec 正文、0.40 核心方向 §4.3／§5.5、Roadmap Checklist、G-SUITE 收口执行 Plan D 步、
 *   WRC01 修复 Plan v1.2、0.35 遗留处置单第 7 节、REQ-0197 Plan v1.0、REQ-0212 正文、作战进度板、
 *   WAL 灌数错题、SQLite Finding 2 诊断、0186 b1 跑次、各套件最近跑次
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
    when: "现在，零开发",
    scope:
      "REQ-0187 总册套件已 PASS，合同只含编排，写收口记录即可升 S5。REQ-0192 须先将另一工作线未提交的 r3 报告合入落盘 runs/，再登记 INDEX 并收口。同时把 3 个没入池的阻塞项入池：access-guard 同步不恢复（CDP-01）、REQ-0183 G08 的 secret_grain 泄露、REQ-0162 的 ≥8k 升档合同（seed↔WAL 已按 runbook 解决，不入池改代码）。",
    exit: "2 条升 S5；3 行入池",
  },
  {
    id: "B1",
    name: "批 1｜宽 Role 根因与核心阻塞修复",
    color: "red",
    when: "进行中（v1.2 A 段已于 23:31 确权）",
    scope:
      "REQ-0172 v1.2 的 T5（热点修复）和 T6（分片让出）。Gate A 按 v1.2 Plan 原定义：在 target-3m、2C/4Gi 的干净候选上跑 WRC-01 不触发 rss-replace、请求不丢。附加核查（不改变 Gate A 定义）：T5/T6 是否覆盖 REQ-0173（RWD）的 ops 写窗编译热点与 403 归因，未覆盖则另行修订 Plan。按 D2 裁定处理 access-guard 同步（CDP-01）修复与候选 v2 的关系，并补 LCR-07B 故障注入夹具。",
    exit: "Gate A 通过，附加核查有结论；Gate A 失败则走 B 段摘要化（另确权）",
  },
  {
    id: "B2A",
    name: "批 2A｜波次 1 四套核心统一重跑",
    color: "orange",
    when: "批 1 后，同一干净候选（gitDirty=0），串行错峰",
    scope:
      "按 WAL 灌数错题的顺序初始化夹具（fresh 卷 → 先灌 legacy → 一次性 stage-access-wal），以 .lucy-access 计数复核就绪；依次重跑 WRC（0172）→ CDP（0171）→ LCR（0161）→ RWD（0173）四套 G-SUITE。全绿即宣告「波次 1 全绿」，立即解锁批 3／批 4，不被非核心复测拖住。",
    exit: "4 条波次 1 核心全绿（判 S5），并撤除 0171、0161、0173 三份 Spec 头部的「验证后置」标记，否则雷达不判核心绿",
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
      "REQ-0170 的 AOC 属 R4、须另授权，按进度板「待 R3 出口后执行」（提前到只等 0161 须 D8 确认）；开跑需三样：LCR-07B 证据、AOC-12 SEED 具名接受、运行镜像对齐候选。030-099 随稳定候选具名接受基线并补 SOAK。波次 1 全绿后才能给 REQ-0128、030-028 发开发授权（D7 建议现在改挂 0.45 减噪）。",
    exit: "0170 和 099 判 S5；两条 S1 有去向",
  },
  {
    id: "B4",
    name: "批 4｜规模闸与体验闸 B 档",
    color: "yellow",
    when: "批 2A 后（0162 修复可在独立分支提前做，合入时点同 P2）",
    scope:
      "先排查 0186 b1 跑次暴露的 target-10k 冷启 health flaky／XL 计数为 0 风险。REQ-0162 BTO r2：修 BTO-01 读列超时风暴，在 target-10k 跑 BTO-02（≥5000 表）按现合同升 S5；规模闸转绿另须完成 ≥8k 升档合同、后台进程有界（0133/0134/0156 B 档）与 0172 5k 宽角色复验。体验闸在 target-10k 上用浏览器复验 10 个锚点（强依赖 0143；波次 1 全绿为软依赖）。",
    exit: "0162 判 S5；规模闸与体验闸转绿另需补齐 B 档升档与复验",
  },
  {
    id: "P1",
    name: "并行轨 P1｜独立小项与 0.35 补证",
    color: "green",
    when: "现在即可，与批 1 并行",
    scope:
      "lean 档前台补证 6 条：v0.40.0 的 0129、0130、030-101，加 0.40 锁仓必判的 0.35 补证 0123、030-110、030-102。另三件：REQ-0167 跑 DWS-12 真实目录；REQ-0185 网络正常时正式冷构建；REQ-0183 待 D3 裁定（若破例修 G08，须同步补齐 G05 与 G09/G10/F06 三条 PARTIAL）。",
    exit: "9 条判 S5（含 3 条 0.35 补证沉降归档）或写明去向",
  },
  {
    id: "P2",
    name: "并行轨 P2｜连接闸",
    color: "blue",
    when: "现在起在独立分支并行，周期最长",
    scope:
      "建议顺序 0196 → 0115 → 0197，每条做完剩余 Task 后达到严格 PASS。批 2A 全部判定完成前（含返修候选），三条均不得合入主干（避免污染干净候选）；0197 强依赖 0171 跨进程 UDS 代次同步契约。0191 转严格 PASS 须修 SQLITE-02 只读徽标、用干净候选复验并按 D5 裁定 SQLITE-06／REQ-0212。四子项全过且 data-sources.html 改好后，0190 闭口。",
    exit: "4 条连接项判 S5，连接闸转绿",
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
  { id: "REQ-0187", title: "B 档体验总册", dev: "S4.1", uat: "PASS（仅编排）", blocker: "无；合同只含编排与门禁", exit: "写收口记录", work: "文书", batch: "B0", core: true },
  { id: "REQ-0192", title: "MCP 查数 limit 分档", dev: "S4", uat: "INDEX 仍为 NOT PASS", blocker: "r3 已 PASS WITH FINDINGS 但报告未提交；漂移项归 REQ-0205", exit: "r3 报告合入落盘后登记 INDEX 并收口", work: "文书", batch: "B0", core: false },
  { id: "REQ-0172", title: "宽角色去笛卡尔积", dev: "S4.2", uat: "WRC FAIL", blocker: "单次宽 Role 展开超出 640 MiB 预算，触发 rss-replace", exit: "v1.2 T5/T6，WRC 全套含浏览器臂", work: "开发", batch: "B2A", core: true },
  { id: "REQ-0171", title: "控制面与数据面隔离", dev: "S4.2", uat: "CDP FAIL", blocker: "CDP-08 被宽 Role 拖垮；CDP-01 access-guard 同步不恢复", exit: "批 1 修复后重跑 CDP 全套（WAL 按错题顺序灌数）", work: "重跑", batch: "B2A", core: true },
  { id: "REQ-0173", title: "运行路径去重", dev: "S4.2", uat: "RWD FAIL", blocker: "RWD-D0 和 ops 写窗触发替换及 lucy_catalog 403（非 agents PATCH 专有）", exit: "批 1 附加核查确认覆盖 ops 写窗后重跑 RWD 全量", work: "重跑", batch: "B2A", core: true },
  { id: "REQ-0161", title: "正式 Role lucy_config", dev: "S4.1", uat: "LCR BLOCKED", blocker: "07B 无故障注入；AC11 缺", exit: "补夹具，重跑 LCR 全套", work: "重跑", batch: "B2A", core: true },
  { id: "REQ-0143", title: "授权写入不拖死进程", dev: "S4.2", uat: "AWL FAIL", blocker: "替换风暴（与 0172 同根）；171-F SC-04/07", exit: "重跑 AWL，判 S5 或 superseded", work: "重跑", batch: "B2B", core: false },
  { id: "REQ-030-096", title: "交互读韧性", dev: "S4.2", uat: "READ-RES FAIL", blocker: "须在 0171 分进程候选上复测；20 路同发 P50 268 ms，上限 200 ms", exit: "G1/G2/09-C–F/SC-10 封存", work: "重跑", batch: "B2B", core: false },
  { id: "REQ-030-098", title: "默认采用业务上下文", dev: "S4.1", uat: "PASS WITH GAP", blocker: "等 030-096 封存", exit: "双宿主 live/PERF/MIX", work: "重跑", batch: "B2B", core: false },
  { id: "REQ-030-082", title: "探针纯内存", dev: "S4.2", uat: "CORE-AVAIL FAIL", blocker: "livez 1215 ms，上限 1000 ms；进程模型已被 0171 改变", exit: "STD-02 livez ≤ 1000 ms", work: "重跑", batch: "B2B", core: false },
  { id: "REQ-030-083", title: "重任务容量控制", dev: "S4.2", uat: "CORE-AVAIL FAIL", blocker: "同上", exit: "完整 F62", work: "重跑", batch: "B2B", core: false },
  { id: "REQ-030-084", title: "关停排空", dev: "S4.2", uat: "CORE-AVAIL FAIL", blocker: "同上", exit: "完整 F63", work: "重跑", batch: "B2B", core: false },
  { id: "REQ-030-090", title: "热重载在途保护", dev: "S4.2", uat: "CORE-AVAIL FAIL", blocker: "跨进程重载屏障缺口（REQ-0204）未经实跑", exit: "完整 F69 矩阵", work: "重跑", batch: "B2B", core: false },
  { id: "REQ-030-091", title: "语义写入有界等待", dev: "S5（缺证）", uat: "CORE-AVAIL FAIL", blocker: "同上", exit: "F70 单独判定", work: "补证", batch: "B2B", core: false },
  { id: "REQ-0148", title: "发布后装载新口径", dev: "S5（缺证）", uat: "SPX BLOCKED", blocker: "需要稳定的 target-3m 栈", exit: "SPX-04 前台与 API 分列计时", work: "补证", batch: "B2B", core: false },
  { id: "REQ-0170", title: "企业三档角色", dev: "S4", uat: "AOC NOT PASS", blocker: "AOC-18 依赖 LCR-07B；AOC-12 SEED 待具名接受；镜像未对齐；AOC 属 R4 须另授权", exit: "批 2A 出口（R3 出口）后跑 AOC 全套（提前须 D8）", work: "重跑", batch: "B3", core: false },
  { id: "REQ-030-099", title: "MCP 问询性能基准", dev: "S4.1", uat: "SEED_ONLY", blocker: "需稳定候选；SOAK 未跑", exit: "LATEST.json 具名接受并补 SOAK", work: "重跑", batch: "B3", core: false },
  { id: "REQ-0128", title: "query-bind 失败追溯", dev: "S1", uat: "—", blocker: "终稿未确权；波次 1 全绿前不得发开发授权", exit: "终稿、授权、开发、UAT（或按 D7 转 0.45）", work: "开发", batch: "B3", core: false },
  { id: "REQ-030-028", title: "物理新鲜度合同", dev: "S1", uat: "—", blocker: "同上；Hive 零全表扫边界依赖 0197", exit: "终稿、授权、开发、UAT（或按 D7 转 0.45）", work: "开发", batch: "B3", core: false },
  { id: "REQ-0162", title: "大批量选表写韧性", dev: "S4.2", uat: "BTO FAIL", blocker: "BTO-01 读列超时风暴；BTO-02 缺 ≥5000 表夹具及冷启稳定；≥8k 升档未入池", exit: "BTO r2 全套；规模闸另需 ≥8k 升档与后台有界", work: "开发", batch: "B4", core: true },
  { id: "REQ-0129", title: "行权限配置 Phase 0", dev: "S5（缺证）", uat: "BLOCKED", blocker: "缺可核验的分列计时", exit: "lean 前台冒烟加分列计时", work: "补证", batch: "P1", core: false },
  { id: "REQ-0130", title: "行权限任务向导", dev: "S5（缺证）", uat: "BLOCKED", blocker: "同上", exit: "同上", work: "补证", batch: "P1", core: false },
  { id: "REQ-030-101", title: "启用表三态诚实", dev: "S5（缺证）", uat: "BLOCKED", blocker: "缺 API 耗时或零请求证据", exit: "三态前台计时加 API 耗时", work: "补证", batch: "P1", core: false },
  { id: "REQ-0123", title: "设计系统强制落地（0.35 锁仓必判）", dev: "S5（缺证）", uat: "BLOCKED", blocker: "前台仅定性描述「即时」", exit: "lean 前台六面实测毫秒＋API 分列，补齐后沉降", work: "补证", batch: "P1", core: false },
  { id: "REQ-030-110", title: "语义层 source 写接口诚实（0.35 锁仓必判）", dev: "S5（缺证）", uat: "BLOCKED", blocker: "SWH-06 PUT 缺 API 耗时", exit: "复用 SWH-06 脚本补记 PUT 耗时，补齐后沉降", work: "补证", batch: "P1", core: false },
  { id: "REQ-030-102", title: "自愈恢复（0.35 锁仓必判）", dev: "S5（缺证）", uat: "BLOCKED", blocker: "缺页面就绪耗时", exit: "真实假活后前台就绪耗时＋API 分列，补齐后沉降", work: "补证", batch: "P1", core: false },
  { id: "REQ-0167", title: "持续感知 WebUI 开关", dev: "S4.1", uat: "DWS BLOCKED", blocker: "DWS-12 缺真实目录显式 0 计数", exit: "DWS-12", work: "重跑", batch: "P1", core: false },
  { id: "REQ-0185", title: "本机 Docker 重建可靠性", dev: "S4", uat: "无套件（工程门禁）", blocker: "冷构建被 npm 慢请求阻塞", exit: "网络正常时冷构建，并实测 300 s 温缓存", work: "重跑", batch: "P1", core: false },
  { id: "REQ-0183", title: "MCP 明细 grain 诚实", dev: "S4", uat: "NOT PASS", blocker: "G05 空列拒绝；G08 secret_grain 泄露；另 3 条 PARTIAL（G09/G10/F06）", exit: "按 D3 裁定破例修复＋补齐 3 条 PARTIAL，或转 0.45", work: "决策", batch: "P1", core: false },
  { id: "REQ-0196", title: "SQL Server 闭环", dev: "S3", uat: "NOT RUN", blocker: "Task 1–5 未实施（独立分支开发，勿污染批 2A 候选）", exit: "实现并达到严格 PASS", work: "开发", batch: "P2", core: true },
  { id: "REQ-0115", title: "ClickHouse／DuckDB", dev: "S3", uat: "NOT RUN", blocker: "Task 2–4 未实施（独立分支开发，勿污染批 2A 候选）", exit: "实现并达到严格 PASS", work: "开发", batch: "P2", core: true },
  { id: "REQ-0197", title: "Hive 实机认证", dev: "S3", uat: "NOT RUN", blocker: "Task 1–4 未实施；强依赖 0171 跨进程 UDS 代次同步契约", exit: "独立分支开发，批 2A 全部判定完成后合入，严格 PASS", work: "开发", batch: "P2", core: true },
  { id: "REQ-0190", title: "连接闸伞形总册", dev: "S1", uat: "由子项承载", blocker: "0191/0115/0196/0197 全部严格 PASS，且 data-sources.html 改好", exit: "子项全过后直接闭口", work: "文书", batch: "P2", core: true },
];

type GNode = {
  id: string;
  label: string;
  sub: string;
  kind: "item" | "block" | "done" | "milestone";
  batch?: BatchId;
};

const NODES: GNode[] = [
  { id: "wr", label: "0172 v1.2 修复", sub: "T5 热点＋T6 让出", kind: "block", batch: "B1" },
  { id: "ag", label: "access-guard 同步", sub: "CDP-01｜未入池", kind: "block", batch: "B1" },
  { id: "f07b", label: "LCR-07B 夹具", sub: "故障注入缺失", kind: "block", batch: "B1" },
  { id: "k10", label: "REQ-0186 target-10k", sub: "已 S5，夹具可用", kind: "done" },
  { id: "c10k", label: "target-10k 冷启稳定", sub: "0186 b1 跑次：health flaky／XL=0", kind: "block", batch: "B4" },
  { id: "u8k", label: "≥8k 升档合同", sub: "未入池", kind: "block", batch: "B4" },
  { id: "s02", label: "SQLITE-02 只读徽标", sub: "safe 态前端修复", kind: "block", batch: "P2" },
  { id: "r212", label: "REQ-0212", sub: "明细依赖同步｜S0", kind: "block", batch: "P2" },
  { id: "0172", label: "REQ-0172 宽角色", sub: "S4.2｜WRC FAIL", kind: "item", batch: "B2A" },
  { id: "0171", label: "REQ-0171 面隔离", sub: "S4.2｜CDP FAIL", kind: "item", batch: "B2A" },
  { id: "0173", label: "REQ-0173 去重", sub: "S4.2｜RWD FAIL", kind: "item", batch: "B2A" },
  { id: "0161", label: "REQ-0161 lucy_config", sub: "S4.1｜LCR BLOCKED", kind: "item", batch: "B2A" },
  { id: "0143", label: "REQ-0143 写活性", sub: "S4.2｜AWL FAIL", kind: "item", batch: "B2B" },
  { id: "0148", label: "REQ-0148 发布装载", sub: "S5 缺证｜target-3m", kind: "item", batch: "B2B" },
  { id: "096", label: "REQ-030-096 读韧性", sub: "S4.2｜FAIL", kind: "item", batch: "B2B" },
  { id: "098", label: "REQ-030-098 上下文", sub: "S4.1｜PASS WITH GAP", kind: "item", batch: "B2B" },
  { id: "core5", label: "CORE-AVAIL 5 条", sub: "082·083·084·090·091", kind: "item", batch: "B2B" },
  { id: "w1", label: "波次 1 全绿", sub: "批 2A 出口｜准入解锁", kind: "milestone" },
  { id: "0170", label: "REQ-0170 三档角色", sub: "S4｜AOC NOT PASS", kind: "item", batch: "B3" },
  { id: "099", label: "REQ-030-099 基准", sub: "S4.1｜SEED_ONLY", kind: "item", batch: "B3" },
  { id: "s1", label: "REQ-0128 · 030-028", sub: "S1｜待授权或转 0.45", kind: "item", batch: "B3" },
  { id: "0187", label: "REQ-0187 总册", sub: "S4.1｜总册 PASS", kind: "item", batch: "B0" },
  { id: "ux", label: "体验闸 B 档复验", sub: "10 锚点 target-10k", kind: "milestone", batch: "B4" },
  { id: "0162", label: "REQ-0162 选表写韧性", sub: "S4.2｜BTO FAIL", kind: "item", batch: "B4" },
  { id: "0191", label: "REQ-0191 SQLite", sub: "S5｜未达严格 PASS", kind: "item", batch: "P2" },
  { id: "0196", label: "REQ-0196 SQL Server", sub: "S3｜NOT RUN", kind: "item", batch: "P2" },
  { id: "0115", label: "REQ-0115 CH／DuckDB", sub: "S3｜NOT RUN", kind: "item", batch: "P2" },
  { id: "0197", label: "REQ-0197 Hive", sub: "S3｜NOT RUN", kind: "item", batch: "P2" },
  { id: "0190", label: "REQ-0190 连接闸", sub: "S1｜子项全过即闭口", kind: "milestone", batch: "P2" },
];

const EDGES: Array<{ from: string; to: string; soft?: boolean }> = [
  { from: "wr", to: "0172" },
  { from: "wr", to: "0171" },
  { from: "wr", to: "0173" },
  { from: "wr", to: "0143" },
  { from: "wr", to: "0148", soft: true },
  { from: "ag", to: "0171" },
  { from: "f07b", to: "0161" },
  { from: "0161", to: "0170" },
  { from: "0171", to: "0143" },
  { from: "0171", to: "096" },
  { from: "096", to: "098" },
  { from: "0171", to: "core5", soft: true },
  { from: "0171", to: "099", soft: true },
  { from: "0171", to: "w1" },
  { from: "0172", to: "w1" },
  { from: "0173", to: "w1" },
  { from: "0161", to: "w1" },
  { from: "w1", to: "s1" },
  { from: "w1", to: "0170" },
  { from: "w1", to: "ux", soft: true },
  { from: "k10", to: "0162" },
  { from: "c10k", to: "0162", soft: true },
  { from: "u8k", to: "0162", soft: true },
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
  { from: "0197", to: "s1", soft: true },
];

const NODE_W = 176;
const NODE_H = 46;

function useBatchColor() {
  const theme = useHostTheme();
  return (b?: BatchId) => {
    const batch = BATCHES.find((x) => x.id === b);
    return batch ? theme.category[batch.color] : theme.stroke.secondary;
  };
}

function DependencyGraph() {
  const theme = useHostTheme();
  const batchColor = useBatchColor();
  const layout = computeDAGLayout({
    nodes: NODES.map((n) => ({ id: n.id })),
    edges: EDGES.map((e) => ({ from: e.from, to: e.to })),
    direction: "horizontal",
    nodeWidth: NODE_W,
    nodeHeight: NODE_H,
    rankGap: 52,
    nodeGap: 12,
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
        const isBlock = n.kind === "block";
        const isDone = n.kind === "done";
        const isMilestone = n.kind === "milestone";
        return (
          <g key={n.id} transform={`translate(${pos.x},${pos.y})`}>
            <rect
              width={NODE_W}
              height={NODE_H}
              rx={6}
              fill={isBlock ? theme.bg.editor : theme.fill.secondary}
              stroke={isMilestone ? theme.accent.primary : theme.stroke.primary}
              strokeWidth={isMilestone ? 1.5 : 1}
              strokeDasharray={isBlock ? "4 3" : undefined}
            />
            {n.batch ? <rect x={1} y={8} width={3} height={NODE_H - 16} rx={1.5} fill={batchColor(n.batch)} /> : null}
            <text x={12} y={19} fontSize={12} fontWeight={600} fill={isDone ? theme.text.tertiary : theme.text.primary}>
              {n.label}
            </text>
            <text x={12} y={35} fontSize={11} fill={theme.text.secondary}>
              {n.sub}
            </text>
          </g>
        );
      })}
    </svg>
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
          全部 {ITEMS.length}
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
  ["D1", "Gate A 失败时，是否确权 B 段预览摘要化", "改变 preview 合同；不确权，批 2A 无法开跑", "批 1"],
  ["D2", "access-guard 同步（CDP-01）入池并授权修复；并定落在哪个候选：并入候选 v2（须修订 closure Plan D 步范围），或单独出候选／在 v2 之后追加", "波次 1 核心阻塞，目前不在任何池行里；并入 v2 会让 WRC 失败时难以归因，单独出候选则多一轮重跑", "批 0／批 1"],
  ["D3", "REQ-0183 G08 泄露：破例豁免 0.40 准入纪律入池修复（并补齐 G05/G09/G10/F06），或判 FAIL 转 0.45", "范围单属仅复测不开发；波次 1 未绿前修非核心代码须明示豁免", "P1"],
  ["D4", "REQ-0162 ≥8k 升档合同入池立项", "核心方向要求先入池再写 Spec；不立项，规模闸永远到不了绿", "批 4"],
  ["D5", "REQ-0191 SQLite 转严格 PASS：选项 A（推荐）SQLITE-06 补同步索引、overlay 改写入权威内容根、修 SQLITE-02 徽标（套件留变更记录，REQ-0212 继续跟踪）；选项 B 提前做 REQ-0212", "决定是否在不引入 REQ-0212 改动的前提下让 SQLite 拿到严格 PASS", "P2"],
  ["D6", "REQ-0170 AOC-12 SEED 具名接受", "不接受，AOC 全套无法判定", "批 3"],
  ["D7", "REQ-0128、030-028 是否现在即改挂 0.45（推荐立即改挂）", "波次 1 全绿前不能授权开发，锁仓前大概率来不及，尽早改挂可减噪", "批 3"],
  ["D8", "REQ-0170 的 AOC 是否提前到「0161 过即开跑」，不等批 2A 全部出口", "作战进度板现行口径是 R4 另授权、待 R3 出口后执行；提前须你确认并同步修订进度板，不裁定则按现行口径", "批 3"],
];

export default function LucyV040S5BatchPlan() {
  const theme = useHostTheme();
  const batchColor = useBatchColor();
  return (
    <Stack gap={22}>
      <Stack gap={6}>
        <H1>v0.40 在途条目推进到 S5：依赖关系与分批计划（v0.3）</H1>
        <Text tone="secondary">
          范围：常青池目标版本为 v0.40.0、尚未绿的 30 条 ＋ 0.40 统一收口清单中目标版本维持 v0.35.0 的 3 条锁仓必判补证（0123／030-110／030-102），合计 33 条（REQ-0186 已绿未列入；REQ-0191 已 S5 但未达连接闸严格 PASS，只放进依赖图与 D5）。分支 lucy-v0.40 @ aa368ae0 · 2026-12-06 晚。S5 ≠ UAT PASS ≠ 可上线；连接闸按严格 PASS 判定。
        </Text>
      </Stack>

      <Grid columns={4} gap={16}>
        <Stat value="9" label="可以立即开工（另 2 条条件就绪：0192 等 r3 报告、0183 等 D3）" tone="success" />
        <Stat value="13" label="压在「宽 Role 修复 → 批 2A(4) / 2B(9)」链上" tone="danger" />
        <Stat value="3" label="阻塞项还没入池（1 条波次 1、1 条安全、1 条规模）" tone="warning" />
        <Stat value="8" label="需要你裁定的决策点" tone="info" />
      </Grid>

      <Callout tone="danger" title="关键路径与分支隔离">
        单次宽 Role 展开超 640 MiB 触发 rss-replace，直接卡住 0172、0171、0173、0143 并波及 0161、0170。先过批 1 Gate A（另做 RWD ops 写窗附加核查，不改变 Gate A 定义），再在同一干净候选上先跑批 2A（波次 1 四套核心）解锁里程碑，再顺带跑批 2B（9 条非核心复测）。连接闸（P2）与 0162 修复须从现在起在独立分支并行，批 2A 全部判定完成前（含返修候选）不得合入主干。
      </Callout>

      <Divider />

      <H2>1. 依赖图</H2>
      <Text size="small" tone="secondary">
        从左到右是推进方向。虚线框是阻塞项或风险前置（不是池内 Spec），实线框是条目，蓝紫描边是里程碑；实线箭头为合同／架构强前置，虚线箭头为软依赖或条件分支。左侧色条代表所属批次。
      </Text>
      <BatchLegend />
      <Card>
        <CardBody>
          <DependencyGraph />
        </CardBody>
      </Card>
      <Text size="small" tone="tertiary">
        依赖来源：各 Spec 正文、0.40 核心方向 §4.3／§5.5、Roadmap Checklist、G-SUITE closure Plan D 步、WRC01 Plan v1.2、0.35 遗留处置单第 7 节、REQ-0197 Plan v1.0、REQ-0212 正文。无上游依赖的 10 条（0192、0185、0167、0183、0129、0130、030-101 及 0.35 补证 0123、030-110、030-102）不画进图里。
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

      <H2>3. 逐条明细</H2>
      <ItemTable />

      <Divider />

      <H2>4. 需要你裁定的事项</H2>
      <Table headers={["编号", "事项", "为什么要你定", "影响批次"]} rows={DECISIONS} striped />

      <H3>纪律提醒</H3>
      <Stack gap={4}>
        <Text size="small" tone="secondary">
          候选隔离：批 2A 必须用同一干净候选（gitDirty=0）串行错峰跑；在批 2A 全部判定完成前（含返修候选），P2（0196/0115/0197）与批 4（0162）改动一律留在独立分支，禁止合入 lucy-v0.40 主干。
        </Text>
        <Text size="small" tone="secondary">
          禁止借绿：禁止拿邻套绿、预览臂绿或未提交工作线报告来升 S5；批 0 登记 REQ-0192 r3 前须先将报告合入 runs/。
        </Text>
        <Text size="small" tone="secondary">
          复测逐条有判：批 2B 与 P1（含 3 条 0.35 补证）锁仓前每条都要有判定：PASS 记 S5，否则写明去向，不得无记录滑入下一列车。
        </Text>
        <Text size="small" tone="secondary">
          核心闸口径：REQ-0187 升 S5 只代表总册合同收口，体验闸要等批 4 的 B 档浏览器复验；规模闸除 0162 ≥8k 外还须验证后台进程有界与 0172 5k 宽角色；连接闸要求严格 PASS，S5 不够；波次 1 转绿还须撤除 Spec 头部的「验证后置」标记。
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
