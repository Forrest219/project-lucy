// @vitest-environment jsdom
//
// REQ-0214 (SC-01–SC-06) — design foundation guards:
// token contrast, minimum type size, inline hit target, strong status tokens,
// focus-visible and overlay focus / Esc / focus-return contracts.

import "@testing-library/jest-dom/vitest";
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { readFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { useRef, useState } from "react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { ConfirmDialog, ModalDialog, SideDrawer, StatusPill } from "../components/ui";

const webuiRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../..");
const read = (rel: string) => readFileSync(path.join(webuiRoot, rel), "utf8");

afterEach(() => {
  cleanup();
});

// ---------- color math ----------
function hexToRgb(hex: string): [number, number, number] {
  const raw = hex.replace("#", "");
  const full = raw.length === 3 ? raw.split("").map((c) => c + c).join("") : raw;
  return [
    parseInt(full.slice(0, 2), 16),
    parseInt(full.slice(2, 4), 16),
    parseInt(full.slice(4, 6), 16)
  ];
}
function luminance(hex: string): number {
  const [r, g, b] = hexToRgb(hex).map((value) => {
    const v = value / 255;
    return v <= 0.03928 ? v / 12.92 : Math.pow((v + 0.055) / 1.055, 2.4);
  }) as [number, number, number];
  return 0.2126 * r + 0.7152 * g + 0.0722 * b;
}
function contrast(a: string, b: string): number {
  const [hi, lo] = [luminance(a), luminance(b)].sort((x, y) => y - x) as [number, number];
  return (hi + 0.05) / (lo + 0.05);
}

const tokensCss = read("src/styles/tokens.css");
const tokenValue = (name: string, depth = 0): string => {
  const match = tokensCss.match(new RegExp(`--${name}:\\s*([^;]+);`));
  if (!match) throw new Error(`missing token --${name}`);
  const raw = match[1].trim();
  const ref = raw.match(/^var\(--([\w-]+)\)$/);
  if (ref && depth < 4) return tokenValue(ref[1], depth + 1);
  return raw;
};

describe("REQ-0214 SC-01/SC-02 token contrast", () => {
  it("keeps body and helper text at WCAG 2.2 AA (>= 4.5:1) on every surface", () => {
    const surfaces = ["token-color-bg-base", "token-color-bg-subtle", "token-color-bg-muted", "token-color-bg-selected"];
    for (const fg of ["token-color-fg-default", "token-color-fg-body", "token-color-fg-muted"]) {
      for (const bg of surfaces) {
        expect(contrast(tokenValue(fg), tokenValue(bg)), `${fg} on ${bg}`).toBeGreaterThanOrEqual(4.5);
      }
    }
  });

  it("keeps link/accent and brand text readable on their surfaces", () => {
    for (const bg of ["token-color-bg-base", "token-color-bg-subtle", "token-color-bg-muted"]) {
      expect(contrast(tokenValue("token-color-accent"), tokenValue(bg)), `accent on ${bg}`).toBeGreaterThanOrEqual(4.5);
    }
    expect(contrast(tokenValue("token-color-brand-strong"), tokenValue("token-color-bg-base"))).toBeGreaterThanOrEqual(4.5);
    expect(contrast(tokenValue("token-color-brand-strong"), tokenValue("token-color-brand-soft"))).toBeGreaterThanOrEqual(4.5);
  });

  it("keeps every status text strong token >= 4.5:1 on white and its soft background", () => {
    const pairs: Array<[string, string]> = [
      ["token-color-success-strong", "token-color-success-soft"],
      ["token-color-warning-strong", "token-color-warning-soft"],
      ["token-color-danger-strong", "token-color-danger-soft"],
      ["token-color-info-strong", "token-color-info-soft"]
    ];
    for (const [strong, soft] of pairs) {
      expect(contrast(tokenValue(strong), tokenValue("token-color-bg-base")), `${strong} on white`).toBeGreaterThanOrEqual(4.5);
      expect(contrast(tokenValue(strong), tokenValue(soft)), `${strong} on ${soft}`).toBeGreaterThanOrEqual(4.5);
    }
    expect(contrast(tokenValue("token-color-primary-fg"), tokenValue("token-color-primary"))).toBeGreaterThanOrEqual(4.5);
    expect(contrast(tokenValue("token-color-fg-inverse"), tokenValue("token-color-danger-strong"))).toBeGreaterThanOrEqual(4.5);
  });

  it("keeps informational graphics/focus indicators >= 3:1 (OQ-01)", () => {
    const white = tokenValue("token-color-bg-base");
    for (const name of [
      "token-color-fg-subtle",
      "token-color-accent",
      "token-color-brand-strong",
      "token-color-success",
      "token-color-warning",
      "token-color-danger",
      "token-color-info",
      "token-color-primary"
    ]) {
      expect(contrast(tokenValue(name), white), `${name} on white`).toBeGreaterThanOrEqual(3);
    }
    expect(
      contrast(tokenValue("token-color-nav-active-marker"), tokenValue("token-color-nav-active-bg")),
      "nav active marker on nav active bg"
    ).toBeGreaterThanOrEqual(3);
  });

  it("registers brand-strong in both :root and @theme bridge (SC-01)", () => {
    expect(tokensCss).toMatch(/--token-color-brand-strong:\s*#c93b1f;/);
    expect(tokensCss).toMatch(/--color-brand-strong:\s*var\(--token-color-brand-strong\);/);
  });
});

describe("REQ-0214 SC-02/SC-04/SC-05 shared CSS contracts", () => {
  const primitivesCss = read("src/styles/primitives.css");
  const baseCss = read("src/styles/base.css");
  const skillsCss = read("src/styles/features/skills.css");

  it("gives every button and icon button a visible focus-visible ring", () => {
    expect(primitivesCss).toMatch(/\.pl-btn:focus-visible\s*\{[^}]*ring-2[^}]*ring-primary/);
    expect(primitivesCss).toMatch(/\.pl-icon-btn:focus-visible\s*\{[^}]*ring-2[^}]*ring-primary/);
    expect(primitivesCss).toMatch(/\.pl-drawer-close\s*\{[^}]*focus-visible:ring-2/);
    expect(primitivesCss).toMatch(/\.pl-dialog-close\s*\{[^}]*focus-visible:ring-2/);
  });

  it("keeps the 24x24 minimum hit target without shrinking the visual glyph", () => {
    expect(primitivesCss).toMatch(/\.pl-icon-btn\s*\{[^}]*min-width:\s*24px[^}]*min-height:\s*24px/);
    expect(primitivesCss).toMatch(/\.pl-btn\s*\{[^}]*min-h-6 min-w-6/);
    for (const cls of [".pl-row-action-link", ".pl-inline-link", ".pl-text-action", ".pl-card-cta", ".pl-data-grid-sort-btn"]) {
      const escaped = cls.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
      expect(primitivesCss, cls).toMatch(new RegExp(`${escaped}\\s*\\{[^}]*min-h-6`));
    }
    expect(primitivesCss).toMatch(/\.pl-icon-help\s*\{[^}]*size-6/);
    expect(primitivesCss).toMatch(/\.pl-checkbox-hit\s*\{[^}]*min-h-6 min-w-6/);
    expect(primitivesCss).toMatch(/\.pl-chip-remove::after\s*\{[^}]*inset:\s*-4px/);
    expect(skillsCss).toMatch(/\.pl-agent-role-chip-remove::after\s*\{[^}]*inset:\s*-4px/);
    // Policy-degrade inline actions/toggle must meet the 24px hit target.
    expect(primitivesCss).toMatch(
      /\.pl-policy-degrade-metric-toggle\s*\{[^}]*inline-flex[^}]*min-h-6[^}]*items-center/
    );
    expect(primitivesCss).toMatch(/\.pl-policy-degrade-notice-actions a\s*\{[^}]*min-h-6/);
  });

  it("uses strong status tokens for status text and keeps warning/danger hover AA", () => {
    expect(primitivesCss).toMatch(/\.pl-error\s*\{[^}]*text-danger-strong/);
    expect(primitivesCss).toMatch(/\.pl-status-badge--semantic-pending\s*\{[^}]*text-info-strong/);
    expect(primitivesCss).toMatch(/\.pl-diff-added\s*\{[^}]*text-success-strong/);
    expect(primitivesCss).toMatch(/\.pl-diff-removed\s*\{[^}]*text-danger-strong/);
    expect(primitivesCss).toMatch(/\.pl-diff-hunk\s*\{[^}]*text-warning-strong/);
    expect(primitivesCss).toMatch(/\.pl-btn--danger\s*\{[^}]*hover:bg-danger-strong hover:text-fg-inverse/);
    expect(primitivesCss).toMatch(/\.pl-trace-detail-policy-allowed\s*\{[^}]*text-success-strong/);
    expect(primitivesCss).toMatch(/\.pl-trace-detail-policy-denied\s*\{[^}]*text-danger-strong/);
  });

  it("has no sub-12px font sizes in base / primitives / benchmark styles (SC-03)", () => {
    const files = [
      "src/styles/base.css",
      "src/styles/primitives.css",
      "src/styles/features/catalog.css",
      "src/styles/features/connections.css",
      "src/styles/features/skills.css",
      "src/styles/features/admin.css",
      "src/pages/admin/Tokens.tsx",
      "src/pages/Catalog.tsx",
      "src/pages/skills/SkillList.tsx",
      "src/pages/connections/TableWhitelist.tsx",
      "src/pages/admin/AgentList.tsx",
      "src/components/AgentRoleField.tsx",
      "src/components/semantic-assets/CatalogBatchPanel.tsx",
      "src/components/CatalogScopeTree.tsx",
      "src/components/ui/StatusPill.tsx"
    ];
    for (const rel of files) {
      const src = read(rel);
      expect(src, rel).not.toMatch(/text-\[(?:9|10|11)px\]/);
    }
  });
});

