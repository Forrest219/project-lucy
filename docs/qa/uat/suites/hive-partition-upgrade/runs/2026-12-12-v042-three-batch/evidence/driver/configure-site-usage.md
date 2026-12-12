# Offline site configuration adapter

This is a test driver for the marked `/data/lucy` clone. It never calls Lucy or a database. The source demo, dataset exports, source credentials, ORC connections, system `lucy-ops`, existing Agent identities/tokens/workload classes, other roles and tool grants are retained. Only `orc_uat_full` receives exact table selectors derived from the frozen requests.

Required mounts for the one-shot Compose service:

| Container path | Source | Access |
|---|---|---|
| `/data/lucy` | The isolated state volume containing `.v042-offline-test-clone` | Read/write |
| `/fixture-runtime` | Existing exported fixture runtime with `site-ktx.container.yaml`, `site-semantic-layer/`, and the file references they use | Read only |
| `/driver` | This directory | Read only |
| `/frozen/v0.42-frozen-cases.json` | Repository frozen 47 slots | Read only |
| `/frozen/v0.42-original-incident-inputs.json` | Repository incident supplemental inputs | Read only |
| `/incident-semantics` | Original B `evidence/semantic-export/`, including `EXPORT-INDEX.json` and `by-source/` | Read only |
| `/receipts` | A new output directory owned by this test run | Read/write |

Use the approved Lucy image, with its existing `/app/webui/node_modules/yaml`. Run as root solely to preserve UID 10001 ownership. Use an offline one-shot Compose invocation rather than running concurrently with the Lucy process that consumes the same state volume. The application container later needs the same `/fixture-runtime` read-only mount and database network.

The maintained restoration project at `WIP@坚果云/lucy-uat-mj/RESTORE.md` and `30-semantics/orc-raw-detail/MANIFEST.md` is the restoration entry. Its later optimization drafts are not input to this importer. The original B export is used separately because the maintained semantic bundle does not contain that original `EXPORT-INDEX.json`; all 12 indexed by-source files were checked against their original SHA256 before preparing this script.

First run without `--apply` to prepare and validate a plan. Use a new receipt filename for every attempt:

```sh
node /driver/configure-site.cjs \
  --runtime /fixture-runtime \
  --cases /frozen/v0.42-frozen-cases.json \
  --incident-inputs /frozen/v0.42-original-incident-inputs.json \
  --semantic-export /incident-semantics \
  --mode raw \
  --receipt /receipts/site-raw-plan.json
```

`--mode raw --apply` imports all twelve non-system site connections and their original schema bytes. It does not silently remove `grain` from the exported Schema Manifest. Capture actual formal reindex and query results first. The source-level new-publish guard does not prove that reindexing legacy files fails: the isolated legacy ORC reindex returned HTTP 200 and nested `reindex.ok=true` in this run. Retain any actual rejection; use migration only when an observed need and an explicit test decision justify it. The thirteenth site connection, `lucy-ops`, remains privately retained read only under `.ktx-ui/v042-site-retained/` and is not activated; the clone's system connection and semantics stay in place.

`--mode migrate --apply` explicitly relocates only the exported existing `grain`/`measures`/`segments` values into standalone overlays, leaving physical columns, types and partition keys unchanged. The six original B semantic overlays supply their recorded grain/measures; original B sources without an explicit grain receive no newly inferred B grain. All other site grain values remain export-derived and do not prove a business key. The private receipt identifies original file hashes and each field relocation or original-semantics override.

Add `--migrate-legacy-orc` only after separately recording the baseline ORC configuration's formal reindex result. It moves the same three legacy fields from existing ORC manifests. If an ORC overlay already defines a field, its authoritative value is retained and the removed shadowed manifest value is separately fingerprinted. The ORC connection and fixed-view configuration do not change.

Each applied step saves existing files to a new private `.ktx-ui/v042-site-import-backup/<timestamp-pid>/` before replacement and writes `.ktx-ui/v042-site-import-receipts/<timestamp-pid>.json`. This is an offline per-file preparation operation, not a transactional product publisher. A filesystem failure can leave a partial import; retain the failed attempt and restore the isolated clone or its private backup before retrying. Receipt files never overwrite an earlier attempt; an existing requested external receipt is rejected before any configuration writes. Standard output includes counts, booleans and whole-file/index fingerprints; no password, token or credential hash is printed.

The script preserves 3287 enabled directory entries and 3285 structured entries in 35 schema files. It does not create the two structureless entries or the 253 source-invisible objects. Of the structured entries, 44 system-site objects are retained rather than activated. It does not apply FDE optimization proposals, verify source data, mint credentials, publish/reindex/reload, or prove the requests executable. Check runtime authorization through formal read APIs after startup: changing legacy access YAML alone is not evidence that the policy snapshot consumed it.

Report raw-import results and adapter-assisted results separately. Adapted PASS cannot be described as direct compatibility of the original export with 0.42.
