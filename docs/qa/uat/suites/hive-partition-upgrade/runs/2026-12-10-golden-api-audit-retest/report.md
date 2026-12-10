# 黄金题集审计修复复测（OrbStack）

日期：2026-12-10。**增量总体仍为 FAIL：API-15 普通预览的保留字 SQL 仍报错。** 本跑修复并验证完整取数拒绝的审计分类；不能据此宣布 0.41 升级目标完成。

镜像 `project-lucy:uat-0124-0237-golden`：`sha256:cc4e1bf0b5f4f7fd6f8a63892d8eca26ea10202c1ca1e9eb2d59d6cecffc6b25`，基准 HEAD `1ecb0c95` 加未提交工作区文件，非正式制品；[覆盖文件摘要](candidate-sha256.txt)。代码未访问客户现场。使用与[上次跑次](../2026-12-10-golden-api-increment/report.md)同一已导出语义衍生配置和只读 HDFS 合成快照；重启时 Doris 和 Hive 元数据为临时数据，先按保留文件重新注册数据库与外表，未重灌 HDFS 数据。重注册前的首次重跑因库缺失失败，恢复后重跑，下述记录为恢复后结果。

- 纯 MCP 取全权限收窄后，旧凭据续取返回 `authorization_changed`，没有重放旧页，仍授权的分区读完 500 行；之后还原本地角色并撤销临时凭据。[回执](hpt-role.json)
- 无权连接请求：`lucy_query` 拒绝并审计为 `denied/not_executed`；`lucy_fetch_detail` 返回 `authorization_changed`、零行，审计现为 `denied/not_executed`，稳定原因 `detail_fetch_authorization_changed`。修复前同类回执被记为 `ok/unknown`。[回执及审计](permission-audit.json)
- 在更新镜像上重跑 20 题适用入口；预览中 API-15 仍为 SQL 保留字失败，API-17/18 为显式聚合对照，API-20 被 10000 行预览上限截断并披露；其余返回行逐行多重集对照合成 Doris 数据一致。完整取数 API-04/05/07/13/19/20 分别 1706/3411/205/14/8458/15254 行且完整对账。[预览](preview-receipts.json) · [完整取数](complete-receipts.json) · [三张宽表补充](wide-table-receipts.json)
- HPT 核心复跑：单分区 20000、跨分区 20500、满批后空批 1000、短批 500、空结果 0，均与 Doris 逐行一致；单分区续页重放一致。[回执](hpt-core.json)
- 额外复测重启后重放、跨凭据及过滤篡改拒绝、快照变更、到期、会话预算、继续取数和取消，均符合回执预期。[状态回执](hpt-state.json)
- 额外使用专属合成只读夹具：组合键跨分区 5 行、无效键拒绝、两条各 500 万字节记录分批及并发重放、850 万字节单行拒绝均通过；活动表取全返回 `unsupported`，同身份普通预览仍成功。[宽行和组合键](hpt-arms.json) · [活动表](hpt-live.json)。初次组合键取全因 HS2 元数据连接尚未启用新增表返回 `unsupported`；为隔离夹具新增元数据连接后重跑通过。
- 相关单元与代理测试 65 项 PASS，类型检查 PASS。旧 HPT 的完整工具列表差集、带度量兼容和同窗预览性能矩阵仍需针对最终镜像完成；已有的局部通过不代替整套 PASS。

客户真实记录、客户配置可用性、amd64 制品与客户现场验收均未验证。固定视图和行粒度只在本地夹具中证明；FDE 需按授权在后续现场工作中独立核验。
