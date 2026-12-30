# Draft for KTX · Avoid repeated reconstruction of unchanged local sources

Local draft only. No issue or pull request has been submitted.

## Problem

In 0.16.0, each local sl_read_source call loads all records of the connection before selecting a single source. Reading multiple names from one large manifest repeats parsing, overlay composition and serialization. Reusing only the HTTP session does little for that work.

## Reproduction

Generate a synthetic connection with 1,600 tables in a single schema YAML file. Give each table a unique name and 30 numeric columns with short descriptions. Read 32 distinct names serially over MCP. Measure full response bodies and compare the YAML against an independent call to loadLocalSlSourceRecords on the identical inputs. Repeat with overlays, broken files and multiple connections. Report load counts, memory, cold read latency and the total time to complete all reads.

## Proposed contract

Prefer a request-scoped bulk read in the local project port, with a single immutable input snapshot and ordered per-name results. An alternative for existing clients is bounded reuse of the serialized projection across individual reads. Preserve the current name lookup, missing-source behavior, recovery of invalid files and federation rules. Keep access checks on each invocation. Never use the caller's expected definitions as readback evidence.

Reuse only when the project, connection and exact set of paths and file contents still match. Time alone cannot establish freshness. A change, deletion, new overlay or failed read must never return an earlier result. Guard memory, isolate different projects and bypass unsupported stores. Avoid sharing mutable records with callers.

## Acceptance

- Require byte equality with independent single reads for all 32 names, including a fixture with measures. Include overlapping edits, equal-length changes, renamed files, duplicate names, invalid YAML and permission failures.
- Count underlying record reconstructions. A stable group should incur one reconstruction. An input change must force a fresh one.
- Preserve the single-read interface, reject unsupported requests explicitly and document limits. Check that a small project has no material regression.
- Once equivalent semantics are available in a released version, remove the downstream adapter and its installer. Repeat the full integration exercise with that release.

## Integration note

Adapter for [REQ-0310](../specs/lucy-20261224-req0310-runtime-stability-spec.md#upgrade-0451). The internal execution check must read through the actual KTX process. A proxy-side cache cannot prove which source definitions that process serves. The adapter is restricted to the installed package in the Lucy image. Removal requires equivalent upstream results and timing at the same input size. External submission remains pending.
