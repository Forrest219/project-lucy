# lucy-v0.40｜S2／S3／S4 依赖闭合 · 作战进度板

| 字段 | 内容 |
|---|---|
| 角色 | **连续作战的活进度**（本文件改状态）；合同编排见 [Taskboard v1.1 定稿](lucy-20261203-s2-s3-s4-dependency-taskboard.md) |
| 更新日期 | 2026-12-03 |
| 当前焦点 Batch | **Batch 0 本机 Day-0 预览臂已取证**（局部 PASS，确认落盘未闭）；G-DOC-B1 仍 DONE；全量镜像重建与 G-SUITE-* 升格另拍 |
| 授权记录 | 委托人 2026-12-03「开启下一波」＝Batch 4（0171 写权文档对齐＋D4→G-DOC-B1；**不含**运行大改、demo split、0170／0175–0179 开发、push）。0170／概念**运行**仍待另授权 |
| 下一门禁 | G-171-FENCE／WRITE、G-172-B2、G-SUITE-*、Docker 复验；0170 另授权 |
| 状态码 | `TODO` 未领 · `DOING` 进行中 · `BLOCKED` 卡门禁／缺证 · `REVIEW` 待审合入 · `DONE` 本项出口已核 · `N/A` 本波不做 |

**纪律：** 改本表 ≠ Spec 阶段升格 ≠ UAT PASS。门禁勾选须带证据路径。开发台／测试台现值仍以 Spec 头部与 [UAT INDEX](../qa/uat/INDEX.md) 为准；本板只跟踪 **TB-\***／门禁作战态。

---

## 1. 门禁仪表（作战层）

| 门禁 | 状态 | 证据／备注 | 更新 |
|---|---|---|---|
| G-DOC-B1 | DONE | [Batch 4 Codex 通过](../reviews/2026-12-03-batch4-tb-d2-d4-codex-review.md)；D2／D4 对照；阻塞 0。仅文档门禁；≠ UAT PASS | 2026-12-03 |
| G-ID-CLEAN | DONE | N1／N2 改号落地（0180／0181／0182）；主列车 0172／0173 未动；总计划 0174＝恢复／0182＝助手。历史审阅文件名保留旧号属证据。N3 抽检无活草稿仍占旧稳定 ID | 2026-12-03 |
| G-171-FENCE | TODO | 围栏接口未按门禁取证闭合 | 2026-12-03 |
| G-171-WRITE | TODO | 两工具公共 MCP＋回执正式取证未闭 | 2026-12-03 |
| G-172-B2 | TODO | B-2 接口审查／交付未记 | 2026-12-03 |
| G-DAY0（最终共享候选） | TODO | 本机 Batch 0 预览臂局部 PASS（[跑次](../qa/uat/suites/control-data-plane-decoupling/runs/2026-12-03-cursor-batch0-demo-day0.md)）；≠ 最终集成候选 Day-0 | 2026-12-03 |
| G-SUITE-CDP | BLOCKED | INDEX 仍 FAIL；Batch 0 预览臂正向证据见上跑次（确认落盘未闭） | 2026-12-03 |
| G-SUITE-LCR | BLOCKED | INDEX：**BLOCKED**（AC11／部分分支） | 2026-12-03 |
| G-SUITE-WRC | BLOCKED | INDEX 仍 FAIL；同上预览臂证据 | 2026-12-03 |
| G-SUITE-RWD | BLOCKED | INDEX 仍 FAIL；同上预览臂证据 | 2026-12-03 |
| G-SUITE-AOC | N/A | 0170 待开发授权；UAT NOT RUN | 2026-12-03 |

---

## 2. Lane 进度总览

| Lane | 一句话 | 阻塞 |
|---|---|---|
| D 文档 B1 | D1–D4 文档出口已核；**G-DOC-B1 DONE** | 实现／UAT 仍另轨 |
| N 清号 | N1／N2 DONE；G-ID-CLEAN 抽检绿 | 作者包／0182／0175–0179 仍未入活跃主表（有意） |
| T 主列车 | 实施中；UAT 多 FAIL／BLOCKED | 共享写串行；07C／B2／围栏门禁 |
| S 卫星 | Batch 3：0175–0179 草稿登记；0165／0170 运行多未授权 | 0170 另授权；0175–0179 ≠ 开发授权 |

---

## 3. TB 任务板（逐项改状态）

### 3.1 Lane D

