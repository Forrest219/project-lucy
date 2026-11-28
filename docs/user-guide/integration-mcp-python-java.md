# 系统间 MCP 查数接入指引（Python／Java）

> **非官方 SDK。** 本文件不是 PyPI／Maven 官方客户端；仅为 MCP HTTP + Bearer 的参考示例。  
> 对应 Lucy 产品线能力：**REQ-0119**（容量保留／大明细背压）。示例针对 **lucy ≥ 0.35.0**（镜像内 `lucyVersion` 以 `/api/health` 为准）。

## 1. 接入边界

| 项 | 说明 |
|---|---|
| 数据面 | MCP HTTP（demo 默认 `http://127.0.0.1:57881/mcp`） |
| 鉴权 | Agent Bearer Token；须挂在 **`workloadClass=integration`** 的 Agent 上 |
| 查数工具 | `lucy_catalog` → `lucy_query`／`lucy_read_source` |
| 不做 | 官方语言 SDK、REST `lucy_query`、绕过 ACL／行权限 |

### 打标 SOP（发放系统间 Token 前硬检查）

```bash
# 1) 将目标 Agent 标为 integration（Admin session cookie 按环境替换）
curl -sS -X PATCH "http://127.0.0.1:55176/api/admin/agents/<agentId>" \
  -H "content-type: application/json" \
  -d '{"dryRun":false,"patch":{"workloadClass":"integration"}}'

# 2) 校验读回
curl -sS "http://127.0.0.1:55176/api/admin/agents/<agentId>" | jq '.data.agent.workloadClass'
# 期望："integration"

# 3) 仅在确认非 interactive 后再发 Token
```

未打标的存量 Agent 默认为 **interactive**（占用员工保留权利）。不得用 interactive Token 冒充本指引的系统间臂。

## 2. 查数契约（OQ-6）

- `lucy_query`：**业务 `measures` 必填**（除非走已披露的成形拉数适配；分析口径仍以 measures 为准）。
- 单次 `limit ≤ 1000`；**无原生 offset／游标分页**。
- 超过 1000 行：按时间／主键过滤区间**手动分片**，客户端负责合并。

## 3. 失败与退避（最低契约）

| 机读信号 | 正确处理 |
|---|---|
| `query_concurrency_exceeded`／`capacityScope=workload` | 按 `retryAfterMs` **退避＋抖动**后缩并发重试 |
| `response_too_large`／`memory_pressure` | **禁止**无节流原样重打；缩小 `limit`／分片或改过滤 |
| HTTP `404`／`upstream_session_required` | **自动重建** `initialize` 会话后再重试一次 |
| 非预期 JSON／缺 `result` | **严格抛错**；禁止静默返回空 `rows` |
| `isError: true` | 解析 `data.reason`／`_meta.lucy`；勿把全部 `isError` 当成不可重试 |

## 4. 水位表（Task 0 冻结／UAT 回填）

| 项 | 冻结值（2026-11-28） | 备注 |
|---|---|---|
| global／reserveR／borrowMax | 48／36／12 | 出厂；对外宣称以 UAT 冻结为准 |
| CANCEL_HOLD_MS | 5000 | T4 等待 ≥ hold+5s |
| per-response／globalBudget | 64 MiB／400 MiB | SC-06 |
| 推荐团队并发 | 主档 10；加压 20 | 超过 borrowMax 会立即拒绝 |

## 5. Python 最小示例（非官方）

```python
# lucy>=0.35.0 — reference client, NOT an official SDK
import json, time, urllib.error, urllib.request

MCP_URL = "http://127.0.0.1:57881/mcp"
TOKEN = "<integration-agent-bearer>"

class LucyMcpError(RuntimeError):
    pass

def rpc(method, params=None, session_id=None):
    body = {"jsonrpc": "2.0", "id": 1, "method": method}
    if params is not None:
        body["params"] = params
    headers = {
        "Authorization": f"Bearer {TOKEN}",
        "Content-Type": "application/json",
        "Accept": "application/json, text/event-stream",
    }
    if session_id:
        headers["Mcp-Session-Id"] = session_id
    req = urllib.request.Request(MCP_URL, data=json.dumps(body).encode(), headers=headers, method="POST")
    try:
        with urllib.request.urlopen(req, timeout=120) as resp:
            sid = resp.headers.get("Mcp-Session-Id") or session_id
            raw = resp.read().decode()
    except urllib.error.HTTPError as e:
        if e.code == 404:
            raise LucyMcpError("upstream_session_required") from e
        raise
    try:
        msg = json.loads(raw)
    except json.JSONDecodeError as e:
        raise LucyMcpError(f"non-json response: {raw[:200]}") from e
    result = msg.get("result")
    if result is None:
        raise LucyMcpError(f"unexpected envelope: {msg}")
    if result.get("isError"):
        data = result.get("data") or {}
        reason = data.get("reason") or ""
        if reason in ("query_concurrency_exceeded", "question_budget_concurrency_exceeded", "meta_concurrency_exceeded"):
            time.sleep((data.get("retryAfterMs") or 2000) / 1000.0)
            raise LucyMcpError(reason)
        if reason in ("response_too_large", "memory_pressure"):
            raise LucyMcpError(reason)  # do NOT replay unchanged
        raise LucyMcpError(reason or "tool_error")
    return result, sid

def with_session(fn):
    sid = None
    for attempt in range(2):
        try:
            if sid is None:
                _, sid = rpc("initialize", {
                    "protocolVersion": "2024-11-05",
                    "capabilities": {},
                    "clientInfo": {"name": "lucy-integration-ref", "version": "0.35.0"},
                })
                rpc("notifications/initialized", session_id=sid)
            return fn(sid)
        except LucyMcpError as e:
            if "upstream_session_required" in str(e) and attempt == 0:
                sid = None
                continue
            raise

# Example: catalog then bounded query (measures required; limit <= 1000)
```

## 6. Java 最小示例（非官方）

```java
package com.example.lucy.integration; // formal package required

import java.net.URI;
import java.net.http.HttpClient;
import java.net.http.HttpRequest;
import java.net.http.HttpResponse;
import java.time.Duration;
import java.util.concurrent.locks.ReentrantLock;

/** Reference client for lucy>=0.35.0 — NOT an official SDK. */
public final class LucyMcpClient {
  private final HttpClient http = HttpClient.newBuilder()
      .connectTimeout(Duration.ofSeconds(10))
      .build(); // thread-safe shared client
  private final ReentrantLock sessionLock = new ReentrantLock();
  private final String mcpUrl;
  private final String token;
  private String sessionId;

  public LucyMcpClient(String mcpUrl, String token) {
    this.mcpUrl = mcpUrl;
    this.token = token;
  }

  // Implement initialize / tools/call with:
  // - parse HTTP 200 + isError machine fields
  // - retryAfterMs backoff on query_concurrency_exceeded
  // - never blind-replay response_too_large / memory_pressure
  // - recreate session on 404 / upstream_session_required
  // - throw on unexpected envelopes (never return empty rows silently)
}
```

## 7. 交叉引用

- Spec：`docs/specs/lucy-20261127-integration-mcp-capacity-backpressure-spec.md`
- UAT：`docs/qa/uat/suites/integration-mcp-capacity/`
- 拉数形状（不必业务 measures 的成形路径）：P1-89／source-write honesty 增量 Spec
