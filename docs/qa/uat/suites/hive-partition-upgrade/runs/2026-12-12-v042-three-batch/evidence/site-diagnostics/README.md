# 原名 site 路径只读断点诊断

本子任务未改配置、数据、权限或产品代码，未追加MCP调用，也未打开任何密码文件。

## 运行证据

safe-paths-and-runtime-hashes-initial.json在密码引用重绑前捕获实际候选（镜像标签project-lucy:0.42.0-pre-release-6bd7d09e）：orc-fixed引用位于项目内规范秘密目录，纯白名单检查通过；hive-jd/hive-1/doris-main引用/fixture-runtime/doris-reader，相对/data/lucy为../../fixture-runtime/doris-reader，真实assertSecretPasswordRelPath及readDirectConnectionConfig均抛ForbiddenPathError/FORBIDDEN_PATH/Path traversal is not allowed。后者只对已被纯白名单确定拒绝的路径调用，因此在打开密码文件之前终止。对orc-fixed不重复调用会读取秘密字节的函数。

七个关键镜像运行文件哈希已经落证。六个与当前宿主文件一致；mcp-proxy.ts整文件与当前宿主不同。为避免据宿主新代码推断旧镜像行为，另提取镜像内readPublishedDorisDetail函数，runtime-function-binding证明该函数与实际分析片段逐字一致；四个支撑模块fs-safe/catalog-show/catalog-database/detail-fetch-doris也逐文件一致。

q08-q13-grouped-observations.json直接引用不可覆盖的site-original-67.json和独立site-oracles：Q08实际SQL有GROUP BY stat_date/pkg/instl_pid/days及技术COUNT，返回2行；原同谓词stat_date投影SELECT为3行（投影重复2次）。Q13实际SQL有GROUP BY dt/uid及技术COUNT，返回1行；原dt投影SELECT为2行（投影重复1次）。两题原limit均5，数量不足不能用达到限额解释。

## 源码推断及其边界

镜像内raw适配器只有在splitCatalogDatabase(connection.database)非空、物理表schema首段等于默认database、来源启用等必要条件通过后才设置ownsRequest=true。接管后读连接配置等异常才会返回raw_detail_execution_unavailable；接管前不满足条件返回null，让上游语义规划器的粒度GROUP BY适配继续执行。

- hive-jd默认hive_jd.app与主表app.*匹配，实际raw_detail_execution_unavailable与已接管后密码引用被白名单拒绝的断点吻合；仅凭统一错误码不能证明这是每个失败的唯一内部原因。
- hive-1默认hive.dw，Q08来源dm.dm_user_register_retain_d；schema必要条件不匹配，raw适配器不会接管。
- doris-main默认chatbi没有catalog.database形态，splitCatalogDatabase返回null；Q13同样不会接管。

后两条是从已绑定的实际运行源码和配置做出的确定必要条件分析，不冒充已经执行过默认schema对照实验。它们解释为什么同样是无度量请求，一部分被raw路径显式拒绝，另一部分仍返回GROUP BY后的较少行。密码引用重绑不会改变这些默认schema条件；对照实验由root另行执行。

Q13摘要多重集不匹配还可能包含DATE序列化表示差异，本诊断没有从脱敏哈希反推具体单元格错误；1对2行及SQL分组已足以证明重复次数不保留。
