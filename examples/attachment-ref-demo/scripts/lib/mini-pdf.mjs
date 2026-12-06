// REQ-0201 T4 — 最小 PDF 生成器（Type0 复合字体 + Identity-H + ToUnicode CMap）。
// 仅依赖 node 内置模块；不嵌入字体文件（字形渲染交由查看器字体替换，
// 但文本抽取层依赖 ToUnicode，pdftotext / pypdf 可还原全角文本）。
// 输出逐字节确定：无日期、无随机 ID。

function toUtf16Units(text) {
  // CID = UTF-16 code unit（BMP 内即码点）；冻结文本均为 BMP。
  const units = [];
  for (let i = 0; i < text.length; i += 1) {
    units.push(text.charCodeAt(i));
  }
  return units;
}

function hexOfUnits(units) {
  return units.map((u) => u.toString(16).padStart(4, "0")).join("").toUpperCase();
}

function buildToUnicodeCMap(usedUnits) {
  const sorted = [...new Set(usedUnits)].sort((a, b) => a - b);
  const lines = [];
  lines.push("/CIDInit /ProcSet findresource begin");
  lines.push("12 dict begin");
  lines.push("begincmap");
  lines.push("/CIDSystemInfo << /Registry (Adobe) /Ordering (UCS) /Supplement 0 >> def");
  lines.push("/CMapName /LucyFixture-UTF16 def");
  lines.push("/CMapType 2 def");
  lines.push("1 begincodespacerange");
  lines.push("<0000> <FFFF>");
  lines.push("endcodespacerange");
  const chunkSize = 100;
  for (let i = 0; i < sorted.length; i += chunkSize) {
    const chunk = sorted.slice(i, i + chunkSize);
    lines.push(`${chunk.length} beginbfchar`);
    for (const unit of chunk) {
      const hex = unit.toString(16).padStart(4, "0").toUpperCase();
      lines.push(`<${hex}> <${hex}>`);
    }
    lines.push("endbfchar");
  }
  lines.push("endcmap");
  lines.push("CMapName currentdict /CMap defineresource pop");
  lines.push("end");
  lines.push("end");
  return lines.join("\n");
}

/**
 * @param {string[]} lines 文本行（UTF-8，BMP 字符）
 * @param {{ title?: string, fontSize?: number, leading?: number }} [opts]
 * @returns {Buffer}
 */
export function buildPdf(lines, opts = {}) {
  const fontSize = opts.fontSize ?? 14;
  const leading = opts.leading ?? Math.round(fontSize * 1.6);
  const title = opts.title ?? "Lucy Attachment Fixture";

  const allUnits = [];
  const lineHex = lines.map((line) => {
    const units = toUtf16Units(line);
    allUnits.push(...units);
    return hexOfUnits(units);
  });

  const contentLines = ["BT", `/F1 ${fontSize} Tf`, "72 780 Td", `${leading} TL`];
  lineHex.forEach((hex, index) => {
    if (index > 0) contentLines.push("T*");
    contentLines.push(`<${hex}> Tj`);
  });
  contentLines.push("ET");
  const content = contentLines.join("\n");

  const cmap = buildToUnicodeCMap(allUnits);
  const titleHex = hexOfUnits(toUtf16Units(title));

  const objects = [
    "<< /Type /Catalog /Pages 2 0 R >>",
    "<< /Type /Pages /Kids [3 0 R] /Count 1 >>",
    "<< /Type /Page /Parent 2 0 R /MediaBox [0 0 595 842] " +
      "/Resources << /Font << /F1 4 0 R >> >> /Contents 7 0 R >>",
    "<< /Type /Font /Subtype /Type0 /BaseFont /LucyFixtureSans /Encoding /Identity-H " +
      "/DescendantFonts [5 0 R] /ToUnicode 8 0 R >>",
    "<< /Type /Font /Subtype /CIDFontType2 /BaseFont /LucyFixtureSans " +
      "/CIDSystemInfo << /Registry (Adobe) /Ordering (Identity) /Supplement 0 >> " +
      "/FontDescriptor 6 0 R /DW 500 /CIDToGIDMap /Identity >>",
    "<< /Type /FontDescriptor /FontName /LucyFixtureSans /Flags 32 " +
      "/FontBBox [0 -200 1000 900] /ItalicAngle 0 /Ascent 800 /Descent -200 /CapHeight 700 /StemV 80 >>",
    `<< /Length ${Buffer.byteLength(content, "utf8")} >>\nstream\n${content}\nendstream`,
    `<< /Length ${Buffer.byteLength(cmap, "utf8")} >>\nstream\n${cmap}\nendstream`,
    `<< /Producer (LucyAttachmentFixture 1.0) /Title <${titleHex}> >>`
  ];

  const parts = ["%PDF-1.4\n%\xE2\xE3\xCF\xD3\n"];
  const offsets = [];
  let cursor = Buffer.byteLength(parts[0], "latin1");
  objects.forEach((body, index) => {
    const chunk = `${index + 1} 0 obj\n${body}\nendobj\n`;
    offsets.push(cursor);
    cursor += Buffer.byteLength(chunk, "latin1");
    parts.push(chunk);
  });

  const xrefStart = cursor;
  const xrefLines = ["xref", `0 ${objects.length + 1}`, "0000000000 65535 f "];
  for (const off of offsets) {
    xrefLines.push(`${String(off).padStart(10, "0")} 00000 n `);
  }
  parts.push(xrefLines.join("\n") + "\n");
  parts.push(
    `trailer\n<< /Size ${objects.length + 1} /Root 1 0 R /Info 9 0 R >>\nstartxref\n${xrefStart}\n%%EOF\n`
  );
  return Buffer.from(parts.join(""), "latin1");
}

/**
 * 依赖无关的简易文本还原：读本生成器产物中的内容流 hex 串并解码为 UTF-16BE。
 * 仅用于单测 round-trip（解析器正确性的交叉验证由 pypdf/pdftotext 做一次人工执行）。
 */
export function extractTextFromMiniPdf(buf) {
  const text = buf.toString("latin1");
  const match = text.match(/stream\n(BT[\s\S]*?)\nendstream/);
  if (!match) throw new Error("content stream not found");
  const hexes = [...match[1].matchAll(/<([0-9A-Fa-f]+)> Tj/g)].map((m) => m[1]);
  return hexes.map((hex) => {
    const bytes = Buffer.from(hex, "hex");
    let out = "";
    for (let i = 0; i + 1 < bytes.length; i += 2) {
      out += String.fromCharCode(bytes.readUInt16BE(i));
    }
    return out;
  });
}