describe("REQ-0214 SC-04/SC-06 benchmark pages", () => {
  const benchmarkFiles = [
    "src/pages/admin/Tokens.tsx",
    "src/pages/Catalog.tsx",
    "src/pages/skills/SkillList.tsx",
    "src/pages/connections/TableWhitelist.tsx",
    "src/pages/admin/AgentList.tsx",
    "src/components/AgentRoleField.tsx",
    "src/components/semantic-assets/CatalogBatchPanel.tsx"
  ];

  it("removes hand-written overlay backdrops from the five benchmark pages", () => {
    for (const rel of benchmarkFiles) {
      expect(read(rel), rel).not.toMatch(/pl-modal-backdrop|pl-drawer-backdrop/);
    }
  });

  it("does not render small text with base (non-strong) status tokens", () => {
    for (const rel of benchmarkFiles) {
      expect(read(rel), rel).not.toMatch(/text-(?:danger|warning|success|info)(?![a-z-])/);
    }
  });
});

describe("REQ-0214 SC-02/SC-04 StatusPill contract", () => {
  it("uses strong text tokens for status tones and keeps every size at >= 12px", () => {
    const tones: Array<["success" | "warning" | "danger" | "info", string]> = [
      ["success", "text-success-strong"],
      ["warning", "text-warning-strong"],
      ["danger", "text-danger-strong"],
      ["info", "text-info-strong"]
    ];
    for (const [tone, cls] of tones) {
      const { rerender, unmount } = render(<StatusPill tone={tone} size="xs" data-testid={`pill-${tone}`}>状态</StatusPill>);
      const pill = screen.getByTestId(`pill-${tone}`);
      expect(pill).toHaveClass(cls);
      expect(pill).toHaveClass("text-xs");
      expect(pill.className).not.toMatch(/text-\[(?:9|10|11)px\]/);
      rerender(<StatusPill tone={tone} variant="outline" size="sm" data-testid={`pill-${tone}`}>状态</StatusPill>);
      expect(screen.getByTestId(`pill-${tone}`)).toHaveClass(cls);
      unmount();
    }
  });
});

