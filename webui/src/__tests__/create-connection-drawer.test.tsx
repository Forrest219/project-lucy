// @vitest-environment jsdom
import { loadAggregatedCss } from "./css";
import "@testing-library/jest-dom/vitest";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { readFileSync } from "node:fs";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { CreateConnectionDrawer } from "../components/CreateConnectionDrawer";

const toastMocks = vi.hoisted(() => ({
  success: vi.fn(),
  error: vi.fn()
}));

vi.mock("sonner", () => ({
  toast: {
    success: toastMocks.success,
    error: toastMocks.error
  }
}));

function renderDrawer(existingIds: string[] = [], onClose = vi.fn()) {
  const client = new QueryClient({
    defaultOptions: { queries: { retry: false }, mutations: { retry: false } }
  });
  render(
    <QueryClientProvider client={client}>
      <CreateConnectionDrawer open onClose={onClose} existingIds={existingIds} />
    </QueryClientProvider>
  );
  return { client, onClose };
}

function fillRequiredFields(overrides: Partial<Record<string, string>> = {}) {
  const values = {
    id: "demo-mysql",
    host: "127.0.0.1",
    port: "3306",
    database: "analytics",
    username: "lucy_ro",
    password: "s3cret",
    ...overrides
  };
  fireEvent.change(screen.getByTestId("create-connection-id"), { target: { value: values.id } });
  fireEvent.change(screen.getByTestId("create-connection-host"), { target: { value: values.host } });
  fireEvent.change(screen.getByTestId("create-connection-port"), { target: { value: values.port } });
  fireEvent.change(screen.getByTestId("create-connection-database"), {
    target: { value: values.database }
  });
  fireEvent.change(screen.getByTestId("create-connection-username"), {
    target: { value: values.username }
  });
  fireEvent.change(screen.getByTestId("create-connection-password"), {
    target: { value: values.password }
  });
}

function stubFetch(handlers: Record<string, (body: unknown) => Response>) {
  vi.stubGlobal(
    "fetch",
    vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = String(input);
      const method = init?.method ?? "GET";
      let body: unknown = undefined;
      if (typeof init?.body === "string") {
        try {
          body = JSON.parse(init.body);
        } catch {
          body = init.body;
        }
      }
      const key = `${method} ${url}`;
      const handler =
        handlers[key] ??
        handlers[url] ??
        handlers[`${method} ${url.replace(/^http:\/\/[^/]+/, "")}`];
      if (!handler) {
        return new Response(
          JSON.stringify({ ok: false, error: { code: "NOT_FOUND", message: key } }),
          { status: 404 }
        );
      }
      return handler(body);
    })
  );
}

beforeEach(() => {
  vi.resetAllMocks();
  toastMocks.success.mockReset();
  toastMocks.error.mockReset();
});

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

