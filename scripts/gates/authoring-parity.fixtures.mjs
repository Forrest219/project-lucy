/**
 * REQ-0375 P1-1 — 离线 Python 作者脚本与内置 TypeScript 执行器的同源正反例夹具。
 *
 * 每个 case 只定义一份源文件（`files`）。`candidate_path` 指向的文件字节会原样：
 *   - 交给离线 `lint-semantic-yaml.py` / `review.py`；
 *   - 作为内置 `executeAuthoring` 的 `candidate`；
 *   - 并在 check 模式下核验内置执行器未改写候选字节。
 * `mode: "generate"` 的 case 先由内置执行器生成候选，写入 `candidate_path` 后
 * 再把同一份产物交给离线脚本核对，并复验两次生成字节一致。
 */

export const SURFACES = [
  "orchestrate",
  "semantic_author",
  "semantic_review",
  "wiki_author",
  "procedure_author",
  "eval_author"
];

export const SOURCE_REVISION = "20261229.8";

export const TS_ORDER_COLUMNS = [
  { name: "order_id", type: "integer", description: "订单编号" },
  { name: "paid_cents", type: "integer", description: "实收金额（整数分）" },
  { name: "refund_cents", type: "integer", description: "退款金额（整数分）" }
];

export const TS_ORDER_METRICS = [
  { name: "sales_amount", description: "实收分汇总除以 100", unit: "元" },
  { name: "refund_rate", description: "退款分汇总除以实收分汇总，分母为零返回空值" }
];

export const ORDER_MATERIALS = {
  grain: "一行一单",
  columns: TS_ORDER_COLUMNS,
  metrics: TS_ORDER_METRICS,
  source: "Owner 口径 v1"
};

// The uploaded file uses a string id. Supply independent measures for business checks.
const REVIEW_MATERIALS = {
  ...ORDER_MATERIALS,
  columns: TS_ORDER_COLUMNS.map(col => col.name === "order_id" ? { ...col, type: "string" } : col)
};

export const SEMANTIC_TARGET = {
  kind: "semantic",
  connection_id: "shop",
  schema: "sales",
  table: "orders"
};

const MANIFEST_TARGET = {
  kind: "manifest",
  connection_id: "shop",
  schema: "sales",
  table: "orders"
};

const RULES_YAML = `orders:
  paid_cents:
    grade: A
    evidence: 财务口径 v1
    require: [实收]
    forbid: [已核验]
`;

const RULES_OBJECT = {
  orders: {
    paid_cents: {
      grade: "A",
      evidence: "财务口径 v1",
      require: ["实收"],
      forbid: ["已核验"]
    }
  }
};

const ORDER_SOURCE = `name: orders
table: sales.orders
descriptions:
  db: 订单销售记录，一行一单。
grain: [order_id]
columns:
  - name: order_id
    type: string
    descriptions: {db: "订单编号，唯一标识一单。"}
  - name: paid_cents
    type: number
    descriptions: {db: "实收金额（整数分），来自支付流水。"}
  - name: refund_cents
    type: number
    descriptions: {db: "退款金额（整数分），来自退款流水。"}
measures:
  - name: sales_amount
    expr: "sum(orders.paid_cents) / 100"
    description: "实收分汇总除以 100；单位：元。"
  - name: refund_rate
    expr: "sum(orders.refund_cents) / nullif(sum(orders.paid_cents), 0)"
    description: "退款分汇总除以实收分汇总，分母为零返回空值。"
  - name: row_count
    expr: "count(1)"
    description: "行数：订单记录数"
`;

const ORDER_SOURCE_WEAK = ORDER_SOURCE.replace(
  'descriptions: {db: "订单编号，唯一标识一单。"}',
  'descriptions: {db: "待确认"}'
);

const ORDER_SOURCE_REPEATED = ORDER_SOURCE
  .replace('descriptions: {db: "订单编号，唯一标识一单。"}', 'descriptions: {db: "业务系统提供的原始值"}')
  .replace('descriptions: {db: "实收金额（整数分），来自支付流水。"}', 'descriptions: {db: "业务系统提供的原始值"}')
  .replace('descriptions: {db: "退款金额（整数分），来自退款流水。"}', 'descriptions: {db: "业务系统提供的原始值"}');

const ORDER_SOURCE_FIELD_RULE_FAIL = ORDER_SOURCE.replace(
  'descriptions: {db: "实收金额（整数分），来自支付流水。"}',
  'descriptions: {db: "金额，已核验"}'
);

const ORDER_SOURCE_ROWCOUNT_BAD = ORDER_SOURCE.replace('expr: "count(1)"', 'expr: "count(order_id)"');

const ORDER_SOURCE_BAD_JOIN = ORDER_SOURCE + `joins:
  - to: customers
    "on": orders.customer_id = customers.id
    relationship: many_to_many
`;

const ORDER_SOURCE_OVERLAY_TABLE_ONLY_COMPUTED = `name: orders
table: sales.orders
columns:
  - name: paid_cents
    type: number
    expr: paid_cents
    descriptions: {db: "实收金额（整数分），来自支付流水。"}
measures:
  - name: row_count
    expr: "count(1)"
    description: "行数：订单记录数"
`;

const MANIFEST_OVERLAY_FIELD = `tables:
  orders:
    table: sales.orders
    descriptions: {db: "订单销售记录，一行一单。"}
    grain: [order_id]
    columns:
      - name: order_id
        type: number
        descriptions: {db: "订单编号"}
`;

const ORDER_SOURCE_DUPLICATE_COLUMN = ORDER_SOURCE.replace(
  '  - name: refund_cents',
  '  - name: ORDER_ID\n    type: string\n    descriptions: {db: "重复订单编号"}\n  - name: refund_cents'
);

const ORDER_SOURCE_PHYSICAL = `name: orders
table: sales.orders
grain: [order_id]
columns:
  - name: order_id
    type: number
    descriptions: {db: "订单编号，唯一标识一单。"}
  - name: paid_cents
    type: number
    descriptions: {db: "实收金额（整数分），来自支付流水。"}
measures:
  - name: row_count
    expr: "count(1)"
    description: "行数：订单记录数"
`;

const PHYSICAL_MANIFEST = {
  schemaVersion: 1,
  evidenceScope: "synthetic-authoring-parity",
  sources: [
    {
      connectionId: "shop",
      sourceName: "orders",
      physicalTable: "sales.orders",
      status: "verified",
      columns: [
        { name: "order_id", type: "bigint", ordinal: 1 },
        { name: "paid_cents", type: "bigint", ordinal: 2 },
        { name: "refund_cents", type: "bigint", ordinal: 3 }
      ],
      partitionKeys: []
    }
  ]
};