// ---------- overlay focus contracts ----------
function ModalHarness({ closeDisabled = false }: { closeDisabled?: boolean }) {
  const [open, setOpen] = useState(false);
  const [closed, setClosed] = useState(0);
  return (
    <>
      <button type="button" data-testid="open-trigger" onClick={() => setOpen(true)}>
        打开浮层
      </button>
      <span data-testid="closed-count">{closed}</span>
      <ModalDialog
        open={open}
        closeDisabled={closeDisabled}
        onClose={() => {
          setClosed((n) => n + 1);
          setOpen(false);
        }}
        title="浮层标题"
        data-testid="test-modal"
      >
        <input data-testid="modal-field" aria-label="字段" />
      </ModalDialog>
    </>
  );
}

function AsyncDrawerHarness() {
  const triggerRef = useRef<HTMLButtonElement | null>(null);
  const [phase, setPhase] = useState<"idle" | "pending" | "open">("idle");
  return (
    <>
      <button
        ref={triggerRef}
        type="button"
        disabled={phase === "pending"}
        data-testid="async-drawer-trigger"
        onClick={() => setPhase("pending")}
      >
        打开异步抽屉
      </button>
      <button type="button" data-testid="async-resolve" onClick={() => setPhase("open")}>
        完成请求
      </button>
      <SideDrawer
        open={phase === "open"}
        onClose={() => setPhase("idle")}
        returnFocusTo={triggerRef}
        title="异步抽屉"
        data-testid="async-drawer"
      >
        内容
      </SideDrawer>
    </>
  );
}