| TB-ID | 状态 | Owner | 证据 | 备注 |
|---|---|---|---|---|
| TB-D1 | DONE | 主会话 | [REQ-0161 Spec v0.5 §5.2.1](../specs/lucy-20261202-lucy-config-control-plane-role-spec.md#521-协议复用边界)；REQ／Plan Step 2。会话标识：`aebdaba7-a30b-4777-bc88-4e492bcd33e5`（非仓库证据链接） | Batch 0 |
| TB-D2 | DONE | 主会话 Batch 4 | [D2 对照](../reviews/2026-12-03-tb-d2-write-right-alignment.md)；[Codex 通过](../reviews/2026-12-03-batch4-tb-d2-d4-codex-review.md) | 0171 对齐 §5.2.1 |
| TB-D3 | DONE | 主会话 Batch 2 | [D3 对照](../reviews/2026-12-03-tb-d3-write-right-alignment.md)；[Codex 有条件通过→修订](../reviews/2026-12-03-batch2-tb-d3-codex-review.md)；0170 v1.10／概念 v0.7／术语／架构 | 文档出口已核 |
| TB-D4 | DONE | 主会话 Batch 4 | [D4 闭合](../reviews/2026-12-03-tb-d4-g-doc-b1-closure.md)；[Codex 通过](../reviews/2026-12-03-batch4-tb-d2-d4-codex-review.md) | → **G-DOC-B1 DONE** |

### 3.2 Lane N

| TB-ID | 状态 | Owner | 证据 | 备注 |
|---|---|---|---|---|
| TB-N1 | DONE | 主会话；会话标识：`78bfc030-d95e-4b44-931b-faa164c0f013` | entries→0180／0181；Spec／Plan／UAT 同步 | 主列车未动 |
| TB-N2 | DONE | 同上 | 0182＋总计划 0174 澄清 | |
| TB-N3 | DONE | 主会话抽检 | rg 无活草稿占 0172／0173／0174 助手语义 | → G-ID-CLEAN |

### 3.3 Lane T · 171

| TB-ID | 状态 | Owner | 证据 | 备注 |
|---|---|---|---|---|
| TB-171-0 | DOING | | | 预检／登记；按现场补 |
| TB-171-A | REVIEW | 主会话；会话标识：`af983906-5b99-4b16-a9e2-7808c3debb53` | 本机单测绿；预览热路径去笛卡尔；Codex B-01～B-04 闭合；[Batch 0 demo Day-0 预览臂](../qa/uat/suites/control-data-plane-decoupling/runs/2026-12-03-cursor-batch0-demo-day0.md) | 预览局部 PASS；确认落盘／套件仍未闭 |
| TB-171-B | DOING | | | 与 172 同文件须串行 |
| TB-171-C | DOING | | | T05 等 T02–T04 |
| TB-171-D | DOING | | | → FENCE／WRITE |
| TB-171-E | TODO | | | 须 G-DOC-B1（凭据路径） |
| TB-171-F | TODO | | | 切源后 SC-04 |
| TB-171-G | BLOCKED | | INDEX FAIL | 等最终候选 |

### 3.4 Lane T · 161

| TB-ID | 状态 | Owner | 证据 | 备注 |
|---|---|---|---|---|
| TB-161-A | DOING | | [LCR 集成跑次](../qa/uat/suites/lucy-config-control-plane-role/runs/2026-12-03-codex-v040-docker-integration.md) | 有部分实测 |
| TB-161-B | BLOCKED | | | 等 G-DOC-B1＋171 接口 |
| TB-161-C | DOING | | 同上集成跑次 | 复制／写入有进展 |
| TB-161-D | BLOCKED | | INDEX BLOCKED | 07C／AC11 |

### 3.5 Lane T · 172

| TB-ID | 状态 | Owner | 证据 | 备注 |
|---|---|---|---|---|
| TB-172-W1 | REVIEW | 主会话；会话标识：`af983906-5b99-4b16-a9e2-7808c3debb53` | Codex rereview2：**通过**（B-01～B-04）；相关单测绿；证据见 `docs/reviews/2026-12-03-batch0-wide-role-preview-fix-codex-rereview2.md` | 等 Docker／WRC；INDEX 仍 FAIL；H-01／M-01 内存未闭 |
| TB-172-W2 | TODO | | | → G-172-B2 |
| TB-172-W3 | TODO | | | 等 171-B；∥ 165 |

### 3.6 Lane T · 173

| TB-ID | 状态 | Owner | 证据 | 备注 |
|---|---|---|---|---|
| TB-173-0 | DOING | | [RWD runs](../qa/uat/suites/runtime-work-deduplication/runs/) | |
| TB-173-1 | BLOCKED | | | 共享消费等 B2＋FENCE；严复验可先 |
| TB-173-2 | DOING | | | T02–T06 可拆单 |
| TB-173-7 | BLOCKED | | | 等 G-171-WRITE |
| TB-173-8 | BLOCKED | | INDEX FAIL | 并压 |

### 3.7 Lane S（摘）

| TB-ID | 状态 | Owner | 证据 | 备注 |
|---|---|---|---|---|
| TB-S-165 | TODO | | | 仅文档／待授权 |
| TB-S-170 | TODO | | | **待开发授权** |
| TB-S-CONCEPT | TODO | | | 挂 0170 W-B |
| TB-S-0182／0175–0178 | DONE | 主会话 Batch 3 | [landing](../reviews/2026-12-03-batch3-ops-satellite-docs-landing.md)；Codex 三轮审阅；INDEX NOT RUN×4 | 文档登记出口；≠终稿≠开发授权；G-DOC-B1 未过 |
| TB-S-0179 | DONE | 主会话 Batch 3 | INDEX NOT RUN；**非** 0182 子波；同上 | 同上 |
| TB-S-PERF | DOING | | 各套 INDEX | 分项独立 |
| TB-S-0143 | DOING | | | 退场前保留 |
| TB-S-0120／0121 | TODO | | | 待授权 |

---

## 4. 今日／本班作战条（滚动改）

| # | 动作 | TB／门禁 | 负责人 | 结果 |
|---|---|---|---|---|
| 1 | TB-D1：0161 §5.2.1 统一写权谓词正文 | D1 | 主会话；会话标识：`aebdaba7-a30b-4777-bc88-4e492bcd33e5` | **DONE**（v0.5 §5.2.1） |
| 2 | TB-N1／N2：作者包／0174 撞号清号 | N1／N2／N3 | 主会话；会话标识：`78bfc030-d95e-4b44-931b-faa164c0f013` | **DONE**→G-ID-CLEAN |
| 3 | 宽 Role 预览触发控制面替换（CDP／WRC／RWD 同因） | 172-W1／171-A | 主会话；会话标识：`af983906-5b99-4b16-a9e2-7808c3debb53` | **REVIEW**（B-01～B-04 正确性闭合；未 Docker UAT） |
| 4 | Codex CLI code review＋debug 修正（Batch 0 预览） | REVIEW | 主会话 | B-01～B-04 闭合；见 batch0 codex reviews |
| 5 | Batch 2＝TB-D3 文档对齐＋Codex 修订定稿 | D3 | 主会话 | **DONE**（文档）；≠ G-DOC-B1 |
| 6 | Batch 3＝0175–0179 登记＋Codex | S-0182／0179 | 主会话 | **DONE**（文档；有条件通过＋rereview2 §5 再修）；仍 S1／NOT RUN／≠ 开发授权 |
| 7 | Batch 4＝TB-D2＋D4 → G-DOC-B1 | D2／D4 | 主会话 | **DONE**（Codex 通过；G-DOC-B1 勾选）；≠ UAT PASS／可上线 |

---

## 5. 更新约定（连续作战）

1. **领单**：把对应行改 `DOING`，写 Owner。  
2. **出活**：填证据路径（diff／review／`runs/...`）；状态 → `REVIEW` 或 `DONE`。  
3. **卡门禁**：`BLOCKED`＋缺哪扇门／缺哪份证据。  
4. **门禁变绿**：只在 §1 表更新，且必须有可打开证据；禁止口头绿。  
5. **换班**：改「更新日期」＋在 §4 留 1～3 条本班结果。  
6. **冲突**：同一共享文件同时只能一个 `DOING` Owner（见 Taskboard 合入纪律）。

---

## 6. 相关链接

- 编排合同：[Taskboard](lucy-20261203-s2-s3-s4-dependency-taskboard.md)  
- Taskboard 审阅：[定稿审阅](../reviews/2026-12-03-s2-s3-s4-dependency-taskboard-codex-review.md)  
- 依赖分析：[分析 v1.1](../reviews/2026-12-03-s2-s3-s4-spec-dependency-analysis.md)  
- 总实施计划：[v040 architecture](lucy-20261203-v040-architecture-integration-plan.md)  
- 测试台：[UAT INDEX](../qa/uat/INDEX.md)
