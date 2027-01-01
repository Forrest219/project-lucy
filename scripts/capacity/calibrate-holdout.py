#!/usr/bin/env python3
"""
REQ-0374 SC-01 — 使用冻结双分词器（tiktoken o200k_base 与 cl100k_base）在四档体积分层
独立留出集（每组 300 份 >= 299 份）上校准 UTF-8 字节除数。
"""
import json
import math
import os
import random
import statistics
import sys
import tiktoken

REPO_ROOT = os.path.abspath(os.path.join(os.path.dirname(__file__), "../.."))

ZH_PARAS = [
    "口径说明：有效令牌总数取自运维视图可用令牌列，按日粒度汇总，不含已吊销或已过期凭据。",
    "业务定义：月度活跃代理数指在统计周期内至少完成一次工具调用且返回成功的独立账号数。",
    "排障指引：当查询响应超时或连接健康检查异常时，先核对执行层重载状态与数据源白名单配置。",
    "字段映射：订单金额以含税净额为准，币种统一折算为人民币，退款冲销按原业务日期归属。",
    "权限边界：运营分析角色仅可访问已发布的核心业务宽表，禁止直接查询原始明细表与审计日志。",
    "版本兼容：模板升级时保留用户自定义章节，仅当内置文件摘要与历史官方基线一致时执行覆盖。",
    "语义维护：单表覆盖文件应保持精简，将长篇排障说明与历史变更日志拆分至同域引用文档。",
    "指标核对：口径变更需同步更新业务维表说明、示例问法与验收用例，避免代理误用旧列别名。"
]

EN_PARAS = [
    "Route questions asking for token counts to the canonical ops summary metric instead of counting raw labels.",
    "Always verify the current policy version and execution layer health before running diagnostic queries.",
    "Split long authoring instructions into a concise entry file plus a same-domain reference document.",
    "Preview and save endpoints share one deterministic capacity evaluator and never block valid writes in phase one.",
    "Check schema manifest descriptions and column comments so downstream agents resolve join keys accurately.",
    "Maintain strict role isolation by keeping authoring skills restricted to configuration and administrator roles.",
    "Record layer-1 source bytes, layer-2 MCP payload bytes, and layer-3 host consumption traces independently.",
    "When multiple semantic overlay files exceed the recommendation, surface the top five ordered deterministically."
]

YAML_COL_DESCS = [
    "Primary business identifier for the transaction record, stable across incremental loads.",
    "Calendar accounting date in YYYY-MM-DD format used as the default partition filter.",
    "Normalized net revenue amount in CNY after promotional discounts and tax adjustments.",
    "Canonical customer segment code mapped from the CRM master dimension table.",
    "Execution outcome category: ok, denied, timeout, or upstream_error.",
    "Count of distinct active credentials currently eligible for MCP tool invocation.",
    "Duration in milliseconds measured from request ingress to final response flush.",
    "Semantic owner team responsible for maintaining column definitions and lineage."
]

def build_doc(group_id: str, tier_target_bytes: int, rng: random.Random, idx: int) -> str:
    if group_id == "zh_wiki":
        parts = [f"---\ntitle: 业务口径文档_{idx}\nallowed_roles: [lucy_ops_reader]\n---\n\n# 口径与规范 {idx}\n"]
        sec = 1
        while len("".join(parts).encode("utf-8")) < tier_target_bytes:
            p = rng.choice(ZH_PARAS)
            parts.append(f"\n## 第{sec}节 指标细则_{idx}_{sec}\n\n{p} 补充编号 DOC-{idx:04d}-{sec:02d}。\n")
            sec += 1
        return "".join(parts)
    if group_id == "en_skill":
        parts = [
            f"---\nname: skill-cal-{idx}\ntitle: Calibration Skill {idx}\nversion: 1.0.0\n"
            f"domain: ops\nstatus: published\nroles_allowed: [lucy_config]\n---\n\n# Skill Guide {idx}\n"
        ]
        sec = 1
        while len("".join(parts).encode("utf-8")) < tier_target_bytes:
            p = rng.choice(EN_PARAS)
            parts.append(f"\n## Step {sec}: Rule SK-{idx:04d}-{sec:02d}\n\n{p}\n")
            sec += 1
        return "".join(parts)
    # semantic_yaml
    parts = [
        f"table: analytics.fact_metrics_{idx:04d}\n"
        f"description: Semantic calibration table {idx} covering operational KPIs and audit dimensions.\n"
        f"columns:\n"
    ]
    col = 1
    while len("".join(parts).encode("utf-8")) < tier_target_bytes:
        desc = rng.choice(YAML_COL_DESCS)
        parts.append(
            f"  - name: col_{idx:03d}_{col:03d}\n"
            f"    type: VARCHAR\n"
            f"    description: \"{desc} (ref YML-{idx:04d}-{col:03d})\"\n"
        )
        col += 1
    return "".join(parts)

