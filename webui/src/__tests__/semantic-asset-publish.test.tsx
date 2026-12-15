// @vitest-environment jsdom
import "@testing-library/jest-dom/vitest";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { MemoryRouter } from "react-router-dom";
import { afterEach, describe, expect, it, vi } from "vitest";
import { SemanticAssetPublishButton } from "../components/semantic-assets/SemanticAssetPublishButton";
import { SemanticAssetPublishDrawer } from "../components/semantic-assets/SemanticAssetPublishDrawer";
import type {
  QueryBindRisk,
  SemanticAssetExportResponse,
  SemanticAssetPublishResponse,
  SemanticAssetReleaseRecord,
  SemanticAssetReleaseStatusResponse,
  SemanticAssetValidateResponse
} from "../lib/types";

type Handler = (body: unknown, init?: RequestInit) => Response | Promise<Response>;
type HandlerMap = Record<string, Handler>;

function stubFetch(handlers: HandlerMap) {
  const fetchMock = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
    const url = String(input);
    const method = init?.method ?? "GET";
    const key = `${method} ${url.replace(/^http:\/\/[^/]+/, "")}`;
    const handler = handlers[key] ?? handlers[`${method} ${url}`];
    if (!handler) {
      return new Response(
        JSON.stringify({ ok: false, error: { code: "NOT_FOUND", message: key } }),
        { status: 404 }
      );
    }
    return handler(init?.body, init);
  });
  vi.stubGlobal("fetch", fetchMock);
  return fetchMock;
}

function makeWrapper(initialEntries: string[] = ["/connections"]) {
  const client = new QueryClient({
    defaultOptions: { queries: { retry: false } }
  });
  const Wrapper = ({ children }: { children: React.ReactNode }) => (
    <QueryClientProvider client={client}>
      <MemoryRouter initialEntries={initialEntries}>{children}</MemoryRouter>
    </QueryClientProvider>
  );
  return { client, Wrapper };
}

function makeValidateResponse(overrides: Partial<SemanticAssetValidateResponse> = {}): SemanticAssetValidateResponse {
  return {
    valid: true,
    validationId: "val_20260730_163000_001",
    files: [
      {
        originalFilename: "chatbi.yaml",
        kind: "schemaManifest",
        targetPath: "semantic-layer/customer-db/_schema/chatbi.yaml",
        exists: false,
        sizeBytes: 96,
        sha256: "a".repeat(64),
        connectionId: "customer-db",
        schema: "chatbi",
        warnings: []
      },
      {
        originalFilename: "international_country_metrics.yaml",
        kind: "semanticSource",
        targetPath: "semantic-layer/customer-db/international_country_metrics.yaml",
        exists: false,
        sizeBytes: 84,
        sha256: "b".repeat(64),
        connectionId: "customer-db",
        sourceName: "international_country_metrics",
        physicalTable: "chatbi.ai_metric_international_country_daily",
        warnings: []
      }
    ],
    changedSources: [
      { connectionId: "customer-db", sourceName: "international_country_metrics" }
    ],
    diff: "Index: semantic-layer/customer-db/international_country_metrics.yaml\n+++ new file\n",
    warnings: [],
    errors: [],
    ...overrides
  };
}

function makeReleaseRecord(overrides: Partial<SemanticAssetReleaseRecord> = {}): SemanticAssetReleaseRecord {
  return {
    id: "rel_20260730_163000_001",
    createdAt: "2026-07-30T08:30:00.000Z",
    actor: "local-admin",
    status: "reindexing",
    connectionIds: ["customer-db"],
    files: [
      {
        targetPath: "semantic-layer/customer-db/international_country_metrics.yaml",
        kind: "semanticSource",
        sha256: "b".repeat(64),
        overwritten: false
      }
    ],
    changedSources: [
      { connectionId: "customer-db", sourceName: "international_country_metrics" }
    ],
    diff: "...",
    validation: {
      ok: true,
      results: [
        {
          connectionId: "customer-db",
          sourceName: "international_country_metrics",
          ok: true,
          exitCode: 0,
          issues: []
        }
      ]
    },
    ...overrides
  };
}

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

