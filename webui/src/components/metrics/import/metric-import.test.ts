import { describe, expect, it } from "vitest";
import { strFromU8, strToU8, unzipSync, zipSync } from "fflate";
import {
  IMPORT_FIELDS,
  IMPORT_LIMITS,
  assertImportRequestBudget,
  headerCells,
  mapImportSheet,
  MetricImportError,
  parseMetricCsv,
  suggestMapping,
  type ImportSheetData
} from "./metric-import";
import { buildMetricXlsxTemplate, parseMetricWorkbook } from "./metric-xlsx";
import { importContentFingerprint } from "./metric-import-fingerprint";
const cell = (address: string, value: string, type = "inlineStr") =>
  `<c r="${address}" t="${type}">${type === "inlineStr" ? `<is><t>${value.replaceAll("&", "&amp;").replaceAll("<", "&lt;")}</t></is>` : `<v>${value}</v>`}</c>`;
const header = `<row r="1">${IMPORT_FIELDS.map((field, index) => cell(`${String.fromCharCode(65 + index)}1`, field.label)).join("")}</row>`;
const dataRow = (row = 2, extra = "") =>
  `<row r="${row}">${cell(`A${row}`, "成交金额")}${cell(`B${row}`, "revenue")}${cell(`C${row}`, "sales")}${cell(`D${row}`, "收入;销售额")}${cell(`E${row}`, "已支付订单金额")}${cell(`F${row}`, "=SUM(amount)")}${cell(`G${row}`, "张敏")}${extra}</row>`;