describe("CreateConnectionDrawer", () => {
  it("keeps the Hive creation drawer open while saving and closes after the write even if refresh fails", async () => {
    let finishWrite!: (response: Response) => void;
    const pendingWrite = new Promise<Response>((resolve) => { finishWrite = resolve; });
    const reply = (data: unknown) => new Response(JSON.stringify({ ok: true, data }), { status: 200 });
    const fetchMock = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
      if (String(input).endsWith("/api/admin/hive/connections") && init?.method === "POST") {
        return JSON.parse(String(init.body)).dryRun ? reply({ diff: "" }) : pendingWrite;
      }
      return reply({});
    });
    vi.stubGlobal("fetch", fetchMock);
    const { client, onClose } = renderDrawer();
    const invalidate = vi.spyOn(client, "invalidateQueries")
      .mockRejectedValueOnce(new Error("read failed")).mockResolvedValue(undefined);
    fireEvent.change(screen.getByTestId("create-connection-driver"), { target: { value: "hive" } });
    fireEvent.change(screen.getByLabelText("连接 ID"), { target: { value: "hive-demo" } });
    fireEvent.change(screen.getByLabelText("主机"), { target: { value: "hs2" } });
    fireEvent.change(screen.getByLabelText("数据库"), { target: { value: "default" } });
    fireEvent.click(screen.getByRole("button", { name: "预览" }));
    fireEvent.click(await screen.findByRole("button", { name: "确认创建" }));
    await waitFor(() => expect(screen.getByTestId("hive-connection-drawer-close")).toBeDisabled());
    fireEvent.keyDown(screen.getByTestId("hive-connection-drawer"), { key: "Escape" });
    expect(onClose).not.toHaveBeenCalled();

    finishWrite(reply({ written: true }));
    await waitFor(() => expect(onClose).toHaveBeenCalledOnce());
    expect(toastMocks.success).toHaveBeenCalledWith("连接已创建");
    await waitFor(() => expect(toastMocks.error).toHaveBeenCalledWith(
      "变更已保存，刷新连接列表失败", expect.objectContaining({ action: expect.any(Object) })
    ));
    const retry = toastMocks.error.mock.lastCall?.[1].action;
    invalidate.mockClear();
    retry.onClick();
    expect(invalidate).toHaveBeenCalledWith(expect.objectContaining({ queryKey: ["project"] }), { throwOnError: true });
    expect(fetchMock.mock.calls.filter(([, init]) => init?.method === "POST")).toHaveLength(2);
  });

  it("blocks preview until required fields are filled", () => {
    renderDrawer();
    fireEvent.click(screen.getByTestId("create-connection-preview-btn"));
    expect(screen.getByText("连接 ID 为必填项")).toBeInTheDocument();
    expect(screen.getByText("主机为必填项")).toBeInTheDocument();
    expect(screen.getByText("数据库为必填项")).toBeInTheDocument();
    expect(screen.getByText("用户名为必填项")).toBeInTheDocument();
    expect(screen.getByText("数据库密码为必填项")).toBeInTheDocument();
  });

  it("rejects a duplicate connection id client-side", () => {
    renderDrawer(["demo-mysql"]);
    fillRequiredFields({ id: "demo-mysql" });
    fireEvent.blur(screen.getByTestId("create-connection-id"));
    expect(screen.getByText("连接 ID 已存在")).toBeInTheDocument();
  });

  it("defaults port when switching database types and switches to sqlite file mode", () => {
    renderDrawer();
    expect(screen.getByTestId("create-connection-port")).toHaveValue("3306");
    fireEvent.change(screen.getByTestId("create-connection-driver"), {
      target: { value: "postgres" }
    });
    expect(screen.getByTestId("create-connection-port")).toHaveValue("5432");

    fireEvent.change(screen.getByTestId("create-connection-driver"), {
      target: { value: "starrocks" }
    });
    expect(screen.getByTestId("create-connection-port")).toHaveValue("9030");
    const engineHint = screen.getByTestId("create-connection-engine-hint");
    expect(engineHint.closest(".pl-connection-field-control")).toBeNull();
    expect(screen.getByTestId("create-connection-driver").parentElement).not.toContainElement(engineHint);

    fireEvent.change(screen.getByTestId("create-connection-driver"), {
      target: { value: "doris" }
    });
    expect(screen.getByTestId("create-connection-port")).toHaveValue("9030");

    fireEvent.change(screen.getByTestId("create-connection-driver"), {
      target: { value: "sqlserver" }
    });
    expect(screen.getByTestId("create-connection-port")).toHaveValue("1433");

    fireEvent.change(screen.getByTestId("create-connection-driver"), {
      target: { value: "oracle" }
    });
    expect(screen.getByTestId("create-connection-port")).toHaveValue("1521");

    fireEvent.change(screen.getByTestId("create-connection-driver"), {
      target: { value: "sqlite" }
    });
    expect(screen.queryByTestId("create-connection-host")).not.toBeInTheDocument();
    expect(screen.queryByTestId("create-connection-port")).not.toBeInTheDocument();
    expect(screen.queryByTestId("create-connection-username")).not.toBeInTheDocument();
    expect(screen.queryByTestId("create-connection-password")).not.toBeInTheDocument();
    expect(screen.getByText("数据库文件路径")).toBeInTheDocument();
    expect(screen.getByText("此类型不保存数据库密码，也不会写入密码文件。")).toBeInTheDocument();
    expect(screen.queryByText(/密码仅提交一次/)).not.toBeInTheDocument();

    fireEvent.change(screen.getByTestId("create-connection-driver"), {
      target: { value: "athena" }
    });
    expect(screen.queryByTestId("create-connection-host")).not.toBeInTheDocument();
    expect(screen.queryByTestId("create-connection-password")).not.toBeInTheDocument();
    expect(screen.getByTestId("create-connection-region")).toBeInTheDocument();
    expect(screen.getByTestId("create-connection-s3-staging-dir")).toBeInTheDocument();
    expect(screen.getByTestId("create-connection-workgroup")).toHaveValue("primary");
    expect(screen.getByTestId("create-connection-catalog")).toHaveValue("AwsDataCatalog");
    expect(screen.getByText("初始 Glue 数据库（可选）")).toBeInTheDocument();
    expect(screen.getByText("此类型不保存数据库密码，也不会写入密码文件。")).toBeInTheDocument();
    expect(screen.queryByText(/密码仅提交一次/)).not.toBeInTheDocument();
    const athenaHint = screen.getByTestId("create-connection-athena-hint");
    expect(athenaHint).toHaveTextContent("凭据使用当前环境的 AWS 凭证，不保存数据库密码。");
    expect(athenaHint.closest(".pl-connection-field-control")).toBeNull();
    expect(screen.getByTestId("create-connection-driver").parentElement).not.toContainElement(athenaHint);
    expect(screen.queryByText(/KTX 的 athena 驱动/)).not.toBeInTheDocument();
    expect(screen.queryByTestId("create-connection-engine-hint")).not.toBeInTheDocument();
  });

  it("sends the password to the connectivity probe (the endpoint requires it)", async () => {
    // The probe endpoint rejects a request without a password
    // (CONNECTION_PASSWORD_REQUIRED). The probe reused the dry-run payload builder, which
    // omits the password, so EVERY credentialed engine failed the connectivity test.
    const bodies: unknown[] = [];
    stubFetch({
      "POST /api/connections/probe": (body) => {
        bodies.push(body);
        return new Response(
          JSON.stringify({
            ok: true,
            data: { status: "ok", latencyMs: 12 }
          })
        );
      }
    });

    renderDrawer();
    fillRequiredFields();
    fireEvent.click(screen.getByTestId("create-connection-test-btn"));

    await waitFor(() => {
      expect(bodies.length).toBe(1);
    });
    const payload = bodies[0] as { password?: string; host?: string; username?: string };
    expect(payload.password).toBe("s3cret");
    expect(payload.host).toBe("127.0.0.1");
    expect(payload.username).toBe("lucy_ro");
    await waitFor(() => {
      expect(screen.getByTestId("create-connection-probe-result")).toHaveTextContent("连接成功");
    });
  });

  it("shows dryRun preview without sending password, then confirms create", async () => {
    const bodies: unknown[] = [];
    stubFetch({
      "POST /api/connections": (body) => {
        bodies.push(body);
        const payload = body as { dryRun?: boolean; password?: string; id?: string };
        if (payload.dryRun === false) {
          return new Response(
            JSON.stringify({
              ok: true,
              data: {
                written: true,
                secretRelPath: ".ktx/secrets/demo-mysql-password",
                connection: {
                  id: "demo-mysql",
                  driver: "mysql",
                  schemas: [],
                  enabledTables: []
                },
                test: { status: "ok", durationMs: 12 },
                runtimeAck: true,
                policyRuntimeAck: true,
                policyRuntimeIssues: [],
                executionRuntimeAck: true,
                executionRuntimeStatus: "ok",
                executionDecisionReason: "ok"
              }
            })
          );
        }
        return new Response(
          JSON.stringify({
            ok: true,
            data: {
              diff: "@@ -0,0 +1 @@\n+  demo-mysql:\n+    password: file:.ktx/secrets/demo-mysql-password\n",
              proposedYaml: "connections:\n  demo-mysql:\n    password: file:.ktx/secrets/demo-mysql-password\n",
              secretRelPath: ".ktx/secrets/demo-mysql-password",
              connection: {
                id: "demo-mysql",
                driver: "mysql",
                schemas: [],
                enabledTables: []
              }
            }
          })
        );
      }
    });

    renderDrawer();
    fillRequiredFields();
    fireEvent.click(screen.getByTestId("create-connection-preview-btn"));

    await waitFor(() => {
      expect(screen.getByTestId("create-connection-confirm-btn")).toBeInTheDocument();
    });
    expect(screen.getByText(/file:\.ktx\/secrets\/demo-mysql-password/)).toBeInTheDocument();
    expect(screen.getByText(".ktx/secrets/demo-mysql-password")).toBeInTheDocument();
    expect(bodies[0]).toMatchObject({ dryRun: true, id: "demo-mysql" });
    expect(bodies[0]).not.toHaveProperty("password");

    fireEvent.click(screen.getByTestId("create-connection-confirm-btn"));
    await waitFor(() => {
      expect(screen.getByTestId("create-connection-success")).toBeInTheDocument();
    });
    expect(screen.getByTestId("create-connection-execution-runtime")).toHaveTextContent("已加载新连接");
    expect(bodies[1]).toMatchObject({
      dryRun: false,
      id: "demo-mysql",
      password: "s3cret"
    });
    expect(toastMocks.success).toHaveBeenCalledWith("连接已创建：demo-mysql");
  });

  it("shows honest execution-runtime failure on the success step when ack is false", async () => {
    stubFetch({
      "POST /api/connections": (body) => {
        if ((body as { dryRun?: boolean }).dryRun === false) {
          return new Response(
            JSON.stringify({
              ok: true,
              data: {
                written: true,
                secretRelPath: ".ktx/secrets/demo-mysql-password",
                connection: {
                  id: "demo-mysql",
                  driver: "mysql",
                  schemas: [],
                  enabledTables: []
                },
                test: { status: "ok", durationMs: 12 },
                runtimeAck: true,
                policyRuntimeAck: true,
                policyRuntimeIssues: [],
                executionRuntimeAck: false,
                executionRuntimeStatus: "stale",
                executionDecisionReason: "execution_connection_not_loaded",
                executionRuntimeError: "connection missing from daemon"
              }
            })
          );
        }
        return new Response(
          JSON.stringify({
            ok: true,
            data: {
              diff: "+demo-mysql",
              proposedYaml: "connections:\n  demo-mysql: {}\n",
              secretRelPath: ".ktx/secrets/demo-mysql-password",
              connection: { id: "demo-mysql", driver: "mysql", schemas: [], enabledTables: [] }
            }
          })
        );
      }
    });

    renderDrawer();
    fillRequiredFields();
    fireEvent.click(screen.getByTestId("create-connection-preview-btn"));
    await waitFor(() => {
      expect(screen.getByTestId("create-connection-confirm-btn")).toBeInTheDocument();
    });
    fireEvent.click(screen.getByTestId("create-connection-confirm-btn"));
    await waitFor(() => {
      expect(screen.getByTestId("create-connection-execution-runtime")).toBeInTheDocument();
    });
    const execution = screen.getByTestId("create-connection-execution-runtime");
    expect(execution).toHaveTextContent("尚未确认加载");
    expect(execution).toHaveTextContent("重载执行层");
    expect(toastMocks.success).toHaveBeenCalledWith(
      "连接已创建：demo-mysql（配置已保存，执行层尚未确认加载）"
    );
  });

  it("maps CONNECTION_ALREADY_EXISTS on dryRun", async () => {
    stubFetch({
      "POST /api/connections": () =>
        new Response(
          JSON.stringify({
            ok: false,
            error: { code: "CONNECTION_ALREADY_EXISTS", message: "exists" }
          }),
          { status: 409 }
        )
    });

    renderDrawer();
    fillRequiredFields({ id: "other-mysql" });
    fireEvent.click(screen.getByTestId("create-connection-preview-btn"));

    await waitFor(() => {
      expect(screen.getByTestId("create-connection-error")).toHaveTextContent("连接 ID 已存在");
    });
    expect(toastMocks.error).toHaveBeenCalledWith("连接 ID 已存在");
    expect(screen.queryByTestId("create-connection-confirm-btn")).not.toBeInTheDocument();
  });

  it("keeps the created connection when the post-write connectivity test fails", async () => {
    stubFetch({
      "POST /api/connections": (body) => {
        if ((body as { dryRun?: boolean }).dryRun === false) {
          return new Response(
            JSON.stringify({
              ok: true,
              data: {
                written: true,
                secretRelPath: ".ktx/secrets/demo-mysql-password",
                connection: {
                  id: "demo-mysql",
                  driver: "mysql",
                  schemas: [],
                  enabledTables: []
                },
                test: { status: "error", message: "Access denied for user", durationMs: 8 },
                runtimeAck: true,
                policyRuntimeAck: true,
                policyRuntimeIssues: []
              }
            })
          );
        }
        return new Response(
          JSON.stringify({
            ok: true,
            data: {
              diff: "+ demo-mysql\n",
              proposedYaml: "connections: {}\n",
              secretRelPath: ".ktx/secrets/demo-mysql-password",
              connection: {
                id: "demo-mysql",
                driver: "mysql",
                schemas: [],
                enabledTables: []
              }
            }
          })
        );
      }
    });

    renderDrawer();
    fillRequiredFields();
    fireEvent.click(screen.getByTestId("create-connection-preview-btn"));
    await waitFor(() => screen.getByTestId("create-connection-confirm-btn"));
    fireEvent.click(screen.getByTestId("create-connection-confirm-btn"));

    await waitFor(() => {
      expect(screen.getByTestId("create-connection-success")).toBeInTheDocument();
    });
    expect(screen.getByTestId("create-connection-test-warning")).toHaveTextContent("连通测试未通过");
    expect(screen.getByTestId("create-connection-test-warning")).toHaveTextContent("配置已保存");
    expect(toastMocks.success).toHaveBeenCalledWith(
      "连接已创建：demo-mysql（连通测试未通过，配置已保存）"
    );
  });

  it("creates a sqlite connection with file-based inputs", async () => {
    const bodies: unknown[] = [];
    stubFetch({
      "POST /api/connections": (body) => {
        bodies.push(body);
        const payload = body as { dryRun?: boolean; id?: string };
        if (payload.dryRun === false) {
          return new Response(
            JSON.stringify({
              ok: true,
              data: {
                written: true,
                connection: {
                  id: "local-sqlite",
                  driver: "sqlite",
                  database: "data/my.sqlite",
                  schemas: [],
                  enabledTables: []
                },
                test: { status: "ok", durationMs: 5 },
                runtimeAck: true,
                policyRuntimeAck: true,
                policyRuntimeIssues: []
              }
            })
          );
        }
        return new Response(
          JSON.stringify({
            ok: true,
            data: {
              diff: "+  local-sqlite:\n+    driver: sqlite\n",
              proposedYaml: "connections:\n  local-sqlite:\n    driver: sqlite\n",
              connection: {
                id: "local-sqlite",
                driver: "sqlite",
                database: "data/my.sqlite",
                schemas: [],
                enabledTables: []
              }
            }
          })
        );
      }
    });

    renderDrawer();
    fireEvent.change(screen.getByTestId("create-connection-id"), {
      target: { value: "local-sqlite" }
    });
    fireEvent.change(screen.getByTestId("create-connection-driver"), {
      target: { value: "sqlite" }
    });
    fireEvent.change(screen.getByTestId("create-connection-database"), {
      target: { value: "data/my.sqlite" }
    });
    fireEvent.click(screen.getByTestId("create-connection-preview-btn"));

    await waitFor(() => {
      expect(screen.getByTestId("create-connection-confirm-btn")).toBeInTheDocument();
    });
    expect(screen.queryByText(/将写入密码文件/)).not.toBeInTheDocument();
    expect(bodies[0]).toMatchObject({
      dryRun: true,
      id: "local-sqlite",
      driver: "sqlite",
      database: "data/my.sqlite"
    });
    expect(bodies[0]).not.toHaveProperty("host");
    expect(bodies[0]).not.toHaveProperty("password");

    fireEvent.click(screen.getByTestId("create-connection-confirm-btn"));
    await waitFor(() => {
      expect(screen.getByTestId("create-connection-success")).toBeInTheDocument();
    });
    expect(toastMocks.success).toHaveBeenCalledWith("连接已创建：local-sqlite");
  });
});

