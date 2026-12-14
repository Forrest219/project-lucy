import { Inflate, strToU8, zipSync } from "fflate";
import { SaxesParser, type SaxesTagPlain } from "saxes";
import {
  IMPORT_FIELDS,
  IMPORT_LIMITS,
  cellCoordinate,
  columnLabel,
  importError,
  MetricImportError,
  parseMetricCsv,
  type ImportCell,
  type ImportSheet,
  type ImportSheetData,
  type ImportWorkbook
} from "./metric-import";

type ZipEntry = {
  name: string;
  method: number;
  flags: number;
  size: number;
  compressed: number;
  crc: number;
  start: number;
  end: number;
};
type XmlHandlers = {
  open?: (tag: SaxesTagPlain) => void;
  text?: (text: string) => void;
  close?: (name: string) => void;
};
const XML_MAIN = "http://schemas.openxmlformats.org/spreadsheetml/2006/main";
const OFFICE_REL =
  "http://schemas.openxmlformats.org/officeDocument/2006/relationships";
const decoder = () => new TextDecoder("utf-8", { fatal: true });
const local = (name: string) => name.split(":").at(-1)!;
const attr = (tag: SaxesTagPlain, name: string) =>
  String(tag.attributes[name] ?? "");
const invalid = (
  message = "工作簿结构损坏或不是受支持的原生 Excel 文件，请另存为 .xlsx 或下载模板重填。"
) => importError("METRIC_IMPORT_WORKBOOK_INVALID", message);
const crcTable = Array.from({ length: 256 }, (_, value) => {
  let n = value;
  for (let bit = 0; bit < 8; bit += 1)
    n = n & 1 ? 0xedb88320 ^ (n >>> 1) : n >>> 1;
  return n >>> 0;
});
function updateCrc(crc: number, bytes: Uint8Array): number {
  for (const byte of bytes) crc = crcTable[(crc ^ byte) & 255] ^ (crc >>> 8);
  return crc >>> 0;
}
function zipDirectory(bytes: Uint8Array): Map<string, ZipEntry> {
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  const u16 = (offset: number) => view.getUint16(offset, true);
  const u32 = (offset: number) => view.getUint32(offset, true);
  if (bytes.length < 22 || u32(0) !== 0x04034b50) invalid();
  let eocd = -1;
  for (
    let index = bytes.length - 22;
    index >= Math.max(0, bytes.length - 22 - 65535);
    index -= 1
  )
    if (
      u32(index) === 0x06054b50 &&
      index + 22 + u16(index + 20) === bytes.length
    ) {
      eocd = index;
      break;
    }
  if (eocd < 0) invalid();
  const count = u16(eocd + 10);
  const offset = u32(eocd + 16);
  const size = u32(eocd + 12);
  if (
    u16(eocd + 4) ||
    u16(eocd + 6) ||
    u16(eocd + 8) !== count ||
    count === 0xffff ||
    offset === 0xffffffff ||
    size === 0xffffffff
  )
    invalid("不支持分卷或 ZIP64 工作簿，请另存为普通 .xlsx 模板后重试。");
  if (count > IMPORT_LIMITS.entries)
    importError(
      "METRIC_IMPORT_LIMIT_EXCEEDED",
      "工作簿 ZIP 条目超过 1000 项，请拆分或复制数据到模板。",
      "entries"
    );
  if (offset + size !== eocd) invalid();
  const entries = new Map<string, ZipEntry>();
  let position = offset;
  let expanded = 0;
  for (let index = 0; index < count; index += 1) {
    if (position + 46 > eocd || u32(position) !== 0x02014b50) invalid();
    const flags = u16(position + 8);
    const method = u16(position + 10);
    const crc = u32(position + 16);
    const compressed = u32(position + 20);
    const declared = u32(position + 24);
    const nameSize = u16(position + 28);
    const extraSize = u16(position + 30);
    const commentSize = u16(position + 32);
    const disk = u16(position + 34);
    const localOffset = u32(position + 42);
    if (flags & 1 || flags & 64)
      importError(
        "METRIC_IMPORT_FILE_ENCRYPTED",
        "工作簿已加密，请移除密码并另存为 .xlsx 后重试。"
      );
    if (
      disk ||
      ![0, 8].includes(method) ||
      declared === 0xffffffff ||
      compressed === 0xffffffff ||
      localOffset === 0xffffffff
    )
      invalid();
    if (position + 46 + nameSize + extraSize + commentSize > eocd) invalid();
    let name: string;
    try {
      name = decoder().decode(
        bytes.subarray(position + 46, position + 46 + nameSize)
      );
    } catch {
      invalid();
    }
    if (
      !name! ||
      name!.includes("\0") ||
      name!.includes("\\") ||
      name!.startsWith("/") ||
      name!.split("/").some((part) => part === ".." || part === ".") ||
      entries.has(name!)
    )
      invalid();
    if (
      localOffset + 30 > offset ||
      u32(localOffset) !== 0x04034b50 ||
      u16(localOffset + 6) !== flags ||
      u16(localOffset + 8) !== method
    )
      invalid();
    const localNameSize = u16(localOffset + 26);
    const localExtraSize = u16(localOffset + 28);
    if (localOffset + 30 + localNameSize + localExtraSize > offset) invalid();
    if (
      decoder().decode(
        bytes.subarray(localOffset + 30, localOffset + 30 + localNameSize)
      ) !== name!
    )
      invalid();
    if (
      !(flags & 8) &&
      (u32(localOffset + 14) !== crc ||
        u32(localOffset + 18) !== compressed ||
        u32(localOffset + 22) !== declared)
    )
      invalid();
    const start = localOffset + 30 + localNameSize + localExtraSize;
    const end = start + compressed;
    if (end > offset || end < start) invalid();
    expanded += declared;
    if (expanded > IMPORT_LIMITS.expandedBytes)
      importError(
        "METRIC_IMPORT_LIMIT_EXCEEDED",
        "工作簿声明展开大小超过 50 MiB，请拆分或复制数据到模板。",
        "expandedBytes"
      );
    entries.set(name!, {
      name: name!,
      method,
      flags,
      size: declared,
      compressed,
      crc,
      start,
      end
    });
    position += 46 + nameSize + extraSize + commentSize;
  }
  if (position !== eocd) invalid();
  const ranges = [...entries.values()].sort((a, b) => a.start - b.start);
  for (let index = 1; index < ranges.length; index += 1)
    if (ranges[index].start < ranges[index - 1].end) invalid();
  if (!entries.has("[Content_Types].xml") || !entries.has("_rels/.rels"))
    invalid();
  if ([...entries.keys()].some((name) => /vbaProject\.bin$/i.test(name)))
    importError(
      "METRIC_IMPORT_FILE_UNSUPPORTED",
      "不支持含宏的工作簿，请另存为不含宏的 .xlsx 模板。"
    );
  return entries;
}
function resolvedPath(base: string, target: string): string {
  if (!target || target.includes("\\") || /[?#]|^[a-z]+:/i.test(target))
    invalid("工作簿关系路径无效，请另存为 .xlsx 后重试。");
  const parts = (
    target.startsWith("/")
      ? target.slice(1)
      : `${base.slice(0, base.lastIndexOf("/") + 1)}${target}`
  ).split("/");
  const result: string[] = [];
  for (const part of parts) {
    if (part === "..") {
      if (!result.length) invalid();
      result.pop();
    } else if (part && part !== ".") result.push(part);
  }
  return result.join("/");
}
function relationPath(path: string): string {
  const split = path.lastIndexOf("/");
  return `${path.slice(0, split + 1)}_rels/${path.slice(split + 1)}.rels`;
}

export function parseMetricWorkbook(
  fileName: string,
  bytes: Uint8Array,
  selectedName?: string
): ImportWorkbook {
  if (bytes.byteLength > IMPORT_LIMITS.fileBytes)
    importError(
      "METRIC_IMPORT_LIMIT_EXCEEDED",
      "文件超过 10 MiB 上限，请拆小工作簿后重新导入。",
      "fileBytes"
    );
  if (/\.csv$/i.test(fileName)) {
    let text: string;
    try {
      text = decoder().decode(bytes);
    } catch {
      return importError(
        "METRIC_IMPORT_FILE_UNSUPPORTED",
        "CSV 需使用 UTF-8 编码，请另存为 UTF-8 CSV 或使用 Excel 模板。"
      );
    }
    return parseMetricCsv(text);
  }
  if (!/\.xlsx$/i.test(fileName))
    importError(
      "METRIC_IMPORT_FILE_UNSUPPORTED",
      "仅支持原生 .xlsx 与 UTF-8 CSV；请另存为 .xlsx 或下载 Excel 指标模板重填。"
    );
  if (bytes[0] === 0xd0 && bytes[1] === 0xcf)
    importError(
      "METRIC_IMPORT_FILE_ENCRYPTED",
      "该文件可能已加密或使用旧版格式，请移除密码并另存为 .xlsx 后重试。"
    );
  const entries = zipDirectory(bytes);
  let actualBytes = 0;
  let scanNodes = 0;
  function xml(path: string, handlers: XmlHandlers) {
    const entry = entries.get(path);
    if (!entry) invalid();
    const parser = new SaxesParser({ xmlns: false });
    const textDecoder = decoder();
    let depth = 0;
    let produced = 0;
    let crc = 0xffffffff;
    parser.on("doctype", () =>
      invalid("工作簿包含不受支持的 XML 实体声明，请另存为模板后重试。")
    );
    parser.on("error", () => invalid());
    parser.on("opentag", (tag) => {
      scanNodes += 1;
      depth += 1;
      if (scanNodes > IMPORT_LIMITS.nodes || depth > 256)
        importError(
          "METRIC_IMPORT_LIMIT_EXCEEDED",
          "工作簿扫描节点超过上限，请拆分或复制数据到模板。",
          "nodes"
        );
      handlers.open?.(tag);
    });
    parser.on("text", (text) => handlers.text?.(text));
    parser.on("cdata", (text) => handlers.text?.(text));
    parser.on("closetag", (tag) => {
      handlers.close?.(local(tag.name));
      depth -= 1;
    });
    const output = (chunk: Uint8Array, final: boolean) => {
      actualBytes += chunk.byteLength;
      produced += chunk.byteLength;
      if (actualBytes > IMPORT_LIMITS.expandedBytes)
        importError(
          "METRIC_IMPORT_LIMIT_EXCEEDED",
          "工作簿实际展开大小超过 50 MiB，请拆分后重试。",
          "actualExpandedBytes"
        );
      if (produced > entry!.size)
        invalid("工作簿实际解压大小与目录不一致，请重新另存为 .xlsx。");
      crc = updateCrc(crc, chunk);
      parser.write(textDecoder.decode(chunk, { stream: !final }));
      if (final) parser.close();
    };
    if (entry!.method === 0) {
      for (let offset = entry!.start; offset < entry!.end; offset += 1024)
        output(
          bytes.subarray(offset, Math.min(offset + 1024, entry!.end)),
          offset + 1024 >= entry!.end
        );
      if (!entry!.compressed) output(new Uint8Array(), true);
    } else {
      const inflater = new Inflate(output);
      for (let offset = entry!.start; offset < entry!.end; offset += 1024)
        inflater.push(
          bytes.subarray(offset, Math.min(offset + 1024, entry!.end)),
          offset + 1024 >= entry!.end
        );
      if (!entry!.compressed) invalid();
    }
    if (produced !== entry!.size || (crc ^ 0xffffffff) >>> 0 !== entry!.crc)
      invalid("工作簿内容校验失败，请重新另存为 .xlsx。");
  }
  const relationships = (path: string) => {
    const result: Array<{ id: string; type: string; target: string }> = [];
    xml(path, {
      open: (tag) => {
        if (
          local(tag.name) === "Relationship" &&
          attr(tag, "TargetMode") !== "External"
        )
          result.push({
            id: attr(tag, "Id"),
            type: attr(tag, "Type"),
            target: attr(tag, "Target")
          });
      }
    });
    return result;
  };
  const packageRelations = relationships("_rels/.rels");
  const office = packageRelations.find(
    (relation) =>
      relation.type === `${OFFICE_REL}/officeDocument` ||
      relation.type.endsWith("/officeDocument")
  );
  if (!office) invalid();
  const workbookPath = resolvedPath("", office!.target);
  let workbookContentType = "";
  xml("[Content_Types].xml", {
    open: (tag) => {
      if (
        local(tag.name) === "Override" &&
        attr(tag, "PartName").replace(/^\//, "") === workbookPath
      )
        workbookContentType = attr(tag, "ContentType");
    }
  });
  if (
    workbookContentType !==
    "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet.main+xml"
  )
    importError(
      "METRIC_IMPORT_FILE_UNSUPPORTED",
      "文件不是普通 .xlsx 工作簿，请另存为不含宏的 Excel 指标模板。"
    );
  const bookRelations = relationships(relationPath(workbookPath));
  const rawSheets: Array<{ id: string; name: string; hidden: boolean }> = [];
  xml(workbookPath, {
    open: (tag) => {
      if (local(tag.name) === "sheet") {
        const id =
          attr(tag, "r:id") ||
          Object.entries(tag.attributes).find(([key]) =>
            key.endsWith(":id")
          )?.[1] ||
          "";
        rawSheets.push({
          id: String(id),
          name: attr(tag, "name"),
          hidden: ["hidden", "veryHidden"].includes(attr(tag, "state"))
        });
      }
    }
  });
  const sheets: ImportSheet[] = rawSheets.map((sheet) => {
    const relation = bookRelations.find(
      (value) => value.id === sheet.id && value.type.endsWith("/worksheet")
    );
    if (!sheet.name || !relation) invalid();
    return {
      name: sheet.name,
      path: resolvedPath(workbookPath, relation!.target),
      hidden: sheet.hidden
    };
  });
  if (!sheets.some((sheet) => !sheet.hidden))
    invalid("工作簿没有可见工作表，请显示需要的数据表或复制数据到模板。");
  const target = selectedName
    ? sheets.find((sheet) => !sheet.hidden && sheet.name === selectedName)
    : sheets.find((sheet) => !sheet.hidden && sheet.name === "指标清单");
  if (selectedName && !target)
    invalid("所选工作表不可用，请重新选择一个可见工作表。");
  if (!target) return { kind: "xlsx", sheets };
  const sharedStrings: string[] = [];
  const shared = bookRelations.find((relation) =>
    relation.type.endsWith("/sharedStrings")
  );
  if (shared) {
    let inItem = false;
    let inText = false;
    let phoneticDepth = 0;
    let item = "";
    xml(resolvedPath(workbookPath, shared.target), {
      open: (tag) => {
        const name = local(tag.name);
        if (name === "rPh") phoneticDepth += 1;
        if (name === "si") {
          inItem = true;
          item = "";
        } else if (name === "t" && inItem) inText = true;
      },
      text: (text) => {
        if (inText && !phoneticDepth) item += text;
      },
      close: (name) => {
        if (name === "rPh") phoneticDepth -= 1;
        if (name === "t") inText = false;
        else if (name === "si") {
          sharedStrings.push(item);
          inItem = false;
        }
      }
    });
  }
  const data: ImportSheetData = {
    name: target.name,
    cells: [],
    merges: [],
    hiddenRows: [],
    filteredRows: [],
    hasFilter: false
  };
  const coordinates = new Set<string>();
  let current: {
    address: string;
    row: number;
    column: number;
    type: string;
    value: string;
    formula: boolean;
  } | null = null;
  let inValue = false;
  let inText = false;
  let phoneticDepth = 0;
  let rowNumber = 0;
  let inferredColumn = 0;
  let filterRange: { first: number; last: number } | null = null;
  xml(target.path, {
    open: (tag) => {
      const name = local(tag.name);
      if (name === "rPh") phoneticDepth += 1;
      if (name === "row") {
        rowNumber = attr(tag, "r") ? Number(attr(tag, "r")) : rowNumber + 1;
        inferredColumn = 0;
        if (
          !Number.isInteger(rowNumber) ||
          rowNumber < 1 ||
          rowNumber > IMPORT_LIMITS.physicalRows
        )
          importError(
            "METRIC_IMPORT_LIMIT_EXCEEDED",
            "工作表实际行超过 10000 行，请拆分或复制数据到模板。",
            "physicalRows"
          );
        if (attr(tag, "hidden") === "1" || attr(tag, "hidden") === "true")
          data.hiddenRows.push(rowNumber);
      } else if (name === "c") {
        if (current) invalid();
        const coordinate = attr(tag, "r")
          ? cellCoordinate(attr(tag, "r"))
          : { row: rowNumber, column: inferredColumn + 1 };
        if (coordinate.column > IMPORT_LIMITS.columns)
          importError(
            "METRIC_IMPORT_LIMIT_EXCEEDED",
            "工作表实际列超过 64 列，请复制需要的数据到模板。",
            "coordinates"
          );
        if (coordinate.row !== rowNumber || coordinate.column < 1) invalid();
        inferredColumn = coordinate.column;
        const address = `${columnLabel(coordinate.column)}${coordinate.row}`;
        if (coordinates.has(address))
          invalid("工作表中存在重复单元格地址，请另存为模板后重试。");
        coordinates.add(address);
        current = {
          ...coordinate,
          address,
          type: attr(tag, "t"),
          value: "",
          formula: false
        };
      } else if (name === "f" && current) current.formula = true;
      else if (name === "v" && current) inValue = true;
      else if (name === "t" && current) inText = true;
      else if (name === "mergeCell") {
        const range = attr(tag, "ref").split(":");
        const from = cellCoordinate(range[0]);
        const to = cellCoordinate(range[1] ?? range[0]);
        data.merges.push({
          fromRow: from.row,
          toRow: to.row,
          fromColumn: from.column,
          toColumn: to.column
        });
      } else if (name === "autoFilter") {
        data.hasFilter = true;
        const range = attr(tag, "ref").split(":");
        if (range[0]) {
          const from = /^(?:[A-Z]+)([1-9][0-9]*)$/i.exec(range[0]);
          const to = /^(?:[A-Z]+)([1-9][0-9]*)$/i.exec(range[1] ?? range[0]);
          if (!from || !to) invalid();
          filterRange = { first: Number(from![1]), last: Number(to![1]) };
        }
      }
    },
    text: (text) => {
      if (current && (inValue || inText) && !phoneticDepth)
        current.value += text;
    },
    close: (name) => {
      if (name === "rPh") phoneticDepth -= 1;
      if (name === "v") inValue = false;
      if (name === "t") inText = false;
      if (name !== "c" || !current) return;
      let value = current.value;
      let kind: ImportCell["kind"] = !value
        ? "blank"
        : ["inlineStr", "str", "s"].includes(current.type)
          ? "text"
          : current.type === "b"
            ? "boolean"
            : current.type === "e"
              ? "error"
              : "number";
      if (current.type === "s") {
        const sharedIndex = Number(value);
        if (
          !/^\d+$/.test(value) ||
          !Number.isSafeInteger(sharedIndex) ||
          sharedIndex >= sharedStrings.length
        )
          invalid();
        value = sharedStrings[sharedIndex];
        kind = value ? "text" : "blank";
      }
      if (current.type === "e") kind = "error";
      if (current.formula) kind = "formula";
      data.cells.push({
        row: current.row,
        column: current.column,
        address: current.address,
        value,
        kind
      });
      current = null;
    }
  });
  if (filterRange) {
    const range = filterRange as { first: number; last: number };
    data.filteredRows = data.hiddenRows.filter(
      (row) => row > range.first && row <= range.last
    );
  }
  return { kind: "xlsx", sheets, selectedSheet: data };
}

const escapeXml = (value: string) =>
  value.replace(
    /[<>&"']/g,
    (character) =>
      ({
        "<": "&lt;",
        ">": "&gt;",
        "&": "&amp;",
        '"': "&quot;",
        "'": "&apos;"
      })[character]!
  );
export function buildMetricXlsxTemplate(
  domains: Array<{ domain: string; display_name: string }> = []
): Uint8Array {
  const textCell = (value: string, column: number, row: number) =>
    `<c r="${columnLabel(column)}${row}" s="1" t="inlineStr"><is><t xml:space="preserve">${escapeXml(value)}</t></is></c>`;
  const header = `<row r="1">${IMPORT_FIELDS.map((field, index) => textCell(field.label, index + 1, 1)).join("")}</row>`;
  const instructions = [
    "填写说明",
    "在指标清单工作表的第1行保留七列表头，从第2行起填写；单次最多500行。",
    "必填：指标名称、业务域、口径说明、负责人。英文标识留空会生成，导入前需核对。",
    "业务域使用合法技术标识，例如 sales；小写字母开头，仅含小写字母、数字、下划线或连字符。",
    "所有填写区域均使用文本格式，保留前导零。实际Excel公式不接受；请复制后选择性粘贴为值并按文本模板校验。",
    "同义词可使用中英文逗号或分号分隔；业务公式可以填写纯文本 =SUM(...)，不会执行。",
    "只导入明确选择的一个可见工作表；隐藏和筛选行中的非空指标也会导入，不需要的行请先删除。",
    "新建均为草稿、未绑表；已认证和已废弃指标始终受保护。",
    `当前业务域：${domains.length ? domains.map((domain) => `${domain.domain}（${domain.display_name}）`).join("；") : "例如 sales（销售），也可明确填写合法的新标识"}`
  ];
  const files = {
    "[Content_Types].xml": `<?xml version="1.0" encoding="UTF-8"?><Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"><Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/><Default Extension="xml" ContentType="application/xml"/><Override PartName="/xl/workbook.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.sheet.main+xml"/><Override PartName="/xl/worksheets/sheet1.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.worksheet+xml"/><Override PartName="/xl/worksheets/sheet2.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.worksheet+xml"/><Override PartName="/xl/styles.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.styles+xml"/></Types>`,
    "_rels/.rels": `<?xml version="1.0" encoding="UTF-8"?><Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="${OFFICE_REL}/officeDocument" Target="xl/workbook.xml"/></Relationships>`,
    "xl/workbook.xml": `<?xml version="1.0" encoding="UTF-8"?><workbook xmlns="${XML_MAIN}" xmlns:r="${OFFICE_REL}"><sheets><sheet name="指标清单" sheetId="1" r:id="rId1"/><sheet name="填写说明" sheetId="2" r:id="rId2"/></sheets></workbook>`,
    "xl/_rels/workbook.xml.rels": `<?xml version="1.0" encoding="UTF-8"?><Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="${OFFICE_REL}/worksheet" Target="worksheets/sheet1.xml"/><Relationship Id="rId2" Type="${OFFICE_REL}/worksheet" Target="worksheets/sheet2.xml"/><Relationship Id="rId3" Type="${OFFICE_REL}/styles" Target="styles.xml"/></Relationships>`,
    "xl/styles.xml": `<?xml version="1.0" encoding="UTF-8"?><styleSheet xmlns="${XML_MAIN}"><fonts count="1"><font><sz val="11"/><name val="Calibri"/></font></fonts><fills count="2"><fill><patternFill patternType="none"/></fill><fill><patternFill patternType="gray125"/></fill></fills><borders count="1"><border/></borders><cellStyleXfs count="1"><xf numFmtId="0" fontId="0" fillId="0" borderId="0"/></cellStyleXfs><cellXfs count="2"><xf numFmtId="0" fontId="0" fillId="0" borderId="0" xfId="0"/><xf numFmtId="49" fontId="0" fillId="0" borderId="0" xfId="0" applyNumberFormat="1"/></cellXfs></styleSheet>`,
    "xl/worksheets/sheet1.xml": `<?xml version="1.0" encoding="UTF-8"?><worksheet xmlns="${XML_MAIN}"><sheetViews><sheetView workbookViewId="0"><pane ySplit="1" topLeftCell="A2" state="frozen"/></sheetView></sheetViews><cols><col min="1" max="7" width="25" style="1" customWidth="1"/></cols><sheetData>${header}</sheetData></worksheet>`,
    "xl/worksheets/sheet2.xml": `<?xml version="1.0" encoding="UTF-8"?><worksheet xmlns="${XML_MAIN}"><cols><col min="1" max="1" width="110" customWidth="1"/></cols><sheetData>${instructions.map((text, index) => `<row r="${index + 1}">${textCell(text, 1, index + 1)}</row>`).join("")}</sheetData></worksheet>`
  };
  return zipSync(
    Object.fromEntries(
      Object.entries(files).map(([path, text]) => [path, strToU8(text)])
    ),
    { level: 6 }
  );
}

export function importFailure(error: unknown): {
  code: string;
  message: string;
  limitKind?: string;
} {
  return error instanceof MetricImportError
    ? { code: error.code, message: error.message, limitKind: error.limitKind }
    : {
        code: "METRIC_IMPORT_WORKBOOK_INVALID",
        message:
          "无法解析工作簿，请另存为 .xlsx 或下载 Excel 指标模板重填后重试。"
      };
}
