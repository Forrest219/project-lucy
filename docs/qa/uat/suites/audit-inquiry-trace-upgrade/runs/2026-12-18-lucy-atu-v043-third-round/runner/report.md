# UAT-SUITE-AUDIT-INQUIRY-TRACE-UPGRADE — ATU-v043 Run Report

- **Run ID**: `atu-v043-20261218-f55b9b68-r3`
- **Profile**: `v043`
- **Verdict**: **BLOCKED**
- **Case Set Digest**: `3eefefde25d5a45f1ee90916a70261f35b9b1f056d34d642313d6a948112feb2`
- **Resolved Manifest SHA-256**: `14be635e4037f5e7264864405484f8cd6cd1f51b74b55fe39ce5a832107525c7`
- **Expected SHA-256**: `6f15727e5d73b041102cccb577eff9066a0482597d6707337a77caf5d4c0e66d`
- **Started At**: `2026-12-18T11:45:04.488Z`
- **Finished At**: `2026-12-18T11:45:04.512Z`

## Case Results

| Case | Status | Reason |
|---|---|---|
| ATU-R0 | BLOCKED | missing_case_level_r0_evidence: /api/health=200 and /api/readyz=200 and MCP endpoint reachable (401 unauthenticated as expected); coarse 4-step foreground browser probe exists (rowCount=2 on candidate) and identities verification shows traceSchema=1 with traceRead, but no case-level R0 evidence package links candidate digest, Chrome version, viewport, readyz and traceSchema=1 readiness into a single R0 evidence file |
| ATU-01 | BLOCKED | no_case_level_browser_or_oracle_execution: SRC seeded rows present (10 turns/43 access_log rows in isolated DB) but foreground Chrome actions for default interactive filter, class switch totals, mixed inquiry/call classification, source-type filters and new-tab filter consistency were not executed; seed gaps G1 (call_access_class NULL on all seeded rows), G2 (delivery/ledger terminal facts absent), G3 (object-bindings all planned), G7 (case-level drivers Wm/Dto/Tr/Browser not implemented) documented in audit/expected-resolved-audit.md |
| ATU-02 | BLOCKED | no_Wm_race_execution: watermark race harness (Wm-A/B/G/J/K/L/N) and read-token API probes were not run; expected 25 READ scenarios are indexed in expected.json but no case-level client timing, token invalidation or independent DB action evidence captured; seed gaps G1 (call_access_class NULL on all seeded rows), G2 (delivery/ledger terminal facts absent), G3 (object-bindings all planned), G7 (case-level drivers Wm/Dto/Tr/Browser not implemented) documented in audit/expected-resolved-audit.md |
| ATU-03 | BLOCKED | no_Wm_shape_or_delivery_execution: SH 24 turns/32 access rows seeded but delivery terminal states absent (G2) and Wm-C/D/E/H/I/M races not executed; no browser capture for result-shape filters/sets; seed gaps G1 (call_access_class NULL on all seeded rows), G2 (delivery/ledger terminal facts absent), G3 (object-bindings all planned), G7 (case-level drivers Wm/Dto/Tr/Browser not implemented) documented in audit/expected-resolved-audit.md |
| ATU-04 | BLOCKED | no_case_level_browser_assertion: FU 6 turns seeded (full text/suppressed/expired predecessor fixtures) but foreground Chrome assertions for question text fidelity, suppression labels, predecessor jump/snapshot and expiry text were not executed |
| ATU-05 | BLOCKED | no_case_level_drawer_or_DTO_evidence: STEP 9 turns/9 access/9 spans/9 trace_events seeded but Dto contract artifact remains pending (suite fixture table Dto 待实现) and no foreground browser capture of step expansion, SQL copy, three-field vs output summary, sentinel leak check or D7 notices was executed |
| ATU-06 | BLOCKED | no_case_level_browser_assertion: STEP fixtures exist but cross-link from calls-tab row expansion to inquiry drawer was not exercised in foreground Chrome |
| ATU-07 | BLOCKED | no_case_level_browser_assertion: 6 GAP maintenance rows (GAP-CURRENT/HISTORICAL/METADATA/PENDING/NOEVICTION/EVICTION) exist in isolated DB, but browser checks of health/historical/pending/eviction/recovered copy and 15-minute disappearance were not executed |
| ATU-08 | BLOCKED | no_case_level_export_execution: EXP 7 turns/12 access rows seeded and frozen Base CSV hashes exist (turns sha256 5fb25361..., calls sha256 5d4ae1e9...), but export UI/browser flows (N+1 hint, N boundary, late rows, cursor, filename pattern) were not executed |
| ATU-09 | BLOCKED | no_case_level_sql_or_browser_assertion: legacy fixture row seeded (SRC-LEGACY-01 expectedCounts turns=1 calls=0 verified in isolated DB) and Base legacy rows existed before switch, but no SQL/browser confirmation of 改造前 record placeholder/unclassified rendering and orphan-inquiry absence was executed |
| ATU-11 | BLOCKED | no_parallel_MCP_or_network_panel_evidence: 8 identity verification access_log rows exist (atu-r3-verify-*) but no concurrent list/filter/drawer/export plus pure MCP query execution and no network-panel no-write capture was performed |
| ATU-12 | BLOCKED | no_Tr_Tu_evidence: Chrome full-page translation of the audit page and preservation assertions for SQL/args/table/column/tool/inquiryId/correlation/chain IDs were not executed |
| ATU-13 | BLOCKED | no_case_level_deeplink_execution: DEEPLINK 4 turns/5 access rows seeded (KEY/NO/EVENT/CONFLICT/MISSING expected scenarios) but deep-link browser flows for lucy_/lucy_rec_/inf_/eventId/conflict tab/missing-record copy were not executed |
| ATU-D | BLOCKED | no_Dto_contract_or_Wm_execution: Dto contract artifact (shared types/schema, mapper, fixtures, token boundary, four-value evidence_tasks.status, old-client compatibility) is pending implementation per suite fixture table; Wm race/history/floor/budget oracle and independent monotonic clock oracles were not executed. resolved manifest/preflight READY and AUDIT_PASS only establish input integrity, not case PASS |
| ATU-E | BLOCKED | incomplete_or_failed_elements_E1_E20 |