function DrawerHarness({ closeDisabled = false }: { closeDisabled?: boolean }) {
  const [open, setOpen] = useState(false);
  return (
    <>
      <button type="button" data-testid="open-drawer" onClick={() => setOpen(true)}>
        打开抽屉
      </button>
      <SideDrawer
        open={open}
        closeDisabled={closeDisabled}
        onClose={() => setOpen(false)}
        title="抽屉标题"
        data-testid="test-drawer"
      >
        内容
      </SideDrawer>
    </>
  );
}

describe("REQ-0214 SC-05 overlay focus / Esc / focus return", () => {
  it("moves focus into ModalDialog, closes on Esc and returns focus to the trigger", async () => {
    render(<ModalHarness />);
    const trigger = screen.getByTestId("open-trigger");
    trigger.focus();
    fireEvent.click(trigger);

    const dialog = await screen.findByTestId("test-modal");
    expect(dialog).toHaveAttribute("role", "dialog");
    expect(dialog).toHaveAttribute("aria-modal", "true");
    await waitFor(() => expect(dialog.contains(document.activeElement)).toBe(true));

    fireEvent.keyDown(document.activeElement ?? dialog, { key: "Escape" });
    await waitFor(() => expect(screen.queryByTestId("test-modal")).not.toBeInTheDocument());
    expect(screen.getByTestId("closed-count")).toHaveTextContent("1");
    await waitFor(() => expect(document.activeElement).toBe(trigger));
  });

  it("blocks Esc and the close button while ModalDialog closeDisabled is true", async () => {
    render(<ModalHarness closeDisabled />);
    const trigger = screen.getByTestId("open-trigger");
    trigger.focus();
    fireEvent.click(trigger);
    const dialog = await screen.findByTestId("test-modal");
    await waitFor(() => expect(dialog.contains(document.activeElement)).toBe(true));

    fireEvent.keyDown(document.activeElement ?? dialog, { key: "Escape" });
    expect(screen.getByTestId("test-modal")).toBeInTheDocument();
    expect(screen.getByTestId("test-modal-close")).toBeDisabled();
    expect(screen.getByTestId("closed-count")).toHaveTextContent("0");
  });

  it("moves focus into SideDrawer, closes on Esc and returns focus to the trigger", async () => {
    render(<DrawerHarness />);
    const trigger = screen.getByTestId("open-drawer");
    trigger.focus();
    fireEvent.click(trigger);

    const drawer = await screen.findByTestId("test-drawer");
    expect(drawer).toHaveAttribute("role", "dialog");
    expect(drawer).toHaveAttribute("aria-modal", "true");
    await waitFor(() => expect(drawer.contains(document.activeElement)).toBe(true));
    fireEvent.keyDown(document.activeElement ?? drawer, { key: "Escape" });
    await waitFor(() => expect(screen.queryByTestId("test-drawer")).not.toBeInTheDocument());
    await waitFor(() => expect(document.activeElement).toBe(trigger));
  });

  it("blocks Esc on SideDrawer while closeDisabled is true", async () => {
    render(<DrawerHarness closeDisabled />);
    fireEvent.click(screen.getByTestId("open-drawer"));
    const drawer = await screen.findByTestId("test-drawer");
    fireEvent.keyDown(drawer, { key: "Escape" });
    expect(screen.getByTestId("test-drawer")).toBeInTheDocument();
    expect(screen.getByTestId("test-drawer-close")).toBeDisabled();
  });

  it("returns focus to the opener when an async-opened drawer's trigger was disabled before mount", async () => {
    render(<AsyncDrawerHarness />);
    const trigger = screen.getByTestId("async-drawer-trigger");
    trigger.focus();
    fireEvent.click(trigger);
    expect(trigger).toBeDisabled();
    // Real browsers drop focus to <body> when the focused button becomes disabled.
    // jsdom ignores blur() on a disabled element, so move focus to <body> explicitly.
    document.body.setAttribute("tabindex", "-1");
    document.body.focus();
    document.body.removeAttribute("tabindex");
    expect(document.activeElement).toBe(document.body);

    fireEvent.click(screen.getByTestId("async-resolve"));
    const drawer = await screen.findByTestId("async-drawer");
    await waitFor(() => expect(drawer.contains(document.activeElement)).toBe(true));

    fireEvent.keyDown(document.activeElement ?? drawer, { key: "Escape" });
    await waitFor(() => expect(screen.queryByTestId("async-drawer")).not.toBeInTheDocument());
    await waitFor(() => expect(document.activeElement).toBe(trigger));
  });

  it("blocks Esc while ConfirmDialog pending is true and allows it otherwise", () => {
    const onOpenChange = vi.fn();
    const { rerender } = render(
      <ConfirmDialog
        open
        pending
        title="确认删除"
        description="删除后不可恢复"
        confirmLabel="删除"
        onConfirm={() => {}}
        onOpenChange={onOpenChange}
      />
    );
    expect(screen.getByTestId("confirm-dialog")).toHaveAttribute("role", "dialog");
    expect(screen.getByTestId("confirm-dialog")).toHaveAttribute("aria-modal", "true");
    fireEvent.keyDown(document.activeElement ?? document.body, { key: "Escape" });
    expect(onOpenChange).not.toHaveBeenCalled();
    expect(screen.getByTestId("confirm-dialog-cancel")).toBeDisabled();

    rerender(
      <ConfirmDialog
        open
        title="确认删除"
        description="删除后不可恢复"
        confirmLabel="删除"
        onConfirm={() => {}}
        onOpenChange={onOpenChange}
      />
    );
    fireEvent.keyDown(document.activeElement ?? document.body, { key: "Escape" });
    expect(onOpenChange).toHaveBeenCalledWith(false);
  });
});
