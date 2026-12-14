# REQ-0257 会话内独立复核

本记录来自实现核对owner与测试合同owner的会话内只读交叉审阅，不是Codex CLI终稿确权。首轮草案复核有阻断；修订后两位owner的R2均为PASS，未发现新的可复现开发阻断。没有运行代码、Docker、UAT或外部服务执行。

| 编号 | 原可证伪缺口 | 最小修订方向 | 当前处置 |
|---|---|---|---|
| I-01 | query无cursor/cohort入参却承诺100组续取，WP05又要求cohort必填 | 本期无通用分页，仅确定排序前100组，101组明确partial/group_limit/coverageComplete=false；cohortRef由query/snapshot派生 | Spec/Plan/SC07/QA一致，R2已关闭 |
| I-02 | 原trace settle未锁endMono，finish可晚于end后的await，直接复用旧duration无法保证精确结束边界 | 新cost单独锁first settle终点和boundary，不改旧trace/duration；加入end后延迟负控 | Spec32/62/69与SC04及QCF04一致，R2已关闭 |
| I-03 | 允许父access未落库与禁止已删父孤儿并存，旧key删后重投可用新接收时间续命 | 固定time-key/captureAnchor及过期拒写；writer同事务只保留可证明存活inquiry关联，其余unassigned；不猜pending父或新增永久tombstone | Spec3/5与SC06/08、QCF06/08一致，R2已关闭 |
| I-04 | safeint单值求和仍可超JS安全域或SQLite整数域；窗口未指定事件列 | 溢出统一unavailable/numeric_overflow、不转REAL；Lucy按access_log.ts，model按finished_at；保留锚点不当统计时钟 | SC07与QCF07/独立大整数金样一致，R2已关闭 |

其它已核对：无新UI/外部接入，真实tools/call与content/protocol/probe分轴；现有字节插点可复用；内部model fixture不冒充生产producer；prepare→resolved→执行证据无前置循环；采集缺失不阻断合法MCP。最终会话内结论为PASS；正式CLI出口仍受[自动审批拒绝](approval-block.json)限制，保持S1/QCF-v043 NOT RUN。
