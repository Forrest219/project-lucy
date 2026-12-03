import { readFile } from "node:fs/promises";
import path from "node:path";
import { Document, isMap, parseDocument } from "yaml";
import type { Measure, Segment } from "./model";
import { assertReadable } from "./fs-safe";
import { loadContentPaths } from "./paths";

export type OverlayUpdate = {
  grain?: string[];
  measures?: Measure[];
  segments?: Segment[];
};

export type OverlayPreview = {
  relPath: string;
  oldText: string;
  proposedText: string;
};

function emptyMap(doc: Document): Document["contents"] {
  return doc.createNode({}) as unknown as Document["contents"];
}

async function readOverlayText(projectRoot: string, relPath: string): Promise<string> {
  try {
    const paths = await loadContentPaths();
    const absPath = await assertReadable(paths, projectRoot, relPath);
    return await readFile(absPath, "utf8");
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === "ENOENT") {
      return "";
    }
    throw error;
  }
}

export function serializeOverlay(doc: Document): string {
  return doc.toString({ lineWidth: 0 });
}

export function applyOverlayUpdate(doc: Document, table: string, update: OverlayUpdate): Document {
  if (!isMap(doc.contents)) {
    doc.contents = emptyMap(doc);
  }
  doc.set("name", table);
  if (update.grain) {
    doc.set("grain", update.grain);
  }
  if (update.measures) {
    doc.set("measures", update.measures);
  }
  if (update.segments) {
    doc.set("segments", update.segments);
  }
  return doc;
}

function stableJson(value: unknown): string {
  return JSON.stringify(value ?? null);
}

/**
 * REQ-0173 T07 — Overlay 文本 → Document 的**唯一**解析实现。
 *
 * 语义容忍：空文本或非 Map 的根节点归一化为空 Map（与历史 `parseOverlay` 一致），
 * 不校验 `doc.errors`——调用方若需要严格语法错误须另行检查（错误消息与
 * `readCatalogYaml(..., {json:true})` 同款 `prettyErrors`）。
 */
export function parseOverlayDocument(text: string): Document {
  const doc = parseDocument(text || "", { prettyErrors: true }) as Document;
  if (!isMap(doc.contents)) {
    doc.contents = emptyMap(doc);
  }
  return doc;
}

/**
 * REQ-0173 T07 — 在**已解析的基线文档**上计算一次 Overlay 更新提议。
 *
 * 与历史 `previewOverlayUpdate` 的更新／比较逻辑完全一致：先克隆基线再
 * `applyOverlayUpdate`——基线文档绝不被修改（各目标可共享同一份阶段基线）；
 * 更新键为空或更新后内容与基线等价时返回 `null`（不登记提议）。
 */
export function proposeOverlayUpdateFromDocument(
  base: Document,
  table: string,
  update: OverlayUpdate
): { doc: Document; proposedText: string } | null {
  if (!update.grain && !update.measures && !update.segments) {
    return null;
  }
  const draft = base.clone();
  const before = stableJson(base.toJSON());
  applyOverlayUpdate(draft, table, update);
  if (stableJson(draft.toJSON()) === before) {
    return null;
  }
  return { doc: draft, proposedText: serializeOverlay(draft) };
}

export async function previewOverlayUpdate(projectRoot: string, conn: string, table: string, update: OverlayUpdate): Promise<OverlayPreview | null> {
  if (!update.grain && !update.measures && !update.segments) {
    return null;
  }
  const relPath = path.posix.join("semantic-layer", conn, `${table}.yaml`);
  const oldText = await readOverlayText(projectRoot, relPath);
  const proposal = proposeOverlayUpdateFromDocument(parseOverlayDocument(oldText), table, update);
  if (!proposal) {
    return null;
  }
  return {
    relPath,
    oldText,
    proposedText: proposal.proposedText
  };
}
