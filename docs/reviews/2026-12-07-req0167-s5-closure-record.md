# REQ-0167 持续感知 WebUI 开关（连接卡）— S5 收口记录

| 元数据 | 内容 |
|---|---|
| 文档名称 | REQ-0167 持续感知 WebUI 开关（连接卡）— S5 收口记录 |
| 文档类型 | Review |
| 版本 | v1.0 |
| 撰写日期 | 2026-12-07 |
| 撰写人 | Antigravity（基于 KSCC r4 实测与 r1–r3 既有跑次复核） |
| 委托人 | xingchen |
| 基于材料 | [Spec v1.0](../specs/lucy-20261202-continuous-discovery-webui-switch-spec.md) · [Plan v1.0](../plans/lucy-20261202-continuous-discovery-webui-switch-plan.md) · [套件](../qa/uat/suites/continuous-discovery-webui-switch/suite.md) · [r4 补证跑次](../qa/uat/suites/continuous-discovery-webui-switch/runs/2026-12-07-kscc-dws-r4.md) · [r3](../qa/uat/suites/continuous-discovery-webui-switch/runs/2026-12-02-codex-dws-r3.md) · [r2](../qa/uat/suites/continuous-discovery-webui-switch/runs/2026-12-02-codex-dws-r2.md) · [r1](../qa/uat/suites/continuous-discovery-webui-switch/runs/2026-12-02-cursor-dws-r1.md) |
| 适用范围 | `REQ-0167` 功能合同 S5 收口（0.40 统一收口「仅复测」组，不入 0.40 核心分母）；**≠ 可上线** |
| 输出位置 | `docs/reviews/2026-12-07-req0167-s5-closure-record.md` |

## 收口判定

`UAT-SUITE-DISCOVERY-WEBUI-SWITCH` 必做用例 `DWS-01`–`DWS-12` 已全量闭环：

| 用例 | 对应 | 判定 | 证据来源 |
|---|---|---|---|
| DWS-01–04／08 | SC-01–04／08 | **PASS** | [r1](../qa/uat/suites/continuous-discovery-webui-switch/runs/2026-12-02-cursor-dws-r1.md)（required＋owner 开关／间隔／非 owner 0×PUT／失败回退／已授权 MCP） |
| DWS-05 | SC-05 | **PASS** | [r2](../qa/uat/suites/continuous-discovery-webui-switch/runs/2026-12-02-codex-dws-r2.md)（关闭后跨 ≥35s 到期停扫与在途隔离） |
| DWS-06／07／09–11 | SC-06／07／09–11 | **PASS** | [r3](../qa/uat/suites/continuous-discovery-webui-switch/runs/2026-12-02-codex-dws-r3.md)（双卡并发／暂停重置／布局与键盘／快照故障保持） |
| DWS-12 | SC-12 | **PASS** | [r3](../qa/uat/suites/continuous-discovery-webui-switch/runs/2026-12-02-codex-dws-r3.md)（空清单／503 重试）＋ [r4 补证](../qa/uat/suites/continuous-discovery-webui-switch/runs/2026-12-07-kscc-dws-r4.md)（隔离 lean＋required 栈，空 SQLite 真实目录显式返回 `tableCount: 0`；前台 Chrome 1920×1080 按钮显式「0 张表」、Enter 展开／收起、空清单 `listReady` 38 ms／新 context 35 ms vs API `latencyMs=2`、首屏 0 手动请求、清单交互 0 写请求，4 张实拍截图落盘 `-artifacts/`） |

→ **测试台 `UAT-SUITE-DISCOVERY-WEBUI-SWITCH` 判 PASS；`REQ-0167` 功能合同升 S5 收口**。

## 边界说明

- 本条属 0.40 同列车非核心「仅复测」组，不入五道闸核心分母；不替代 `REQ-0166` 性能门槛与 MySQL 通道隔离结论。
- 本条 S5 **≠ 可上线**。
