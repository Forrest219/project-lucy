import { mkdir, mkdtemp, rm, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import Fastify from "fastify";
import { afterEach, describe, expect, it } from "vitest";
import { TOOL_REGISTRY, validateToolRegistry } from "../mcp/tool-registry.js";
import { KNOWN_TOOLS, registerMcpToolsRoutes } from "../admin/mcp-tools.js";
import {
  MCP_TOOL_MAPPING_VERSION,
  SUPPORTED_TOOL_SEARCH_MODES,
  captureMcpToolEvidence,
  getCapabilityRecordById,
  getHistoricalNamesForCapability,
  isMcpAuditChannel,
  isValidToolSearchMode,
  listCanonicalCapabilityProjections,
  projectAuditToolDisplay,
  resolveCapabilityRecord,
  resolveToolSearchFilter,
  type ToolSearchMode
} from "../mcp/tool-name-projection.js";

describe("REQ-0378 Batch A — tool-name projection", () => {
  describe("registry-derived capability records", () => {
    it("resolves every TOOL_REGISTRY entry, alias and capabilityId uniquely", () => {
      expect(validateToolRegistry(TOOL_REGISTRY)).toEqual({ ok: true, errors: [] });
      expect(listCanonicalCapabilityProjections().length).toBe(TOOL_REGISTRY.length);
      expect(listCanonicalCapabilityProjections().map((r) => r.capabilityId)).toEqual(
        TOOL_REGISTRY.map((e) => e.capabilityId)
      );

      const aliasOwners = new Map<string, string>();
      for (const entry of TOOL_REGISTRY) {
        const byCanonical = resolveCapabilityRecord(entry.canonicalName);
        expect(byCanonical?.capabilityId).toBe(entry.capabilityId);
        expect(byCanonical?.canonicalName).toBe(entry.canonicalName);

        const byId = resolveCapabilityRecord(entry.capabilityId);
        expect(byId?.capabilityId).toBe(entry.capabilityId);
        expect(getCapabilityRecordById(entry.capabilityId)?.canonicalName).toBe(entry.canonicalName);

        for (const aliasSpec of entry.legacyAliases) {
          // Alias resolution must be unique and always point at the declaring entry.
          expect(resolveCapabilityRecord(aliasSpec.alias)?.capabilityId).toBe(entry.capabilityId);
          const priorOwner = aliasOwners.get(aliasSpec.alias);
          if (priorOwner) expect(priorOwner).toBe(entry.capabilityId);
          aliasOwners.set(aliasSpec.alias, entry.capabilityId);
        }
        for (const grant of entry.minLegacyGrant) {
          expect(resolveCapabilityRecord(grant)).not.toBeNull();
        }

        const record = getCapabilityRecordById(entry.capabilityId);
        expect(record).not.toBeNull();
        expect(record?.title).toBe(entry.title);
        expect(record?.domain).toBe(entry.domain);
        expect(record?.toolClass).toBe(entry.toolClass);
        expect(record?.legacyAliases).toEqual(entry.legacyAliases.map((a) => a.alias));
        expect(record?.allKnownNames[0]).toBe(entry.canonicalName);
        // Deduplicated and bounded to canonical + aliases + minLegacyGrant.
        expect(new Set(record?.allKnownNames).size).toBe(record?.allKnownNames.length);
        for (const aliasSpec of entry.legacyAliases) {
          expect(record?.allKnownNames).toContain(aliasSpec.alias);
        }
        for (const grant of entry.minLegacyGrant) {
          const owner = resolveCapabilityRecord(grant);
          if (owner?.capabilityId === entry.capabilityId) {
            expect(record?.allKnownNames).toContain(grant);
          } else {
            // Cross-capability grants (e.g. lucy_query in data_detail_fetch's
            // minLegacyGrant) must NOT pollute this capability's retrieval set.
            expect(record?.allKnownNames).not.toContain(grant);
          }
        }
        expect(getHistoricalNamesForCapability(entry.capabilityId)).toEqual(record?.allKnownNames);
      }
      // Pairwise disjointness across all capabilities' historical retrieval sets
      const seenRetrievalName = new Map<string, string>();
      for (const rec of listCanonicalCapabilityProjections()) {
        for (const name of rec.allKnownNames) {
          expect(seenRetrievalName.has(name), `duplicate retrieval name ${name}`).toBe(false);
          seenRetrievalName.set(name, rec.capabilityId);
        }
      }
      expect(getHistoricalNamesForCapability("cap.data.detail.fetch")).toEqual([
        "data_detail_fetch",
        "lucy_fetch_detail"
      ]);
      expect(getHistoricalNamesForCapability("cap.does.not.exist")).toEqual([]);
      expect(getCapabilityRecordById("cap.does.not.exist")).toBeNull();
    });

    it("resolves ops_semantic_publish to gov_semantic_publish and accepts callOnly aliases", () => {
      const publish = resolveCapabilityRecord("ops_semantic_publish");
      expect(publish?.capabilityId).toBe("cap.gov.semantic.publish");
      expect(publish?.canonicalName).toBe("gov_semantic_publish");
      expect(publish?.allKnownNames).toEqual(
        expect.arrayContaining(["gov_semantic_publish", "ops_semantic_publish"])
      );

      const metricGet = resolveCapabilityRecord("lucy_metric_read");
      expect(metricGet?.capabilityId).toBe("cap.metric.get");
      expect(metricGet?.canonicalName).toBe("metric_get");
    });

    it("is exact-match only: no fuzzy/prefix matching and no mcp__ client prefix stripping", () => {
      expect(resolveCapabilityRecord("")).toBeNull();
      expect(resolveCapabilityRecord("data_query")).toBeNull();
      expect(resolveCapabilityRecord("data_query_run_extra")).toBeNull();
      expect(resolveCapabilityRecord(" data_query_run")).toBeNull();
      expect(resolveCapabilityRecord("mcp__sim__data_query_run")).toBeNull();
      // Alias precedence resolves lucy_query to data_query_run even though it is
      // also listed as a minLegacyGrant of data_detail_fetch.
      expect(resolveCapabilityRecord("lucy_query")?.capabilityId).toBe("cap.data.query.run");
    });
  });

  describe("KNOWN_TOOLS and GET /api/admin/mcp-tools", () => {
    it("keeps metric_search and metric_get (callOnly-only aliases) in KNOWN_TOOLS", () => {
      const metricSearch = KNOWN_TOOLS.find((t) => t.name === "metric_search");
      expect(metricSearch).toBeDefined();
      expect(metricSearch?.canonicalName).toBe("metric_search");
      expect(metricSearch?.capabilityId).toBe("cap.metric.search");
      expect(metricSearch?.domain).toBe("data");
      expect(metricSearch?.legacyAliases).toEqual(["lucy_metric_search"]);

      const metricGet = KNOWN_TOOLS.find((t) => t.name === "metric_get");
      expect(metricGet).toBeDefined();
      expect(metricGet?.canonicalName).toBe("metric_get");
      expect(metricGet?.capabilityId).toBe("cap.metric.get");
      expect(metricGet?.domain).toBe("data");
      expect(metricGet?.legacyAliases).toEqual(["lucy_metric_read"]);
    });

    let tempRoot: string | null = null;
    let previousRoot: string | undefined;

    async function createProject(accessYaml: string, withAccessYaml = true): Promise<string> {
      const root = await mkdtemp(path.join(os.tmpdir(), "ktx-req0378-"));
      await mkdir(path.join(root, "webui", "config"), { recursive: true });
      await writeFile(path.join(root, "ktx.yaml"), "connections: {}\n", "utf8");
      if (withAccessYaml) {
        await writeFile(path.join(root, "webui", "config", "access.yaml"), accessYaml, "utf8");
      }
      return root;
    }

    afterEach(async () => {
      if (previousRoot === undefined) delete process.env.KTX_PROJECT_ROOT;
      else process.env.KTX_PROJECT_ROOT = previousRoot;
      previousRoot = undefined;
      if (tempRoot) {
        await rm(tempRoot, { recursive: true, force: true, maxRetries: 5, retryDelay: 50 });
        tempRoot = null;
      }
    });

    it("enriches access.yaml tools (data_query_run) and keeps existing tools shape", async () => {
      previousRoot = process.env.KTX_PROJECT_ROOT;
      tempRoot = await createProject(`roles:
  analyst:
    description: Analyst role
    allow:
      tools:
        - data_query_run
        - custom_unmapped_tool
users: []
defaults:
  deny_tools:
    - sql_execution
    - sql_dialect_notes
`);
      process.env.KTX_PROJECT_ROOT = tempRoot;

      const app = Fastify();
      registerMcpToolsRoutes(app);
      await app.ready();
      const res = await app.inject({ method: "GET", url: "/api/admin/mcp-tools" });
      expect(res.statusCode).toBe(200);
      const body = res.json();
      expect(body.ok).toBe(true);
      expect(body.data.mappingVersion).toBe(MCP_TOOL_MAPPING_VERSION);
      expect(body.data.supportedToolModes).toEqual([...SUPPORTED_TOOL_SEARCH_MODES]);
      expect(body.data.capabilities).toHaveLength(TOOL_REGISTRY.length);
      expect(body.data.capabilities).toEqual(
        expect.arrayContaining([
          expect.objectContaining({
            capabilityId: "cap.data.query.run",
            canonicalName: "data_query_run"
          })
        ])
      );

      const tools = body.data.tools as Array<Record<string, unknown>>;
      // Existing shape stays intact.
      expect(tools.find((t) => t.name === "lucy_query")).toMatchObject({
        name: "lucy_query",
        canonicalName: "data_query_run",
        capabilityId: "cap.data.query.run",
        domain: "data",
        globalDenied: false
      });
      expect(tools.find((t) => t.name === "sql_execution")).toMatchObject({ globalDenied: true });
      expect(tools.find((t) => t.name === "metric_search")).toMatchObject({
        canonicalName: "metric_search",
        capabilityId: "cap.metric.search",
        legacyAliases: ["lucy_metric_search"]
      });
      expect(tools.find((t) => t.name === "metric_get")).toMatchObject({
        canonicalName: "metric_get",
        capabilityId: "cap.metric.get",
        legacyAliases: ["lucy_metric_read"]
      });

      // data_query_run from access.yaml is enriched via projection.
      const dataQueryRun = tools.find((t) => t.name === "data_query_run");
      expect(dataQueryRun).toMatchObject({
        name: "data_query_run",
        canonicalName: "data_query_run",
        capabilityId: "cap.data.query.run",
        domain: "data",
        legacyAliases: ["lucy_query"],
        globalDenied: false
      });
      expect(typeof dataQueryRun?.description).toBe("string");
      expect(String(dataQueryRun?.description).length).toBeGreaterThan(0);

      // Unknown configured tool stays unmapped, no guessed capability.
      const custom = tools.find((t) => t.name === "custom_unmapped_tool");
      expect(custom).toEqual({
        name: "custom_unmapped_tool",
        globalDenied: false
      });

      await app.close();
    });

    it("still exposes additive capability metadata on the fallback path", async () => {
      previousRoot = process.env.KTX_PROJECT_ROOT;
      tempRoot = await createProject("", false);
      process.env.KTX_PROJECT_ROOT = tempRoot;

      const app = Fastify();
      registerMcpToolsRoutes(app);
      await app.ready();
      const res = await app.inject({ method: "GET", url: "/api/admin/mcp-tools" });
      expect(res.statusCode).toBe(200);
      const body = res.json();
      expect(body.ok).toBe(true);
      expect(body.data.mappingVersion).toBe(MCP_TOOL_MAPPING_VERSION);
      expect(body.data.supportedToolModes).toEqual(["capability", "request", "record"]);
      expect(body.data.capabilities).toHaveLength(TOOL_REGISTRY.length);
      const toolNames = (body.data.tools as Array<{ name: string }>).map((t) => t.name);
      expect(toolNames).toEqual(expect.arrayContaining(["metric_search", "metric_get", "lucy_query"]));
      await app.close();
    });
  });

  describe("tool search modes and filters", () => {
    it("validates supported tool search modes", () => {
      expect(isValidToolSearchMode("capability")).toBe(true);
      expect(isValidToolSearchMode("request")).toBe(true);
      expect(isValidToolSearchMode("record")).toBe(true);
      expect(isValidToolSearchMode("unknown")).toBe(false);
      expect(isValidToolSearchMode("")).toBe(false);
      expect(isValidToolSearchMode(null)).toBe(false);
      expect(isValidToolSearchMode(undefined)).toBe(false);
      expect(isValidToolSearchMode(1)).toBe(false);
    });

    it("resolves capability mode into the bounded historical name set", () => {
      const canonical = resolveToolSearchFilter("data_query_run", "capability");
      const legacy = resolveToolSearchFilter("lucy_query", "capability");
      expect(canonical).toEqual({
        mode: "capability",
        input: "data_query_run",
        mapped: true,
        capabilityId: "cap.data.query.run",
        canonicalName: "data_query_run",
        matchToolValues: getHistoricalNamesForCapability("cap.data.query.run"),
        fallbackToRecordWithinMcp: false,
        mappingVersion: MCP_TOOL_MAPPING_VERSION
      });
      expect(legacy.mapped).toBe(true);
      expect(legacy.capabilityId).toBe("cap.data.query.run");
      expect(legacy.canonicalName).toBe("data_query_run");
      expect(legacy.matchToolValues).toEqual(canonical.matchToolValues);
      expect(legacy.matchToolValues).toContain("lucy_query");
      expect(legacy.fallbackToRecordWithinMcp).toBe(false);

      const schema = resolveToolSearchFilter("data_schema_get", "capability");
      expect(schema.mapped).toBe(true);
      expect(schema.matchToolValues).toEqual(
        expect.arrayContaining(["data_schema_get", "lucy_read_source", "lucy_freshness", "entity_details"])
      );
      // Equivalent when searched by legacy alias.
      const viaFreshness = resolveToolSearchFilter("lucy_freshness", "capability");
      expect(viaFreshness.capabilityId).toBe("cap.data.schema.get");
      expect(viaFreshness.matchToolValues).toEqual(schema.matchToolValues);

      const catalog = resolveToolSearchFilter("data_catalog_list", "capability");
      expect(catalog.mapped).toBe(true);
      expect(catalog.matchToolValues).toEqual(
        expect.arrayContaining(["data_catalog_list", "lucy_catalog", "kx_catalog", "connection_list"])
      );

      // Outer whitespace only is trimmed; semantic characters are preserved.
      const padded = resolveToolSearchFilter("  data_query_run  ", "capability");
      expect(padded.input).toBe("data_query_run");
      expect(padded.mapped).toBe(true);
      expect(padded.capabilityId).toBe("cap.data.query.run");
    });

    it("falls back to exact record-value search within MCP for unmapped capability input", () => {
      const prefixed = resolveToolSearchFilter("mcp__sim__data_query_run", "capability");
      expect(prefixed).toEqual({
        mode: "capability",
        input: "mcp__sim__data_query_run",
        mapped: false,
        capabilityId: null,
        canonicalName: null,
        matchToolValues: ["mcp__sim__data_query_run"],
        fallbackToRecordWithinMcp: true,
        mappingVersion: MCP_TOOL_MAPPING_VERSION
      });

      const unknown = resolveToolSearchFilter("retired_custom_tool", "capability");
      expect(unknown.mapped).toBe(false);
      expect(unknown.capabilityId).toBeNull();
      expect(unknown.canonicalName).toBeNull();
      expect(unknown.matchToolValues).toEqual(["retired_custom_tool"]);
      expect(unknown.fallbackToRecordWithinMcp).toBe(true);
    });

    it("keeps request and record modes on the single exact field, with metadata echo only", () => {
      for (const mode of ["request", "record"] as const satisfies readonly ToolSearchMode[]) {
        const known = resolveToolSearchFilter("lucy_query", mode);
        expect(known.mode).toBe(mode);
        expect(known.input).toBe("lucy_query");
        expect(known.mapped).toBe(true);
        expect(known.capabilityId).toBe("cap.data.query.run");
        expect(known.canonicalName).toBe("data_query_run");
        expect(known.matchToolValues).toEqual(["lucy_query"]);
        expect(known.fallbackToRecordWithinMcp).toBe(false);
        expect(known.mappingVersion).toBe(MCP_TOOL_MAPPING_VERSION);

        const unknown = resolveToolSearchFilter("mcp__sim__data_query_run", mode);
        expect(unknown.mapped).toBe(false);
        expect(unknown.capabilityId).toBeNull();
        expect(unknown.canonicalName).toBeNull();
        expect(unknown.matchToolValues).toEqual(["mcp__sim__data_query_run"]);
        expect(unknown.fallbackToRecordWithinMcp).toBe(false);
      }
    });
  });

  describe("captureMcpToolEvidence", () => {
    it("captures canonical, legacy and metric alias calls before conversion", () => {
      expect(
        captureMcpToolEvidence({
          rawRequestedName: "data_query_run",
          executionToolName: "lucy_query",
          dispatched: true
        })
      ).toEqual({
        mcpRequestedName: "data_query_run",
        mcpCapabilityId: "cap.data.query.run",
        mcpMappingVersion: MCP_TOOL_MAPPING_VERSION,
        mcpExecutionName: "lucy_query"
      });

      expect(
        captureMcpToolEvidence({
          rawRequestedName: "lucy_query",
          executionToolName: "lucy_query",
          dispatched: true
        })
      ).toEqual({
        mcpRequestedName: "lucy_query",
        mcpCapabilityId: "cap.data.query.run",
        mcpMappingVersion: MCP_TOOL_MAPPING_VERSION,
        mcpExecutionName: "lucy_query"
      });

      // lucy_metric_read is captured BEFORE metric legacy conversion.
      expect(
        captureMcpToolEvidence({
          rawRequestedName: "lucy_metric_read",
          executionToolName: "metric_get",
          dispatched: true
        })
      ).toEqual({
        mcpRequestedName: "lucy_metric_read",
        mcpCapabilityId: "cap.metric.get",
        mcpMappingVersion: MCP_TOOL_MAPPING_VERSION,
        mcpExecutionName: "metric_get"
      });

      expect(
        captureMcpToolEvidence({
          rawRequestedName: "ops_semantic_publish",
          executionToolName: "gov_semantic_publish",
          dispatched: true
        })
      ).toMatchObject({
        mcpRequestedName: "ops_semantic_publish",
        mcpCapabilityId: "cap.gov.semantic.publish",
        mcpMappingVersion: MCP_TOOL_MAPPING_VERSION
      });
    });

    it("leaves execution name empty when the call was not dispatched", () => {
      expect(
        captureMcpToolEvidence({
          rawRequestedName: "lucy_query",
          executionToolName: "lucy_query",
          dispatched: false
        })
      ).toEqual({
        mcpRequestedName: "lucy_query",
        mcpCapabilityId: "cap.data.query.run",
        mcpMappingVersion: MCP_TOOL_MAPPING_VERSION,
        mcpExecutionName: null
      });

      expect(
        captureMcpToolEvidence({
          rawRequestedName: "lucy_query",
          executionToolName: "   ",
          dispatched: true
        }).mcpExecutionName
      ).toBeNull();
    });

    it("keeps unknown tools unmapped and records all protocol methods as null", () => {
      expect(
        captureMcpToolEvidence({
          rawRequestedName: "custom_tool",
          executionToolName: "custom_tool",
          dispatched: true
        })
      ).toEqual({
        mcpRequestedName: "custom_tool",
        mcpCapabilityId: null,
        mcpMappingVersion: null,
        mcpExecutionName: "custom_tool"
      });

      // Client-added prefix is preserved verbatim, never parsed.
      expect(
        captureMcpToolEvidence({
          rawRequestedName: "mcp__sim__data_query_run",
          executionToolName: "lucy_query",
          dispatched: true
        })
      ).toEqual({
        mcpRequestedName: "mcp__sim__data_query_run",
        mcpCapabilityId: null,
        mcpMappingVersion: null,
        mcpExecutionName: "lucy_query"
      });

      for (const protocolMethod of ["tools/list", "initialize", "ping", "server/discover", "server/custom"]) {
        expect(
          captureMcpToolEvidence({
            rawRequestedName: protocolMethod,
            executionToolName: protocolMethod,
            dispatched: true
          })
        ).toEqual({
          mcpRequestedName: null,
          mcpCapabilityId: null,
          mcpMappingVersion: null,
          mcpExecutionName: null
        });
      }
    });

    it("sanitizes requested names without rewriting aliases", () => {
      expect(
        captureMcpToolEvidence({
          rawRequestedName: "  lucy_query\u0000\u001f\n ",
          executionToolName: "lucy_query",
          dispatched: true
        })
      ).toEqual({
        mcpRequestedName: "lucy_query",
        mcpCapabilityId: "cap.data.query.run",
        mcpMappingVersion: MCP_TOOL_MAPPING_VERSION,
        mcpExecutionName: "lucy_query"
      });

      const tooLong = captureMcpToolEvidence({
        rawRequestedName: "a".repeat(200),
        dispatched: true
      });
      expect(tooLong.mcpRequestedName).toHaveLength(128);
      expect(tooLong.mcpCapabilityId).toBeNull();
      expect(tooLong.mcpMappingVersion).toBeNull();
      expect(tooLong.mcpExecutionName).toBeNull();

      for (const empty of [null, undefined, "", "   ", 42, {}]) {
        expect(
          captureMcpToolEvidence({
            rawRequestedName: empty,
            executionToolName: "lucy_query",
            dispatched: true
          })
        ).toEqual({
          mcpRequestedName: null,
          mcpCapabilityId: null,
          mcpMappingVersion: null,
          mcpExecutionName: null
        });
      }
    });
  });

  describe("channel attribution", () => {
    it("implements F03 channel/endpoint_id rules", () => {
      expect(isMcpAuditChannel({ channel: "mcp" })).toBe(true);
      expect(isMcpAuditChannel({ channel: "data_api", endpoint_id: "mcp-http" })).toBe(false);
      expect(isMcpAuditChannel({ channel: "", endpoint_id: "mcp-http" })).toBe(true);
      expect(isMcpAuditChannel({ endpoint_id: "mcp-http" })).toBe(true);
      expect(isMcpAuditChannel({ endpoint_id: null })).toBe(true);
      expect(isMcpAuditChannel({ endpoint_id: "" })).toBe(true);
      expect(isMcpAuditChannel({})).toBe(true);
      expect(isMcpAuditChannel({ endpoint_id: "data-api-http" })).toBe(false);
      expect(isMcpAuditChannel({ channel: "mcp", endpoint_id: "data-api-http" })).toBe(true);
      expect(isMcpAuditChannel({ channel: null, endpoint_id: "data-api-http" })).toBe(false);
    });
  });

  describe("projectAuditToolDisplay", () => {
    it("projects a verified new MCP row", () => {
      expect(
        projectAuditToolDisplay({
          tool: "data_query_run",
          mcp_requested_name: "data_query_run",
          mcp_capability_id: "cap.data.query.run",
          mcp_mapping_version: MCP_TOOL_MAPPING_VERSION,
          mcp_execution_name: "lucy_query",
          endpoint_id: "mcp-http"
        })
      ).toEqual({
        isMcpTool: true,
        displayName: "data_query_run",
        canonicalName: "data_query_run",
        capabilityId: "cap.data.query.run",
        recordedTool: "data_query_run",
        requestedName: "data_query_run",
        requestedNameKnown: true,
        executionName: "lucy_query",
        mappingVersion: MCP_TOOL_MAPPING_VERSION,
        evidenceState: "verified"
      });
    });

    it("projects legacy MCP rows without inferring requestedNameKnown", () => {
      const legacyAliasRow = projectAuditToolDisplay({
        tool: "lucy_query",
        endpoint_id: "mcp-http"
      });
      expect(legacyAliasRow).toEqual({
        isMcpTool: true,
        displayName: "data_query_run",
        canonicalName: "data_query_run",
        capabilityId: "cap.data.query.run",
        recordedTool: "lucy_query",
        requestedName: null,
        requestedNameKnown: false,
        executionName: null,
        mappingVersion: null,
        evidenceState: "legacy_mapped"
      });

      // Recorded tool value happens to equal canonical name — evidence stays legacy.
      const canonicalLookingLegacy = projectAuditToolDisplay({
        tool: "data_query_run",
        mcp_requested_name: null,
        endpoint_id: "mcp-http"
      });
      expect(canonicalLookingLegacy.requestedNameKnown).toBe(false);
      expect(canonicalLookingLegacy.requestedName).toBeNull();
      expect(canonicalLookingLegacy.evidenceState).toBe("legacy_mapped");
      expect(canonicalLookingLegacy.displayName).toBe("data_query_run");
    });

    it("never maps non-MCP rows even when the recorded tool name matches", () => {
      const byEndpoint = projectAuditToolDisplay({
        tool: "lucy_query",
        endpoint_id: "data-api-http"
      });
      expect(byEndpoint).toEqual({
        isMcpTool: false,
        displayName: "lucy_query",
        canonicalName: null,
        capabilityId: null,
        recordedTool: "lucy_query",
        requestedName: null,
        requestedNameKnown: false,
        executionName: null,
        mappingVersion: null,
        evidenceState: "non_mcp"
      });

      const byChannel = projectAuditToolDisplay({
        tool: "lucy_query",
        channel: "data_api",
        endpoint_id: "mcp-http"
      });
      expect(byChannel.isMcpTool).toBe(false);
      expect(byChannel.canonicalName).toBeNull();
      expect(byChannel.evidenceState).toBe("non_mcp");
      expect(byChannel.displayName).toBe("lucy_query");
    });

    it("classifies protocol and unknown rows separately", () => {
      expect(
        projectAuditToolDisplay({
          tool: "tools/list",
          endpoint_id: "mcp-http"
        })
      ).toEqual({
        isMcpTool: false,
        displayName: "tools/list",
        canonicalName: null,
        capabilityId: null,
        recordedTool: "tools/list",
        requestedName: null,
        requestedNameKnown: false,
        executionName: null,
        mappingVersion: null,
        evidenceState: "protocol"
      });

      for (const emptyTool of [null, undefined, "", "   "]) {
        expect(
          projectAuditToolDisplay({
            tool: emptyTool,
            endpoint_id: "mcp-http"
          })
        ).toEqual({
          isMcpTool: false,
          displayName: "unknown",
          canonicalName: null,
          capabilityId: null,
          recordedTool: null,
          requestedName: null,
          requestedNameKnown: false,
          executionName: null,
          mappingVersion: null,
          evidenceState: "unknown"
        });
      }
    });

    it("keeps unknown MCP tools unmapped and prefers a stored capabilityId", () => {
      expect(
        projectAuditToolDisplay({
          tool: "custom_tool",
          mcp_requested_name: "custom_tool",
          mcp_execution_name: "custom_tool",
          endpoint_id: "mcp-http"
        })
      ).toEqual({
        isMcpTool: true,
        displayName: "custom_tool",
        canonicalName: null,
        capabilityId: null,
        recordedTool: "custom_tool",
        requestedName: "custom_tool",
        requestedNameKnown: true,
        executionName: "custom_tool",
        mappingVersion: null,
        evidenceState: "unmapped"
      });

      // Stored stable capabilityId wins over the recorded legacy value.
      const storedCapability = projectAuditToolDisplay({
        tool: "retired_name",
        mcp_capability_id: "cap.data.query.run",
        endpoint_id: "mcp-http"
      });
      expect(storedCapability.displayName).toBe("data_query_run");
      expect(storedCapability.capabilityId).toBe("cap.data.query.run");
      expect(storedCapability.evidenceState).toBe("legacy_mapped");

      // Unknown stored capabilityId falls back to recorded tool resolution.
      const invalidStoredCapability = projectAuditToolDisplay({
        tool: "lucy_query",
        mcp_capability_id: "cap.unknown",
        mcp_requested_name: "lucy_query",
        endpoint_id: "mcp-http"
      });
      expect(invalidStoredCapability.capabilityId).toBe("cap.data.query.run");
      expect(invalidStoredCapability.evidenceState).toBe("verified");
    });
  });
});