def main():
    enc_o200k = tiktoken.get_encoding("o200k_base")
    enc_cl100k = tiktoken.get_encoding("cl100k_base")
    tokenizers = [("o200k_base", enc_o200k), ("cl100k_base", enc_cl100k)]
    # 4 volume tiers x 75 docs = 300 docs per group (>= 299)
    tiers = [
        ("t1_under_2kb", 900, 1800),
        ("t2_2_to_8kb", 2500, 7500),
        ("t3_8_to_32kb", 9000, 30000),
        ("t4_over_32kb", 34000, 48000),
    ]
    groups = ["zh_wiki", "en_skill", "semantic_yaml"]
    rng = random.Random(20270101)

    corpus = {}
    for g in groups:
        docs = []
        idx = 0
        for tier_name, lo, hi in tiers:
            for _ in range(75):
                idx += 1
                target = rng.randint(lo, hi)
                text = build_doc(g, target, rng, idx)
                b = len(text.encode("utf-8"))
                t_o200k = len(enc_o200k.encode(text))
                t_cl100k = len(enc_cl100k.encode(text))
                docs.append({
                    "id": f"{g}-{idx:03d}",
                    "tier": tier_name,
                    "bytes": b,
                    "o200k_base": t_o200k,
                    "cl100k_base": t_cl100k,
                })
        corpus[g] = docs

    candidates = [1.5, 2.0, 2.2, 2.5, 2.8, 3.0, 3.2, 3.5, 4.0]
    summary = {}
    for d in candidates:
        all_ok = True
        per_cell = {}
        for g in groups:
            for tname, _ in tokenizers:
                covered = 0
                ratios = []
                min_ratio = 999.0
                for doc in corpus[g]:
                    est = math.ceil(doc["bytes"] / d)
                    truth = doc[tname]
                    if est >= truth:
                        covered += 1
                    r = est / truth
                    ratios.append(r)
                    if r < min_ratio:
                        min_ratio = r
                med = statistics.median(ratios)
                passed = (covered == len(corpus[g])) and (med <= 1.5)
                if not passed:
                    all_ok = False
                per_cell[f"{g}/{tname}"] = {
                    "n": len(corpus[g]),
                    "covered": covered,
                    "minRatio": round(min_ratio, 4),
                    "medianRatio": round(med, 4),
                    "passed": passed,
                }
        summary[str(d)] = {"allPassed": all_ok, "cells": per_cell}
        print(f"divisor={d}: allPassed={all_ok}")
        for k, v in per_cell.items():
            mark = "OK" if v["passed"] else "FAIL"
            print(f"  {k:28s} cov={v['covered']}/{v['n']} min={v['minRatio']:.3f} med={v['medianRatio']:.3f} [{mark}]")

    out_path = os.path.join(REPO_ROOT, "inbox/req0374-sc01-holdout-calibration.json")
    os.makedirs(os.path.dirname(out_path), exist_ok=True)
    with open(out_path, "w", encoding="utf-8") as f:
        json.dump({
            "seed": 20270101,
            "samplesPerGroup": 300,
            "tiers": [t[0] for t in tiers],
            "tokenizers": ["o200k_base", "cl100k_base"],
            "candidates": summary,
        }, f, indent=2, ensure_ascii=False)
    print(f"Saved calibration to {out_path}")

if __name__ == "__main__":
    main()
