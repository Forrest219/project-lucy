# BRR 合成夹具说明

| 元数据 | 内容 |
|---|---|
| 文档名称 | BRR 合成夹具说明 |
| 文档类型 | Checklist |
| 版本 | v0.1 |
| 撰写日期 | 2026-12-09 |
| 撰写人 | Claude |

本目录是 `UAT-SUITE-BILINGUAL-RETRIEVAL-RECALL` 自带的**合成**夹具（无客户数据、无密钥），用于 B（现状）／A（候选）两臂在同一份资产、同一份题库上做真实检索对照。

## 内容

| 路径 | 数量 | 说明 |
|---|---|---|
| `wiki/global/*.md` | 10 页 | 7 个中文财务／零售目标页＋1 个英文术语页＋2 个无关干扰页（考勤、配送）。均带 `summary`（ktx 0.16.0 重建索引要求） |
| `skills/domains/*/*.skill.md` | 7 个 | 4 个财务中文、1 个零售中文、1 个行政干扰、1 个英文对照（`fx-ar-aging`） |
| `semantic-layer/*/*.yaml` | 2 个 | `fx_financial_fact`（中文描述的 6 个 measure）、`fx_orders`；供 Wiki `sl_refs` 引用 |
| `queries.json` | 28 题 | L1 字面 4、L2 同义词 1（只报告）、L3 句式 11（Z12 只测 Skill）、L4 中英混合 3、L5 英文 5、N 噪声 4；期望页／Skill 按夹具内容人工标注 |
| `probe.mjs` | 1 个 | 度量脚本：Wiki 走真实 `ktx wiki --json`；Skill 用与 `lucy_skill_search` 同谓词的**离线**复现（E1 隔离栈就绪后须以真实 MCP 复跑，二者不得混称） |
| `fts5-zh-queries.json` | 30 题 | **FTS5 路中文分词/召回评测集**（REQ-0227 / LUCY-029）：L1 11、L3 15、L4 1、L2 只报告 2、N 噪声 4；覆盖 `knowledge_pages_fts`（Wiki）与 `local_sl_sources_fts`（语义源），oracle 按夹具内容人工冻结。评测脚本见 [`scripts/eval/fts5-zh-baseline.mjs`](../../../../../../scripts/eval/fts5-zh-baseline.mjs)，基线见[2026-12-20 跑次](../runs/2026-12-20-fts5-zh-baseline.md) |

## 度量定义

| 指标 | 定义 |
|---|---|
| Recall@5 | 有期望目标的题中，top-5 含任一期望目标的比例；分层 L1／L3／L4／L5 分报 |
| MRR | 首个期望目标的名次倒数均值 |
| 覆盖率 | 全部期望目标（Wiki 页或 Skill）中，至少被一题召回的比例。**单题通过不代表覆盖** |
| 稳定性 | 同一题重复 `--repeats` 次，返回键序列完全一致的题数占比；对真实问询（LLM 参与）改为每题≥3 次独立会话的答案一致率 |
| 噪声率 | 无关负控题返回任意页的比例；英文题 E04／E05 的离题召回也记录，A 臂不得比 B 臂英文基线更噪 |
| 干扰入侵 | 非负控题中，top-5 出现与期望无关的干扰页（考勤、配送）的比例 |

## 灌入与运行（E1 隔离栈／临时 ktx 项目）

```bash
# 容器内建临时项目（用后必须删除；不得写入 demo 数据卷或 wiki 运行目录）
docker exec <C> sh -c 'cd /tmp && ktx admin init brr'
docker cp wiki/global <C>:/tmp/brr/wiki/global
docker exec <C> sh -c 'cd /tmp/brr && ktx admin reindex'
node probe.mjs --ktx "docker exec <C> ktx" --project-dir /tmp/brr --repeats 5 --json out.json
docker exec -u root <C> rm -rf /tmp/brr
```

B／A 两臂必须灌入**同一份**夹具、同一份 `queries.json`；题库在首次运行 A 之前冻结，不得看过 A 结果后改题。
