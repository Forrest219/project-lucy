import { readFrozenDetailSources } from "../server/proxy/detail-fetch-source-config.js";

const location = process.argv[2] ?? process.env.LUCY_FROZEN_DETAIL_CONFIG;
if (!location) {
  console.error("Usage: tsx scripts/check-frozen-detail-config.mts <config.json>");
  process.exitCode = 2;
} else {
  try {
    const sources = await readFrozenDetailSources(location);
    console.log(JSON.stringify({ ok: true, qualification: "static_only", sources: sources.map((source) => ({
      connectionId: source.connectionId, sourceName: source.sourceName, format: source.format,
      pagingMode: source.pagingMode, partitions: source.partitions.length
    })), nextStep: "Verify tools/list and fetch start/continue using the actual authorized MCP identity; static validation does not prove a readable fixed view." }, null, 2));
  } catch {
    // Config contents and parser errors can contain operator paths/credentials.
    console.error("Frozen detail configuration is invalid. Check the schema, unique sources and partitions.");
    process.exitCode = 1;
  }
}
