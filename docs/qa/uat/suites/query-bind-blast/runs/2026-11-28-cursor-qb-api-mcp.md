# UAT-SUITE-QUERY-BIND-BLAST 跑次（草稿／已作废）

> **已作废**：正式结果见 [2026-11-28-cursor-qb-wave12.md](2026-11-28-cursor-qb-wave12.md)。本文件仅保留早期失败／阻塞留证，不得作为套件现值。

| 元数据 | 内容 |
|---|---|
| 日期 | 2026-11-28 |
| 执行 | Cursor agent（REQ-0126 开发授权后） |
| 环境 | 本机 Docker demo `project-lucy-lucy-1`；WebUI `http://127.0.0.1:55176`；MCP `http://127.0.0.1:57881` |
| 实现 | 容器热拷贝 `semantic-query-bind` 等（镜像全量 rebuild 受 Docker Hub syntax pull 卡住；API 面已落地代码） |
| 汇总 | PASS 2／FAIL 5／BLOCKED 3 |

## 用例

| ID | 结果 | 说明 |
|---|---|---|
| UAT-R0 | **PASS** | web health 28ms gitSha=9b88e354d0e3f6dfd5724220fdce9a7999844f9f |
| UAT-QB-08 | **FAIL** | 409ok=true code=OVERLAY_MANIFEST_CONFLICT pending=["allowManifestShadow","acknowledgeQueryBindRisk"] publish=422 |
| UAT-QB-09 | **PASS** | queryBindRisks visible on validate/plan (n=1); OQ-1 visibility arm |
| UAT-QB-MCP-CATALOG | **FAIL** | status=401 |
| UAT-QB-01 | **FAIL** | good table query after risky publish path (no cascade from bind ack) |
| UAT-QB-02 | **FAIL** | proxy: existing measure still queryable (add-column arm deferred if DDL not applied) |
| UAT-QB-06 | **FAIL** | inFlightPeak=4 elapsedMs=90003 success=0 fail=82811 |
| UAT-QB-03 | **BLOCKED** | destructive DROP table fixture not applied in this lean pass (Wave 2 DDL arm deferred) |
| UAT-QB-04 | **BLOCKED** | destructive DROP column fixture not applied in this lean pass |
| UAT-QB-05 | **BLOCKED** | join-broken fixture not applied in this lean pass |

## 判定

- Wave 1 强制：UAT-R0／QB-08／QB-09 **未全绿**；QB-07 浏览器臂另记。
- Wave 2：QB-06 FAIL；QB-03–05 破坏性夹具本 lean 跑次 BLOCKED。
- ≠ 功能合同收口；≠ 可上线。

## 原始 JSON