## Elements (E1–E20)

| Element | Status | Reason |
|---|---|---|
| E1 | BLOCKED | missing_case_level_foreground_browser_element_evidence: landing/first-load element not asserted (coarse probe rowCount=2, no per-element assertion) |
| E2 | BLOCKED | missing_case_level_foreground_browser_element_evidence: Em empty-range copy not captured in foreground Chrome |
| E3 | BLOCKED | missing_case_level_foreground_browser_element_evidence: Ff delayed response behavior not captured in foreground Chrome |
| E4 | BLOCKED | missing_case_level_foreground_browser_element_evidence: Ff list-failure filter preservation and single-step failure not captured in foreground Chrome |
| E5 | BLOCKED | missing_case_level_foreground_browser_element_evidence: Em zero-match combination copy not captured in foreground Chrome |
| E6 | BLOCKED | missing_case_level_foreground_browser_element_evidence: element E6 was not asserted in this run (only coarse 4-step browser probe exists); fixture gaps G1/G2/G6/G7 documented |
| E7 | BLOCKED | missing_case_level_foreground_browser_element_evidence: element E7 was not asserted in this run (only coarse 4-step browser probe exists); fixture gaps G1/G2/G6/G7 documented |
| E8 | BLOCKED | missing_case_level_foreground_browser_element_evidence: element E8 was not asserted in this run (only coarse 4-step browser probe exists); fixture gaps G1/G2/G6/G7 documented |
| E9 | BLOCKED | missing_case_level_foreground_browser_element_evidence: element E9 was not asserted in this run (only coarse 4-step browser probe exists); fixture gaps G1/G2/G6/G7 documented |
| E10 | BLOCKED | missing_case_level_foreground_browser_element_evidence: element E10 was not asserted in this run (only coarse 4-step browser probe exists); fixture gaps G1/G2/G6/G7 documented |
| E11 | BLOCKED | missing_case_level_foreground_browser_element_evidence: element E11 was not asserted in this run (only coarse 4-step browser probe exists); fixture gaps G1/G2/G6/G7 documented |
| E12 | BLOCKED | missing_case_level_foreground_browser_element_evidence: element E12 was not asserted in this run (only coarse 4-step browser probe exists); fixture gaps G1/G2/G6/G7 documented |
| E13 | BLOCKED | missing_case_level_foreground_browser_element_evidence: element E13 was not asserted in this run (only coarse 4-step browser probe exists); fixture gaps G1/G2/G6/G7 documented |
| E14 | BLOCKED | missing_case_level_foreground_browser_element_evidence: element E14 was not asserted in this run (only coarse 4-step browser probe exists); fixture gaps G1/G2/G6/G7 documented |
| E15 | BLOCKED | missing_case_level_foreground_browser_element_evidence: element E15 was not asserted in this run (only coarse 4-step browser probe exists); fixture gaps G1/G2/G6/G7 documented |
| E16 | BLOCKED | missing_case_level_foreground_browser_element_evidence: element E16 was not asserted in this run (only coarse 4-step browser probe exists); fixture gaps G1/G2/G6/G7 documented |
| E17 | BLOCKED | missing_case_level_foreground_browser_element_evidence: element E17 was not asserted in this run (only coarse 4-step browser probe exists); fixture gaps G1/G2/G6/G7 documented |
| E18 | BLOCKED | missing_case_level_foreground_browser_element_evidence: element E18 was not asserted in this run (only coarse 4-step browser probe exists); fixture gaps G1/G2/G6/G7 documented |
| E19 | BLOCKED | missing_case_level_foreground_browser_element_evidence: element E19 was not asserted in this run (only coarse 4-step browser probe exists); fixture gaps G1/G2/G6/G7 documented |
| E20 | BLOCKED | missing_case_level_foreground_browser_element_evidence: element E20 was not asserted in this run (only coarse 4-step browser probe exists); fixture gaps G1/G2/G6/G7 documented |