function previewPayload() {
  return new Response(
    JSON.stringify({
      ok: true,
      data: {
        diff: "@@ -0,0 +1 @@\n+  demo-mysql:\n+    password: file:.ktx/secrets/demo-mysql-password\n",
        proposedYaml: "connections:\n  demo-mysql:\n    password: file:.ktx/secrets/demo-mysql-password\n",
        secretRelPath: ".ktx/secrets/demo-mysql-password",
        connection: {
          id: "demo-mysql",
          driver: "mysql",
          schemas: [],
          enabledTables: []
        }
      }
    })
  );
}

function endpointGatePayload(
  reason: "multiple" | "username_differs" | "reuse_existing_credentials" = "reuse_existing_credentials",
  matches = [
    {
      id: "mysql-aliyun",
      driver: "mysql",
      host: "127.0.0.1",
      port: "3306",
      database: "dataforai",
      username: "lucy_ro",
      schemas: ["dataforai"]
    }
  ]
) {
  return new Response(
    JSON.stringify({
      ok: false,
      error: {
        code: "ENDPOINT_ALREADY_CONNECTED",
        message:
          reason === "multiple"
            ? "请选择要把 Schema 加到哪一条连接。"
            : "主机端口已有连接。添加 Schema 将使用已有凭据，新输入的密码不会保存。",
        detail: { reason, schema: "analytics", matches }
      }
    }),
    { status: 409, headers: { "content-type": "application/json" } }
  );
}

