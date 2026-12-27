export function plainHelpText(value: string): string {
  return value
    .replace(/```[\s\S]*?```/g, " ")
    .replace(/`([^`]+)`/g, "$1")
    .replace(/\[([^\]]+)\]\([^)]+\)/g, "$1")
    .replace(/^#{1,6}\s+/gm, "")
    .replace(/^>\s?/gm, "")
    .replace(/^\|?\s*:?-{3,}:?\s*(\|\s*:?-{3,}:?\s*)+\|?$/gm, " ")
    .replace(/\|/g, " ")
    .replace(/\*\*([^*]+)\*\*/g, "$1")
    .replace(/__([^_]+)__/g, "$1")
    .replace(/\*([^*]+)\*/g, "$1")
    .replace(/\s+/g, " ")
    .trim();
}

function extractFirstLeadPlainText(markdown: string): string {
  const lines = markdown.replace(/\r\n/g, "\n").split("\n");
  let inFence = false;
  for (const raw of lines) {
    const line = raw.trim();
    if (/^```/.test(line)) {
      inFence = !inFence;
      continue;
    }
    if (inFence || !line) continue;
    if (/^#{1,6}\s+/.test(line)) continue;
    if (line.startsWith("|") || line.startsWith("<!--") || /^-{3,}$/.test(line)) continue;
    const cleaned = plainHelpText(line);
    if (cleaned.length >= 8) {
      return cleaned;
    }
  }
  return "";
}

export function extractPageDescription(markdown: string, fallbackTitle: string): string {
  const lead = extractFirstLeadPlainText(markdown);
  if (lead) {
    return lead.length > 140 ? `${lead.slice(0, 140)}…` : lead;
  }
  return fallbackTitle;
}

export function computeDescriptionDuplicatesLead(markdown: string, description: string): boolean {
  const lead = extractPageDescription(markdown, "");
  return Boolean(lead) && lead === description.replace(/\s+/g, " ").trim();
}