```json
[
  {
    "id": "UAT-R0",
    "status": "PASS",
    "note": "web health 28ms gitSha=9b88e354d0e3f6dfd5724220fdce9a7999844f9f",
    "at": "2026-11-28T04:36:04.380Z"
  },
  {
    "id": "UAT-QB-08",
    "status": "FAIL",
    "note": "409ok=true code=OVERLAY_MANIFEST_CONFLICT pending=[\"allowManifestShadow\",\"acknowledgeQueryBindRisk\"] publish=422",
    "deny": {
      "ok": false,
      "error": {
        "code": "OVERLAY_MANIFEST_CONFLICT",
        "message": "sourceName 与 Schema Manifest 表同名：落盘后将整体替换 manifest 定义（standalone shadow）。"
      },
      "data": {
        "errors": [
          {
            "code": "OVERLAY_MANIFEST_CONFLICT",
            "message": "同名冲突：demo-mysql/superstore_orders"
          }
        ],
        "pendingConfirmations": [
          "allowManifestShadow",
          "acknowledgeQueryBindRisk"
        ],
        "nextSteps": [
          "POST /api/schema-manifests/<conn>/<schema>/tables",
          "POST /api/sources/<conn>/<schema>/<table>/import",
          "或携带 allowManifestShadow + acknowledgeQueryBindRisk=true 重试 publish",
          "DELETE /api/semantic-assets/overlay/<conn>/<sourceName>（清理同名 standalone）",
          "POST /api/semantic-assets/publish with { validationId, acknowledgeQueryBindRisk: true }"
        ],
        "release": {
          "id": "rel_20261128_043607_290_1d816072",
          "createdAt": "2026-11-28T04:36:07.291Z",
          "actor": "uat_qb_runner",
          "status": "blocked",
          "trigger": "webui_publish",
          "connectionIds": [
            "demo-mysql"
          ],
          "files": [
            {
              "targetPath": "semantic-layer/demo-mysql/superstore_orders.yaml",
              "kind": "semanticSource",
              "sha256": "cc518f6b039eba41d66571bb2b05975d1827ebef3e06db092e9c96642add3610",
              "overwritten": false
            }
          ],
          "changedSources": [
            {
              "connectionId": "demo-mysql",
              "sourceName": "superstore_orders"
            }
          ],
          "diff": "",
          "validation": {
            "ok": false,
            "results": []
          }
        }
      }
    },
    "publish": {
      "ok": false,
      "error": {
        "code": "VALIDATION_GATE_FAILED",
        "message": "validate gate 失败：ktx sl validate 未通过：Project: /data/lucy/.ktx-ui/staging/semantic-publish/val_20261128_043607_279_0839f869；columns: Invalid input: expected array, received undefined; 语义定义引用了未声明的列：mystery_metric、uat_qb_nonexistent_col_xyz"
      },
      "data": {
        "errors": [
          {
            "code": "VALIDATION_GATE_FAILED",
            "message": "ktx sl validate 未通过：Project: /data/lucy/.ktx-ui/staging/semantic-publish/val_20261128_043607_279_0839f869；columns: Invalid input: expected array, received undefined"
          },
          {
            "code": "VALIDATION_GATE_FAILED",
            "message": "语义定义引用了未声明的列：mystery_metric、uat_qb_nonexistent_col_xyz"
          }
        ],
        "release": {
          "id": "rel_20261128_043607_306_ec126781",
          "createdAt": "2026-11-28T04:36:07.307Z",
          "actor": "uat_qb_runner",
          "status": "blocked",
          "trigger": "webui_publish",
          "connectionIds": [
            "demo-mysql"
          ],
          "files": [
            {
              "targetPath": "semantic-layer/demo-mysql/superstore_orders.yaml",
              "kind": "semanticSource",
              "sha256": "cc518f6b039eba41d66571bb2b05975d1827ebef3e06db092e9c96642add3610",
              "overwritten": false
            }
          ],
          "changedSources": [
            {
              "connectionId": "demo-mysql",
              "sourceName": "superstore_orders"
            }
          ],
          "diff": "",
          "validation": {
            "ok": false,
            "results": [
              {
                "connectionId": "demo-mysql",
                "sourceName": "superstore_orders",
                "ok": false,
                "exitCode": 1,
                "issues": [
                  {
                    "message": "ktx sl validate 未通过：Project: /data/lucy/.ktx-ui/staging/semantic-publish/val_20261128_043607_279_0839f869；columns: Invalid input: expected array, received undefined"
                  },
                  {
                    "message": "语义定义引用了未声明的列：mystery_metric、uat_qb_nonexistent_col_xyz"
                  }
                ]
              }
            ]
          },
          "contractGate": {
            "violations": [],
            "waived": null,
            "blocking": []
          }
        }
      }
    },
    "at": "2026-11-28T04:36:10.268Z"
  },
  {
    "id": "UAT-QB-09",
    "status": "PASS",
    "note": "queryBindRisks visible on validate/plan (n=1); OQ-1 visibility arm",
    "at": "2026-11-28T04:36:10.272Z"
  },
  {
    "id": "UAT-QB-MCP-CATALOG",
    "status": "FAIL",
    "note": "status=401",
    "at": "2026-11-28T04:36:10.284Z"
  },
  {
    "id": "UAT-QB-01",
    "status": "FAIL",
    "note": "good table query after risky publish path (no cascade from bind ack)",
    "at": "2026-11-28T04:36:10.292Z"
  },
  {
    "id": "UAT-QB-02",
    "status": "FAIL",
    "note": "proxy: existing measure still queryable (add-column arm deferred if DDL not applied)",
    "at": "2026-11-28T04:36:10.292Z"
  },
  {
    "id": "UAT-QB-06",
    "status": "FAIL",
    "note": "inFlightPeak=4 elapsedMs=90003 success=0 fail=82811",
    "at": "2026-11-28T04:37:40.295Z"
  },
  {
    "id": "UAT-QB-03",
    "status": "BLOCKED",
    "note": "destructive DROP table fixture not applied in this lean pass (Wave 2 DDL arm deferred)",
    "at": "2026-11-28T04:37:40.297Z"
  },
  {
    "id": "UAT-QB-04",
    "status": "BLOCKED",
    "note": "destructive DROP column fixture not applied in this lean pass",
    "at": "2026-11-28T04:37:40.297Z"
  },
  {
    "id": "UAT-QB-05",
    "status": "BLOCKED",
    "note": "join-broken fixture not applied in this lean pass",
    "at": "2026-11-28T04:37:40.297Z"
  }
]
```