describe("CreateConnectionDrawer UX", () => {
  it("shows human-readable id rules instead of a raw regex", () => {
    renderDrawer();
    expect(screen.getByText("小写字母开头，仅小写字母、数字、下划线和短横线，2–64 个字符")).toBeInTheDocument();
    expect(screen.queryByText(/\^\[a-z\]/)).not.toBeInTheDocument();
    expect(screen.getByText("连接标识 (ID)")).toBeInTheDocument();
    expect(screen.getByText("数据库类型")).toBeInTheDocument();
    expect(screen.getByText("主机")).toBeInTheDocument();
    expect(screen.getByText("数据库")).toBeInTheDocument();
    expect(screen.getByText("用户名")).toBeInTheDocument();
    expect(screen.getByText("数据库密码")).toBeInTheDocument();
    expect(screen.getByTestId("create-connection-database-hint")).toHaveTextContent("hive_jd.app");
    expect(screen.getByTestId("create-connection-secret-banner")).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "测试连接" })).toBeInTheDocument();
    expect(screen.getByTestId("create-connection-advanced")).not.toHaveAttribute("open");
  });

  it("toggles password visibility", () => {
    renderDrawer();
    const input = screen.getByTestId("create-connection-password");
    expect(input).toHaveAttribute("type", "password");
    fireEvent.click(screen.getByTestId("create-connection-password-toggle"));
    expect(input).toHaveAttribute("type", "text");
  });

  it("closes on Escape", () => {
    const onClose = vi.fn();
    renderDrawer([], onClose);
    fireEvent.keyDown(document, { key: "Escape" });
    expect(onClose).toHaveBeenCalledTimes(1);
  });

  it("sends the filled password when probing the connection", async () => {
    const bodies: unknown[] = [];
    stubFetch({
      "POST /api/connections/probe": (body) => {
        bodies.push(body);
        return new Response(
          JSON.stringify({
            ok: true,
            data: { status: "ok", latencyMs: 8 }
          })
        );
      }
    });

    renderDrawer();
    fillRequiredFields();
    fireEvent.click(screen.getByTestId("create-connection-test-btn"));
    await waitFor(() => {
      expect(screen.getByTestId("create-connection-probe-result")).toHaveTextContent("连接成功");
    });
    expect(bodies[0]).toMatchObject({
      driver: "mysql",
      host: "127.0.0.1",
      port: 3306,
      username: "lucy_ro",
      password: "s3cret"
    });
    expect(bodies[0]).not.toHaveProperty("dryRun");
  });

  it("shows the password-required probe error without calling it a credential mismatch", async () => {
    stubFetch({
      "POST /api/connections/probe": () =>
        new Response(
          JSON.stringify({
            ok: false,
            error: { code: "CONNECTION_PASSWORD_REQUIRED", message: "数据库密码为必填项" }
          }),
          { status: 400 }
        )
    });

    renderDrawer();
    fillRequiredFields();
    fireEvent.click(screen.getByTestId("create-connection-test-btn"));
    await waitFor(() => {
      expect(screen.getByTestId("create-connection-probe-result")).toHaveTextContent(
        "数据库密码为必填项"
      );
    });
    expect(screen.getByTestId("create-connection-probe-result")).not.toHaveTextContent(
      "用户名或密码不正确"
    );
  });

  it("blocks preview after failed probe until override is checked", async () => {
    stubFetch({
      "POST /api/connections/probe": () =>
        new Response(
          JSON.stringify({
            ok: true,
            data: { status: "error", message: "Access denied" }
          })
        )
    });

    renderDrawer();
    fillRequiredFields();
    fireEvent.click(screen.getByTestId("create-connection-test-btn"));
    await waitFor(() => {
      expect(screen.getByTestId("create-connection-probe-result")).toHaveTextContent("连接失败");
    });
    expect(screen.getByTestId("create-connection-preview-btn")).toBeDisabled();
    fireEvent.click(screen.getByTestId("create-connection-probe-override"));
    expect(screen.getByTestId("create-connection-preview-btn")).not.toBeDisabled();
  });

  it("lets preview proceed after failed probe when override is checked", async () => {
    const bodies: unknown[] = [];
    stubFetch({
      "POST /api/connections/probe": () =>
        new Response(
          JSON.stringify({
            ok: true,
            data: { status: "error", message: "Access denied" }
          })
        ),
      "POST /api/connections": (body) => {
        bodies.push(body);
        return previewPayload();
      }
    });

    renderDrawer();
    fillRequiredFields();
    fireEvent.click(screen.getByTestId("create-connection-test-btn"));
    await waitFor(() => {
      expect(screen.getByTestId("create-connection-probe-result")).toHaveTextContent("连接失败");
    });
    fireEvent.click(screen.getByTestId("create-connection-probe-override"));
    fireEvent.click(screen.getByTestId("create-connection-preview-btn"));
    await waitFor(() => {
      expect(screen.getByTestId("create-connection-confirm-btn")).toBeInTheDocument();
    });
    expect(bodies[0]).toMatchObject({ dryRun: true, id: "demo-mysql" });
    expect(bodies[0]).not.toHaveProperty("password");
  });

  it("keeps paired fields on a shared 3-row subgrid", () => {
    renderDrawer();
    const pair = screen.getByTestId("create-connection-username").closest(
      ".pl-connection-field-pair"
    );
    expect(pair).not.toBeNull();
    expect(pair?.querySelectorAll(":scope > .pl-connection-field--pair")).toHaveLength(2);
    const userField = screen.getByTestId("create-connection-username").closest(
      ".pl-connection-field--pair"
    );
    expect(userField?.querySelector(".pl-connection-field-message")).toBeInTheDocument();
  });

  it("reserves a message row even when username has no hint", () => {
    renderDrawer();
    const userField = screen.getByTestId("create-connection-username").closest("label");
    const passField = screen.getByTestId("create-connection-password").closest("label");
    expect(userField?.querySelector(".pl-connection-field-message")?.textContent ?? "").toBe("");
    expect(passField?.querySelector(".pl-connection-field-message")?.textContent).toContain(
      "仅本次提交使用"
    );
  });

  it("uses subgrid for connection field pairs", () => {
    const css = loadAggregatedCss();
    expect(css).toMatch(
      /\.pl-connection-field-pair\s*\{[^}]*grid-template-rows:\s*auto\s+auto\s+auto/s
    );
    expect(css).toMatch(/\.pl-connection-field--pair\s*\{[^}]*grid-template-rows:\s*subgrid/s);
  });
});

