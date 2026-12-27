/**
 * Unit tests for trace-ID masking in explicit non-answer classification.
 * A `trace_<uuid>` identifier is diagnostic metadata, not an answer value.
 */

import assert from "node:assert/strict";
import { describe, test } from "node:test";

import { isExplicitNonAnswer } from "../lib/mip-demo-answer.mjs";

const TRACE_ID = "trace_12345678-1234-1234-1234-123456789012";

describe("trace ID masking in explicit non-answer detection", () => {
  test("explicit non-answer mentioning a trace ID is still a non-answer", () => {
    const answer = `暂时无法给出各区域的销售额：本次数据查询未能成功执行（trace_id: ${TRACE_ID}），没有可用的销售数据。`;
    assert.equal(isExplicitNonAnswer(answer), true);
  });

  test("recovered answer with real values plus a trace ID is not a non-answer", () => {
    const answer = `上次数据查询未能成功执行（trace_id: ${TRACE_ID}），但重试后已恢复：2025 年 11 月销售额为 $12,345.67。`;
    assert.equal(isExplicitNonAnswer(answer), false);
  });
});