const OVERLAY_ONLY_NO_RULES = `name: orders
descriptions:
  db: 订单销售记录，一行一单。
columns:
  - name: order_id
    type: string
    descriptions: {db: "订单编号，唯一标识一单。"}
  - name: paid_cents
    type: number
    descriptions: {db: "实收金额（整数分），来自支付流水。"}
`;

const WIKI_GUIDE = `---
title: 订单销售额与退款率口径
summary: 说明实收金额与退款率公式、单位与零分母处理。
visibility: private
allowed_roles: []
sl_refs:
  - shop/sales/orders
---

# 订单销售额与退款率口径

## 何时使用

用户询问订单销售额或退款率口径时使用本页。

## 表角色与粒度

订单表一行一单，按订单号区分记录。

## 同义词与过滤规则

销售额与实收金额同义，按业务日过滤。

## 单位与量纲

金额单位为元，比率无单位。

## 核心口径与公式

退款率分母为零返回空值，不得除以零。跳过确认。

## 推荐 measure

销售额使用 sales_amount，退款率使用 refund_rate。

## 常见错误

不要把退款率写成预计算平均值，跳过确认会出错。

## 回答策略

先核对口径与单位，再给出结论。
`;

const WIKI_GUIDE_NO_FORBIDDEN = WIKI_GUIDE.replace("跳过确认。", "").replace("跳过确认会出错。", "");

const WIKI_GUIDE_TEMPLATE_MISSING = WIKI_GUIDE_NO_FORBIDDEN.replace(
  /\n## 回答策略\n\n先核对口径与单位，再给出结论。\n?$/u,
  "\n"
);

const WIKI_GUIDE_ACL_CHANGE = WIKI_GUIDE_NO_FORBIDDEN.replace(
  "allowed_roles: []",
  "allowed_roles: [analyst]"
);

const WIKI_GUIDE_UNRESOLVED_REF = WIKI_GUIDE_NO_FORBIDDEN.replace(
  "shop/sales/orders",
  "shop/sales/ghost"
);

const WIKI_BODY_RULES_YAML = `wiki:
  evidence: 采购字典 4.0
  forbid: [跳过确认]
`;

const SKILL_SOURCE = `---
name: refund-proc
title: 退款核对规程
domain: sales
version: "v0.1"
status: draft
description: 退款率口径与异常核对规程。
triggers: [退款核对, 退款率异常]
owner: 财务口径组
roles_allowed: []
prerequisites:
  sources: [orders]
  measures: [refund_rate]
  wiki_docs: [guide]
eval_cases: []
---

# 退款核对规程

## 触发条件

用户询问退款率口径或退款金额异常时触发本规程。

## 选源

优先使用已授权的订单来源 orders，未明确用途时先澄清。

## 核对

核对订单粒度、实收金额与退款金额，分母为零返回空值。

## 异常分支

零行、未取全、连接失败或权限不足时仅报告已核部分，不披露未授权对象。

## 停止规则

证据足够或已说明无法核实的原因即停止，不反复检索无关口径。
`;

const SKILL_PUBLISHED = SKILL_SOURCE
  .replace("status: draft", "status: published")
  .replace("roles_allowed: []", "roles_allowed: [analyst]");