describe("CreateConnectionDrawer endpoint gate", () => {
  it("shows add schema instead of a new-connection preview when the host port is already connected", async () => {
    stubFetch({
      "POST /api/connections": () =>
        new Response(
          JSON.stringify({
            ok: false,
            error: {
              code: "ENDPOINT_ALREADY_CONNECTED",
              message: "主机端口已有连接。添加 Schema 将使用已有凭据，新输入的密码不会保存。",
              detail: {
                reason: "reuse_existing_credentials",
                schema: "analytics",
                matches: [
                  {
                    id: "mysql-aliyun",
                    driver: "mysql",
                    host: "127.0.0.1",
                    port: "3306",
                    database: "dataforai",
                    username: "lucy_ro",
                    schemas: ["dataforai"]
                  }
                ]
              }
            }
          }),
          { status: 409, headers: { "content-type": "application/json" } }
        )
    });
    renderDrawer();
    fillRequiredFields();
    fireEvent.click(screen.getByTestId("create-connection-preview-btn"));
    expect(await screen.findByTestId("endpoint-gate-panel")).toHaveTextContent("将使用已有凭据，新输入的密码不会保存");
    expect(screen.getByTestId("endpoint-gate-add-schema")).toBeInTheDocument();
    expect(screen.getByTestId("endpoint-gate-separate")).toBeInTheDocument();
    expect(screen.queryByTestId("create-connection-preview-btn")).not.toBeVisible();
  });

  it("refreshes live schemas and adds the schema to the existing connection", async () => {
    const live = vi.fn(() =>
      new Response(
        JSON.stringify({
          ok: true,
          data: {
            status: "ok",
            connectionId: "mysql-aliyun",
            schemas: [{ schema: "analytics", tableCount: 3 }],
            fetchedAt: "2026-09-28T00:00:00.000Z",
            cached: false,
            wireProtocol: "mysql"
          }
        })
      )
    );
    const add = vi.fn(() =>
      new Response(JSON.stringify({ ok: true, data: { written: true } }))
    );
    const { onClose } = renderDrawer();
    stubFetch({
      "POST /api/connections": () => endpointGatePayload(),
      "GET /api/connections/mysql-aliyun/live-schemas?refresh=1": live,
      "POST /api/connections/mysql-aliyun/schemas": add
    });
    fillRequiredFields();
    fireEvent.click(screen.getByTestId("create-connection-preview-btn"));
    fireEvent.click(await screen.findByTestId("endpoint-gate-add-schema"));

    await waitFor(() => expect(add).toHaveBeenCalledWith({ schema: "analytics", dryRun: false }));
    expect(live).toHaveBeenCalledOnce();
    expect(toastMocks.success).toHaveBeenCalledWith("已添加 Schema: analytics");
    expect(onClose).toHaveBeenCalledOnce();
  });

  it("offers a separate connection only after a fresh lookup cannot find the schema", async () => {
    const createBodies: unknown[] = [];
    stubFetch({
      "POST /api/connections": (body) => {
        createBodies.push(body);
        if ((body as { dryRun?: boolean }).dryRun === false) {
          return new Response(
            JSON.stringify({
              ok: true,
              data: {
                written: true,
                connection: { id: "demo-mysql", driver: "mysql", schemas: ["analytics"], enabledTables: [] },
                test: { status: "ok" },
                runtimeAck: true,
                policyRuntimeAck: true,
                policyRuntimeIssues: []
              }
            })
          );
        }
        return endpointGatePayload();
      },
      "GET /api/connections/mysql-aliyun/live-schemas?refresh=1": () =>
        new Response(
          JSON.stringify({
            ok: true,
            data: {
              status: "ok",
              connectionId: "mysql-aliyun",
              schemas: [],
              fetchedAt: "2026-09-28T00:00:00.000Z",
              cached: false,
              wireProtocol: "mysql"
            }
          })
        )
    });
    renderDrawer();
    fillRequiredFields();
    fireEvent.click(screen.getByTestId("create-connection-preview-btn"));
    fireEvent.click(await screen.findByTestId("endpoint-gate-add-schema"));
    expect(await screen.findByText("已有连接看不到该 Schema。")).toBeInTheDocument();
    fireEvent.click(screen.getByTestId("endpoint-gate-separate"));

    await screen.findByTestId("create-connection-success");
    expect(createBodies[1]).toMatchObject({
      dryRun: false,
      password: "s3cret",
      acknowledgeSeparateConnection: true
    });
  });

  it("allows retrying a failed live lookup without recreating the gate", async () => {
    let attempts = 0;
    const add = vi.fn(() =>
      new Response(JSON.stringify({ ok: true, data: { written: true } }))
    );
    stubFetch({
      "POST /api/connections": () => endpointGatePayload(),
      "GET /api/connections/mysql-aliyun/live-schemas?refresh=1": () => {
        attempts += 1;
        return new Response(
          JSON.stringify({
            ok: true,
            data:
              attempts === 1
                ? {
                    status: "error",
                    connectionId: "mysql-aliyun",
                    schemas: [],
                    fetchedAt: "2026-09-28T00:00:00.000Z",
                    cached: false,
                    reason: "temporary timeout",
                    wireProtocol: "mysql"
                  }
                : {
                    status: "ok",
                    connectionId: "mysql-aliyun",
                    schemas: [{ schema: "analytics", tableCount: 3 }],
                    fetchedAt: "2026-09-28T00:00:01.000Z",
                    cached: false,
                    wireProtocol: "mysql"
                  }
          })
        );
      },
      "POST /api/connections/mysql-aliyun/schemas": add
    });
    renderDrawer();
    fillRequiredFields();
    fireEvent.click(screen.getByTestId("create-connection-preview-btn"));
    fireEvent.click(await screen.findByTestId("endpoint-gate-add-schema"));
    expect(await screen.findByText("temporary timeout")).toBeInTheDocument();
    expect(screen.queryByTestId("endpoint-gate-separate")).not.toBeInTheDocument();
    fireEvent.click(screen.getByTestId("endpoint-gate-retry-live"));

    await waitFor(() => expect(add).toHaveBeenCalledOnce());
    expect(attempts).toBe(2);
  });

  it("requires choosing one existing connection before adding with multiple matches", async () => {
    const add = vi.fn(() =>
      new Response(JSON.stringify({ ok: true, data: { written: true } }))
    );
    const matches = [
      {
        id: "mysql-a",
        driver: "mysql",
        host: "127.0.0.1",
        port: "3306",
        database: "dataforai",
        username: "lucy_ro",
        schemas: ["dataforai"]
      },
      {
        id: "mysql-b",
        driver: "mysql",
        host: "127.0.0.1",
        port: "3306",
        database: "other",
        username: "lucy_ro",
        schemas: ["other"]
      }
    ];
    stubFetch({
      "POST /api/connections": () => endpointGatePayload("multiple", matches),
      "GET /api/connections/mysql-b/live-schemas?refresh=1": () =>
        new Response(
          JSON.stringify({
            ok: true,
            data: {
              status: "ok",
              connectionId: "mysql-b",
              schemas: [{ schema: "analytics", tableCount: 1 }],
              fetchedAt: "2026-09-28T00:00:00.000Z",
              cached: false,
              wireProtocol: "mysql"
            }
          })
        ),
      "POST /api/connections/mysql-b/schemas": add
    });
    renderDrawer();
    fillRequiredFields();
    fireEvent.click(screen.getByTestId("create-connection-preview-btn"));
    const addButton = await screen.findByTestId("endpoint-gate-add-schema");
    expect(addButton).toBeDisabled();
    fireEvent.click(screen.getByTestId("endpoint-gate-match-mysql-b"));
    expect(addButton).not.toBeDisabled();
    fireEvent.click(addButton);

    await waitFor(() => expect(add).toHaveBeenCalledWith({ schema: "analytics", dryRun: false }));
  });

  it("sends a browser-filled password that never went through onChange", async () => {
    const bodies: unknown[] = [];
    stubFetch({
      "POST /api/connections/probe": (body) => {
        bodies.push(body);
        return new Response(JSON.stringify({ ok: true, data: { status: "ok", latencyMs: 4 } }));
      }
    });
    renderDrawer();
    fillRequiredFields({ password: "" });
    const input = screen.getByTestId("create-connection-password") as HTMLInputElement;
    Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")?.set?.call(input, "filled-by-browser");
    fireEvent.click(screen.getByTestId("create-connection-test-btn"));
    await waitFor(() => {
      expect(bodies[0]).toMatchObject({ password: "filled-by-browser", host: "127.0.0.1" });
    });
  });

  it("offers a new card for another catalog on the same host instead of reusing one", async () => {
    const bodies: unknown[] = [];
    stubFetch({
      "POST /api/connections": (body) => {
        bodies.push(body);
        if ((body as { acknowledgeDifferentDatabase?: boolean }).acknowledgeDifferentDatabase) {
          return previewPayload();
        }
        return new Response(
          JSON.stringify({
            ok: false,
            error: {
              code: "SAME_SERVER_DIFFERENT_DATABASE",
              message: "这是另一个外部目录，不会加到已有连接。确认后将新增一张连接卡片。",
              detail: {
                requestedDatabase: "hive_jd.app",
                matches: [
                  {
                    id: "doris-main",
                    driver: "mysql",
                    host: "172.16.19.21",
                    port: "9030",
                    database: "chatbi",
                    username: "chatbi",
                    schemas: ["chatbi"]
                  },
                  {
                    id: "hive",
                    driver: "mysql",
                    host: "172.16.19.21",
                    port: "9030",
                    database: "dm",
                    username: "chatbi",
                    schemas: ["dm"]
                  },
                  {
                    id: "hive-1",
                    driver: "mysql",
                    host: "172.16.19.21",
                    port: "9030",
                    database: "hive.dw",
                    username: "chatbi",
                    schemas: ["dw"]
                  }
                ]
              }
            }
          }),
          { status: 409, headers: { "content-type": "application/json" } }
        );
      }
    });
    renderDrawer();
    fillRequiredFields({
      id: "hive-jd",
      host: "172.16.19.21",
      port: "9030",
      database: "hive_jd.app",
      username: "chatbi",
      password: "sim-secret"
    });
    fireEvent.change(screen.getByTestId("create-connection-schemas"), { target: { value: "app" } });
    fireEvent.click(screen.getByTestId("create-connection-preview-btn"));
    expect(await screen.findByText("这是另一个外部目录，不会加到已有连接。确认后将新增一张连接卡片。")).toBeInTheDocument();
    expect(screen.queryByText("请选择要把 Schema 加到哪一条连接。")).not.toBeInTheDocument();
    expect(screen.queryByText("选择已有连接")).not.toBeInTheDocument();
    expect(screen.queryByText("已有连接看不到该 Schema。")).not.toBeInTheDocument();
    expect(screen.queryByTestId("endpoint-gate-add-schema")).not.toBeInTheDocument();
    fireEvent.click(screen.getByTestId("endpoint-gate-different-database"));
    await waitFor(() => expect(bodies.length).toBeGreaterThanOrEqual(2));
    expect(bodies[1]).toMatchObject({
      id: "hive-jd",
      database: "hive_jd.app",
      schemas: ["app"],
      acknowledgeDifferentDatabase: true,
      dryRun: true
    });
    expect(screen.queryByText("已有连接看不到该 Schema。")).not.toBeInTheDocument();
  });

  it("REQ-0196 SC-01: sqlserver removes writable toggle (fixed 预期只读), defaults encrypt=true, and forwards trustServerCertificate", async () => {
    const requests: Array<{ url: string; body: Record<string, unknown> }> = [];
    stubFetch({
      "POST /api/connections/probe": (body) => {
        requests.push({ url: "probe", body: body as Record<string, unknown> });
        return new Response(JSON.stringify({ ok: true, data: { status: "ok", latencyMs: 14 } }));
      },
      "POST /api/connections": (body) => {
        const payload = body as Record<string, unknown>;
        requests.push({ url: "create", body: payload });
        if (payload.dryRun === false) {
          return new Response(
            JSON.stringify({
              ok: true,
              data: {
                written: true,
                secretRelPath: ".ktx/secrets/dw-sql-password",
                connection: {
                  id: "dw-sql",
                  driver: "sqlserver",
                  engine: "sqlserver",
                  wireProtocol: "sqlserver",
                  readOnlyExpected: true,
                  encrypt: true,
                  trustServerCertificate: true,
                  schemas: ["dbo"],
                  enabledTables: []
                },
                test: { status: "ok", durationMs: 14 },
                runtimeAck: true,
                executionRuntimeAck: true
              }
            })
          );
        }
        return new Response(
          JSON.stringify({
            ok: true,
            data: {
              diff: "+ dw-sql:",
              proposedYaml: "connections:\n  dw-sql:",
              secretRelPath: ".ktx/secrets/dw-sql-password",
              connection: {
                id: "dw-sql",
                driver: "sqlserver",
                schemas: ["dbo"],
                enabledTables: []
              }
            }
          })
        );
      }
    });

    renderDrawer();
    fireEvent.change(screen.getByTestId("create-connection-driver"), { target: { value: "sqlserver" } });
    expect(screen.getByTestId("create-connection-port")).toHaveValue("1433");
    expect(screen.queryByTestId("create-connection-readonly")).not.toBeInTheDocument();
    expect(screen.getByTestId("create-connection-sqlserver-readonly")).toHaveTextContent("预期只读");

    const trustCheckbox = screen.getByTestId("create-connection-trust-server-certificate");
    expect(trustCheckbox).not.toBeChecked();
    expect(screen.getByTestId("create-connection-sqlserver-tls")).toHaveTextContent("encrypt: true");
    fireEvent.click(trustCheckbox);
    expect(trustCheckbox).toBeChecked();

    fillRequiredFields({
      id: "dw-sql",
      host: "127.0.0.1",
      port: "1433",
      database: "lucy_demo",
      username: "lucy_ro",
      password: "StrongPassword!1"
    });
    fireEvent.change(screen.getByTestId("create-connection-schemas"), { target: { value: "dbo" } });
    fireEvent.click(screen.getByTestId("create-connection-test-btn"));
    await waitFor(() => expect(requests.some((r) => r.url === "probe")).toBe(true));

    fireEvent.click(screen.getByTestId("create-connection-preview-btn"));
    await screen.findByTestId("create-connection-confirm-btn");
    fireEvent.click(screen.getByTestId("create-connection-confirm-btn"));
    await screen.findByTestId("create-connection-success");

    expect(requests.map((r) => r.url)).toEqual(["probe", "create", "create"]);
    for (const req of requests) {
      expect(req.body).toMatchObject({
        driver: "sqlserver",
        readonly: true,
        encrypt: true,
        trustServerCertificate: true
      });
    }
  });
});
