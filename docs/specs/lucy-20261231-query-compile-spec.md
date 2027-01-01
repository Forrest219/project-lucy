# 语义查询 SQL 编译与独立授权 Spec

| 字段 | 内容 |
|---|---|
| 文档类型 / 版本 | 功能合同 Spec / v1.1 |
| 稳定 ID | REQ-0377 |
| 台账号 | 无 |
| 阶段 | S5 |
| 状态 | S5｜功能合同已收口（UAT PASS WITH GAP，2026-12-31 隔离 Docker 2C/4Gi 全真验收与 4 项实栈修复复验通过；见 [S5 收口记录](../reviews/2026-12-31-req0377-s5-closure-record.md)） |
| 收口范围 | 隔离 Docker 2C/4Gi（MySQL 8.4 + KTX 0.16.0）、真实前台 Chrome E1–E10、纯 MCP（含 Claude Code 客户端）、管理 API、审计零泄漏与本机自动化 135 项全绿；Doris 2.0.14/Kerberos HMS 容器、MJ 客户外部会话与正式 release MIP 留存为 GAP |
| 独立终审 | [原审](../reviews/2026-12-31-req0377-contract-review.md) → [对抗性评审退回](../reviews/2026-12-31-req0377-adversarial-review.md) → [v1.1 复审通过](../reviews/2026-12-31-req0377-reassessment.md) |
| 日期 | 2026-12-31 |
| 目标版本 | v0.46.0 · P1 · 0.46-MCP 非核心 |
| 授权边界 | 2026-12-31 委托人批准纳入 [v0.46.0 非核心](../backlog/README.md#req0377-scope)，独立终审 PASS 恢复至 S2，并授权使用 Claude Code 完成 S3→S5 推进与提交。 |
| 适用域 | 产品取舍、架构、WebUI |
| 对齐依据 | [愿景](../governance/vision.md) §1、§5、§6 · [架构框架](../roadmap/lucy-20261212-product-architecture-framework.md) §3–5 · [MCP 总纲](../design/design-2026-12-11-mcp-capability-architecture-spec.md) §6 · [权限总纲](../design/design-2026-12-12-permission-authorization-architecture-spec.md) |
| 架构对齐 | MCP §6.2 · MCP §6.3 · AUTH-02 · AUTH-03 · AUTH-06 · AUTH-08 · AUTH-10 · 治理面 §2 · AR-05 |
| 设计章节 | [状态](../../webui/docs/design-system/16-patterns-states.md) · [布局](../../webui/docs/design-system/20-patterns-page-layout.md) · [字体](../../webui/docs/design-system/03-foundations-typography.md) |
| 验收夹具 | [lean](../qa/uat/suites/query-compile/fixtures.md)，复用已有隔离卷，小批量自建 |
| 基于材料 | [原始诉求](../backlog/entries/REQ-0377-query-compile.md#来源与背景) · [0.46 裁定](../backlog/README.md#req0198-b0) |
| 验收 | [UAT-SUITE-QUERY-COMPILE](../qa/uat/suites/query-compile/suite.md) · SC-01～18 · PASS WITH GAP（[2026-12-31 跑次](../qa/uat/suites/query-compile/runs/2026-12-31-claude-docker-lean/report.md)） |
| 配对 Plan | [实施计划](../plans/lucy-20261231-query-compile-plan.md) |

## 产品取舍

任务：业务系统通过消费侧 Agent 提交结构化查询，拿到可在自己引擎执行的 SQL。管理员可以只授权生成，不让该身份通过 Lucy 查询数据。

取舍：按委托人本轮裁定，以 MJ SelectDB Doris 2.0.14 为主，覆盖 internal 原生表与 hive、hive_jd 两个外部 Hive Catalog，MySQL 8.4 为独立对照。每次一条连接、一个物理表、已发布直接 SUM、普通分组、等值及日期半开区间。暂缓多表、明细、跨源、临时表达式、分段、时间粒度和其他方言。不新增 Agent 类型、固定角色、平行授权域、HTTP 数据接口或导航。REQ-0198 的查询投递合同不变。

可验证结果：同一语义请求在仅编译身份下得到 SQL，目标库业务语句为零。在等范围查询身份下得到数据。独立测试执行器运行前者产物，结果与后者及手工真值一致。

## 闭口层级

- 层级：功能合同
- 本条承诺：获授业务系统可独立生成受授权范围约束的可执行 SQL，Lucy 不代为取数。
- 本条出口：SC-01～18，含真实 MCP、管理端发权撤权、外部执行对照及故障恢复。
- 不在本条出口：客户执行平台、完整发布旅程及全部引擎认证。交付后由客户承担修改、复制、重放和执行权限，撤权只阻止后续交付。
- 上线关系：本条收口不表示可上线。

## 现状与工具准入

基线 `1d3c45955`。[工具注册表](../../webui/server/mcp/tool-registry.ts#L148-L234)区分执行、明细、诊断和模板。[普通诊断](../../webui/server/proxy/mcp-proxy.ts#L4214-L4257)输出计划，[Hive 诊断](../../webui/server/hive/mcp-bridge.ts#L143-L156)可能披露 SQL。[MySQL 编译桥](../../webui/server/hive/compile-bridge.ts#L545-L550)只负责生成，不能代替授权。以下为目标合同，现状尚无独立编译工具。

1. 职责。由已有角色管理权的主体显式授予业务 Agent，Explorer 可消费已授能力。Admin、Ops 站点身份不自动获授。不得通过同一 Agent 的不同 Token 名称分权。
2. 工具粒度。Data Plane 新能力 `cap.data.query.compile` 注册为 `data_query_compile`，触表、只读，单独持久化，无旧名。只加执行参数无法满足独立授权。旧 run、explain、模板权限均不能推出 compile，反向亦然。
3. 合同。公开名及参数使用 snake_case，注册表派生候选、发现、调用、审计与帮助。沿用现有 MCP 信封。无写入、无运维探针，不涉及预演提交。
4. 原语。产物依赖本次参数、授权和发布代次，使用动态 Tool。静态 Resource 不承载个性化编译结果。

## 授权与披露

- 复用[角色编译](../../webui/server/proxy/acl.ts#L3385-L3458)及[调用准入](../../webui/server/proxy/acl.ts#L6810-L6824)。按工具、连接、来源和行策略绑定求有效范围，禁止把角色甲的编译权套在角色乙仅可查询的表上。工具发现只显示有效能力，直接调用逐次复核。旧工具名称和兼容投影不能映射到编译器。
- 新能力必须逐项勾选。历史通配、默认预设、全选、旧配置回写均不得自动新增编译授权。兼容投影无法表示新工具时不发布该项，不借用查询权。升级前后原查询、历史 SQL 披露和 Hive 诊断合同不变。拒绝 compile 不等于完全不可见 SQL。
- “仅编译”描述专用 Agent 的实际授权组合。最小配置只授编译及指定来源，调用方已持有语义标识，无需授予查数、诊断或读源。可选发现只限已验证不带样例、业务值或统计的元数据。不能证明安全的发现工具不加入组合。有效授权含执行、明细、模板、读样例、结果续取、其他业务数据通道或宽泛通配时，禁止声称仅编译。校验覆盖同 Agent 全部角色和凭据。允许双授予，不隐式剥夺旧权限。
- 显式编译授权允许披露必要的物理标识、指标公式及可公开策略常量。不得输出秘密、连接串、隐藏字段、不可披露策略值或未批准的物理依赖。首期仅支持已核准可披露的静态策略，无法证明时拒绝，不移除谓词、不提供残缺 SQL。外部账号必须另行限制数据范围，SQL 文本本身不能强制外部执行者遵守策略。

### 独立授权与可披露范围

1. 首期只在 canonical 模式提供，legacy 列表不投影，直调按不支持工具处理。注册的最小授权仅为自身，别名为空。仅接受有效 Role 显式列出的规范工具及固定具体来源，排除动态目录和通配。无角色旧 Agent 的 allow 块即使包含通配或同名文本也不产生此能力。发现与调用、内部转发均先校验显式来源元组，不能以已展开的 knownTools 或通配表代替。发现至少有一份有效绑定时可列，调用按目标再查。详见 [ACL 旧路径](../../webui/server/proxy/acl.ts#L3290-L3305)。
2. 按[权限总纲 §4.2](../design/design-2026-12-12-permission-authorization-architecture-spec.md#42-授权分支与行域的既有代数)先判完整工具与来源元组，再取同来源所有有效能力行域的 OR，与个人限制 AND，使用现有 finalRowsBySource。全行 OR East 为全行。不能改为仅对编译角色求并集。使用归一化结果，仅支持全行或单个可见列与静态标量相等，个人限制含私有值、复杂析取、不可证归一化均拒绝。全行须有可信全行依据，缺记录不能推定全行。
3. 新增授权时沿用角色写事务，为该角色每个具体来源附上服务端生成的披露确认记录。它只限制已有授权，不能独立发权。记录绑定角色 ID、连接与逻辑来源、来源级定义摘要、物理映射、字段可见集、允许的直接 SUM 定义和该角色规范化行谓词的摘要。仅普通基表与直接列映射，不含视图、自定义 SQL、表达式列或隐藏依赖。全行作为显式值。摘要基于规范化内容，常量不另存明文。管理者须有该范围的授权管理和定义查看权，预览时看到实际物理标识、列、公式及获准查看的行条件，再逐项确认。管理 API 使用服务端预览版本与角色并发版本比对，拒绝自行提交的绑定内容、无预览确认、过期预览与无权写入。其他写通道无法完成同等确认时拒绝新增或扩大，原样保存不得自动刷新确认。
4. 调用要求存在同一条完整授权，其披露记录与当前发布中的来源映射、字段、公式及最终行域完全匹配。用户过滤不参与权限匹配。若编译 East 与同源查询全行叠加，最终为全行，只有 East 确认时拒绝，不能擅自缩回 East。授权、发布、策略变化逐次重算，缺记录拒绝，旧记录失配须显式重确认。撤回工具同步删除其绑定。版本回退不得复活已撤销记录。既有角色不做自动迁移。

## 具体来源与披露确认

1. 角色必须显式列出连接、schema 和非空 names。catalog_bound、prefix、整 schema、星号或混合选择器均拒绝新增编译授权，不隐式裁剪。已有普通角色仍可按原规则保存。旧 Agent 工具展开、列表、调用、二次鉴权（acl.ts L3302、4897、6819、7432）统一走显式编译元组判断；通配展开先排除此工具，不改其他工具。
2. 角色 allow.tools 持久化规范名；角色同一受控写事务内新增可选、只由服务端写的 compileDisclosure 字段，包含 roleId、各来源键、grantRevision、definitionDigest、confirmedAt。定义摘要按 UTF-8 规范 JSON 和 SHA-256 计算，键和无序集合稳定排序，数字按字段类型规范化。纳入引擎类型与目标实例标识、目录和物理库表、表类型及证据类别、列类型及可见集合、指标与分区语义、规范化可披露行谓词。排除无关描述、同步时间、整库发布号及不改变内容的刷新序号。凭据、常量原文不写确认记录。版本号仅用于本次并发检查和响应溯源。
3. 单个来源实质变动只令其旧确认失效，按来源记失效事实，恢复旧定义也须重新确认。暂时缺证或过期只暂停，刷新同定义后可恢复；中间确认过类型变化则不恢复。描述更新与无关发布不重签。旧签名不能跨角色、跨连接复制，撤权删除记录并推进单调授权版本。备份恢复先停用，校验连续性失败则重新确认。
4. 角色复制去掉编译工具及确认字段并提示；剥离后为空则拒绝并提示先选合法工具。普通导出不含绑定、预览令牌或原始范围值，标注需重新确认；普通导入携带工具或记录拒绝，旧写者不得覆盖当前绑定。gov_role_apply 仅允许有版本保护、服务端原样保留绑定的无关描述变更，改变相关范围、授予或删除须走管理端。行策略独立修改按发送屏障使旧绑定失效。所有批量操作逐项比较版本，不推断同意。
5. 退版必须先关闭新准入、排空、取写锁并以当前版本枚举全部配置事实源（含未启用及未绑定角色、模板、暂存/恢复队列）。检查工具名、确认字段和未完成操作。按预览差异逐角色 CAS 仅移除新项，保留其他工具、行策略和并行修改。纯编译空角色先解除相关引用再删除，若仍有依赖或操作不能安全完成则阻断退版。以目标旧版加载器及授权编译器离线验证清理副本和双授角色查询，检查持久库、镜像及回放无残留；提交后在写冻结下重新读回同一版本集合，全部通过才切换。冲突、漏项或回放不明保持当前版本关闭编译，前向恢复。不允许旧二进制先读新配置。

## 管理 API 与组件

沿用 POST /api/admin/roles（创建）和 PATCH /api/admin/roles/:roleId（编辑），不增加路由。以下为现有请求体扩展，保留站点权限、CSRF、治理覆盖、行策略确认、WAL 与原幂等要求，普通无编译请求不变。

| 环节 | 请求 | 响应和失败 |
|---|---|---|
| 预览 | dryRun=true，创建用 roleId、role，修改用 patch、当前 baseObjectVersion。增加 compileIntent={action:grant、refresh 或 revoke, sources:[{connectionId,sourceName}]}。来源须为当前修改目标的准确集合 | 成功返回 previewToken、baseObjectVersion、compileInputsDigest、expiresAt、compilePreview 数组，每项为来源键、物理映射、公式、可见列、可披露谓词、definitionDigest、状态。无定义查看权返回 403，不返回预览内容。结构或来源非法 400，依赖不可用 503 |
| 确认 | 相同路径和候选体，dryRun=false，附预览返回的版本、令牌、输入摘要、operationId 及 compileConfirmation={accepted:true, sources:[{connectionId,sourceName,definitionDigest}]}。撤销只需目标键，不依赖过期元数据 | 令牌绑定操作者、动作、角色、预期版本（创建为不存在）、候选、来源及依赖版本，最长 300 秒，遵循更短原期限。锁内重算，过期、漏项、换人、版本或摘要不一致拒绝，冲突 409，权限不足 403。失败无部分写入。成功返回原回执与新版本和逐来源状态；同操作者同 operationId 同内容重放只回原结果，异内容拒绝，令牌不可再发权 |
| 回读 | GET /api/admin/roles/:roleId | 返回原角色视图及 compileStatus 数组（键、valid/stale/unavailable、可恢复原因），不下发可写的确认字段。预览不记明文入日志 |

RoleToolGrants 仅负责规范名称分组、选择与原 string[] 回调。RoleDetail 持有来源选择、授权版本、脏状态和按键索引的确认区。E2 无范围时禁发权，E8 仅有固定来源时显示，修改范围立即丢弃旧预览，E9 只重签失效来源，E10 批量动作排除编译。请求乱序按草稿代次丢弃，取消不提交。

## 调用指引

用户明确要 SQL 并自行执行时，只选择编译工具。明确要结果时沿用原查询。两种意图不清时先澄清。仅查询身份面对只生成请求时说明缺少该授权，不通过实际查数提取 SQL。仅编译身份面对查数请求时说明限制，不将 SQL 当作已取得的业务结论。工具描述和运行时指引同步，客户端无法替代服务端授权。

## 输入、输出与错误

只接受单对象，拒绝重复键、未知键、显式 null、别名和原生 SQL。字段名称按已发布语义标识精确解析。

| 参数 | 首期规则 |
|---|---|
| connection_id | 必填，非空连接标识，禁止由客户端指定方言或物理表 |
| measures | 必填，非空、不重复的已定义 source.measure 字符串数组，限直接对可见数值列求 SUM，禁止 DISTINCT 与额外算式 |
| dimensions | 可省略，数组元素仅含 field，值为 source.column，不重复 |
| filters | 可省略，数组内按 AND 组合，每项仅含 field、op、value。op 取 eq 或下述日期对 gte、lt。value 按字段类型精确校验 |
| order_by | 可省略，元素仅含 field 与 direction，限已投影维度或已选指标，方向 asc 或 desc，排序键不得重复 |
| limit | 可省略，默认取当前工作负载默认值，正整数且不得超过同身份查询上限。其余输入规模沿用查询护栏 |

规范 arguments 如下。JSON Schema 使用 2020-12，工具发现时以当前 maxLimit 填充 limit.maximum。跨项约束由服务端复核。

```json
{
  "type": "object",
  "additionalProperties": false,
  "properties": {
    "connection_id": {
      "type": "string",
      "pattern": "^[A-Za-z0-9_-]{1,128}$"
    },
    "measures": {
      "type": "array",
      "items": {
        "$ref": "#/$defs/ref"
      },
      "minItems": 1,
      "maxItems": 8,
      "uniqueItems": true
    },
    "dimensions": {
      "type": "array",
      "items": {
        "type": "object",
        "additionalProperties": false,
        "properties": {
          "field": {
            "$ref": "#/$defs/ref"
          }
        },
        "required": [
          "field"
        ]
      },
      "minItems": 0,
      "maxItems": 8,
      "uniqueItems": true
    },
    "filters": {
      "type": "array",
      "items": {
        "type": "object",
        "additionalProperties": false,
        "properties": {
          "field": {
            "$ref": "#/$defs/ref"
          },
          "op": {
            "enum": [
              "eq",
              "gte",
              "lt"
            ]
          },
          "value": {
            "oneOf": [
              {
                "type": "string",
                "minLength": 1,
                "maxLength": 256
              },
              {
                "type": "integer",
                "minimum": -9007199254740991,
                "maximum": 9007199254740991
              }
            ]
          }
        },
        "required": [
          "field",
          "op",
          "value"
        ]
      },
      "minItems": 0,
      "maxItems": 16,
      "uniqueItems": true
    },
    "order_by": {
      "type": "array",
      "items": {
        "type": "object",
        "additionalProperties": false,
        "properties": {
          "field": {
            "$ref": "#/$defs/ref"
          },
          "direction": {
            "enum": [
              "asc",
              "desc"
            ]
          }
        },
        "required": [
          "field",
          "direction"
        ]
      },
      "minItems": 0,
      "maxItems": 16,
      "uniqueItems": true
    },
    "limit": {
      "type": "integer",
      "minimum": 1
    }
  },
  "required": [
    "connection_id",
    "measures"
  ],
  "$defs": {
    "ref": {
      "type": "string",
      "pattern": "^[A-Za-z_][A-Za-z0-9_]{0,63}[.][A-Za-z_][A-Za-z0-9_]{0,63}$"
    }
  }
}
```

- field、measures、order_by.field 均为同一来源的完整语义键，例如 orders.amount_sum。拒绝短名、显示名、未投影排序、重复字段和别名碰撞。输出按维度再指标的输入顺序，列名用语义短名，排序引用须解析回同一投影。未指定排序不推断默认方向。
- 数值限有符号安全整数且在目标整数或 DECIMAL(p,s) 范围内，DECIMAL 仅支持可精确表示的整数输入；拒绝小数、指数记法、隐式转型、布尔、负零、非有限值及精度溢出。原始数字词法也用于 limit 校验。日期等值和范围仅限 DATE 或在发布定义中已证为固定 YYYY-MM-DD 的日期分区字符串，校验真实日历日。区间为同字段一对 gte、lt，起点小于终点，至多 31 个自然日；不与同字段 eq 混用。其余字段仅允许一次 eq。外部表要求已证分区键和完整可裁剪日期条件，首期限单日期分区键。未分区、键未知、无界、超限或现有分区治理拒绝则不交付，原 run 的 off/warn 不变。
- 连接映射由受控配置与目标证据确定。MJ 历史形态 doris-main → internal、hive-1 → hive、hive-jd → hive_jd，对应 dialect=doris。禁止由连接名或 MySQL 协议推断，外部表禁止路由至 HS2。MySQL 8.4 对照返回 dialect=mysql。其他引擎或缺失明确映射均拒绝。

示例请求与成功载荷（合成标识，SQL 排版与别名非比较依据）：

```json
{"connection_id":"sales","measures":["orders.amount_sum"],"dimensions":[{"field":"orders.region"}],"filters":[{"field":"orders.status","op":"eq","value":"paid"}],"limit":100}
```

```json
{"executed":false,"dialect":"doris","sql":"SELECT `region`, SUM(`amount`) AS `amount_sum` FROM `internal`.`demo_db`.`orders` WHERE `status` = 'paid' AND `region` = 'East' GROUP BY `region` LIMIT 100","semantic_version":"pub-17","trace_id":"qc-001"}
```

示例展示 tools/call 的 arguments，name 固定为 `data_query_compile`。沿用 MCP tools/call，成功以 content 单个 text 的 JSON 对象交付上述五个必填字段。sql 为一条完整只读 SELECT，物理表定位无歧义，无未绑定参数、会话变量、临时表或预执行步骤。semantic_version 指实际编译使用的有效发布快照。成功和失败各投影均不得出现 rows、样例、统计、结果句柄、游标或回显输入。不能截断 SQL 后报成功。

入口身份错误沿用原认证响应。工具级失败沿用 isError 与既有公开错误分类，下表原因是编译分支的稳定公开码，需登记进现行错误注册。保留前置协议、认证、预算和容量门禁已有错误。失败只给可披露原因、追踪号及恢复说明，禁止携带 SQL、底层异常、字段存在性差异或建议自动改调 run。

| 原因 | 处置 |
|---|---|
| tool_forbidden | 未获工具或目标范围，未知与不可见目标统一拒绝 |
| invalid_arguments | 形态、类型、上限或执行开关错误，修改输入 |
| compile_unsupported | 已授权但方言、形态或披露条件不支持，调整范围 |
| compile_stale | 已撤权优先按无权处理。来源披露实变须重新确认；仅发布代次变化且摘要与绑定连续有效时，重提请求即可，不要求重签 |
| compile_unavailable | 依赖、编译、审计或容量不可用，按现行退避约定重试 |

## 基表证据、确认摘要与发布

**唯一类型判据**为 Lucy 控制面经完整元数据同步写出的受控 object-types sidecar 的编译证据快照。manifest 提供逻辑到物理映射，不能推测类型。现状 v1 不足，下述是待建扩展。按实例不可复用 ID、连接、实际 Catalog、schema、表精确匹配，不允许大小写兜底。同步应由已有授权索引/元数据作业完成，业务编译及管理预览绝不启动探查、刷新、执行或数据库 EXPLAIN。

- 只有完整、成功且非分页的同步可建立证据，附来源、目标映射指纹、类型、分区键、观测时间、单调序号及同步状态。MySQL 用信息架构，Doris 内部表用 FE 目录元数据，外部表还需 HMS 表种类与 FE Catalog 映射一致。只接受明确普通物理表，外部须为普通存储表，拒绝 VIEW、物化视图、未知类型、映射冲突和弱推断。外部目录元数据不足时不能把 MySQL 驱动报告当证明。首次接入先完成独立同步再授权。
- 以观测时刻为起点，0 ≤ 年龄 < 24h。部署运维在 20h 前安排该受控同步，失败告警并提示最后成功时间和授权管理者刷新路径。超期、未来时间、损坏、空结果、删除、同步失败或目标变更立即阻止使用相关旧证据，旧响应不得覆盖新状态。缺证或不可证返回 compile_unavailable，已知非基表拒绝 compile_unsupported，已确认类型或映射实变优先 compile_stale。合法同步后重新判定，不能延长旧 TTL。旧 v1 缺新增绑定字段时须先同步。
- 证据证明最后同步时的类型，不能保证观察窗口内未被外部 DDL 改写。发生已知 DDL 先失效再重同步，未受管 DDL 的即时识别不在承诺内。要求逐次在线查验的连接不启用。发布及类型变更按同一同步失效规则推进；无关来源重发不使本来源失效，响应 semantic_version 始终记录实际使用的发布快照。

## 编译校验与资源

- 入口识别在 splitInquiryCaptureArgs、translateIncomingToolCall、通用重写和参数观测之前，原始 arguments 内 question、follow_up、connectionId、orderBy 等一律不接受。保留独立入站认证、授权、限额与审计。客户端不能传入可信编译参数。按 [resolveQueryLimitPolicy](../../webui/server/proxy/query-limit-policy.ts#L26-L42) 先求 defaultLimit 和 maxLimit，缺省显式下发 defaultLimit。不得使用桥的省略回退或截断越界值。
- 先从受信定义建立类型化预期计划。编译桥只产生候选，不能作为最终证明。MySQL 8.4 与 Doris 2.0.14 各用受限方言词法与语法，禁止直接以 Hive 检查器放行。MySQL 候选用于 Doris 时，先验证语义及唯一物理绑定，再由 Doris 方言渲染并重新独立解析成品。仅可由已唯一解析的 AST 表节点补足限定，未知或冲突拒绝。不能使用正则替换库名。物理名来自服务端已核实映射，不来自 connection_id。输出 MySQL 两段 database.table，Doris 三段 catalog.database.table，各段单独反引号引用。禁止依赖默认库、USE、SET 或额外会话语句。
- 完整消费输入到 EOF，只允许单 SELECT。限定标识符、别名为字母或下划线起始的 ASCII 字母数字下划线串，拒绝截断和大小写冲突。拒绝语句边界、注释及提示（含 #、条件注释）、双引号歧义、控制字符和无法定型的词法。只接受单引号文本，普通单引号用成对引号表示；候选或值含反斜杠保守拒绝，不做跨模式猜测。包含引号但当前策略禁止或方言未验证的值拒绝。对每个允许模式用实际目标引擎进行字面量往返比对，MySQL 覆盖默认、ANSI_QUOTES、NO_BACKSLASH_ESCAPES 及组合。Doris 只认已验证模式，不假设与 MySQL 同义；未登记引擎/会话约束拒绝，调用方负责外部会话与约定一致。
- 比对候选及最终 AST 和预期计划。唯一来源、别名绑定、投影顺序与类型、直接 SUM 列和重数、GROUP BY 精确维度集、WHERE 用户谓词和系统谓词的带类型 AND 多重集、ORDER BY 顺序与方向、LIMIT 数值均须相等。仅规范化显式别名、括号和 AND 顺序。拒绝未要求的默认排序、任何多余或缺失节点，含 CTE、JOIN、子查询、UNION、HAVING、窗口、DISTINCT、计算表达式、输出文件、锁和偏移量。额外系统分区约束须先纳入预期计划。无法证明拒绝交付。
- 启动时按构建与 KTX 运行时版本解析并缓存只读 daemon 命令，变更或重启失效，未就绪快速拒绝，不在每次请求发现环境。传入预解析命令，子进程只获所需非敏感环境及最小定义。新增 AbortSignal 贯穿排队、启动、stdin、stdout、关闭，独立注册撤权取消回调，不把子进程塞进 HTTP trackUpstream。按 2C/4Gi 起步保守设每进程同时 1 个编译、最多等候 2 个、每主体最多 1 个在途（含排队），队列最长 1 秒，总时限 10 秒含等待。超额按已有容量码拒绝，不占普通查询槽。输入、响应各限 64 KiB 或现行更低上限，桥输出上限 256 KiB，越限终止不截断交付。
- 断连、超时、撤权、屏障关闭或取消先禁止交付，移除等待者。已启动则关闭输入、终止子进程组，1 秒后仍在则强制结束。close 确认后仅释放一次；5 秒未确认则隔离槽位并告警，证实清理前不补开，禁止自动重试。进程丢失重启先核对残留。以 QC-08、11 和关联 MIP 判定上限能否保留。

## 同步发送与审计

1. 单进程与 split＋WAL 均须证明单一发送权威。异步读取配置、权限、语义和证据，建立不可变快照，含启动代号、主体/凭据状态和 expiresAt、授权及确认版本、来源定义摘要、发布指针、行策略与模板、个人约束、对象类型证据序号和到期时间。读前后比较内存代次，变化即放弃。冷启动、断流、未知写者、失序或重建中拒绝编译。split＋WAL 下由唯一写者冻结发送者成员集，按持久单调序号先广播 PREPARE，全部在役发送进程同步关闭并 ACK 后才可提交持久变更，再通知按提交号重载并 ACK 后各自开放。超时不得带缺失 ACK 提交，缺 ACK 的旧进程须被确认隔离或停机才能移出；新进程先同步再注册。控制面中断或重启保持编译关闭，从持久最新代次恢复，不以超时推断成功。未实现此序列的部署不开放编译，不影响原查询。
2. 受控写入在变更可见前同步把受影响依赖置为 changing 并提高序号，取消关联编译。覆盖角色、披露、Agent、凭据与个人约束、独立行策略 PATCH、模板、gov_row_policy_apply、语义发布切源与回滚、映射及类型同步。按模板反向索引传播到所有引用来源；受影响范围不明则关全部编译。持久提交和新快照构建可异步，提交成功才原子交换不可变快照并重新开放，失败只在证实旧状态完整后用新序号恢复。多写者必须先串行化，禁止回退序号或依赖文件监听补缝。无关发布可使在途请求返回 stale 后重试，不得要求无关重签。
3. 对接 security/ledger.ts 同一 operationId 的 request_admitted → response_prepared → response_delivered 或 response_failed。沿用 access_log 先写的顺序，分别等待准入、最小审计落盘与 prepared 持久化，失败不释放 SQL。最后在**实际底层发送**入口（含异步缓冲释放之后）同步比较当前时间、expiresAt、证据 TTL、快照全部版本、未取消和 sendAdmission；仅 allow 及全部一致时同步提交已冻结字节。该临界段不重新异步读配置、不 await。若 prepared 后变化，丢弃 SQL、记录失败，未发响应时仅按已有通路给脱敏错误。不得通过另一条无屏障传输或重放返回。prepared 不表示客户收到，送达未知保留未知。
4. access_log 必填 ts、user_id、tool、outcome、duration_ms、request_id，trace_id 与 ledger_seq、关联 ID 按可信服务端事实记录，外部 ID 限长校验或改用服务端编号。decision_reason 仅注册码。权限仅记录已批准摘要。execution_status=not_executed、sql_sent=no、sql_exec=not_executed 表示业务 SQL 未执行，无法观测用 unknown，delivery_status 依权威事件区分 prepared/sent/acknowledged/unknown。outcome=ok 只表示编译阶段成功。禁止由 HTTP 200 推断送达。
5. tables、args_summary、args_exec、query_hash、query_length、query_operation、query_preview、generated_sql、sql_text、sql_sha256、sql_original_bytes、error_detail、response_row_count、response_column_count、response_truncated、AV、结果引用及其余非必要可空列一律 NULL；sql_missing_reason 用 tool_not_applicable。access_log_sources、普通问询重放、CSV、异常、子进程 stderr 与预览日志不留明文或派生片段。现有强制关联列仅按仓库已定义的固定枚举和服务端标识写入，不接收调用方自由文本。usage 仅独立记录编译尝试、拒绝、时延、取消和已知送达，不计查询成功、命中、结果行、模型消耗或 ops_calls；管理端真实角色写仍按原治理审计。

## 核心流程（伪代码）

0. 在入口现有体积与身份门禁内，对原始 JSON 做保留键序列的检查，先于 [JSON.parse 与审计参数捕获](../../webui/server/proxy/mcp-proxy.ts#L9684-L9799)。识别编译名时检查整个信封各层重复键（按解码后键名），包括双 name、双 arguments 和嵌套对象，拒绝畸形或含编译的批请求，不落入透传。无法可靠判定的畸形 RPC 走协议错误，不向上游转发。合法旧调用不改写。原始参数仅在处理内存中短暂使用，不进入通用 execArgs、argsSummary、rejection、重验载荷或二次审计捕获。各路径从首次记录就用第 6 步白名单。
1. 认证并按规范工具名检查显式授权、预算与并发准入。严格校验结构。拒绝未知参数，包括 execute、execution_mode、sql。禁止转发到查询处理器。
2. 固定当前主体、有效权限代次和语义发布版本。从已发布语义快照及绑定的权限、基表证据解析指标依赖、字段、物理表、方言与行策略，不探测业务库。对所有依赖检查范围与可披露性。空授权交集直接拒绝。取得快照后将主体、凭据、完整授权引用及来源绑定到请求屏障，注册撤权和断连取消回调。在排队、启动子进程之前各复核一次；已发生变化则不启动。
3. 复用纯规划部分，合并客户过滤和不可省略的系统谓词，应用有效上限。[编译桥](../../webui/server/hive/compile-bridge.ts#L564-L586)会丢弃 forced_filters 和 forcedFilters。服务端必须先把可信谓词编入受支持的过滤树，并独立保留预期谓词供最终校验。已定义指标限定由服务端强制。仅向本地编译桥发送必要定义。无业务库连接或执行句柄，禁止调用 sl_query、JDBC、预览、采样或数据库 EXPLAIN。
4. 按方言复核最终 AST，验证单条只读、表与列闭包、输出、谓词、分组排序、字面量、上限与载荷大小。不能证明等价时拒绝。不得用字符串拼装或事后删列替代。
5. 复核步骤 2 的屏障仍有效。先向现有审计设施写入最小交付意向并等候可核验接纳，异步排队或普通响应后日志不能替代。接纳后在同一受保护发送窗口重验凭据有效期、授权、披露记录和发布版本，要求 [sendAdmission](../../webui/server/proxy/authorization-barrier.ts#L258-L270) 明确 allow 且租约仍有效。缺屏障、unverified、撤销、版本漂移或不可观测均不发送。最终检查与提交首字节之间不得 await 或释放保护。以不可撤销提交为顺序点，先发生的撤权阻断，之后的撤权阻止下一次请求。断连后不重发，未确认完成不得记送达。所有分支 finally 按资源规则释放租约、预算占用并清理子任务，未确认关闭的槽位隔离，禁止缓存产物、转执行或后台重试。
6. 区分生成、拒绝、准入和传输中断。仅记录追踪号、主体代号、工具、代次、耗时、分类和实际业务执行计数。未观测记未知，禁止伪填零。对照传输完成及中断事件补记结局，接纳后进程退出而无完成记录则保留未知，不恢复投递。编译不计作成功取数，不在请求日志、错误或审计保存 SQL 与字面量。

## 受影响画像

依据[画像 §2、§4、§5](../governance/user-personas.md)，逐子面取最差判定。

| 画像 | 变更前体验 | 变更后体验 | 判定 | 依据（验收编号／证据） | 负向时的补偿路径 |
|---|---|---|---|---|---|
| P1 问数方 | MCP 主要通过执行取 SQL，固定报告由原 URL 打开 | 可只编译，授权失效有明确提示；原问数和报告不加前置 | 问数面 ↑／报告面 ＝，整体 ＝ | SC-01、04、10；报告入口及 URL 未触及 | 纯 MCP 撤权后拒绝，管理员重授后原请求再试 SC-07 |
| P2 治理方 | 原语义发布无编译确认，角色勾选后保存 | 发布仍按原流程，编译角色另核对物理依赖，相关变更后需重确认 | 语义口径面 ＝／权限授权面 ↓，整体 ↓ | SC-07、09、14；无关发布不增加授权工作 | WebUI 或管理 API 仅重确认失配来源，可撤销编译并保留普通问数；纯 MCP 消费方经既有管理员恢复 SC-09、14 |
| P3 运维方 | 原退版无编译项检查，审计不能区分编译 | 退版多预检，记录准入、未执行、交付分离 | 交付运维面 ↓／运行观察面 ↑，整体 ↓ | SC-08、11、12 | 隔离部署用预检和定点清理，退版不安全时停用编译并前向修复，旧查询继续 SC-12 |
| P4 管理层 | 既有成功查询计数及业务口径 | 编译与执行分开统计，原结果不变 | 口径质量面 ↑／业务结果面 ＝，整体 ＝ | SC-11 统计对照，SC-02 相同结果 | — |

**产品级复核。** P3 交付运维面触发 §4.4。不能因清理失败停掉正常问数，必须在旧版启动前拦截不兼容退版，并允许在当前版本保持旧业务路径。此条件及 P2 补偿均有验收，不违反主路径原则；任一路径不可达即退回。

## Terminology Compliance

This feature follows `webui/docs/00-product-terminology-standard.md`.

New terms:
- SQL 编译（SQL compilation）表示工具能力。保留[生成 SQL](../../webui/docs/00-product-terminology-standard.md#L774)作为调用流水既有列名。新增能力词在实施批次同步术语表、帮助和翻译防御。

## 交互合同

- 路由：/admin/roles/new、/admin/roles/:roleId
- 基准页：/admin/roles/:roleId
- 一件事：在原工具授权区明确选择或撤销 SQL 生成能力并保存角色。
- 状态：首访：可用；空：可用；加载：可用；错误：可用；0 条：可用；成功：可用；部分：不适用：不允许部分保存
- 主动作：沿用原保存动作，工具勾选不触发立即发权。预设和全选不自动勾选编译项，保留已有显式选择并说明须单独设置
- 决定信息：显示“SQL 编译”和“可看到物理表和公式，不执行查询。其他工具仍按各自授权生效”。不得把单项勾选标成仅编译身份
- 术语：本条新增：SQL 编译
- 台账：无新台账
- 状态维度：同一状态维度不得互相否定

## 元素清单

- E1｜/admin/roles/new｜首访｜工具授权区｜SQL 编译独立未选，现有预设不新增它
- E2｜/admin/roles/new｜空｜工具授权区｜未选时不暗示已授权，提示选择适用数据范围
- E3｜/admin/roles/:roleId｜加载｜候选项｜不显示虚假零项，不以空集合覆盖旧值
- E4｜/admin/roles/:roleId｜错误｜候选项与保存区｜可重试，保留原授权，冲突要求刷新
- E5｜/admin/roles/:roleId｜0 条｜候选项｜明确无候选，不能借保存清空既有权限
- E6｜/admin/roles/:roleId｜成功｜工具授权区｜重开回显编译和查询各自状态，模板只读，撤销可验证
- E7｜/admin/roles/new｜成功｜工具授权区｜保存后能按新角色回读，工具标识有翻译防御

- E8｜/admin/roles/new｜成功｜披露确认｜确认具体来源、公式与行条件，未确认不能发权
- E9｜/admin/roles/:roleId｜错误｜版本失效｜失效项提示重新确认或撤销，旧快照不自动获准
- E10｜/admin/roles/:roleId｜成功｜批量选择｜“全选（不含 SQL 编译）”的全选判定、禁用和写入使用相同集合，保留显式选择，独立勾选可撤销

## Design System Compliance

### Referenced Specs
沿用头部设计章节及现有 RoleToolGrants。
### What This Change Follows
复用原复选项、说明、焦点顺序与保存反馈。工具名和对象标识使用 translate=no 防护。
### Exceptions (If Any)
无。
### Follow-up Needed
按 E1～E10 验证创建及编辑，无导航调整。

## 验收标准

| 编号 | 必达结果 | 用例 |
|---|---|---|
| SC-01 | 最小授权纯 MCP 生成完整 SQL，业务库零语句、零结果 | QC-01 |
| SC-02 | 外部执行、原查询、人工真值三方一致，含行策略 | QC-02 |
| SC-03 | 四种授权组合、通配和跨角色范围符合预期 | QC-03 |
| SC-04 | 专用身份所有取数路径受限，必要发现无值泄露 | QC-04 |
| SC-05 | 严格入参、上限、过滤与排序正确，拒绝时无执行 | QC-05 |
| SC-06 | 方言、物理依赖和策略披露不满足时不交付 | QC-06 |
| SC-07 | 撤权与发布切换期间无陈旧交付，恢复后正常 | QC-07 |
| SC-08 | 取消、资源或编译故障不执行不残留，恢复可用 | QC-08 |
| SC-09 | 管理端与 API 发权、回读、撤权和异常一致 | QC-09 |
| SC-10 | 原客户端、新旧查询名称与 Hive 诊断回归正常 | QC-10 |
| SC-11 | 审计、统计、日志及计时能独立复核 | QC-11 |
| SC-12 | 升级不扩权，停用及回滚不破坏旧主路径 | QC-12 |
| SC-13 | 基表证据同步、过期、漂移、恢复及目录边界 | QC-13 |
| SC-14 | 来源级摘要、无关发布与版本失效补偿 | QC-14 |
| SC-15 | MJ 三路径路由、日期范围、分区与 MySQL 对照 | QC-15 |
| SC-16 | 两方言词法、模式、类型与完整 AST 对照 | QC-16 |
| SC-17 | 单进程及 split＋WAL 写入和账本故障序列 | QC-17 |
| SC-18 | 典型用户样例与上线前证据分界 | QC-18 |

## 冻结边界与变更控制

本条按 [MJ 证据](../reviews/2026-12-31-req0377-reassessment.md#mj-evidence)与四条隔离路径定稿。外部会话 SQL 模式未被历史证据确认。开发授权前需核对实际模式、目标库表种类、外部执行约束与代表性请求；不吻合则复审，不推定现场可用。
