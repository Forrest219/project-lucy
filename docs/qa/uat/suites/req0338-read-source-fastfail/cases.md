# REQ-0338 必做用例

来源为 [Spec §4](../../../../specs/lucy-20261228-req0338-read-source-fastfail-spec.md) 中的直接探针回归和权限合同。[夹具](fixtures.md)中的身份与数据保持不变，两种工具名各执行一遍。

| 编号 | 请求 | 通过条件 |
|---|---|---|
| 正控 | 宽权限身份读取退货表，受限身份初始化、列工具并读取订单表 | 退货表存在，受限身份能发现标准入口并读到订单表 |
| SC-01 | 受限身份传入 `no_such_source_req0338` | HTTP 200，`isError=true`，`data.reason=source_not_found`，正文含“未找到与请求匹配的语义来源” |
| SC-02 | 核对 SC-01 同一响应的 `content[].text` | 提示查目录及“继续调整过滤条件或参数无法解决”，通用指引不能单独出现 |
| SC-03 | 同一受限身份改读真实退货表 | 与不存在时相同的错误和专属提示，完整拒绝报文无隐藏表名及内部原因。按请求 ID 核实审计 `denied` 及 `target_acl_denied` |
| 恢复 | 查目录再读取订单表 | 目录含授权订单表、不含退货表，合法读取成功 |

成功响应的关联元数据另见 [REQ-0339](../../../../backlog/entries/REQ-0339-read-source-join-visibility.md)。