function workbook(rows: string, suffix = "", prefix = "") {
  const files = unzipSync(
    buildMetricXlsxTemplate([{ domain: "sales", display_name: "销售" }])
  );
  files["xl/worksheets/sheet1.xml"] = strToU8(
    `<?xml version="1.0" encoding="UTF-8"?><worksheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main">${prefix}<sheetData>${rows}</sheetData>${suffix}</worksheet>`
  );
  return zipSync(files, { level: 6 });
}
function selected(bytes: Uint8Array): ImportSheetData {
  return parseMetricWorkbook("指标.xlsx", bytes).selectedSheet!;
}
function mapped(bytes: Uint8Array, ignored = false) {
  const sheet = selected(bytes);
  return mapImportSheet(sheet, suggestMapping(sheet), ignored);
}
function code(run: () => unknown): string {
  try {
    run();
    return "NO_ERROR";
  } catch (error) {
    expect(error).toBeInstanceOf(MetricImportError);
    return (error as MetricImportError).code;
  }
}
describe("指标 Excel / CSV 格式与映射", () => {
  it("生成两个可见工作表、七列文本格式的原生模板和现有域说明", () => {
    const bytes = buildMetricXlsxTemplate([
      { domain: "sales", display_name: "销售" }
    ]);
    const parsed = parseMetricWorkbook("template.xlsx", bytes);
    const files = unzipSync(bytes);
    expect(parsed.sheets.map((sheet) => sheet.name)).toEqual([
      "指标清单",
      "填写说明"
    ]);
    expect(
      headerCells(parsed.selectedSheet!).map((value) => value.value)
    ).toEqual(IMPORT_FIELDS.map((field) => field.label));
    expect(strFromU8(files["xl/worksheets/sheet1.xml"])).toContain(
      'min="1" max="7" width="25" style="1"'
    );
    expect(strFromU8(files["xl/styles.xml"])).toContain('numFmtId="49"');
    expect(strFromU8(files["xl/worksheets/sheet2.xml"])).toContain(
      "sales（销售）"
    );
  });
  it("保留真实源行、前导零和纯文本公式，忽略虚高dimension/filter声明", () => {
    const result = mapped(
      workbook(
        header + dataRow(8).replace("成交金额", "001成交金额"),
        '<autoFilter ref="A1:G1048576"/>',
        '<dimension ref="A1:XFD1048576"/>'
      )
    );
    expect(result.structuralError).toBeUndefined();
    expect(result.issues).toEqual([]);
    expect(result.rows[0]).toMatchObject({
      display_name: "001成交金额",
      business_formula: "=SUM(amount)",
      source: {
        sheet: "指标清单",
        row: 8,
        columns: { domain: { column: 3, address: "C8" } }
      }
    });
  });
  it("实际公式不采信缓存，数值、布尔、错误单元格不转为文本", () => {
    for (const value of [
      '<c r="F2"><f>SUM(A1)</f><v>123</v></c>',
      cell("F2", "123", "n"),
      cell("F2", "1", "b"),
      cell("F2", "#VALUE!", "e")
    ]) {
      const result = mapped(
        workbook(header + dataRow().replace(cell("F2", "=SUM(amount)"), value))
      );
      expect(result.rows).toHaveLength(0);
      expect(result.issues[0]).toMatchObject({
        row: 2,
        column: 6,
        address: "F2"
      });
      expect(result.issues[0].suggestion).toContain("选择性粘贴为值");
    }
  });
  it("显式忽略列里的公式和首行合并不误报，映射区合并阻断", () => {
    const extended = header.replace("</row>", `${cell("H1", "备注")}</row>`);
    const bytes = workbook(
      extended + dataRow(2, '<c r="H2"><f>1+1</f><v>2</v></c>'),
      '<mergeCells><mergeCell ref="H1:I1"/></mergeCells>'
    );
    expect(mapped(bytes).structuralError).toContain("确认忽略");
    expect(mapped(bytes, true).issues).toEqual([]);
    expect(mapped(bytes, true).rows).toHaveLength(1);
    expect(
      mapped(
        workbook(
          header + dataRow(),
          '<mergeCells><mergeCell ref="A1:B1"/></mergeCells>'
        )
      ).structuralError
    ).toContain("合并");
  });
  it("缺失/重复映射拒绝，中文域必须显式规范，不静默进入默认域", () => {
    const sheet = selected(
      workbook(header + dataRow().replace(">sales<", ">财务<"))
    );
    const mapping = suggestMapping(sheet);
    expect(
      mapImportSheet(sheet, { ...mapping, domain: mapping.display_name }, true)
        .structuralError
    ).toContain("多个");
    expect(
      mapImportSheet(sheet, { ...mapping, domain: undefined }, true)
        .structuralError
    ).toContain("业务域");
    expect(mapImportSheet(sheet, mapping, true).issues[0]).toMatchObject({
      address: "C2",
      code: "METRIC_SCHEMA_INVALID"
    });
    expect(
      mapImportSheet(sheet, mapping, true, { 财务: "finance" }).rows[0].domain
    ).toBe("finance");
  });
  it("表头为空/重复/合并在映射前即给出结构错误", () => {
    const duplicate = selected(
      workbook(header.replace(">英文标识<", ">指标名称<"))
    );
    expect(mapImportSheet(duplicate, {}, false).structuralError).toContain(
      "表头重复"
    );

    const empty = selected(
      workbook(header.replace(cell("G1", "负责人"), cell("G1", "")))
    );
    expect(mapImportSheet(empty, suggestMapping(empty), false).structuralError).toContain(
      "负责人表头"
    );

    const merged = selected(
      workbook(
        header,
        '<mergeCells><mergeCell ref="A1:B1"/></mergeCells>'
      )
    );
    expect(mapImportSheet(merged, suggestMapping(merged), false).structuralError).toContain(
      "合并"
    );

    // P2-01: 真实 Excel 合并 A1:B1 时 B1 单元格为空，必须精准提示合并范围而非“B1 表头为空”
    const realMergedHeader = selected(
      workbook(
        header.replace(cell("B1", "英文标识"), "") + dataRow(),
        '<mergeCells><mergeCell ref="A1:B1"/></mergeCells>'
      )
    );
    const mergedErr = mapImportSheet(
      realMergedHeader,
      suggestMapping(realMergedHeader),
      false
    ).structuralError;
    expect(mergedErr).toContain("合并");
    expect(mergedErr).toContain("A1:B1");
    expect(mergedErr).not.toContain("B1 表头为空");

    // 对照：普通空列 B1（无合并）仍提示 B1 表头为空
    const plainEmptyB1 = selected(
      workbook(header.replace(cell("B1", "英文标识"), "") + dataRow())
    );
    expect(
      mapImportSheet(plainEmptyB1, suggestMapping(plainEmptyB1), false)
        .structuralError
    ).toContain("B1 表头为空");

    // 对照：数据区合并 E2:F2 提示包含具体合并范围
    const dataMerged = selected(
      workbook(
        header + dataRow(),
        '<mergeCells><mergeCell ref="E2:F2"/></mergeCells>'
      )
    );
    const dataMergedErr = mapImportSheet(
      dataMerged,
      suggestMapping(dataMerged),
      false
    ).structuralError;
    expect(dataMergedErr).toContain("合并");
    expect(dataMergedErr).toContain("E2:F2");
  });
  it("隐藏及筛选范围内隐藏行计入业务数据且源行不压紧", () => {
    const result = mapped(
      workbook(
        header + dataRow(7).replace('r="7"', 'r="7" hidden="1"'),
        '<autoFilter ref="A1:G100"/>'
      )
    );
    expect(result).toMatchObject({
      totalRows: 1,
      hiddenCount: 1,
      filteredCount: 1
    });
    expect(result.rows[0].source.row).toBe(7);
  });
  it("CSV兼容BOM、引号与换行；批内重复的全部行都不能进入有效集合", () => {
    const sheet = parseMetricCsv(
      '\uFEFF指标名称,英文标识,业务域,同义词,口径说明,业务公式,负责人\r\n"成交,金额",revenue,sales,,"已支付\n订单",,张敏\r\n成交额,revenue,sales,,说明,,张敏\r\n'
    ).selectedSheet!;
    const result = mapImportSheet(sheet, suggestMapping(sheet), false);
    expect(result.rows).toHaveLength(0);
    expect(
      result.issues
        .filter((issue) => issue.code === "METRIC_ID_DUPLICATE")
        .map((issue) => issue.row)
    ).toEqual([2, 3]);
    const single = parseMetricCsv(
      '指标名称,业务域,口径说明,负责人\n"成交,金额",sales,"已支付\n订单",张敏'
    ).selectedSheet!;
    expect(
      mapImportSheet(single, suggestMapping(single), false).rows[0].description
    ).toBe("已支付\n订单");
    expect(() => parseMetricCsv('A,B\n"missing')).toThrow("引号未闭合");
  });
  it("类型后缀与实际内容匹配，伪装ZIP、旧格式、加密及非UTF8均可恢复拒绝", () => {
    const zip = zipSync({ "hello.txt": strToU8("hello") });
    expect(
      code(() => parseMetricWorkbook("fake.xlsx", strToU8("A,B\n1,2")))
    ).toBe("METRIC_IMPORT_WORKBOOK_INVALID");
    expect(code(() => parseMetricWorkbook("fake.xlsx", zip))).toBe(
      "METRIC_IMPORT_WORKBOOK_INVALID"
    );
    expect(code(() => parseMetricWorkbook("fake.csv", zip))).toBe(
      "METRIC_IMPORT_FILE_UNSUPPORTED"
    );
    expect(code(() => parseMetricWorkbook("old.xls", new Uint8Array()))).toBe(
      "METRIC_IMPORT_FILE_UNSUPPORTED"
    );
    expect(
      code(() =>
        parseMetricWorkbook(
          "encrypted.xlsx",
          new Uint8Array([0xd0, 0xcf, 0x11, 0xe0])
        )
      )
    ).toBe("METRIC_IMPORT_FILE_ENCRYPTED");
    expect(
      code(() => parseMetricWorkbook("invalid.csv", new Uint8Array([255, 255])))
    ).toBe("METRIC_IMPORT_FILE_UNSUPPORTED");
  });
  it("没有默认指标表时必须选单个可见表，隐藏表不可选", () => {
    const files = unzipSync(workbook(header + dataRow()));
    files["xl/workbook.xml"] = strToU8(
      strFromU8(files["xl/workbook.xml"])
        .replace('name="指标清单"', 'name="旧字典"')
        .replace('name="填写说明"', 'name="填写说明" state="hidden"')
    );
    const bytes = zipSync(files);
    expect(
      parseMetricWorkbook("old.xlsx", bytes).selectedSheet
    ).toBeUndefined();
    expect(
      parseMetricWorkbook("old.xlsx", bytes, "旧字典").selectedSheet?.name
    ).toBe("旧字典");
    expect(() => parseMetricWorkbook("old.xlsx", bytes, "填写说明")).toThrow(
      "可见工作表"
    );
  });
  it("500业务行允许、501行零截断阻断；实际物理行列守范围预算", () => {
    const rows = Array.from({ length: 500 }, (_, index) =>
      dataRow(index + 2).replace("revenue", `revenue_${index}`)
    ).join("");
    expect(mapped(workbook(header + rows)).rows).toHaveLength(500);
    expect(
      mapped(workbook(header + rows + dataRow(502))).structuralError
    ).toContain("500");
    expect(code(() => selected(workbook(header + dataRow(10001))))).toBe(
      "METRIC_IMPORT_LIMIT_EXCEEDED"
    );
    expect(
      code(() =>
        selected(workbook(header + dataRow(2, cell("BM2", "overflow"))))
      )
    ).toBe("METRIC_IMPORT_LIMIT_EXCEEDED");
  });
  it("文件、目录预算及实际解压完整性不能用伪造声明绕过", () => {
    expect(
      code(() =>
        parseMetricWorkbook(
          "large.xlsx",
          new Uint8Array(IMPORT_LIMITS.fileBytes + 1)
        )
      )
    ).toBe("METRIC_IMPORT_LIMIT_EXCEEDED");
    const count = workbook(header + dataRow());
    const view = new DataView(count.buffer, count.byteOffset, count.byteLength);
    view.setUint16(count.length - 14, 1001, true);
    view.setUint16(count.length - 12, 1001, true);
    expect(code(() => selected(count))).toBe("METRIC_IMPORT_LIMIT_EXCEEDED");
    const sizes = workbook(header + dataRow());
    const sizeView = new DataView(
      sizes.buffer,
      sizes.byteOffset,
      sizes.byteLength
    );
    const directory = sizeView.getUint32(sizes.length - 6, true);
    const local = sizeView.getUint32(directory + 42, true);
    sizeView.setUint32(directory + 24, 1, true);
    sizeView.setUint32(local + 22, 1, true);
    expect(code(() => selected(sizes))).toBe("METRIC_IMPORT_WORKBOOK_INVALID");
    expect(
      code(() =>
        assertImportRequestBudget({
          rows: [],
          previewToken: "x".repeat(IMPORT_LIMITS.jsonBytes)
        })
      )
    ).toBe("METRIC_IMPORT_LIMIT_EXCEEDED");
  });
  it("DOCTYPE实体拒绝，不发起外链，sharedStrings注音不混入业务值", () => {
    const files = unzipSync(workbook(header + dataRow()));
    files["xl/worksheets/sheet1.xml"] = strToU8(
      strFromU8(files["xl/worksheets/sheet1.xml"]).replace(
        "<worksheet",
        '<!DOCTYPE worksheet [<!ENTITY x SYSTEM "https://example.invalid/secret">]><worksheet'
      )
    );
    expect(code(() => selected(zipSync(files)))).toBe(
      "METRIC_IMPORT_WORKBOOK_INVALID"
    );
    const valid = unzipSync(
      workbook(
        header + dataRow().replace(cell("A2", "成交金额"), cell("A2", "0", "s"))
      )
    );
    valid["xl/_rels/workbook.xml.rels"] = strToU8(
      strFromU8(valid["xl/_rels/workbook.xml.rels"]).replace(
        "</Relationships>",
        '<Relationship Id="rId4" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/sharedStrings" Target="sharedStrings.xml"/></Relationships>'
      )
    );
    valid["xl/sharedStrings.xml"] = strToU8(
      '<sst xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main"><si><t>成交金额</t><rPh sb="0" eb="4"><t>chengjiao</t></rPh></si></sst>'
    );
    expect(mapped(zipSync(valid)).rows[0].display_name).toBe("成交金额");
  });
  it("XML扫描节点预算跨工作簿和共享字符串累积，不按条目重置", () => {
    const files = unzipSync(workbook(header + dataRow()));
    files["xl/workbook.xml"] = strToU8(
      strFromU8(files["xl/workbook.xml"]).replace(
        "</workbook>",
        `<definedNames>${"<definedName/>".repeat(320000)}</definedNames></workbook>`
      )
    );
    files["xl/_rels/workbook.xml.rels"] = strToU8(
      strFromU8(files["xl/_rels/workbook.xml.rels"]).replace(
        "</Relationships>",
        '<Relationship Id="rId4" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/sharedStrings" Target="sharedStrings.xml"/></Relationships>'
      )
    );
    files["xl/sharedStrings.xml"] = strToU8(
      `<sst xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main">${"<x/>".repeat(320000)}</sst>`
    );
    expect(code(() => selected(zipSync(files)))).toBe(
      "METRIC_IMPORT_LIMIT_EXCEEDED"
    );
  });
  it("内容指纹无Secure Context前置，内容变化改变身份", () => {
    expect(importContentFingerprint(strToU8("same"))).toBe(
      importContentFingerprint(strToU8("same"))
    );
    expect(importContentFingerprint(strToU8("same"))).not.toBe(
      importContentFingerprint(strToU8("changed"))
    );
  });
});
