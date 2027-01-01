# A1 静态版数据证据与 S2 建议

基线 `56da1c1ef`，2027-01-01。**同一份固定底表可一次派生三块。当前未取得合格读取版本、可信业务日或生产回执，建议 A1 数据项维持 S1。** 本次只验证设计，产品 UAT 未运行。

## 复核方法与结果

按核心合同 §0、§2 及 A1 fixtures 第 17～29 行，从原始 Demo 种子的同一份字节读取 1,000 个唯一订单行，校验其 SHA-256 与首轮留存一致。仅提取测试需要的列，在 SQLite 内存库加载后开启 query_only。用一条 SQL 先将 East、未删除、两期范围物化，再从同一集合独立计算分期和本期分类，按万分位整数求和与 COUNT(DISTINCT order_id) 分组。单个语句只返回带块标记的汇总与分组校验计数。真实来源不应把底表传到代理或客户端。

直接对照 Lite 留存的独立 MySQL `sql.tsv`、三次真实只读 MCP 分组和 `binding.json`。输入散列与 Lite 证据一致。五组十五项原始精度逐一相等，Decimal 末步四舍五入后的绑定也一致。全局三项没有作为第四块。此前 MCP 的三次普通查询没有同版证明，本轮未补签或重跑服务。

| 范围 | 销售额 | 利润 | 去重订单 |
|---|---:|---:|---:|
| East 2026-12-01 至 12-30 | 10478.1980 | 1503.5118 | 5 |
| East 2026-11-01 至 11-30 | 9779.3418 | 2338.1925 | 8 |
| 本期 Furniture | 6530.3189 | 1038.2719 | 3 |
| 本期 Office Supplies | 3813.3056 | 465.9353 | 1 |
| 本期 Technology | 134.5735 | -0.6954 | 1 |

- 两期各只有 5、6 个有单日，均涉及 demo-1、demo-2、demo-4。生成器 `examples/docker-demo/scripts/gen-demo-data.mjs:187` 按行序每 200 行分批。批号集合相同、取数相近、最大订单日或文件散列均无法证明来源版本和两期日历完整。
- `examples/docker-demo/mysql/01-init.sql:7–37` 给出 row_id 主键、order_id、日期、金额精度与逻辑删除字段。语义层 `examples/docker-demo/project-template/semantic-layer/demo-mysql/superstore_orders.yaml:3–5,14–34` 按订单行建模。原种子一单一行，另建临时三行两单，第一单跨两类。总计为 230.00、33.00、2 单，分类订单之和为 3。同单同类增加新行后分类订单仍去重，重复物理行则拒绝。无任何底表改写。
- 在内存内按合同原 JSON Schema 校验模拟三回执，并另加服务端语义检查。17 组中正常、独立证明的空组两项成立，另 15 项应拒均拒，覆盖版本、批次、角色、重复或缺失、日期未知和错期、截断、清单缺失、日历缺口、期间、列依赖、覆盖子集、空组无证及结果变更。各组现存单条均可通过结构校验。仅说明结构检查不能代替整组重验。模拟日历和许可来自隔离假设，未测试真实签发、原子事务、时效、权限撤销或 RFC 8785 一致性。

## 建议在 S2 前冻结的设计

1. **选定三回执如何取得。** 核心合同第 45、92～95、165～173 行要求三份独立绑定，但当前成功响应只列单数 query_receipt_id。建议为获准的 personal_report 单独协商静态组合查询响应，限制为预定义两期总计及本期按 category 聚合。一次受控执行在来源端得到完整带块名的结果，服务端按固定顺序拆分，在同一提交中写入三个不同回执及一条关联记录，响应按块名返回三组引用、摘要和到期时间。任何一块失败均不签发，普通合法问数仍可返回。若保留三次单回执接口，必须由同一不可变发布清单锁住三次读版本，不能用普通查询事后拼装。两者须在终审前择一。
2. **固定来源与范围。** 服务端保存同一 capture 标识下的块名、读取版本及其证明、表和七列依赖、授权主体与代次、East 和 is_deleted=0、两段闭区间、来源时区、已完成业务日清单、逐块批次和来源规则。总计无维度，分类仅 category。生成、成稿及确认均重验三引用唯一且同组，期间从范围推导。row_id 在本实验只作行粒度证明。生产应优先采用来源唯一键与无放大计划证明，若实际读取额外行键则须同步纳入依赖授权，不能默认为七列已含。空分类键及空金额的处理也须显式约定，证据不足先拒绝。
3. **区分期间、日历与空值。** 演示模拟清单令各块 business_as_of 等于相应期末。生产须让来源清单证明期界内每个日历日均已完成或有可解释的非营业日，两期均被同一获准版本覆盖。分别记录读取版本、来源真实业务截止及展示期界，不用采集时间替代。总计完整范围用 [ [] ]，分类按固定顺序存完整元组和来源端完整分组证明。空分类保留列、零行和独立的完整查询证明，空数组自身不能证明覆盖。未覆盖、错期、漏页、未知截断、失权或缺版本均拒绝全组。
4. **保留真实签发门槛。** `webui/server/proxy/mcp-proxy.ts:9723,14820–14839` 识别规范问数、分段和语义恢复检查，`7282–7309` 允许上游截断标识未知。当前 `webui/server` 未找到 personal_report 或 query_receipt_id 实现。建议在获准的完整结果完成点获取来源版本、稳定分组顺序、全量完成证明与读取权限，保留现有预算和语义保护。不得由响应审计逆推。S2 前需数据方确认来源能出具的同版清单、日历和授权样例，冻结协议及失败行为。产品实际签发、故障回滚与复访仍在后续经授权的实现和验收阶段。

[脱敏结果](data.json)来自复审前基线。lite_evidence_sha256 对应上轮归档 data.json 内的 measures 子对象，按原键序、UTF-8、两格缩进并保留末尾换行计算。已比对该子对象及 display 显示值。保留当轮选型建议，复审后仅保留单次具名组合为候选。复核用例以仓库演示种子和[上轮脱敏摘要](../../2027-01-01-req0373-demo-lite/data.json)为输入。SQLite 内存表 seed 按原顺序投影 row_id、order_id、order_date、category、region、is_deleted、销售与利润的万分位整数和 batch_id，列依次为 rid、oid、d、cat、region、deleted、s、p、batch。独立 SQL 如下，结果用于核对，未执行产品查询。

```sql
WITH base AS MATERIALIZED (
 SELECT rid,oid,d,cat,s,p,CASE WHEN d >= '2026-12-01' THEN 'current' ELSE 'previous' END AS period
 FROM seed WHERE region='East' AND deleted=0 AND
 (d BETWEEN '2026-11-01' AND '2026-11-30' OR d BETWEEN '2026-12-01' AND '2026-12-30')
), totals AS (
 SELECT period AS k,NULL AS category,SUM(s) AS sales,SUM(p) AS profit,COUNT(DISTINCT oid) AS orders,
 COUNT(*) AS n,COUNT(DISTINCT rid) AS u FROM base GROUP BY period
 UNION ALL
 SELECT 'categories',cat,SUM(s),SUM(p),COUNT(DISTINCT oid),COUNT(*),COUNT(DISTINCT rid)
 FROM base WHERE period='current' GROUP BY cat
) SELECT * FROM totals ORDER BY k,category
```
