# 宽 Role 写路径 RSS 风暴归因诊断（B 步）

| 字段 | 内容 |
|---|---|
| 日期 | 2026-12-06 |
| 候选 | `lucy-v0.40@750f43bc`；隔离 `lucy-gday0`（WAL 权威，2C/4Gi，target-3m 全夹具） |
| 方法 | 进程内 `previewAgentPermissionsForAdmin` 分阶段 `heapUsed`/wall 采样（`--expose-gc`）＋ supervisor `events.ndjson` 时间对齐 |
| 结论 | **宽 Role 有效权限预览是同步超线性展开（~62ms/表），单次 175 s／+340 MiB，事件循环冻结 → REQ-0143 看门狗 `rss-replace` 替换，请求窗口内丢失** |

## 采样数据

| 分项 | 实测 |
|---|---|
| 空闲基线（gen12 健康态 60s/2Hz） | RSS 301–317 MiB；drift −2.6 MiB/min；瞬态 max 498（catalog 探测回落） |
| 替换预算 | admission-pause `603,979,776` B（≈576 MiB）；replace `671,088,640` B（640 MiB） |
| 宽 Role 绑定 PATCH 风暴窗 | 采样曲线 301→565→650→746→995→1172（MiB，约 10 s，~90 MiB/s）后进程被替换；supervisor `rss-replace` 事件触发 |
| 空闲期替换史 | 04:40 起栈后 05:01 一次（warm-up 目录索引峰值）；05:06–05:09 的 5 次全部由宽 PATCH 触发；05:09 后空闲零替换 |
| 小 Role（20 表）预览 | 167 ms；+26.5 MiB；sources=20 |
| **宽 Role（2800 表）预览** | **175,036 ms；+340.4 MiB；sources=2800** |
| `getAccessConfig(fresh)` | 135 ms；+19.5 MiB（14k 行 yaml 解析，203 roles／500 agents） |
| 暖 small-role 首次预览 | 997 ms；+144 MiB（含 fresh sourceMap 清冷构建） |

## 归因链

1. `PATCH /api/admin/agents/:userId`（dryRun）→ `previewWrittenAgent` → `previewAgentPermissionsForAdmin`（webui/server/proxy/acl.ts:3472），默认 `freshSourceMap: true`。
2. `resolveEffectivePermissions` 对 `uat_role_wide_3k`（2800 表共享 1 条内联谓词 + 200 scoped RLS 表）做逐表展开：`sources` 数组 2800 项对象化；~62ms/表超线性（含 sourceMap 命中、谓词编译、DNF 展开、对象化开销）。
3. 同步执行 ≈175 s：控制面事件循环冻结，heap +340 MiB（分配峰值更高），RSS 越过 640 MiB → supervisor `budget_rss_replace` → `rss-replace`。
4. 替换窗口：客户端 HTTP 无保活/重放（首问 000）；控制面再起 back-off 生成新一代（gen 序列爬升），冷启动再次放大内存压力。
5. 小 Role 同路径 167 ms/26 MiB 正常 → 规模触发的超线性展开，非端点缺陷。

## 修复方向（供修复 Plan 细化，非授权）

1. **预览增量/摘要化**：agent 绑定 dryRun 不需要 2800 项逐项对象；改为计数＋分组摘要（展开只在用户显式请求详情时）；或对每个 sources 项做惰性分页。
2. **`freshSourceMap` 默认值改 false／digest 缓存**：当前每次调用重建源表映射（暖建 +144 MiB / 997ms）；源表映射按 ktx.yaml digest 缓存复用。
3. **编译让出**：预览 175 s 的同步展开必须切片让出事件循环（chunked yield；或 worker 线程），这是请求不丢＋看门狗不误判的技术前提。
4. **替换窗口保活**（REQ-0143 伴生）：admission-pause 期间新写入队而非丢弃；或 RACS 承载恢复凭证。
5. **预算单独校准**（最后手段）：若上述仍压线，把 2C/4Gi 的 admission/replace 阈值与 target-3m 规模档对齐，而不是放宽到掩盖缺陷。

## 证据与文件

- 采样脚本：`/tmp/rss-sampler.js`、`/tmp/wide-diag2.mts`（容器内复现）
- supervisor 事件：`/data/lucy/.ktx-ui/supervisor/events.ndjson`（rss-replace 时序）
- 既有跑次：WRC r1（request-lost 复现）、G-DAY0（候选环境）