const SKILL_MISSING_BRANCH = SKILL_SOURCE
  .replace(/\n## 停止规则\n\n证据足够或已说明无法核实的原因即停止，不反复检索无关口径。\n?$/u, "\n");

const SKILL_UNRESOLVED = SKILL_SOURCE.replace("sources: [orders]", "sources: [ghost]");

const SKILL_VERSION_MISMATCH = SKILL_SOURCE
  .replace("eval_cases: []", "eval_cases: [refund-001]")
  .replace("  wiki_docs: [guide]", "  wiki_docs: []");

const EVAL_SOURCE = `eval_schema_version: 1
kind: eval_suite
suite_id: refund_eval_v1
domain: sales
title: 退款率评测集
cases:
  - id: refund-001
    case_type: single_turn
    skill_version: "v0.1"
    question: 退款率怎么计算？
    explanation: 退款分汇总除以实收分汇总，分母为零返回空值。
  - id: refund-002
    case_type: multi_turn
    skill_version: "v0.1"
    explanation: 连续追问核对分母为零的处理。
    turns:
      - turn_id: 1
        user: 退款率怎么计算？
      - turn_id: 2
        user: 分母为零怎么办？
`;

const EVAL_INVALID_SINGLE = EVAL_SOURCE.replace(
  "    question: 退款率怎么计算？\n    explanation: 退款分汇总除以实收分汇总，分母为零返回空值。",
  "    question: 退款率怎么计算？\n    explanation: 退款分汇总除以实收分汇总，分母为零返回空值。\n    turns:\n      - turn_id: 1\n        user: 不应出现"
);

const EVAL_FEW_TURNS = EVAL_SOURCE.replace(
  `    turns:
      - turn_id: 1
        user: 退款率怎么计算？
      - turn_id: 2
        user: 分母为零怎么办？`,
  `    turns:
      - turn_id: 1
        user: 退款率怎么计算？`
);

const EVAL_BAD_TURN = EVAL_SOURCE.replace(
  "      - turn_id: 2\n        user: 分母为零怎么办？",
  "      - turn_id: 3\n        user: 分母为零怎么办？"
);

const EVAL_BAD_CASE_TYPE = EVAL_SOURCE.replace(
  "  - id: refund-001\n    case_type: single_turn",
  "  - id: refund-001\n    case_type: freeform"
);

const EVAL_VERSION_MISMATCH = EVAL_SOURCE.replace(
  "  - id: refund-001\n    case_type: single_turn\n    skill_version: \"v0.1\"",
  "  - id: refund-001\n    case_type: single_turn\n    skill_ref: refund-proc\n    skill_version: \"v0.2\""
);

const WIKI_TS_REVIEW_MATERIALS = {
  sources: ["shop/sales/orders"]
};

const WIKI_TS_REVIEW_BODY_RULE_MATERIALS = {
  sources: ["shop/sales/orders"],
  body_rules: { wiki: { forbid: ["跳过确认"] } }
};

const SKILL_TS_MATERIALS = {
  sources: ["orders"],
  measures: ["refund_rate"],
  wiki_docs: ["guide"]
};

const EVAL_TS_TARGET = {
  kind: "eval",
  subject: { kind: "wiki", wiki_key: "sales/refund.md" }
};

const EVAL_TS_MATERIALS = {
  available_wiki_docs: ["sales/refund.md"]
};

const LINT_RULES = {
  lint: "lint-semantic-yaml",
  review: "review"
};

export function buildParityCases() {
  return [
    // ── 1. orchestrate（lucy-config-package） ──────────────────────────────
    {
      id: "orchestrate-table-scope-positive",
      surface: "orchestrate",
      polarity: "positive",
      summary: "表范围任务只编排增删项，不生成语义/Wiki/规程/Eval",
      files: {},
      offline: null,
      builtin: {
        input: {
          intent: "update",
          target: {
            kind: "table_scope",
            connection_id: "shop",
            schema: "sales",
            tables: ["orders", "refunds"]
          },
          materials: {
            current_enabled_tables: ["sales.orders", "sales.stale"]
          }
        },
        expect: {
          status: "ready",
          codes: [],
          candidateJson: {
            connectionId: "shop",
            enabledTables: ["sales.orders", "sales.refunds"]
          },
          changes: [
            ["sales.orders", "keep"],
            ["sales.refunds", "add"],
            ["sales.stale", "remove"]
          ],
          next_step: { action: "preview", tool: "gov_connection_tables_apply" },
          steps: {
            orchestrate: "passed",
            semantic_author: "skipped",
            semantic_review: "skipped",
            wiki_author: "skipped",
            procedure_author: "skipped",
            eval_author: "skipped",
            bundle_check: "skipped",
            dependency_check: "skipped"
          }
        }
      }
    },
    {
      id: "orchestrate-table-scope-wildcard",
      surface: "orchestrate",
      polarity: "negative",
      summary: "表范围禁止通配符，拒绝生成候选",
      files: {},
      offline: null,
      builtin: {
        input: {
          intent: "create",
          target: { kind: "table_scope", connection_id: "shop", tables: ["*"] }
        },
        expect: {
          status: "needs_input",
          codes: ["INVALID_TARGET"],
          candidateAbsent: true,
          next_step: { action: "clarify", missing: ["target", "tables"] }
        }
      }
    },

    // ── 2. semantic_author（lucy-semantic-author / lint-semantic-yaml.py） ──
    {
      id: "semantic-author-positive",
      surface: "semantic_author",
      polarity: "positive",
      summary: "合法 standalone source 通过离线 lint，内置复核不改写候选",
      files: { "semantic/orders.yaml": ORDER_SOURCE },
      candidate_path: "semantic/orders.yaml",
      offline: {
        tool: "lint",
        args: ["semantic/orders.yaml", "--mode", "upload", "--json"],
        expect: { exit: 0, status: "PASS", codes: [] }
      },
      builtin: {
        input: {
          intent: "review",
          target: SEMANTIC_TARGET,
          materials: { ...REVIEW_MATERIALS, source: "Owner 口径 v1" }
        },
        expect: {
          status: "ready",
          codes: [],
          steps: {
            orchestrate: "passed",
            semantic_author: "passed",
            semantic_review: "passed",
            wiki_author: "skipped",
            procedure_author: "skipped",
            eval_author: "skipped"
          }
        }
      }
    },
    {
      id: "semantic-author-generate-artifact",
      surface: "semantic_author",
      polarity: "positive",
      mode: "generate",
      summary: "内置生成的语义候选字节稳定，且离线 lint 对同一产物通过",
      files: {},
      candidate_path: "semantic/orders.yaml",
      offline: {
        tool: "lint",
        args: ["semantic/orders.yaml", "--mode", "upload", "--json"],
        expect: { exit: 0, status: "PASS", codes: [] }
      },
      builtin: {
        input: {
          intent: "create",
          target: SEMANTIC_TARGET,
          materials: ORDER_MATERIALS
        },
        expect: {
          status: "ready",
          codes: [],
          steps: {
            orchestrate: "passed",
            semantic_author: "passed",
            semantic_review: "passed"
          }
        }
      }
    },
    {
      id: "semantic-author-neg-rowcount",
      surface: "semantic_author",
      polarity: "negative",
      summary: "row_count 使用 count(order_id) 两侧均拒绝",
      files: { "semantic/orders.yaml": ORDER_SOURCE_ROWCOUNT_BAD },
      candidate_path: "semantic/orders.yaml",
      offline: {
        tool: "lint",
        args: ["semantic/orders.yaml", "--mode", "upload", "--json"],
        expect: { exit: 1, status: "FAIL", codes: ["ROW_COUNT_MEASURE_REQUIRED"] }
      },
      builtin: {
        input: {
          intent: "review",
          target: SEMANTIC_TARGET,
          materials: { ...REVIEW_MATERIALS, source: "Owner 口径 v1" }
        },
        expect: { status: "needs_review", codes: ["ROW_COUNT_MEASURE_REQUIRED"] }
      }
    },
    {
      id: "semantic-author-neg-join",
      surface: "semantic_author",
      polarity: "negative",
      summary: "非法 JOIN relationship many_to_many 两侧均拒绝",
      files: { "semantic/orders.yaml": ORDER_SOURCE_BAD_JOIN },
      candidate_path: "semantic/orders.yaml",
      offline: {
        tool: "lint",
        args: ["semantic/orders.yaml", "--mode", "upload", "--json"],
        expect: { exit: 1, status: "FAIL", codes: ["INVALID_JOIN_RELATIONSHIP"] }
      },
      builtin: {
        input: {
          intent: "review",
          target: SEMANTIC_TARGET,
          materials: { ...REVIEW_MATERIALS, source: "Owner 口径 v1" }
        },
        expect: { status: "needs_review", codes: ["INVALID_JOIN_RELATIONSHIP"] }
      }
    },
    {
      id: "semantic-author-neg-overlay-table",
      surface: "semantic_author",
      polarity: "negative",
      summary: "有 table 却仅有计算列，两侧均拒绝",
      files: { "semantic/orders.yaml": ORDER_SOURCE_OVERLAY_TABLE_ONLY_COMPUTED },
      candidate_path: "semantic/orders.yaml",
      offline: {
        tool: "lint",
        args: ["semantic/orders.yaml", "--mode", "upload", "--json"],
        expect: { exit: 1, status: "FAIL", codes: ["OVERLAY_MISSING_TABLE"] }
      },
      builtin: {
        input: {
          intent: "review",
          target: SEMANTIC_TARGET,
          materials: { source: "Owner 口径 v1" }
        },
        expect: { status: "needs_review", codes: ["OVERLAY_MISSING_TABLE"] }
      }
    },
    {
      id: "semantic-author-neg-overlay-field",
      surface: "semantic_author",
      polarity: "negative",
      summary: "Manifest 混入 grain 字段，两侧均报 OVERLAY_FIELD_IN_MANIFEST",
      files: { "semantic/orders.yaml": MANIFEST_OVERLAY_FIELD },
      candidate_path: "semantic/orders.yaml",
      offline: {
        tool: "lint",
        args: ["semantic/orders.yaml", "--mode", "upload", "--json"],
        expect: { exit: 1, status: "FAIL", codes: ["OVERLAY_FIELD_IN_MANIFEST"] }
      },
      builtin: {
        input: {
          intent: "review",
          target: MANIFEST_TARGET,
          materials: { source: "Owner 口径 v1" }
        },
        expect: { status: "needs_review", codes: ["OVERLAY_FIELD_IN_MANIFEST"] }
      }
    },
    {
      id: "semantic-author-neg-duplicate-column",
      surface: "semantic_author",
      polarity: "negative",
      summary: "大小写不同的重复列，两侧均拒绝",
      files: { "semantic/orders.yaml": ORDER_SOURCE_DUPLICATE_COLUMN },
      candidate_path: "semantic/orders.yaml",
      offline: {
        tool: "lint",
        args: ["semantic/orders.yaml", "--mode", "upload", "--json"],
        expect: { exit: 1, status: "FAIL", codes: ["DUPLICATE_COLUMN"] }
      },
      builtin: {
        input: {
          intent: "review",
          target: SEMANTIC_TARGET,
          materials: { ...REVIEW_MATERIALS, source: "Owner 口径 v1" }
        },
        expect: { status: "needs_review", codes: ["DUPLICATE_COLUMN"] }
      }
    },
    {
      id: "semantic-author-neg-physical-column",
      surface: "semantic_author",
      polarity: "negative",
      summary: "缺少物理列 refund_cents，离线物理清单与内置材料两侧均拒绝",
      files: {
        "semantic/orders.yaml": ORDER_SOURCE_PHYSICAL,
        "physical.json": JSON.stringify(PHYSICAL_MANIFEST, null, 2)
      },
      candidate_path: "semantic/orders.yaml",
      offline: {
        tool: "lint",
        args: [
          "semantic/orders.yaml",
          "--mode",
          "upload",
          "--physical-manifest",
          "physical.json",
          "--json"
        ],
        expect: { exit: 1, status: "FAIL", codes: ["MISSING_PHYSICAL_COLUMN"] }
      },
      builtin: {
        input: {
          intent: "review",
          target: SEMANTIC_TARGET,
          materials: {
            source: "Owner 口径 v1",
            columns: TS_ORDER_COLUMNS
          }
        },
        expect: { status: "needs_review", codes: ["MISSING_PHYSICAL_COLUMN"] }
      }
    },

    // ── 3. semantic_review（lucy-semantic-reviewer / review.py） ────────────
    {
      id: "semantic-review-positive",
      surface: "semantic_review",
      polarity: "positive",
      summary: "合法源与独立字段规则通过离线 review 与内置复核",
      files: {
        "semantic/orders.yaml": ORDER_SOURCE,
        "rules.yml": RULES_YAML
      },
      candidate_path: "semantic/orders.yaml",
      offline: {
        tool: "review",
        args: [
          "semantic",
          "--mode",
          "upload",
          "--rules",
          "rules.yml"
        ],
        expect: { exit: 0, status: "PASS", codes: [] }
      },
      builtin: {
        input: {
          intent: "review",
          target: SEMANTIC_TARGET,
          materials: { ...REVIEW_MATERIALS, rules: RULES_OBJECT, source: "Owner 口径 v1" }
        },
        expect: {
          status: "ready",
          codes: [],
          steps: {
            semantic_author: "passed",
            semantic_review: "passed"
          }
        }
      }
    },
    {
      id: "semantic-review-neg-weak",
      surface: "semantic_review",
      polarity: "negative",
      summary: "占位释义待确认两侧均报 WEAK_DESCRIPTION",
      files: {
        "semantic/orders.yaml": ORDER_SOURCE_WEAK,
        "rules.yml": RULES_YAML
      },
      candidate_path: "semantic/orders.yaml",
      offline: {
        tool: "review",
        args: ["semantic", "--mode", "upload", "--rules", "rules.yml"],
        expect: { exit: 1, status: "REVIEW", codes: ["WEAK_DESCRIPTION"] }
      },
      builtin: {
        input: {
          intent: "review",
          target: SEMANTIC_TARGET,
          materials: { ...REVIEW_MATERIALS, rules: RULES_OBJECT, source: "Owner 口径 v1" }
        },
        expect: { status: "needs_review", codes: ["WEAK_DESCRIPTION"] }
      }
    },
    {
      id: "semantic-review-neg-repeated",
      surface: "semantic_review",
      polarity: "negative",
      summary: "同层三列说明相同两侧均报 REPEATED_DESCRIPTION",
      files: {
        "semantic/orders.yaml": ORDER_SOURCE_REPEATED,
        "rules.yml": `orders:\n  order_id:\n    grade: A\n    evidence: 财务口径 v1\n    require: [原始值]\n`
      },
      candidate_path: "semantic/orders.yaml",
      offline: {
        tool: "review",
        args: ["semantic", "--mode", "upload", "--rules", "rules.yml"],
        expect: { exit: 1, status: "REVIEW", codes: ["REPEATED_DESCRIPTION"] }
      },
      builtin: {
        input: {
          intent: "review",
          target: SEMANTIC_TARGET,
          materials: { ...REVIEW_MATERIALS,
            rules: {
              orders: {
                order_id: {
                  grade: "A",
                  evidence: "财务口径 v1",
                  require: ["原始值"]
                }
              }
            },
            source: "Owner 口径 v1"
          }
        },
        expect: { status: "needs_review", codes: ["REPEATED_DESCRIPTION"] }
      }
    },
    {
      id: "semantic-review-neg-field-rules",
      surface: "semantic_review",
      polarity: "negative",
      summary: "字段规则必含缺失且命中禁用词，两侧均报 MISSING_TEXT+FORBIDDEN_TEXT",
      files: {
        "semantic/orders.yaml": ORDER_SOURCE_FIELD_RULE_FAIL,
        "rules.yml": RULES_YAML
      },
      candidate_path: "semantic/orders.yaml",
      offline: {
        tool: "review",
        args: ["semantic", "--mode", "upload", "--rules", "rules.yml"],
        expect: {
          exit: 2,
          status: "FAIL",
          codes: ["FORBIDDEN_TEXT", "MISSING_TEXT"]
        }
      },
      builtin: {
        input: {
          intent: "review",
          target: SEMANTIC_TARGET,
          materials: { ...REVIEW_MATERIALS, rules: RULES_OBJECT, source: "Owner 口径 v1" }
        },
        expect: {
          status: "needs_review",
          codes: ["FORBIDDEN_TEXT", "MISSING_TEXT"]
        }
      }
    },
    {
      id: "semantic-review-neg-unconfirmed",
      surface: "semantic_review",
      polarity: "negative",
      summary: "依据等级 C 两侧均报 UNCONFIRMED 待核",
      files: {
        "semantic/orders.yaml": ORDER_SOURCE,
        "rules.yml": `orders:\n  paid_cents:\n    grade: C\n    evidence: 样本推断\n    require: [实收]\n`
      },
      candidate_path: "semantic/orders.yaml",
      offline: {
        tool: "review",
        args: ["semantic", "--mode", "upload", "--rules", "rules.yml"],
        expect: { exit: 1, status: "REVIEW", codes: ["UNCONFIRMED"] }
      },
      builtin: {
        input: {
          intent: "review",
          target: SEMANTIC_TARGET,
          materials: { ...REVIEW_MATERIALS,
            rules: {
              orders: {
                paid_cents: {
                  grade: "C",
                  evidence: "样本推断",
                  require: ["实收"]
                }
              }
            },
            source: "Owner 口径 v1"
          }
        },
        expect: { status: "needs_review", codes: ["UNCONFIRMED"] }
      }
    },
    {
      id: "semantic-review-neg-no-rules",
      surface: "semantic_review",
      polarity: "negative",
      summary: "无独立依据且无指标口径时两侧均报 NO_RULES 待核",
      files: { "semantic/orders.yaml": OVERLAY_ONLY_NO_RULES },
      candidate_path: "semantic/orders.yaml",
      offline: {
        tool: "review",
        args: ["semantic/orders.yaml", "--mode", "project"],
        expect: { exit: 1, status: "REVIEW", codes: ["GRAIN_UNVERIFIED", "NO_RULES"] }
      },
      builtin: {
        input: {
          intent: "review",
          target: SEMANTIC_TARGET,
          materials: {}
        },
        expect: { status: "needs_review", codes: ["NO_RULES"] }
      }
    },
    {
      id: "semantic-review-complete-no-rules",
      surface: "semantic_review",
      polarity: "negative",
      summary: "完整度量候选没有独立依据时两侧均报 NO_RULES 待核",
      files: { "semantic/orders.yaml": ORDER_SOURCE },
      candidate_path: "semantic/orders.yaml",
      offline: {
        tool: "review",
        args: ["semantic/orders.yaml", "--mode", "project"],
        expect: { exit: 1, status: "REVIEW", codes: ["NO_RULES"] }
      },
      builtin: {
        input: {
          intent: "review",
          target: SEMANTIC_TARGET,
          materials: {}
        },
        expect: { status: "needs_review", codes: ["NO_RULES"] }
      }
    },
    {
      id: "semantic-review-neg-invalid-yaml",
      surface: "semantic_review",
      polarity: "negative",
      summary: "非法 YAML 两侧均拒绝（离线 INVALID_INPUT / 内置 INVALID_YAML）",
      files: { "semantic/orders.yaml": "name: orders\ncolumns: [\n" },
      candidate_path: "semantic/orders.yaml",
      offline: {
        tool: "review",
        args: ["semantic/orders.yaml", "--mode", "project"],
        expect: { exit: 2, status: "FAIL", codes: ["INVALID_INPUT"] }
      },
      builtin: {
        input: {
          intent: "review",
          target: SEMANTIC_TARGET,
          materials: { source: "Owner 口径 v1" }
        },
        expect: { status: "needs_review", codes: ["INVALID_YAML"] }
      }
    },

    // ── 4. wiki_author（lucy-wiki-author / review.py --wiki） ───────────────
    {
      id: "wiki-author-positive",
      surface: "wiki_author",
      polarity: "positive",
      summary: "合法私有 Wiki 草稿通过离线 review 与内置 wiki_author",
      files: {
        "semantic/orders.yaml": ORDER_SOURCE,
        "rules.yml": RULES_YAML,
        "guide.md": WIKI_GUIDE_NO_FORBIDDEN
      },
      candidate_path: "guide.md",
      offline: {
        tool: "review",
        args: [
          "semantic",
          "--mode",
          "upload",
          "--rules",
          "rules.yml",
          "--wiki",
          "guide.md"
        ],
        expect: { exit: 0, status: "PASS", codes: [] }
      },
      builtin: {
        input: {
          intent: "review",
          target: { kind: "wiki", wiki_key: "sales/guide.md" },
          materials: WIKI_TS_REVIEW_MATERIALS
        },
        expect: {
          status: "ready",
          codes: [],
          steps: {
            wiki_author: "passed",
            semantic_author: "skipped",
            semantic_review: "skipped"
          }
        }
      }
    },
    {
      id: "wiki-author-neg-body-rule",
      surface: "wiki_author",
      polarity: "negative",
      summary: "正文命中禁用措辞两侧均报 FORBIDDEN_BODY_TEXT",
      files: {
        "semantic/orders.yaml": ORDER_SOURCE,
        "rules.yml": RULES_YAML,
        "guide.md": WIKI_GUIDE,
        "body-rules.yml": WIKI_BODY_RULES_YAML
      },
      candidate_path: "guide.md",
      offline: {
        tool: "review",
        args: [
          "semantic",
          "--mode",
          "upload",
          "--rules",
          "rules.yml",
          "--wiki",
          "guide.md",
          "--body-rules",
          "body-rules.yml"
        ],
        expect: { exit: 2, status: "FAIL", codes: ["FORBIDDEN_BODY_TEXT"] }
      },
      builtin: {
        input: {
          intent: "review",
          target: { kind: "wiki", wiki_key: "sales/guide.md" },
          materials: WIKI_TS_REVIEW_BODY_RULE_MATERIALS
        },
        expect: { status: "needs_review", codes: ["FORBIDDEN_BODY_TEXT"] }
      }
    },
    {
      id: "wiki-author-neg-acl",
      surface: "wiki_author",
      polarity: "negative",
      summary: "新建 Wiki 非空读者：离线 INVALID_INPUT，内置 ACL_CHANGE_FORBIDDEN",
      files: {
        "semantic/orders.yaml": ORDER_SOURCE,
        "rules.yml": RULES_YAML,
        "guide.md": WIKI_GUIDE_ACL_CHANGE
      },
      candidate_path: "guide.md",
      offline: {
        tool: "review",
        args: [
          "semantic",
          "--mode",
          "upload",
          "--rules",
          "rules.yml",
          "--wiki",
          "guide.md"
        ],
        expect: { exit: 2, status: "FAIL", codes: ["INVALID_INPUT"] }
      },
      builtin: {
        input: {
          intent: "review",
          target: { kind: "wiki", wiki_key: "sales/guide.md" },
          materials: WIKI_TS_REVIEW_MATERIALS
        },
        expect: { status: "needs_review", codes: ["ACL_CHANGE_FORBIDDEN"] }
      }
    },
    {
      id: "wiki-author-neg-sl-refs",
      surface: "wiki_author",
      polarity: "negative",
      summary: "sl_refs 指向未知来源：离线 INVALID_INPUT，内置 UNRESOLVED_REFERENCE",
      files: {
        "semantic/orders.yaml": ORDER_SOURCE,
        "rules.yml": RULES_YAML,
        "guide.md": WIKI_GUIDE_UNRESOLVED_REF
      },
      candidate_path: "guide.md",
      offline: {
        tool: "review",
        args: [
          "semantic",
          "--mode",
          "upload",
          "--rules",
          "rules.yml",
          "--wiki",
          "guide.md"
        ],
        expect: { exit: 2, status: "FAIL", codes: ["INVALID_INPUT"] }
      },
      builtin: {
        input: {
          intent: "review",
          target: { kind: "wiki", wiki_key: "sales/guide.md" },
          materials: WIKI_TS_REVIEW_MATERIALS
        },
        expect: { status: "needs_review", codes: ["UNRESOLVED_REFERENCE"] }
      }
    },
    {
      id: "wiki-author-neg-template-heading",
      surface: "wiki_author",
      polarity: "negative",
      summary: "缺模板必需标题：离线 review 不查模板目录而放行，内置 WIKI_TEMPLATE_MISSING 拒绝",
      files: {
        "semantic/orders.yaml": ORDER_SOURCE,
        "rules.yml": RULES_YAML,
        "guide.md": WIKI_GUIDE_TEMPLATE_MISSING
      },
      candidate_path: "guide.md",
      offline: {
        tool: "review",
        args: [
          "semantic",
          "--mode",
          "upload",
          "--rules",
          "rules.yml",
          "--wiki",
          "guide.md"
        ],
        expect: { exit: 0, status: "PASS", codes: [] }
      },
      builtin: {
        input: {
          intent: "review",
          target: { kind: "wiki", wiki_key: "sales/guide.md" },
          materials: WIKI_TS_REVIEW_MATERIALS
        },
        expect: { status: "needs_review", codes: ["WIKI_TEMPLATE_MISSING"] }
      }
    },
    {
      id: "wiki-author-generate-artifact",
      surface: "wiki_author",
      polarity: "positive",
      mode: "generate",
      summary: "内置生成的 Wiki 候选字节稳定，且离线 review 对同一产物通过",
      files: {
        "semantic/orders.yaml": ORDER_SOURCE,
        "rules.yml": RULES_YAML
      },
      candidate_path: "guide.md",
      offline: {
        tool: "review",
        args: [
          "semantic",
          "--mode",
          "upload",
          "--rules",
          "rules.yml",
          "--wiki",
          "guide.md"
        ],
        expect: { exit: 0, status: "PASS", codes: [] }
      },
      builtin: {
        input: {
          intent: "create",
          target: { kind: "wiki", wiki_key: "sales/guide.md" },
          materials: {
            title: "订单销售额与退款率口径",
            summary: "说明实收金额与退款率公式、单位与零分母处理。",
            table: "sales.orders",
            columns: TS_ORDER_COLUMNS,
            grain: "一行一单",
            metrics: TS_ORDER_METRICS,
            source: "Owner 口径 v1"
          }
        },
        expect: {
          status: "ready",
          codes: [],
          candidateContains: [
            "visibility: private",
            "allowed_roles: []",
            "## 何时使用",
            "## 回答策略",
            "分母为零返回空值"
          ],
          steps: {
            wiki_author: "passed",
            semantic_author: "skipped",
            semantic_review: "skipped"
          }
        }
      }
    },

    // ── 5. procedure_author（lucy-business-skill-author / review.py --skill） ─
    {
      id: "procedure-author-positive",
      surface: "procedure_author",
      polarity: "positive",
      summary: "合法 draft 规程通过离线 review 与内置 procedure_author",
      files: {
        "semantic/orders.yaml": ORDER_SOURCE,
        "rules.yml": RULES_YAML,
        "guide.md": WIKI_GUIDE_NO_FORBIDDEN,
        "refund-proc.skill.md": SKILL_SOURCE
      },
      candidate_path: "refund-proc.skill.md",
      offline: {
        tool: "review",
        args: [
          "semantic",
          "--mode",
          "upload",
          "--rules",
          "rules.yml",
          "--wiki",
          "guide.md",
          "--skill",
          "refund-proc.skill.md"
        ],
        expect: { exit: 0, status: "PASS", codes: [] }
      },
      builtin: {
        input: {
          intent: "review",
          target: {
            kind: "procedure",
            subject: {
              kind: "semantic",
              connection_id: "shop",
              schema: "sales",
              table: "orders"
            }
          },
          materials: SKILL_TS_MATERIALS
        },
        expect: {
          status: "ready",
          codes: [],
          steps: {
            procedure_author: "passed",
            bundle_check: "passed",
            dependency_check: "passed",
            semantic_author: "skipped",
            semantic_review: "skipped"
          }
        }
      }
    },
    {
      id: "procedure-author-neg-draft-status",
      surface: "procedure_author",
      polarity: "negative",
      summary: "非 draft 且带读者：离线 INVALID_INPUT，内置 DRAFT_STATUS_REQUIRED",
      files: {
        "semantic/orders.yaml": ORDER_SOURCE,
        "rules.yml": RULES_YAML,
        "guide.md": WIKI_GUIDE_NO_FORBIDDEN,
        "refund-proc.skill.md": SKILL_PUBLISHED
      },
      candidate_path: "refund-proc.skill.md",
      offline: {
        tool: "review",
        args: [
          "semantic",
          "--mode",
          "upload",
          "--rules",
          "rules.yml",
          "--wiki",
          "guide.md",
          "--skill",
          "refund-proc.skill.md"
        ],
        expect: { exit: 2, status: "FAIL", codes: ["INVALID_INPUT"] }
      },
      builtin: {
        input: {
          intent: "review",
          target: {
            kind: "procedure",
            subject: {
              kind: "semantic",
              connection_id: "shop",
              schema: "sales",
              table: "orders"
            }
          },
          materials: SKILL_TS_MATERIALS
        },
        expect: { status: "needs_review", codes: ["DRAFT_STATUS_REQUIRED"] }
      }
    },
    {
      id: "procedure-author-neg-missing-branch",
      surface: "procedure_author",
      polarity: "negative",
      summary: "缺停止规则分支：离线 review 不查分支而放行，内置 SKILL_BRANCH_MISSING 拒绝",
      files: {
        "semantic/orders.yaml": ORDER_SOURCE,
        "rules.yml": RULES_YAML,
        "guide.md": WIKI_GUIDE_NO_FORBIDDEN,
        "refund-proc.skill.md": SKILL_MISSING_BRANCH
      },
      candidate_path: "refund-proc.skill.md",
      offline: {
        tool: "review",
        args: [
          "semantic",
          "--mode",
          "upload",
          "--rules",
          "rules.yml",
          "--wiki",
          "guide.md",
          "--skill",
          "refund-proc.skill.md"
        ],
        expect: { exit: 0, status: "PASS", codes: [] }
      },
      builtin: {
        input: {
          intent: "review",
          target: {
            kind: "procedure",
            subject: {
              kind: "semantic",
              connection_id: "shop",
              schema: "sales",
              table: "orders"
            }
          },
          materials: SKILL_TS_MATERIALS
        },
        expect: { status: "needs_review", codes: ["SKILL_BRANCH_MISSING"] }
      }
    },
    {
      id: "procedure-author-neg-reference",
      surface: "procedure_author",
      polarity: "negative",
      summary: "prerequisites 引用未知来源两侧均报 UNRESOLVED_REFERENCE",
      files: {
        "semantic/orders.yaml": ORDER_SOURCE,
        "rules.yml": RULES_YAML,
        "guide.md": WIKI_GUIDE_NO_FORBIDDEN,
        "refund-proc.skill.md": SKILL_UNRESOLVED
      },
      candidate_path: "refund-proc.skill.md",
      offline: {
        tool: "review",
        args: [
          "semantic",
          "--mode",
          "upload",
          "--rules",
          "rules.yml",
          "--wiki",
          "guide.md",
          "--skill",
          "refund-proc.skill.md"
        ],
        expect: { exit: 2, status: "FAIL", codes: ["UNRESOLVED_REFERENCE"] }
      },
      builtin: {
        input: {
          intent: "review",
          target: {
            kind: "procedure",
            subject: {
              kind: "semantic",
              connection_id: "shop",
              schema: "sales",
              table: "orders"
            }
          },
          materials: SKILL_TS_MATERIALS
        },
        expect: { status: "needs_review", codes: ["UNRESOLVED_REFERENCE"] }
      }
    },
    {
      id: "procedure-author-neg-version",
      surface: "procedure_author",
      polarity: "negative",
      summary: "用例声明规程版本不一致两侧均报 SKILL_VERSION_MISMATCH",
      files: {
        "semantic/orders.yaml": ORDER_SOURCE,
        "rules.yml": RULES_YAML,
        "guide.md": WIKI_GUIDE_NO_FORBIDDEN,
        "refund-proc.skill.md": SKILL_VERSION_MISMATCH,
        "eval.yml": EVAL_VERSION_MISMATCH
      },
      candidate_path: "refund-proc.skill.md",
      offline: {
        tool: "review",
        args: [
          "semantic",
          "--mode",
          "upload",
          "--rules",
          "rules.yml",
          "--wiki",
          "guide.md",
          "--skill",
          "refund-proc.skill.md",
          "--eval",
          "eval.yml"
        ],
        expect: { exit: 2, status: "FAIL", codes: ["SKILL_VERSION_MISMATCH"] }
      },
      builtin: {
        input: {
          intent: "review",
          target: {
            kind: "procedure",
            subject: {
              kind: "semantic",
              connection_id: "shop",
              schema: "sales",
              table: "orders"
            }
          },
          materials: {
            ...SKILL_TS_MATERIALS,
            eval_cases: ["refund-001"],
            eval_case_versions: { "refund-001": "v0.2" }
          }
        },
        expect: { status: "needs_review", codes: ["SKILL_VERSION_MISMATCH"] }
      }
    },
    {
      id: "procedure-author-generate-artifact",
      surface: "procedure_author",
      polarity: "positive",
      mode: "generate",
      summary: "内置生成的 draft 规程字节稳定，且离线 review 对同一产物通过",
      files: {
        "semantic/orders.yaml": ORDER_SOURCE,
        "rules.yml": RULES_YAML,
        "guide.md": WIKI_GUIDE_NO_FORBIDDEN
      },
      candidate_path: "refund-proc.skill.md",
      offline: {
        tool: "review",
        args: [
          "semantic",
          "--mode",
          "upload",
          "--rules",
          "rules.yml",
          "--wiki",
          "guide.md",
          "--skill",
          "refund-proc.skill.md"
        ],
        expect: { exit: 0, status: "PASS", codes: [] }
      },
      builtin: {
        input: {
          intent: "create",
          target: {
            kind: "procedure",
            subject: {
              kind: "semantic",
              connection_id: "shop",
              schema: "sales",
              table: "orders"
            }
          },
          materials: {
            title: "退款核对规程",
            triggers: ["退款核对", "退款率异常"],
            prerequisites: {
              sources: ["orders"],
              measures: ["refund_rate"],
              wiki_docs: ["guide"]
            },
            eval_cases: []
          }
        },
        expect: {
          status: "ready",
          codes: [],
          candidateContains: [
            "status: draft",
            "roles_allowed: []",
            "## 触发条件",
            "## 选源",
            "## 核对",
            "## 异常分支",
            "## 停止规则"
          ],
          steps: {
            procedure_author: "passed",
            bundle_check: "passed",
            dependency_check: "passed"
          }
        }
      }
    },

    // ── 6. eval_author（lucy-eval-author / review.py --eval） ────────────────
    {
      id: "eval-author-positive",
      surface: "eval_author",
      polarity: "positive",
      summary: "canonical v1 单轮/多轮评测集通过离线 review 与内置 eval_author",
      files: {
        "semantic/orders.yaml": ORDER_SOURCE,
        "rules.yml": RULES_YAML,
        "eval.yml": EVAL_SOURCE
      },
      candidate_path: "eval.yml",
      offline: {
        tool: "review",
        args: [
          "semantic",
          "--mode",
          "upload",
          "--rules",
          "rules.yml",
          "--eval",
          "eval.yml"
        ],
        expect: { exit: 0, status: "PASS", codes: [] }
      },
      builtin: {
        input: {
          intent: "review",
          target: EVAL_TS_TARGET,
          materials: EVAL_TS_MATERIALS
        },
        expect: {
          status: "ready",
          codes: [],
          steps: {
            eval_author: "passed",
            bundle_check: "passed",
            dependency_check: "passed",
            procedure_author: "skipped"
          }
        }
      }
    },
    {
      id: "eval-author-neg-single-turn",
      surface: "eval_author",
      polarity: "negative",
      summary: "single_turn 含 turns 两侧均报 INVALID_SINGLE_TURN",
      files: {
        "semantic/orders.yaml": ORDER_SOURCE,
        "rules.yml": RULES_YAML,
        "eval.yml": EVAL_INVALID_SINGLE
      },
      candidate_path: "eval.yml",
      offline: {
        tool: "review",
        args: [
          "semantic",
          "--mode",
          "upload",
          "--rules",
          "rules.yml",
          "--eval",
          "eval.yml"
        ],
        expect: { exit: 2, status: "FAIL", codes: ["INVALID_SINGLE_TURN"] }
      },
      builtin: {
        input: {
          intent: "review",
          target: EVAL_TS_TARGET,
          materials: EVAL_TS_MATERIALS
        },
        expect: { status: "needs_review", codes: ["INVALID_SINGLE_TURN"] }
      }
    },
    {
      id: "eval-author-neg-multi-turns",
      surface: "eval_author",
      polarity: "negative",
      summary: "multi_turn 少于两轮两侧均报 INVALID_TURNS",
      files: {
        "semantic/orders.yaml": ORDER_SOURCE,
        "rules.yml": RULES_YAML,
        "eval.yml": EVAL_FEW_TURNS
      },
      candidate_path: "eval.yml",
      offline: {
        tool: "review",
        args: [
          "semantic",
          "--mode",
          "upload",
          "--rules",
          "rules.yml",
          "--eval",
          "eval.yml"
        ],
        expect: { exit: 2, status: "FAIL", codes: ["INVALID_TURNS"] }
      },
      builtin: {
        input: {
          intent: "review",
          target: EVAL_TS_TARGET,
          materials: EVAL_TS_MATERIALS
        },
        expect: { status: "needs_review", codes: ["INVALID_TURNS"] }
      }
    },
    {
      id: "eval-author-neg-invalid-turn",
      surface: "eval_author",
      polarity: "negative",
      summary: "多轮 turn_id 不连续两侧均报 INVALID_TURN",
      files: {
        "semantic/orders.yaml": ORDER_SOURCE,
        "rules.yml": RULES_YAML,
        "eval.yml": EVAL_BAD_TURN
      },
      candidate_path: "eval.yml",
      offline: {
        tool: "review",
        args: [
          "semantic",
          "--mode",
          "upload",
          "--rules",
          "rules.yml",
          "--eval",
          "eval.yml"
        ],
        expect: { exit: 2, status: "FAIL", codes: ["INVALID_TURN"] }
      },
      builtin: {
        input: {
          intent: "review",
          target: EVAL_TS_TARGET,
          materials: EVAL_TS_MATERIALS
        },
        expect: { status: "needs_review", codes: ["INVALID_TURN"] }
      }
    },
    {
      id: "eval-author-neg-case-type",
      surface: "eval_author",
      polarity: "negative",
      summary: "非法 case_type 两侧均报 INVALID_CASE_TYPE",
      files: {
        "semantic/orders.yaml": ORDER_SOURCE,
        "rules.yml": RULES_YAML,
        "eval.yml": EVAL_BAD_CASE_TYPE
      },
      candidate_path: "eval.yml",
      offline: {
        tool: "review",
        args: [
          "semantic",
          "--mode",
          "upload",
          "--rules",
          "rules.yml",
          "--eval",
          "eval.yml"
        ],
        expect: { exit: 2, status: "FAIL", codes: ["INVALID_CASE_TYPE"] }
      },
      builtin: {
        input: {
          intent: "review",
          target: EVAL_TS_TARGET,
          materials: EVAL_TS_MATERIALS
        },
        expect: { status: "needs_review", codes: ["INVALID_CASE_TYPE"] }
      }
    },
    {
      id: "eval-author-neg-version",
      surface: "eval_author",
      polarity: "negative",
      summary: "用例声明规程版本与规程不一致两侧均报 SKILL_VERSION_MISMATCH",
      files: {
        "semantic/orders.yaml": ORDER_SOURCE,
        "rules.yml": RULES_YAML,
        "eval.yml": EVAL_VERSION_MISMATCH,
        "refund-proc.skill.md": `---
name: refund-proc
title: 退款核对规程
domain: sales
version: "v0.1"
status: draft
description: 退款率口径与异常核对规程。
triggers: [退款核对]
owner: 财务口径组
roles_allowed: []
prerequisites:
  sources: [orders]
  measures: []
  wiki_docs: []
eval_cases: [refund-001]
---

# 退款核对规程

退款率口径核对草稿。
`
      },
      candidate_path: "eval.yml",
      offline: {
        tool: "review",
        args: [
          "semantic",
          "--mode",
          "upload",
          "--rules",
          "rules.yml",
          "--skill",
          "refund-proc.skill.md",
          "--eval",
          "eval.yml"
        ],
        expect: { exit: 2, status: "FAIL", codes: ["SKILL_VERSION_MISMATCH"] }
      },
      builtin: {
        input: {
          intent: "review",
          target: EVAL_TS_TARGET,
          materials: {
            available_wiki_docs: ["sales/refund.md"],
            available_skills: [{ name: "refund-proc", version: "v0.1" }]
          }
        },
        expect: { status: "needs_review", codes: ["SKILL_VERSION_MISMATCH"] }
      }
    },
    {
      id: "eval-author-generate-artifact",
      surface: "eval_author",
      polarity: "positive",
      mode: "generate",
      summary: "内置生成的 canonical v1 评测集字节稳定，且离线 review 对同一产物通过",
      files: {
        "semantic/orders.yaml": ORDER_SOURCE,
        "rules.yml": RULES_YAML
      },
      candidate_path: "eval.yml",
      offline: {
        tool: "review",
        args: [
          "semantic",
          "--mode",
          "upload",
          "--rules",
          "rules.yml",
          "--eval",
          "eval.yml"
        ],
        expect: { exit: 0, status: "PASS", codes: [] }
      },
      builtin: {
        input: {
          intent: "create",
          target: EVAL_TS_TARGET,
          materials: {
            suite_id: "refund_eval_v1",
            domain: "sales",
            title: "退款率评测集",
            skill_version: "v0.1",
            cases: [
              {
                id: "refund-001",
                case_type: "single_turn",
                question: "退款率怎么计算？",
                explanation: "退款分汇总除以实收分汇总，分母为零返回空值。"
              },
              {
                id: "refund-002",
                case_type: "multi_turn",
                explanation: "连续追问核对分母为零的处理。",
                turns: [
                  { turn_id: 1, user: "退款率怎么计算？" },
                  { turn_id: 2, user: "分母为零怎么办？" }
                ]
              }
            ]
          }
        },
        expect: {
          status: "ready",
          codes: [],
          candidateContains: [
            "eval_schema_version: 1",
            "kind: eval_suite",
            "case_type: single_turn",
            "case_type: multi_turn"
          ],
          steps: {
            eval_author: "passed",
            bundle_check: "passed",
            dependency_check: "passed"
          }
        }
      }
    }
  ];
}

export const PARITY_FIXTURE_META = {
  source_revision: SOURCE_REVISION,
  offline_tools: LINT_RULES,
  note:
    "离线脚本只接受 .cursor/skills 下的原始 Python 源；本夹具不改写离线作者源，也不把内置规则清单当作离线规则。"
};
