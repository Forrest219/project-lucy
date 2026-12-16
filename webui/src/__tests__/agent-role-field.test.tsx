// @vitest-environment jsdom
import "@testing-library/jest-dom/vitest";
import { cleanup, fireEvent, render, screen, within } from "@testing-library/react";
import { useState } from "react";
import { afterEach, describe, expect, it } from "vitest";
import { AgentRoleField } from "../components/AgentRoleField";
import type { Role } from "../lib/types";

afterEach(() => {
  cleanup();
});

function makeRole(id: string, overrides: Partial<Role> = {}): Role {
  return {
    id,
    source: "yaml",
    tools: ["lucy_query"],
    connections: ["kc-starrocks"],
    sourceCount: 3,
    invalid: false,
    warnings: [],
    ...overrides
  };
}

function StatefulRoleField({
  roles,
  initialSelected = []
}: {
  roles: Role[];
  initialSelected?: string[];
}) {
  const [selected, setSelected] = useState<string[]>(initialSelected);
  return (
    <>
      <AgentRoleField roles={roles} selected={selected} onChange={setSelected} required />
      <output data-testid="selected-output">{selected.join(",")}</output>
    </>
  );
}

const PROD_LIKE_ROLES: Role[] = [
  makeRole("finbp_cdn", { description: "CDN 业财", connections: ["kc-starrocks"] }),
  makeRole("finbp_lead", { description: "业财负责人", connections: ["kc-starrocks"] }),
  makeRole("finbp_project", { description: "项目业财", connections: ["kc-starrocks"] }),
  makeRole("kc_financial_readonly", { description: "财务只读", connections: ["fin-mysql"] }),
  makeRole("hr_personnel_qa", { description: "人事问答", connections: ["hr-pg"] }),
  makeRole("token_qa_quotation_contract", { description: "报价合同问答", connections: ["kc-starrocks", "fin-mysql"] }),
  makeRole("ops_control_role", { description: "运维控制", carriesOps: true, connections: ["kc-starrocks"] }),
  makeRole("broken_finbp_role", { invalid: true, connections: ["kc-starrocks"] }),
  makeRole("lucy_admin", { source_scope: "catalog_bound", description: "全启用表" })
];

