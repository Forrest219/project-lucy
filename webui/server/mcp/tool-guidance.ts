import { resolveToolOrAlias, isToolVisibleInRegistry, type ToolProfile } from "./tool-registry.js";
import { translateIncomingToolCall, type WireToolDef } from "./tool-profile.js";

const reference = /\b(?:(?:lucy|kx|gov|obs|data|skill|ops|sl)_[a-z0-9_]+|metric_search|metric_get|wiki_search|wiki_read|wiki_get|connection_list|discover_data|dictionary_search|entity_details)\b/g;
type Args = Record<string, unknown>;
export type ToolSuggestion = { tool: string; arguments: Args };

// Input is the authorized handler set, before consolidated wire names lose view information.
// Object-specific callers still check their own source/field ACL before projecting.
export class ToolGuidance {
  readonly listed = new Set<string>();
  constructor(readonly profile: ToolProfile, private readonly allowed: ReadonlySet<string>,
    observed?: readonly string[], private readonly current: () => boolean = () => true) {
    for (const name of allowed) {
      const match = resolveToolOrAlias(name);
      if (!match || match.aliasSpec?.callOnly || !isToolVisibleInRegistry(match.entry)) continue;
      const wire = profile === "canonical" ? match.entry.canonicalName : name;
      if (!observed || observed.includes(wire)) this.listed.add(wire);
    }
  }

  suggest(source: string, args: Args = {}): ToolSuggestion | undefined {
    const match = resolveToolOrAlias(source);
    if (!match || match.aliasSpec?.callOnly || !this.current()) return;
    const alias = match.aliasSpec;
    const locked: Args = {};
    if (alias?.lockedAction) locked.action = alias.lockedAction;
    if (alias?.lockedView) locked.view = alias.lockedView;
    if (alias?.lockedScope) locked.scope = alias.lockedScope;
    const original = translateIncomingToolCall(source, args);
    if (!original.ok || !this.allowed.has(original.executionToolName)) return;
    const tool = this.profile === "canonical" ? match.entry.canonicalName :
      this.listed.has(source) ? source : original.executionToolName;
    if (!this.listed.has(tool)) return;
    const wireArgs = tool === source ? args : { ...args, ...locked };
    const reverse = translateIncomingToolCall(tool, wireArgs);
    if (!reverse.ok || reverse.executionToolName !== original.executionToolName) return;
    return { tool, arguments: wireArgs };
  }

  names(candidates: readonly string[]): string[] {
    return [...new Set(candidates.flatMap(source => this.suggest(source)?.tool ?? []))];
  }

  // Only platform-owned prose. Never pass a request, a data result, a user document or a trace here.
  text(input: string): string {
    return input.replace(reference, source => {
      const next = this.suggest(source);
      if (!next) return "a tool listed in tools/list";
      const params = Object.entries(next.arguments).map(([k,v]) => k + "=" + v);
      return next.tool + (params.length ? " (" + params.join(", ") + ")" : "");
    });
  }

  bridge(): string {
    if (this.profile !== "canonical") return "";
    const mapping = this.suggest("lucy_read_source") ? "lucy_read_source → data_schema_get" :
      this.suggest("lucy_freshness") ? "lucy_freshness → data_schema_get (view=freshness_only)" : "";
    return "Legacy alias bridge: old terms are references only. Use only names in tools/list." + (mapping ? " " + mapping : "");
  }

  descriptions(tools: WireToolDef[]): WireToolDef[] {
    const project = (schema: Args): Args => {
      const out = { ...schema };
      if (typeof out.description === "string") out.description = this.text(out.description);
      if (out.properties && typeof out.properties === "object") {
        out.properties = Object.fromEntries(Object.entries(out.properties).map(([k,v]) =>
          [k, v && typeof v === "object" ? project(v) : v]));
      }
      if (out.items && typeof out.items === "object" && !Array.isArray(out.items)) out.items = project(out.items as Args);
      return out;
    };
    return tools.map(t => ({ ...t, ...(t.description ? {description:this.text(t.description)} : {}),
      ...(t.inputSchema ? {inputSchema:project(t.inputSchema)} : {}) }));
  }
}
