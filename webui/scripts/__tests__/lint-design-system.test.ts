// @vitest-environment node
//
// Unit tests for lint:design-system (REQ-0123 Batch A / SC-01–SC-02).

import { describe, expect, it } from "vitest";
import {
  buildBaselineDocument,
  checkAgainstBaseline,
  countBareTables,
  countDsR1,
  countLoadingPlaceholders,
  stripComments
} from "../lint-design-system.mjs";

describe("DS-R1 class matching", () => {
  it("flags raw palette and invalid border-border / bg-bg", () => {
    const src = 'className="text-red-500 border-border bg-bg"';
    expect(countDsR1("src/pages/x.tsx", src)).toBe(3);
  });

  it("does not flag border-border-default or bg-bg-elevated", () => {
    const src = 'className="border-border-default bg-bg-elevated text-danger-strong"';
    expect(countDsR1("src/pages/x.tsx", src)).toBe(0);
  });

  it("flags raw rgb/rgba/hsl values in pages, components and css (REQ-0214 SC-06)", () => {
    expect(countDsR1("src/pages/x.tsx", 'style={{ color: "rgb(1, 2, 3)" }}')).toBe(1);
    expect(countDsR1("src/components/y.tsx", 'style={{ background: "rgba(0,0,0,.5)" }}')).toBe(1);
    expect(countDsR1("src/styles/x.css", ".a { color: hsl(1 2% 3%); }")).toBe(1);
    expect(countDsR1("src/pages/x.tsx", 'className="bg-[var(--token-color-bg-base)]"')).toBe(0);
  });

  it("does not flag token definitions inside :root / @theme blocks", () => {
    const css = ":root {\n  --x: rgba(1, 2, 3, 0.4);\n}\n@theme {\n  --y: rgb(1 2 3);\n}";
    expect(countDsR1("src/app/app.css", css)).toBe(0);
  });
});

describe("DS-R3 bare tables", () => {
  it("counts tables without pl-data-grid", () => {
    expect(countBareTables('<table className="w-full text-sm">')).toBe(1);
  });

  it("skips pl-data-grid and markdown tables", () => {
    expect(countBareTables('<table className="pl-data-grid">')).toBe(0);
    expect(countBareTables('<table className="pl-markdown-table">')).toBe(0);
  });
});

describe("DS-R5 loading whitelist", () => {
  it("flags bare 加载中 placeholders", () => {
    expect(countLoadingPlaceholders('return <p>加载中…</p>;')).toBe(1);
  });

  it("ignores button progress copy and AsyncRegion wording", () => {
    const src = ["保存中…", "正在加载列表…", "启动中"].join("\n");
    expect(countLoadingPlaceholders(src)).toBe(0);
  });

  it("ignores commented violations", () => {
    expect(countLoadingPlaceholders(stripComments("// 加载中\nconst x = 1;"))).toBe(0);
  });
});

describe("baseline only-decrease", () => {
  it("fails when a file gains violations", () => {
    const baseline = buildBaselineDocument({
      "DS-R1": { "src/pages/a.tsx": 1 },
      "DS-R2": {},
      "DS-R3": {},
      "DS-R4": {},
      "DS-R5": {}
    });
    const actual = {
      "DS-R1": { "src/pages/a.tsx": 2 },
      "DS-R2": {},
      "DS-R3": {},
      "DS-R4": {},
      "DS-R5": {}
    };
    const problems = checkAgainstBaseline(actual, baseline);
    expect(problems.some((p) => p.includes("DS-R1") && p.includes("违规 2"))).toBe(true);
  });

  it("requires baseline shrink when debt is fixed", () => {
    const baseline = buildBaselineDocument({
      "DS-R1": { "src/pages/a.tsx": 2 },
      "DS-R2": {},
      "DS-R3": {},
      "DS-R4": {},
      "DS-R5": {}
    });
    const actual = {
      "DS-R1": { "src/pages/a.tsx": 1 },
      "DS-R2": {},
      "DS-R3": {},
      "DS-R4": {},
      "DS-R5": {}
    };
    const problems = checkAgainstBaseline(actual, baseline);
    expect(problems.some((p) => p.includes("请同步调低"))).toBe(true);
  });

  it("passes when actual matches baseline", () => {
    const actual = {
      "DS-R1": { "src/pages/a.tsx": 1 },
      "DS-R2": {},
      "DS-R3": {},
      "DS-R4": {},
      "DS-R5": {}
    };
    expect(checkAgainstBaseline(actual, buildBaselineDocument(actual))).toEqual([]);
  });
});