describe("SemanticAssetPublishButton + SemanticAssetPublishDrawer", () => {
  it("uses 发布并重建索引 as the submit CTA and 发布语义资产 as the drawer heading", async () => {
    stubFetch({});
    const { Wrapper } = makeWrapper();
    render(
      <Wrapper>
        <SemanticAssetPublishDrawer open onClose={() => undefined} />
      </Wrapper>
    );
    expect(
      screen.getByRole("heading", { name: "发布语义资产" })
    ).toBeInTheDocument();
    const drawer = screen.getByTestId("semantic-asset-publish-panel");
    expect(drawer.textContent ?? "").toMatch(/先选择目标连接并上传语义文件/);
    expect(drawer.textContent ?? "").toMatch(/同步索引供问数使用/);
    expect(drawer.textContent ?? "").not.toMatch(/\bstaging\b/i);
    const submit = screen.getByTestId("semantic-asset-publish-submit");
    expect(submit).toHaveTextContent("发布并重建索引");
  });

  it("opens the drawer when the button is clicked", async () => {
    stubFetch({});
    const { Wrapper } = makeWrapper();
    render(
      <Wrapper>
        <SemanticAssetPublishButton connectionId="customer-db" />
      </Wrapper>
    );
    fireEvent.click(screen.getByRole("button", { name: "上传语义包" }));
    expect(await screen.findByTestId("semantic-asset-publish-drawer")).toBeInTheDocument();
  });

  it("auto-validates after the user pastes a YAML file and shows the target paths", async () => {
    const handlers: HandlerMap = {
      "POST /api/semantic-assets/validate": () =>
        new Response(JSON.stringify({ ok: true, data: makeValidateResponse() }))
    };
    stubFetch(handlers);
    const { Wrapper } = makeWrapper();
    render(
      <Wrapper>
        <SemanticAssetPublishDrawer
          open
          onClose={() => undefined}
          defaultConnectionId="customer-db"
        />
      </Wrapper>
    );

    const textarea = await screen.findByTestId("semantic-asset-publish-paste");
    fireEvent.paste(textarea, {
      clipboardData: { getData: () => "name: international_country_metrics\ntable: chatbi.ai_metric_international_country_daily\n" }
    });
    await waitFor(() => {
      expect(screen.getByTestId("semantic-asset-target-paths")).toHaveTextContent(
        "semantic-layer/customer-db/international_country_metrics.yaml"
      );
    });
  });

  it("disables the publish action while validation has errors", async () => {
    const handlers: HandlerMap = {
      "POST /api/semantic-assets/validate": () =>
        new Response(
          JSON.stringify({
            ok: true,
            data: makeValidateResponse({
              valid: false,
              errors: [
                {
                  code: "UNKNOWN_SHAPE",
                  message: "既不是 schema manifest 也不是 semantic overlay",
                  line: 1,
                  column: 1
                }
              ]
            })
          })
        )
    };
    stubFetch(handlers);
    const { Wrapper } = makeWrapper();
    render(
      <Wrapper>
        <SemanticAssetPublishDrawer open onClose={() => undefined} />
      </Wrapper>
    );
    const textarea = await screen.findByTestId("semantic-asset-publish-paste");
    fireEvent.paste(textarea, {
      clipboardData: { getData: () => "title: random\n" }
    });
    await waitFor(() =>
      expect(screen.getByTestId("semantic-asset-validation-panel")).toHaveTextContent(
        "UNKNOWN_SHAPE"
      )
    );
    const submit = screen.getByTestId("semantic-asset-publish-submit") as HTMLButtonElement;
    expect(submit).toBeDisabled();
  });

  it("revalidates when file content changes even if filename and byte length stay the same", async () => {
    const bodies: unknown[] = [];
    const handlers: HandlerMap = {
      "POST /api/semantic-assets/validate": (body) => {
        bodies.push(JSON.parse(String(body)));
        return new Response(JSON.stringify({ ok: true, data: makeValidateResponse() }));
      }
    };
    stubFetch(handlers);
    const { Wrapper } = makeWrapper();
    render(
      <Wrapper>
        <SemanticAssetPublishDrawer open onClose={() => undefined} />
      </Wrapper>
    );

    const input = await screen.findByTestId("semantic-asset-publish-file");
    const first = new File(["name: source_a\ntable: chatbi.table_a\n"], "source.yaml", {
      type: "text/yaml"
    });
    const second = new File(["name: source_b\ntable: chatbi.table_b\n"], "source.yaml", {
      type: "text/yaml"
    });

    fireEvent.change(input, { target: { files: [first] } });
    await waitFor(() => expect(bodies).toHaveLength(1));
    fireEvent.change(input, { target: { files: [second] } });
    await waitFor(() => expect(bodies).toHaveLength(2));

    expect((bodies[0] as { files: Array<{ content: string }> }).files[0]?.content).toContain("source_a");
    expect((bodies[1] as { files: Array<{ content: string }> }).files[0]?.content).toContain("source_b");
  });

  it("sends zip selections as package payloads for server-side extraction", async () => {
    const bodies: unknown[] = [];
    const handlers: HandlerMap = {
      "POST /api/semantic-assets/validate": (body) => {
        bodies.push(JSON.parse(String(body)));
        return new Response(JSON.stringify({ ok: true, data: makeValidateResponse() }));
      }
    };
    stubFetch(handlers);
    const { Wrapper } = makeWrapper();
    render(
      <Wrapper>
        <SemanticAssetPublishDrawer open onClose={() => undefined} />
      </Wrapper>
    );

    const input = await screen.findByTestId("semantic-asset-publish-file");
    const zip = new File([new Uint8Array([1, 2, 3, 4])], "semantic-assets.zip", {
      type: "application/zip"
    });

    fireEvent.change(input, { target: { files: [zip] } });
    await waitFor(() => expect(bodies).toHaveLength(1));

    const payload = bodies[0] as {
      files: unknown[];
      packages: Array<{ filename: string; contentBase64: string }>;
    };
    expect(payload.files).toEqual([]);
    expect(payload.packages[0]?.filename).toBe("semantic-assets.zip");
    expect(payload.packages[0]?.contentBase64).toBe("AQIDBA==");
  });

  it("publishes and shows the reindexing state before the release status reaches published", async () => {
    let statusCalls = 0;
    const publishResponse: SemanticAssetPublishResponse = {
      accepted: true,
      release: makeReleaseRecord({ status: "reindexing" })
    };
    const handlers: HandlerMap = {
      "POST /api/semantic-assets/validate": () =>
        new Response(JSON.stringify({ ok: true, data: makeValidateResponse() })),
      "POST /api/semantic-assets/publish": () =>
        new Response(JSON.stringify({ ok: true, data: publishResponse })),
      "GET /api/semantic-assets/releases/rel_20260730_163000_001/status": () => {
        statusCalls += 1;
        const release = makeReleaseRecord({
          status: statusCalls < 2 ? "reindexing" : "published",
          reindex: { ok: true, exitCode: 0, stdout: "ok", stderr: "" }
        });
        const payload: SemanticAssetReleaseStatusResponse = { release };
        return new Response(JSON.stringify({ ok: true, data: payload }));
      }
    };
    stubFetch(handlers);
    const { Wrapper } = makeWrapper();
    render(
      <Wrapper>
        <SemanticAssetPublishDrawer open onClose={() => undefined} />
      </Wrapper>
    );
    const textarea = await screen.findByTestId("semantic-asset-publish-paste");
    fireEvent.paste(textarea, {
      clipboardData: {
        getData: () => "name: international_country_metrics\ntable: chatbi.ai_metric_international_country_daily\n"
      }
    });
    await waitFor(() => screen.getByTestId("semantic-asset-target-paths"));

    const submit = await screen.findByTestId("semantic-asset-publish-submit");
    fireEvent.click(submit);

    // The first paint is "reindexing" (the publish response).
    await waitFor(() => screen.getByTestId("semantic-asset-publish-reindexing"));

    // Status polling eventually flips the UI to "published".
    await waitFor(
      () => {
        expect(screen.getByTestId("semantic-asset-publish-success")).toBeInTheDocument();
      },
      { timeout: 4000 }
    );
    expect(statusCalls).toBeGreaterThanOrEqual(2);
  });

  it("PWB-17: the status polling stops at the terminal state — it is not a permanent background poll", async () => {
    let statusCalls = 0;
    const publishResponse: SemanticAssetPublishResponse = {
      accepted: true,
      release: makeReleaseRecord({ status: "reindexing" })
    };
    const handlers: HandlerMap = {
      "POST /api/semantic-assets/validate": () =>
        new Response(JSON.stringify({ ok: true, data: makeValidateResponse() })),
      "POST /api/semantic-assets/publish": () =>
        new Response(JSON.stringify({ ok: true, data: publishResponse })),
      "GET /api/semantic-assets/releases/rel_20260730_163000_001/status": () => {
        statusCalls += 1;
        const release = makeReleaseRecord({
          status: statusCalls < 2 ? "reindexing" : "published",
          reindex: { ok: true, exitCode: 0, stdout: "ok", stderr: "" }
        });
        const payload: SemanticAssetReleaseStatusResponse = { release };
        return new Response(JSON.stringify({ ok: true, data: payload }));
      }
    };
    stubFetch(handlers);
    const { Wrapper } = makeWrapper();
    render(
      <Wrapper>
        <SemanticAssetPublishDrawer open onClose={() => undefined} />
      </Wrapper>
    );
    const textarea = await screen.findByTestId("semantic-asset-publish-paste");
    fireEvent.paste(textarea, {
      clipboardData: {
        getData: () => "name: international_country_metrics\ntable: chatbi.ai_metric_international_country_daily\n"
      }
    });
    await waitFor(() => screen.getByTestId("semantic-asset-target-paths"));

    fireEvent.click(await screen.findByTestId("semantic-asset-publish-submit"));

    // 终态到达。
    await waitFor(
      () => {
        expect(screen.getByTestId("semantic-asset-publish-success")).toBeInTheDocument();
      },
      { timeout: 4000 }
    );
    const callsAtTerminal = statusCalls;

    // 再等两个轮询周期（轮询间隔 1500ms）——调用数不得再增长。
    await new Promise((resolve) => setTimeout(resolve, 3500));
    expect(statusCalls).toBe(callsAtTerminal);
  }, 20000);

  it("requires acknowledgeQueryBindRisk when validate reports query-bind risks", async () => {
    const queryBindRisks: QueryBindRisk[] = [
      {
        code: "QUERY_BIND_REF_UNKNOWN",
        message: "measure 引用未知列 fake_metric",
        connectionId: "customer-db",
        sourceName: "international_country_metrics",
        physicalTable: "chatbi.ai_metric_international_country_daily"
      }
    ];
    const handlers: HandlerMap = {
      "POST /api/semantic-assets/validate": () =>
        new Response(
          JSON.stringify({
            ok: true,
            data: makeValidateResponse({
              warnings: [
                {
                  code: "QUERY_BIND_REF_UNKNOWN",
                  message: "measure 引用未知列 fake_metric"
                }
              ],
              queryBindRisks
            })
          })
        )
    };
    stubFetch(handlers);
    const { Wrapper } = makeWrapper();
    render(
      <Wrapper>
        <SemanticAssetPublishDrawer open onClose={() => undefined} />
      </Wrapper>
    );
    const textarea = await screen.findByTestId("semantic-asset-publish-paste");
    fireEvent.paste(textarea, {
      clipboardData: {
        getData: () => "name: international_country_metrics\ntable: chatbi.ai_metric_international_country_daily\n"
      }
    });
    await waitFor(() => screen.getByTestId("semantic-asset-query-bind-risks"));

    const submit = screen.getByTestId("semantic-asset-publish-submit") as HTMLButtonElement;
    expect(submit).toBeDisabled();

    fireEvent.click(screen.getByTestId("semantic-asset-publish-ack-query-bind"));
    await waitFor(() => expect(submit).not.toBeDisabled());
  });

  it("shows the blocked banner when the publish returns 422 VALIDATION_GATE_FAILED", async () => {
    const handlers: HandlerMap = {
      "POST /api/semantic-assets/validate": () =>
        new Response(JSON.stringify({ ok: true, data: makeValidateResponse() })),
      "POST /api/semantic-assets/publish": () =>
        new Response(
          JSON.stringify({
            ok: false,
            error: { code: "VALIDATION_GATE_FAILED", message: "ktx sl validate failed" },
            data: {
              errors: [
                {
                  code: "VALIDATION_GATE_FAILED",
                  message: "ktx sl validate failed: measure expr is invalid"
                }
              ]
            }
          }),
          { status: 422 }
        )
    };
    stubFetch(handlers);
    const { Wrapper } = makeWrapper();
    render(
      <Wrapper>
        <SemanticAssetPublishDrawer open onClose={() => undefined} />
      </Wrapper>
    );
    const textarea = await screen.findByTestId("semantic-asset-publish-paste");
    fireEvent.paste(textarea, {
      clipboardData: {
        getData: () => "name: international_country_metrics\ntable: chatbi.ai_metric_international_country_daily\n"
      }
    });
    await waitFor(() => screen.getByTestId("semantic-asset-target-paths"));

    fireEvent.click(screen.getByTestId("semantic-asset-publish-submit"));

    await waitFor(() =>
      expect(screen.getByTestId("semantic-asset-publish-blocked")).toHaveTextContent("发布被阻断")
    );
  });

  it("renders the export button as a primary action and never inlines a constructed file URL", async () => {
    const exportResponse: SemanticAssetExportResponse = {
      exportId: "exp_20260730_163000_001",
      filename: "lucy-semantic-asset-exp_20260730_163000_001.zip",
      sizeBytes: 1024,
      sha256: "0".repeat(64),
      downloadUrl: "/api/semantic-assets/exports/exp_20260730_163000_001/download",
      includedFiles: ["semantic-layer/customer-db/international_country_metrics.yaml"],
      excludedFiles: [
        { path: ".ktx/secrets", reason: "forbidden-prefix" },
        { path: ".env", reason: "forbidden-file" }
      ]
    };
    const handlers: HandlerMap = {
      "POST /api/semantic-assets/export": () =>
        new Response(
          JSON.stringify({ ok: true, data: exportResponse })
        )
    };
    stubFetch(handlers);
    const { Wrapper } = makeWrapper();
    // Import via the test path: pulling the named export would force a circular
    // import from the page; we just render the button directly.
    const { SemanticAssetExportButton } = await import(
      "../components/semantic-assets/SemanticAssetExportButton"
    );
    render(
      <Wrapper>
        <SemanticAssetExportButton label="下载当前全量资产包 (.zip)" />
      </Wrapper>
    );
    fireEvent.click(screen.getByTestId("semantic-asset-export-button"));
    await waitFor(() => screen.getByTestId("semantic-asset-export-summary"));
    const link = screen.getByTestId("semantic-asset-export-download") as HTMLAnchorElement;
    expect(link.getAttribute("href")).toBe(
      "/api/semantic-assets/exports/exp_20260730_163000_001/download"
    );
    // The summary must explicitly show "Secrets 已强制排除".
    expect(screen.getByTestId("semantic-asset-export-summary")).toHaveTextContent(
      "Secrets 已强制排除"
    );
  });

  it("REQ-0271: uploads a real named file with selected connection and keeps non-missing-table errors accurate", async () => {
    const validateBodies: unknown[] = [];
    const handlers: HandlerMap = {
      "GET /api/connections": () =>
        new Response(
          JSON.stringify({
            ok: true,
            data: {
              connections: [
                { id: "hive-jd", schemas: ["app"], enabledTables: [] },
                { id: "demo", schemas: ["public"], enabledTables: [] }
              ]
            }
          })
        ),
      "POST /api/semantic-assets/validate": (_body) => {
        validateBodies.push(typeof _body === "string" ? JSON.parse(_body) : _body);
        return new Response(
          JSON.stringify({
            ok: true,
            data: makeValidateResponse({
              valid: false,
              files: [
                {
                  originalFilename: "overlay-missing-table.yaml",
                  kind: "semanticSource",
                  targetPath: "semantic-layer/hive-jd/overlay-missing-table.yaml",
                  exists: false,
                  sizeBytes: 64,
                  sha256: "e".repeat(64),
                  connectionId: "hive-jd",
                  warnings: []
                }
              ],
              errors: [
                {
                  code: "YAML_PARSE_FAILED",
                  message: "无法解析 YAML：缩进不正确",
                  filePath: "overlay-missing-table.yaml"
                }
              ]
            })
          })
        );
      }
    };
    stubFetch(handlers);
    const { Wrapper } = makeWrapper();
    const retained: SemanticAssetValidateResponse[] = [];
    render(
      <Wrapper>
        <SemanticAssetPublishDrawer
          open
          onClose={() => undefined}
          onValidationChange={(validation) => {
            if (validation) retained.push(validation);
          }}
        />
      </Wrapper>
    );

    const connection = await screen.findByTestId("semantic-asset-publish-connection");
    await waitFor(() => expect(connection).toHaveTextContent("hive-jd"));
    fireEvent.change(connection, { target: { value: "hive-jd" } });
    expect(connection).toHaveValue("hive-jd");

    const fileInput = screen.getByTestId("semantic-asset-publish-file") as HTMLInputElement;
    const file = new File(
      ["connection: hive-jd\nschema: app\ngrain: []\n"],
      "overlay-missing-table.yaml",
      { type: "text/yaml" }
    );
    Object.defineProperty(fileInput, "files", { configurable: true, value: [file] });
    fireEvent.change(fileInput);

    await waitFor(() => expect(validateBodies.length).toBeGreaterThan(0));
    const lastBody = validateBodies.at(-1) as {
      defaultConnectionId?: string;
      files?: Array<{ filename: string }>;
    };
    expect(lastBody.defaultConnectionId).toBe("hive-jd");
    expect(lastBody.files?.[0]?.filename).toBe("overlay-missing-table.yaml");

    expect(await screen.findByTestId("grain-upload-validation-retain")).toHaveTextContent(
      "YAML_PARSE_FAILED"
    );
    expect(screen.queryByTestId("grain-upload-missing-table-hint")).not.toBeInTheDocument();
    expect(screen.getByTestId("semantic-asset-publish-files")).toHaveTextContent(
      "overlay-missing-table.yaml"
    );
    expect(retained.at(-1)?.errors[0]?.code).toBe("YAML_PARSE_FAILED");
  });

  it("REQ-0271: surfaces OVERLAY_MISSING_TABLE maintenance path and notifies host without clearing on close", async () => {
    const retained: SemanticAssetValidateResponse[] = [];
    const handlers: HandlerMap = {
      "GET /api/connections": () =>
        new Response(
          JSON.stringify({
            ok: true,
            data: {
              connections: [{ id: "customer-db", schemas: ["chatbi"], enabledTables: [] }]
            }
          })
        ),
      "POST /api/semantic-assets/validate": () =>
        new Response(
          JSON.stringify({
            ok: true,
            data: makeValidateResponse({
              valid: false,
              files: [
                {
                  originalFilename: "merge_preview.yaml",
                  kind: "semanticSource",
                  targetPath: "semantic-layer/customer-db/merge_preview.yaml",
                  exists: false,
                  sizeBytes: 12,
                  sha256: "c".repeat(64),
                  connectionId: "customer-db",
                  warnings: []
                }
              ],
              errors: [
                {
                  code: "OVERLAY_MISSING_TABLE",
                  message:
                    "overlay 缺少必需的 `table` 字段。若这是单表合并预览，请改用语义维护包（semantic-maintenance-package/v1）。",
                  filePath: "merge_preview.yaml"
                }
              ]
            })
          })
        )
    };
    stubFetch(handlers);
    const { Wrapper } = makeWrapper();
    const onClose = vi.fn();
    const { rerender } = render(
      <Wrapper>
        <SemanticAssetPublishDrawer
          open
          onClose={onClose}
          onValidationChange={(validation) => {
            if (validation) retained.push(validation);
          }}
        />
      </Wrapper>
    );

    const textarea = await screen.findByTestId("semantic-asset-publish-paste");
    fireEvent.paste(textarea, {
      clipboardData: { getData: () => "name: ghost\n" }
    });

    expect(await screen.findByTestId("grain-upload-missing-table-hint")).toBeInTheDocument();
    expect(await screen.findByTestId("grain-upload-retain-note")).toHaveTextContent(
      "原文件仍保留"
    );
    expect(await screen.findByTestId("grain-upload-retained-files")).toHaveTextContent(
      "merge_preview.yaml"
    );
    await waitFor(() => expect(retained.length).toBeGreaterThan(0));
    expect(retained.at(-1)?.errors[0]?.code).toBe("OVERLAY_MISSING_TABLE");
    expect(await screen.findByTestId("semantic-asset-publish-files")).toBeInTheDocument();

    rerender(
      <Wrapper>
        <SemanticAssetPublishDrawer
          open={false}
          onClose={onClose}
          onValidationChange={(validation) => {
            if (validation) retained.push(validation);
          }}
        />
      </Wrapper>
    );
    // Closing must not force a null clear through onValidationChange.
    expect(retained.every((row) => row !== null)).toBe(true);
    expect(retained.at(-1)?.errors[0]?.filePath).toBe("merge_preview.yaml");

    // Reopen: selected files must still be present (not tip-only).
    rerender(
      <Wrapper>
        <SemanticAssetPublishDrawer
          open
          onClose={onClose}
          onValidationChange={(validation) => {
            if (validation) retained.push(validation);
          }}
        />
      </Wrapper>
    );
    expect(await screen.findByTestId("semantic-asset-publish-files")).toBeInTheDocument();
  });

  it("REQ-0212/GR: writeBlocked disables republish submit while validate remains available", async () => {
    const publishCalls: unknown[] = [];
    const handlers: HandlerMap = {
      "GET /api/connections": () =>
        new Response(
          JSON.stringify({
            ok: true,
            data: {
              connections: [{ id: "customer-db", schemas: ["chatbi"], enabledTables: [] }]
            }
          })
        ),
      "POST /api/semantic-assets/validate": () =>
        new Response(JSON.stringify({ ok: true, data: makeValidateResponse() })),
      "POST /api/semantic-assets/publish": (_body) => {
        publishCalls.push(_body);
        return new Response(
          JSON.stringify({
            ok: false,
            error: { code: "BLOCKED", message: "should not publish" }
          }),
          { status: 409 }
        );
      }
    };
    stubFetch(handlers);
    const { Wrapper } = makeWrapper();
    render(
      <Wrapper>
        <SemanticAssetPublishDrawer
          open
          onClose={() => undefined}
          writeBlocked
          writeBlockedReason="相关发布仍在进行，请查看进度，无需再次同步。"
        />
      </Wrapper>
    );

    const textarea = await screen.findByTestId("semantic-asset-publish-paste");
    fireEvent.paste(textarea, {
      clipboardData: { getData: () => "name: ok\n" }
    });
    await waitFor(() =>
      expect(screen.getByTestId("semantic-asset-publish-submit")).toBeDisabled()
    );
    expect(screen.getByTestId("semantic-asset-publish-write-blocked")).toHaveTextContent(
      "相关发布仍在进行"
    );
    fireEvent.click(screen.getByTestId("semantic-asset-publish-submit"));
    expect(publishCalls).toEqual([]);
  });

  function makeMaintenanceValidateResponse(
    overrides: Partial<SemanticAssetValidateResponse> = {}
  ): SemanticAssetValidateResponse {
    return makeValidateResponse({
      validationId: "val_batch_001",
      batchId: "batch_001",
      status: "staged",
      noChange: false,
      scopeId: "scope_001",
      exportId: "exp_001",
      candidateDigest: "cand_digest_001",
      planDigest: "plan_digest_fixed_001",
      overwriteSet: [
        "semantic-layer/customer-db/international_country_metrics.yaml"
      ],
      files: [
        {
          originalFilename: "customer-db/international_country_metrics.yaml",
          kind: "semanticSource",
          targetPath: "semantic-layer/customer-db/international_country_metrics.yaml",
          exists: true,
          sizeBytes: 84,
          sha256: "b".repeat(64),
          connectionId: "customer-db",
          sourceName: "international_country_metrics",
          physicalTable: "chatbi.ai_metric_international_country_daily",
          warnings: []
        }
      ],
      ...overrides
    });
  }

  it("RC2/CR: maintenance batch publish sends idempotencyKey+planDigest+overwriteTargets and reuses key on retry", async () => {
    const publishBodies: Array<Record<string, unknown>> = [];
    let publishAttempts = 0;
    const handlers: HandlerMap = {
      "POST /api/semantic-assets/validate": () =>
        new Response(JSON.stringify({ ok: true, data: makeMaintenanceValidateResponse() })),
      "POST /api/semantic-assets/publish": (body) => {
        publishAttempts += 1;
        publishBodies.push(JSON.parse(String(body)) as Record<string, unknown>);
        if (publishAttempts === 1) {
          return new Response(
            JSON.stringify({
              ok: false,
              error: {
                code: "PUBLISH_IN_PROGRESS",
                message: "已有发布批次正在进行"
              }
            }),
            { status: 409 }
          );
        }
        return new Response(
          JSON.stringify({
            ok: true,
            data: {
              accepted: true,
              release: makeReleaseRecord({ status: "reindexing" })
            } satisfies SemanticAssetPublishResponse
          })
        );
      },
      "GET /api/semantic-assets/releases/rel_20260730_163000_001/status": () =>
        new Response(
          JSON.stringify({
            ok: true,
            data: {
              release: makeReleaseRecord({
                status: "published",
                reindex: { ok: true, exitCode: 0, stdout: "ok", stderr: "" }
              })
            } satisfies SemanticAssetReleaseStatusResponse
          })
        )
    };
    stubFetch(handlers);
    const { Wrapper } = makeWrapper();
    render(
      <Wrapper>
        <SemanticAssetPublishDrawer open onClose={() => undefined} />
      </Wrapper>
    );

    const input = await screen.findByTestId("semantic-asset-publish-file");
    const zip = new File([new Uint8Array([1, 2, 3, 4])], "legal-grain-maintenance-a.zip", {
      type: "application/zip"
    });
    fireEvent.change(input, { target: { files: [zip] } });
    await waitFor(() => screen.getByTestId("semantic-asset-target-paths"));

    fireEvent.click(screen.getByTestId("semantic-asset-publish-confirm-overwrite"));
    const submit = screen.getByTestId("semantic-asset-publish-submit");
    await waitFor(() => expect(submit).not.toBeDisabled());
    fireEvent.click(submit);

    await waitFor(() => expect(publishBodies).toHaveLength(1));
    expect(publishBodies[0]?.planDigest).toBe("plan_digest_fixed_001");
    expect(publishBodies[0]?.overwriteTargets).toEqual([
      "semantic-layer/customer-db/international_country_metrics.yaml"
    ]);
    expect(typeof publishBodies[0]?.idempotencyKey).toBe("string");
    expect(String(publishBodies[0]?.idempotencyKey).length).toBeGreaterThan(8);
    expect(publishBodies[0]).not.toHaveProperty("SEMANTIC_IDEMPOTENCY_KEY_REQUIRED");

    // User retry of the SAME validation — must reuse the key (no auto second write).
    await waitFor(() => expect(submit).not.toBeDisabled());
    fireEvent.click(submit);
    await waitFor(() => expect(publishBodies).toHaveLength(2));
    expect(publishBodies[1]?.idempotencyKey).toBe(publishBodies[0]?.idempotencyKey);
    expect(publishBodies[1]?.planDigest).toBe(publishBodies[0]?.planDigest);
    expect(publishBodies[1]?.overwriteTargets).toEqual(publishBodies[0]?.overwriteTargets);
    expect(publishBodies).toHaveLength(2);
  });

  it("RC2/CR: a new validate cycle rotates the maintenance idempotency key", async () => {
    const publishBodies: Array<Record<string, unknown>> = [];
    let validateCount = 0;
    const handlers: HandlerMap = {
      "POST /api/semantic-assets/validate": () => {
        validateCount += 1;
        return new Response(
          JSON.stringify({
            ok: true,
            data: makeMaintenanceValidateResponse({
              validationId: validateCount === 1 ? "val_batch_001" : "val_batch_002",
              planDigest: validateCount === 1 ? "plan_digest_fixed_001" : "plan_digest_fixed_002"
            })
          })
        );
      },
      "POST /api/semantic-assets/publish": (body) => {
        publishBodies.push(JSON.parse(String(body)) as Record<string, unknown>);
        return new Response(
          JSON.stringify({
            ok: false,
            error: { code: "PUBLISH_IN_PROGRESS", message: "busy" }
          }),
          { status: 409 }
        );
      }
    };
    stubFetch(handlers);
    const { Wrapper } = makeWrapper();
    render(
      <Wrapper>
        <SemanticAssetPublishDrawer open onClose={() => undefined} />
      </Wrapper>
    );

    const input = await screen.findByTestId("semantic-asset-publish-file");
    fireEvent.change(input, {
      target: {
        files: [new File([new Uint8Array([1, 2, 3, 4])], "pkg-a.zip", { type: "application/zip" })]
      }
    });
    await waitFor(() => screen.getByTestId("semantic-asset-target-paths"));
    fireEvent.click(screen.getByTestId("semantic-asset-publish-confirm-overwrite"));
    await waitFor(() =>
      expect(screen.getByTestId("semantic-asset-publish-submit")).not.toBeDisabled()
    );
    fireEvent.click(screen.getByTestId("semantic-asset-publish-submit"));
    await waitFor(() => expect(publishBodies).toHaveLength(1));

    fireEvent.change(input, {
      target: {
        files: [new File([new Uint8Array([5, 6, 7, 8])], "pkg-b.zip", { type: "application/zip" })]
      }
    });
    await waitFor(() => expect(validateCount).toBe(2));
    await waitFor(() => screen.getByTestId("semantic-asset-target-paths"));
    fireEvent.click(screen.getByTestId("semantic-asset-publish-confirm-overwrite"));
    await waitFor(() =>
      expect(screen.getByTestId("semantic-asset-publish-submit")).not.toBeDisabled()
    );
    fireEvent.click(screen.getByTestId("semantic-asset-publish-submit"));
    await waitFor(() => expect(publishBodies).toHaveLength(2));

    expect(publishBodies[0]?.validationId).toBe("val_batch_001");
    expect(publishBodies[1]?.validationId).toBe("val_batch_002");
    expect(publishBodies[0]?.planDigest).toBe("plan_digest_fixed_001");
    expect(publishBodies[1]?.planDigest).toBe("plan_digest_fixed_002");
    expect(publishBodies[1]?.idempotencyKey).not.toBe(publishBodies[0]?.idempotencyKey);
  });

  it("RC2/CR: legacy single-file publish keeps confirmOverwrite path without requiring idempotencyKey", async () => {
    const publishBodies: Array<Record<string, unknown>> = [];
    const handlers: HandlerMap = {
      "POST /api/semantic-assets/validate": () =>
        new Response(JSON.stringify({ ok: true, data: makeValidateResponse() })),
      "POST /api/semantic-assets/publish": (body) => {
        publishBodies.push(JSON.parse(String(body)) as Record<string, unknown>);
        return new Response(
          JSON.stringify({
            ok: true,
            data: {
              accepted: true,
              release: makeReleaseRecord({ status: "reindexing" })
            } satisfies SemanticAssetPublishResponse
          })
        );
      },
      "GET /api/semantic-assets/releases/rel_20260730_163000_001/status": () =>
        new Response(
          JSON.stringify({
            ok: true,
            data: {
              release: makeReleaseRecord({
                status: "published",
                reindex: { ok: true, exitCode: 0, stdout: "ok", stderr: "" }
              })
            } satisfies SemanticAssetReleaseStatusResponse
          })
        )
    };
    stubFetch(handlers);
    const { Wrapper } = makeWrapper();
    render(
      <Wrapper>
        <SemanticAssetPublishDrawer open onClose={() => undefined} />
      </Wrapper>
    );
    const textarea = await screen.findByTestId("semantic-asset-publish-paste");
    fireEvent.paste(textarea, {
      clipboardData: {
        getData: () =>
          "name: international_country_metrics\ntable: chatbi.ai_metric_international_country_daily\n"
      }
    });
    await waitFor(() => screen.getByTestId("semantic-asset-target-paths"));
    fireEvent.click(screen.getByTestId("semantic-asset-publish-submit"));
    await waitFor(() => expect(publishBodies).toHaveLength(1));
    expect(publishBodies[0]?.validationId).toBe("val_20260730_163000_001");
    expect(publishBodies[0]?.idempotencyKey).toBeUndefined();
    expect(publishBodies[0]?.planDigest).toBeUndefined();
    expect(publishBodies[0]?.overwriteTargets).toBeUndefined();
  });

  it("RC2/CR: writeBlocked still rejects maintenance batch publish (permission counterexample)", async () => {
    const publishCalls: unknown[] = [];
    const handlers: HandlerMap = {
      "POST /api/semantic-assets/validate": () =>
        new Response(JSON.stringify({ ok: true, data: makeMaintenanceValidateResponse() })),
      "POST /api/semantic-assets/publish": (body) => {
        publishCalls.push(body);
        return new Response(
          JSON.stringify({ ok: false, error: { code: "BLOCKED", message: "no" } }),
          { status: 409 }
        );
      }
    };
    stubFetch(handlers);
    const { Wrapper } = makeWrapper();
    render(
      <Wrapper>
        <SemanticAssetPublishDrawer
          open
          onClose={() => undefined}
          writeBlocked
          writeBlockedReason="相关发布仍在进行，请查看进度，无需再次同步。"
        />
      </Wrapper>
    );
    const input = await screen.findByTestId("semantic-asset-publish-file");
    fireEvent.change(input, {
      target: {
        files: [
          new File([new Uint8Array([9, 9, 9])], "legal-grain-maintenance-a.zip", {
            type: "application/zip"
          })
        ]
      }
    });
    await waitFor(() => screen.getByTestId("semantic-asset-target-paths"));
    const overwrite = screen.queryByTestId("semantic-asset-publish-confirm-overwrite");
    if (overwrite) fireEvent.click(overwrite);
    const submit = screen.getByTestId("semantic-asset-publish-submit");
    expect(submit).toBeDisabled();
    fireEvent.click(submit);
    expect(publishCalls).toEqual([]);
  });
});
