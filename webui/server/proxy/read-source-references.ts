import { parse as parseYaml } from "yaml";

type ObjectMap = Record<string, unknown>;
const object = (value: unknown): value is ObjectMap =>
  !!value && typeof value === "object" && !Array.isArray(value);

function names(value: unknown): string[] {
  if (!Array.isArray(value)) return [];
  return value.flatMap(item => {
    const name = typeof item === "string"
      ? item
      : object(item) && typeof item.name === "string" ? item.name : "";
    const trimmed = name.trim();
    return trimmed && !trimmed.includes(".") ? [trimmed] : [];
  });
}

export function addCanonicalReadSourceReferences(body: string): string {
  try {
    const envelope = JSON.parse(body) as unknown;
    if (!object(envelope) || !object(envelope.result) || envelope.result.isError === true) return body;
    const result = envelope.result;
    const content = Array.isArray(result.content) ? result.content : [];
    const textItem = content.find(item =>
      object(item) && item.type === "text" && typeof item.text === "string") as
      { type: string; text: string } | undefined;
    if (!textItem) return body;
    const data = JSON.parse(textItem.text) as unknown;
    if (!object(data) || typeof data.sourceName !== "string" || typeof data.yaml !== "string") return body;
    const source = data.sourceName.trim();
    if (!source) return body;
    const doc = parseYaml(data.yaml) as unknown;
    if (!object(doc)) return body;
    const qualifiedMeasures = names(doc.measures).map(name => `${source}.${name}`);
    const qualifiedSegments = names(doc.segments).map(name => `${source}.${name}`);
    const qualifiedColumns = names(doc.columns).map(name => `${source}.${name}`);
    if (qualifiedMeasures.length === 0 && qualifiedSegments.length === 0 && qualifiedColumns.length === 0) return body;
    const augmented = {
      ...data,
      qualified_measures: qualifiedMeasures,
      qualified_segments: qualifiedSegments,
      qualified_columns: qualifiedColumns
    };
    textItem.text = JSON.stringify(augmented);
    if (object(result.structuredContent)) result.structuredContent = augmented;
    return JSON.stringify(envelope);
  } catch {
    return body;
  }
}
