/** Plain-data checks for the release UX structure suite. Spec D3 / §5. */

const PRIMARY_LABELS = ["Role", "Case", "Run", "domain", "Drift", "Diff", "Reindex"] as const;

const STACK_FRAME = /at \S+ \([^)]+:\d+:\d+\)/;

export interface DatetimeFact {
  presetSelected: boolean;
  start: string;
  end: string;
}

export interface ActionGroupFact {
  name: string;
  primaries: string[];
}

export function h1Violation(h1s: string[], expectedLabel: string | null): string | null {
  if (h1s.length !== 1) return `expected one h1, found ${h1s.length}`;
  const text = h1s[0]?.trim() ?? "";
  if (!text) return "h1 is empty";
  if (expectedLabel !== null && text !== expectedLabel) {
    return `h1 ${JSON.stringify(text)} does not match sidebar label ${JSON.stringify(expectedLabel)}`;
  }
  return null;
}

export function errorTextViolations(visibleText: string): string[] {
  const hits: string[] = [];
  if (visibleText.includes("Failed to fetch")) hits.push("Failed to fetch");
  if (STACK_FRAME.test(visibleText)) hits.push("stack frame");
  return hits;
}

/** Primary labels only. Supplementary phrases such as 「角色权限 Role」do not match. */
export function forbiddenPrimaryLabels(names: string[]): string[] {
  const hits: string[] = [];
  for (const raw of names) {
    const name = raw.replace(/\s+/g, " ").trim();
    if (!name) continue;
    if ((PRIMARY_LABELS as readonly string[]).includes(name)) hits.push(name);
    if (name === "Data Capability Preview" || name === "数据能力预览") hits.push(name);
    if (name === "constraints") hits.push(name);
    if (name === "single_turn") hits.push(name);
    if (name.includes("Token 凭证")) hits.push("Token 凭证");
    if (name.includes("source · conn") || name.includes("source·conn")) hits.push("source·conn");
  }
  return hits;
}

export function datetimeViolation(fact: DatetimeFact | null): string | null {
  if (!fact || !fact.presetSelected) return null;
  if (fact.start.trim() && !fact.end.trim()) {
    return "time preset is selected, start has a value, and end is empty";
  }
  return null;
}

/** `null` means the page has no page-header-actions region, which counts as zero. */
export function headerActionViolation(count: number | null): string | null {
  if (count === null || count <= 3) return null;
  return `page header has ${count} visible actions`;
}

// Read the rendered slot, including values produced by nested or imported
// components. Do not expose badge contents in the failure message.
export function headerBadgeViolation(badges: string[] | null): string | null {
  if (badges === null) return null;
  if (!badges.length) return "empty page header badge row";
  for (const badge of badges) {
    const text = badge.trim();
    if (!text || /^[·|•]+$/.test(text)) return "empty page header badge";
    for (const token of text.match(/[A-Za-z][A-Za-z0-9_+.-]*(?:\/[A-Za-z0-9_+.-]+)+|\b(?:UTC|GMT)\b/g) ?? []) {
      try {
        new Intl.DateTimeFormat("en", { timeZone: token });
        return "page header badge contains a timezone";
      } catch (error) {
        if (!(error instanceof RangeError)) throw error; // e.g. an ordinary project path is allowed
      }
    }
  }
  return null;
}

export function pageHeaderViolation(present: boolean): string | null {
  if (present) return null;
  return "sidebar page is missing page-header";
}

/** SC-02: each action group (header actions, dialog/drawer footers, role="group") has at most one primary. */
export function primaryActionViolations(groups: ActionGroupFact[]): string[] {
  const hits: string[] = [];
  for (const group of groups) {
    if (group.primaries.length > 1) {
      hits.push(`${group.name}: ${group.primaries.length} primary actions (${group.primaries.join(", ")})`);
    }
  }
  return hits;
}

/** SC-08: no document-level horizontal overflow at the given viewport. */
export function horizontalOverflowViolation(scrollWidth: number, innerWidth: number): string | null {
  if (scrollWidth <= innerWidth) return null;
  return `document scrollWidth ${scrollWidth} exceeds viewport width ${innerWidth}`;
}
