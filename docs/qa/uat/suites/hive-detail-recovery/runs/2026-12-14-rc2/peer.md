# RC2 · EX 真实对端断连独立证明（peer-rc2）

| 元数据 | 内容 |
|---|---|
| 跑次 | `2026-12-14-rc2` · peer 车道（与 Docker 故障注入分开） |
| 合同 | REQ-0270 · EX-02 断连臂 · Spec / Plan / suite cases |
| Git HEAD | `7a0a223f45845a15008970be8b89719db2336d2c` |
| 执行面 | 本机 `127.0.0.1` mysql2 真实协议服务 + 产品 reader／adapter（vitest 临时工程） |
| Docker | **未使用**（真实回环与 Docker 分写；本文件只覆盖回环） |
| 产品树 | **未改** |
| 复跑 | `bash inbox/mj270/peer-rc2/scripts/run.sh` |
| vitest 退出码 | **0**（2 tests passed） |

本文件**不是**全套 EX PASS，只证明「服务端写完 ≥1 协议行后对端断连」路径；不核销现场事故，不替代 Docker lean 故障矩阵。

## 与缺陷挂载的对照

| 做法 | `fault-rc2` `force-interrupt-after-controlled-destroy` | 本 peer-rc2 |
|---|---|---|
| 断连主体 | 客户端 `connection.stream.destroy` | **服务端** `conn.stream.destroy` |
| 结果归因 | 在 `query.on("end")` **手写** `finish(fail("read","interrupt"))` | **禁止**人为返回；只读产品出口 |
| 行到达证明 | 无对端证明 | readonly `Query.emit('result')` 计数，且 `firstResultAt ≤ serverDestroyAt` |
| EOF | 不适用 | 列头 + `writeTextRow` 后 **100–250ms 不发 EOF** 再断 |

## 判据与结果

| 观察 | 结果 | 证据 |
|---|---|---|
| 成功基线（真握手 + 列 + 行 + EOF） | **PASS** | `peer-vitest.tail.log` |
| 写列头 + ≥1 `writeTextRow` 后延迟再对端断连 | **PASS** | 同上；时序在断言内 |
| 客户端先收到 ≥1 `result` 再断 | **PASS** | emit 只读透传 |
| 产品 `stage=read` `cause=interrupt` `directRead=unconfirmed` | **PASS** | reader + adapter 两臂 |
| 公开零行 + `traceId` + `executionStatus=unknown`（真 `buildRawDetailUnavailableRpc`） | **PASS** | 公开 body 无 `detailExecution`／无 rows |
| 临时 SQLite 审计白名单回读 | **PASS** | reader 臂 |
| 同参重试成功（次数已记） | **PASS** | success → fail → recover |
| Docker 故障栈 | **NOT RUN**（本车道范围外） | — |

## 复跑步骤

```bash
cd /path/to/project-lucy
bash inbox/mj270/peer-rc2/scripts/run.sh
# 期望：results/vitest.exit == 0
# 正式证据再同步见 peer-* 与本文件
```

可复现测试正文（合成数据）已落：

- `peer-real-disconnect.test.ts.txt`
- `peer-vitest.config.ts.txt`
- `peer-run.sh.txt`

## 交付落点

| 路径 | 说明 |
|---|---|
| `inbox/mj270/peer-rc2/` | 临时 vitest 工程（`node_modules`→`webui/node_modules`） |
| `runs/2026-12-14-rc2/peer.md` | 本报告 |
| `peer-run-summary.json` · `peer-vitest.tail.log` · `peer-fixture-sha256.txt` | 脱敏证据 |
| `peer-*.txt` | 可复现源码副本 |

## 建议提交边界

仅 `inbox/mj270/peer-rc2/**` 与本目录 `peer.md`／`peer-*`。**不要**据此改 INDEX／套件阶段或宣称 EX 全套 PASS。工作区其他 WIP 未碰。

## 风险

- mysql2 server 协议实现会打 `packets out of order` 警告；不断言警告消失，只断言产品诊断与恢复。
- 本证明不覆盖 Docker 注入臂；对端断连与挂载脚本应分列，禁止用 client destroy+手写 interrupt 冒充 peer。