describe("AgentRoleField — REQ-0281 搜索、分组、安全批量选择与已选摘要", () => {
  it("角色较多且存在多成员前缀时默认按前缀分组，并可切换按连接分组与平铺", () => {
    render(<StatefulRoleField roles={PROD_LIKE_ROLES} />);

    // 默认进入按前缀分组：finbp（3 个）独立成组，其余归入其他角色
    expect(screen.getByTestId("agent-role-mode-prefix")).toHaveAttribute("aria-pressed", "true");
    const finbpGroup = screen.getByTestId("agent-role-group-finbp");
    expect(within(finbpGroup).getByRole("checkbox", { name: "finbp_cdn" })).toBeInTheDocument();
    expect(within(finbpGroup).getByRole("checkbox", { name: "finbp_lead" })).toBeInTheDocument();
    expect(within(finbpGroup).getByRole("checkbox", { name: "finbp_project" })).toBeInTheDocument();
    expect(screen.getByTestId("agent-role-group-__other__")).toBeInTheDocument();

    // 切换按连接分组
    fireEvent.click(screen.getByTestId("agent-role-mode-connection"));
    expect(screen.getByTestId("agent-role-group-kc-starrocks")).toBeInTheDocument();
    expect(screen.getByTestId("agent-role-group-fin-mysql")).toBeInTheDocument();
    expect(screen.getByTestId("agent-role-group-__multi_conn__")).toBeInTheDocument();

    // 切换平铺视图
    fireEvent.click(screen.getByTestId("agent-role-mode-flat"));
    expect(screen.queryByTestId("agent-role-group-finbp")).not.toBeInTheDocument();
    expect(screen.getByRole("checkbox", { name: "token_qa_quotation_contract" })).toBeInTheDocument();
  });

  it("支持按角色 ID、说明与连接实时搜索，并可清除空结果筛选", () => {
    render(<StatefulRoleField roles={PROD_LIKE_ROLES} />);

    const search = screen.getByTestId("agent-role-search");
    // 按中文说明搜索
    fireEvent.change(search, { target: { value: "报价合同" } });
    expect(screen.getByRole("checkbox", { name: "token_qa_quotation_contract" })).toBeInTheDocument();
    expect(screen.queryByRole("checkbox", { name: "finbp_cdn" })).not.toBeInTheDocument();

    // 按连接名搜索
    fireEvent.change(search, { target: { value: "hr-pg" } });
    expect(screen.getByRole("checkbox", { name: "hr_personnel_qa" })).toBeInTheDocument();
    expect(screen.queryByRole("checkbox", { name: "token_qa_quotation_contract" })).not.toBeInTheDocument();

    // 无匹配时显示空态并可一键重置
    fireEvent.change(search, { target: { value: "not_found_xyz" } });
    expect(screen.getByTestId("agent-role-empty")).toHaveTextContent("未找到匹配的角色");
    fireEvent.click(screen.getByTestId("agent-role-reset-filter"));
    expect(screen.getByRole("checkbox", { name: "finbp_cdn" })).toBeInTheDocument();
  });

  it("支持分组级与可见级安全批量勾选，自动排除 lucy_admin、控制面与失效角色", () => {
    render(<StatefulRoleField roles={PROD_LIKE_ROLES} />);

    // 选本组（finbp）：只勾选 finbp_cdn / finbp_lead / finbp_project
    fireEvent.click(screen.getByTestId("agent-role-group-select-finbp"));
    expect(screen.getByTestId("selected-output")).toHaveTextContent("finbp_cdn,finbp_lead,finbp_project");

    // 取消本组
    fireEvent.click(screen.getByTestId("agent-role-group-select-finbp"));
    expect(screen.getByTestId("selected-output")).toHaveTextContent("");

    // 全选当前可见：必须排除 lucy_admin、carriesOps（ops_control_role）与 invalid（broken_finbp_role）
    fireEvent.click(screen.getByTestId("agent-role-select-visible"));
    const selectedIds = screen.getByTestId("selected-output").textContent?.split(",") ?? [];
    expect(selectedIds).toContain("finbp_cdn");
    expect(selectedIds).toContain("hr_personnel_qa");
    expect(selectedIds).not.toContain("lucy_admin");
    expect(selectedIds).not.toContain("ops_control_role");
    expect(selectedIds).not.toContain("broken_finbp_role");
  });

  it("提供已选 Chip 摘要、单删、仅看已选与清空能力", () => {
    render(<StatefulRoleField roles={PROD_LIKE_ROLES} initialSelected={["finbp_cdn", "hr_personnel_qa"]} />);

    const bar = screen.getByTestId("agent-role-selected-bar");
    expect(bar).toHaveTextContent("已选 2 个角色");

    // 仅看已选
    fireEvent.click(screen.getByTestId("agent-role-selected-only"));
    expect(screen.getByRole("checkbox", { name: "finbp_cdn" })).toBeInTheDocument();
    expect(screen.getByRole("checkbox", { name: "hr_personnel_qa" })).toBeInTheDocument();
    expect(screen.queryByRole("checkbox", { name: "finbp_lead" })).not.toBeInTheDocument();

    // Chip 单删
    fireEvent.click(screen.getByRole("button", { name: "移除角色 finbp_cdn" }));
    expect(screen.getByTestId("selected-output")).toHaveTextContent("hr_personnel_qa");

    // 清空
    fireEvent.click(screen.getByTestId("agent-role-clear-all"));
    expect(screen.getByTestId("selected-output")).toHaveTextContent("");
    expect(screen.queryByTestId("agent-role-selected-bar")).not.toBeInTheDocument();
  });
});
