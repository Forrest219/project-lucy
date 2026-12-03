# REQ-0170 v1.5 独立审阅（Cursor Agent）

| 字段 | 内容 |
|---|---|
| 日期 | 2026-12-03 |
| 审阅人 | Cursor Agent（委托人指定：Codex 修复定稿后由本方审阅） |
| 审阅对象 | [Spec v1.5](../specs/lucy-20261203-enterprise-admin-ops-consumer-roles-spec.md) · [Plan v1.5](../plans/lucy-20261203-enterprise-admin-ops-consumer-roles-plan.md) · [UAT v1.5](../qa/uat/suites/enterprise-admin-ops-consumer-roles/suite.md) · [REQ](../backlog/entries/REQ-0170-enterprise-admin-ops-consumer-roles.md) · [v1.5 修订记录](2026-12-03-req0170-v15-codex-fix.md) |
| 对照基线 | [v1.4 Codex 终审](2026-12-03-req0170-v14-codex-final-review.md) B1–B5／N1–N3 |
| 结论 | **有条件通过（文档定稿）** |
| 条件 | 保持 S2／待开发授权／UAT NOT RUN；不把本稿当实现或浏览器证据；建议在 Spec「终审记录」链上追加本文件 |
| 阻塞项 | 无（相对 v1.4 五项阻塞） |
| 非阻塞项 | N1–N3（见下） |

## 审阅限制

只读核对文档与定向 lint 纯函数；未改运行代码；未执行 Docker／MCP／浏览器／全库 lint。不以修订自述为唯一证据，逐项对照正文与检查器输出。

## 相对 v1.4 阻塞项

| 项 | 判定 | 独立依据 |
|---|---|---|
| B1 能力并集 | 闭合 | Spec §3.1 明确 capability 元组并集、同源行 OR、Constraints AND，引用 AC-P0／术语／行权／P1.5；禁止维度笛卡尔。SC-13／AOC-10 含成交＋交叉拒绝＋行 OR／个人限制／宽窄叠加不减权 |
| B2 互斥与主路径 | 闭合 | Spec §3.4–3.5：`hasData`／`hasOps` 覆盖单角色与完整集合；三类入口；REQ-0161 共同提交；存量预检／拆分／Docker＋WebUI／纯 MCP 补偿。AOC-14／15 挂 SC-13 |
| B3 交互合同 | 闭合 | 整行标记「交互合同适用」；基准页 `/admin/agents`；七路由已登记；E1–E63 五列；Q1–Q6 原文。定向 `checkInteractionContract` 返回 `[]`；负控改基准页为 `/admin/roles` 报「基准页不合法」。Plan 路由与合同整串一致，状态为 E1、…、E63，证据「未执行」 |
| B4 波次 | 闭合 | Spec／Plan／Suite 唯一首次映射：SC-08→W-C；SC-18a→W-A；18b／c→W-C；W-B 出口不要求 SC-08／18b／c |
| B5 画像 | 闭合 | 变更前＝当前实现（控制台账户＋普通宽模板，无 Admin 专用 MCP）；保留最差 ↓；P1／P3 问数与交付运维 ↓ 挂 AOC-15；无 `↓→↑` |

## N1–N3（原终审非阻塞）

| 项 | 判定 | 说明 |
|---|---|---|
| N1 REQ-0161 边界 | 闭合 | Spec SC-17／Suite 依赖节指向 §4／§5 与 LCR 跑次；AOC-06 不替代独立 AC |
| N2 拒绝审计 | 闭合 | 校验拒绝＝无业务写入／无成功变更审计，可有拒绝／访问审计；持久故障另走 LCR 恢复 |
| N3 siteRole | 闭合 | 仅已校验 owner／operator；未知／缺失失败关闭；AOC-08 有对照 |

## 机械核对

- 版本／状态镜像：Spec／Plan／Suite／REQ／backlog／INDEX／e2e-ledger／docs README／plans README 均为 **v1.5**、**S2**、**待开发授权**、**NOT RUN**
- SC 主号 01–18；叶子含 18a／b／c；编号 AOC 01–15＋R0；SC-13↔AOC-10／14／15
- `suite-faces.json` 本轮未改（MIP 仍无 admin_bound 分组）
- 旧措辞「工具与表范围并集」「else Ops」「↓→↑」、基准页 `/admin/roles` 未在现行正文复现（`admin_bound` 仅出现在「删除／禁止」断言中）

## 非阻塞意见（本轮）

| ID | 意见 | 建议 |
|---|---|---|
| N1 | 「终稿已确权」写在 Codex 自修记录上；本文件为委托人指定的独立审阅 | Spec 终审记录行追加本路径即可，不必改版本号 |
| N2 | 元素清单部分中文缺空格（如「说明Agent用途」） | 开发前顺手改文案即可 |
| N3 | 无 WebUI 会话宿主拆分「既有发布流程」仍是实施落点风险 | 开发授权后优先把 AOC-15 宿主步骤写成可执行 runbook 再编码 |

## 结论

相对 v1.4 退回项，**v1.5 文档合同可定稿**。不授权改运行代码；不主张 UAT／功能合同收口／可上线。
