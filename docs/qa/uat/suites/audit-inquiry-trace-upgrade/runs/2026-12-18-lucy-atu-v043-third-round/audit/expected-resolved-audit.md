# ATU v043 expected.json / resolved manifest 独立审计报告

- runId: atu-v043-20261218-f55b9b68-r3
- auditedAt: 2026-12-18T11:45:04.316Z
- 结论: **AUDIT_PASS** (checks 46/46 passed)
- 说明: AUDIT_PASS 只表示 expected.json 与 resolved manifest 结构有效、哈希一致、与隔离库播种行可对上；**不是 UAT PASS**，G1–G10 夹具缺口仍阻塞用例级 PASS 证据。

## 关键哈希

| 产物 | sha256 |
| --- | --- |
| prepareManifest | 6e478145aed958d739946104c788fbcbb7b59be6ca7e36cf3b96a9b527a1adba |
| resolvedManifest | 14be635e4037f5e7264864405484f8cd6cd1f51b74b55fe39ce5a832107525c7 |
| expected | 6f15727e5d73b041102cccb577eff9066a0482597d6707337a77caf5d4c0e66d |
| prewrittenPlan | 566d0f33ff932de01280eed6616828568425ed1ea1e4e72f6817d2359c095ac3 |
| expectedSnapshot | 6f15727e5d73b041102cccb577eff9066a0482597d6707337a77caf5d4c0e66d |
| objectBindings | 97155070055220eeec2c40482309a258253fe8542fcc1062423c6dfcc73aa878 |
| seedReceipt | 7aa8cb46c6c2bf4b4a7b244ae03c98514834a21a76445c549e2088f4b5525e4a |
| realSeedReceipt | e2c949d9be694b720f54a620540b8fa8c3c6cc453be1ad32b4612f487cd075bf |
| oracleReport | 49e11938296972c06530451a6ae040b25db71b464323679c5ab2160588efefba |
| prepareCheck | e863382e375d49cca47ad033f565165aa2700c133de9bb958253e2581002de98 |
| preflight | a7fe6962ce698aa83dbb80956d698733ede292a1a41acdc3b1c5a4bc950f4959 |

## 检查项

| id | ok | detail |
| --- | --- | --- |
| expected.official-validator | PASS | [] |
| expected.hash == preparedArtifacts.expectedManifest | PASS | {"expected":"6f15727e5d73b041102cccb577eff9066a0482597d6707337a77caf5d4c0e66d","manifest":"6f15727e5d73b041102cccb577eff9066a0482597d6707337a77caf5d4c0e66d"} |
| expected.hash == fixtures.expectedSha256 | PASS |  |
| expected.hash == seed-receipt.expectedSha256 | PASS |  |
| expected.snapshot bytes == expected.json bytes | PASS | {"snapshot":"6f15727e5d73b041102cccb577eff9066a0482597d6707337a77caf5d4c0e66d"} |
| expected.seedPlanSha256 == prewritten plan sha | PASS | {"expectedField":"566d0f33ff932de01280eed6616828568425ed1ea1e4e72f6817d2359c095ac3","actual":"566d0f33ff932de01280eed6616828568425ed1ea1e4e72f6817d2359c095ac3"} |
| expected.runId == resolved.runId | PASS | {"expectedRunId":"atu-v043-20261218-f55b9b68-r3","resolvedRunId":"atu-v043-20261218-f55b9b68-r3"} |
| expected.slot/specVersion contract | PASS | {"slot":"ATU-v043","specVersion":"v1.3.2"} |
| expected.candidateImageDigest == frozen candidate digest | PASS | sha256:2d1eb4bc359d84b215c2e4bdfab822889f80b36458feee2c842df94074461d42 |
| expected.dataSnapshotFingerprint == resolved baseline fingerprint | PASS | {"expectedField":"sha256:1e424d3ef0f4931e1eb2edcf614469e0c59ba8b9d79401ce9126bfb6283522f9","resolved":"sha256:1e424d3ef0f4931e1eb2edcf614469e0c59ba8b9d79401ce9126bfb6283522f9"} |
| expected.caseIds exactly 15 required, ATU-10 absent | PASS | ["ATU-R0","ATU-01","ATU-02","ATU-03","ATU-04","ATU-05","ATU-06","ATU-07","ATU-08","ATU-09","ATU-11","ATU-12","ATU-13","ATU-D","ATU-E"] |
| expected.deferredCases == ['ATU-10'] | PASS | ["ATU-10"] |
| expected 117 scenarios, unique ids | PASS | {"count":117,"duplicates":[]} |
| expected 113 exit-scoped required scenarios + 4 nonExit PERF | PASS | {"requiredScenarioCount":113,"nonExit":["PERF-BASE","PERF-CANDIDATE","PERF-DEFAULT","PERF-SHAPE"],"perfIds":["PERF-BASE","PERF-CANDIDATE","PERF-DEFAULT","PERF-SHAPE"]} |
| expected.nonExitScenarioIds matches PERF ids | PASS | ["PERF-BASE","PERF-CANDIDATE","PERF-DEFAULT","PERF-SHAPE"] |
| expected all 117 scenarios carry 12 required schema keys | PASS | [] |
| expected every null field carries nullReasons (139 nulls checked) | PASS | [] |
| expected group histogram matches plan (15/6/24/9/6/7/25/9/4/5/7) | PASS | {"SRC":15,"FU":6,"SH":24,"STEP":9,"GAP":6,"EXP":7,"READ":25,"TOKEN":<redacted>,"PERF":4,"DEEPLINK":5,"MISC":7} |
| expectedFrozenBaseExport matches baseline csv hashes | PASS | {"frozen":{"fixedExportUntil":"2026-12-18T09:37:16Z","fixedExportSince":"2026-12-18T09:30:00Z","user":"atu_base_legacy","turnsSha256":"5fb253619f9534c2c1075eb6d5b412df4981ac1d319ad09ebc940f9d13ff6e4e","callsSha256":"5d4ae1e985dc5ab965599a3af849caa22538922f66082440d3120dbe4a1a3188"},"baseline":{"turn |
| resolved.official-validator | PASS | [] |
| resolved.phase == resolved | PASS | resolved |
| resolved.prepareManifestSha256 == actual prepare-manifest.json sha | PASS | {"field":"6e478145aed958d739946104c788fbcbb7b59be6ca7e36cf3b96a9b527a1adba","actual":"6e478145aed958d739946104c788fbcbb7b59be6ca7e36cf3b96a9b527a1adba"} |
| oracle-report prepare/expected/resolved hashes consistent | PASS | {"p":"6e478145aed958d739946104c788fbcbb7b59be6ca7e36cf3b96a9b527a1adba","e":"6f15727e5d73b041102cccb577eff9066a0482597d6707337a77caf5d4c0e66d","r":"14be635e4037f5e7264864405484f8cd6cd1f51b74b55fe39ce5a832107525c7"} |
| seed-receipt prepareManifestSha256 == prepare sha | PASS |  |
| seed-receipt objectBindingsSha256 == actual object-bindings sha | PASS |  |
| seed-receipt seedPlanSha256 == seed-plan.json sha | PASS |  |
| candidate frozen identity | PASS | {"gitSha":"f55b9b68d73bdbdc9fa166d2360e2c946cb6f05e","imageDigest":"sha256:2d1eb4bc359d84b215c2e4bdfab822889f80b36458feee2c842df94074461d42","gitDirty":false,"dirtyDiffSha256":null,"lucyVersion":"0.43.0","ktxVersion":"0.16.0"} |
| environment.serviceContainerIds match live docker inspect & running | PASS | {"lucy":{"id":"bad62fb86ef891a34232f5ecb9da73aced0ec92daceb141485e49fd49a7235e3","status":"running","image":"sha256:2d1eb4bc359d84b215c2e4bdfab822889f80b36458feee2c842df94074461d42"},"demo-db":{"id":"57fd0809576861408ee3fb465a2e5974aaf06c039cb6d607ae51fb2e4375aea0","status":"running","image":"sha256 |
| environment compose project/urls/tier | PASS | {"composeProject":"lucy-atu-v043-iso-20261218","webuiUrl":"http://127.0.0.1:56120","mcpUrl":"http://127.0.0.1:58120/mcp","fixtureTier":"scale"} |
| environment.scaleCheckArtifact exists & sha | PASS | {"exists":true,"sha256":"c442d6ef7f8e4d82e2a30ba08c3d6d8789f39a8dc5eee19f7bf5ae9e3597fc73","bytes":1177} |
| browser evidence file sha & runAt & sessionRef | PASS | {"fileSha":"a4f1acb309072f67b14f452561208c25af8b9a86c96e1f0176d4a8a29217ea03","declared":"a4f1acb309072f67b14f452561208c25af8b9a86c96e1f0176d4a8a29217ea03","evidenceRunAt":"2026-12-18T09:41:29.477Z"} |
| identities 5 roles match verification fingerprints/labels | PASS | {"roles":{"auditReader":{"manifest":"sha256:ed55aaf560f626e77a169f172a504c7ec517f27d608dabcf70e2b9d859c945b4","verified":"sha256:ed55aaf560f626e77a169f172a504c7ec517f27d608dabcf70e2b9d859c945b4"},"noAuditReader":{"manifest":"sha256:6ae1fa94543139897b6f069ae316184a61caeab2f8a6cf5e8170662cb402585b","v |
| identities verification behavior evidence complete (login/AUTH_REQUIRED/classes/eval_mark + sqliteRows) | PASS | {"auditReader":{"label":"atu_r3_audit_reader (webui admin role=operator)","adminId":"atu_r3_audit_reader","adminRole":"operator","loginStatus":200,"auditTurnsStatus":200,"auditTraceSchemaResponseHasTraceRead":true,"observedSelfInAdminList":true,"permissionFingerprint":"sha256:ed55aaf560f626e77a169f1 |
| baseline hashes/digest/commit consistent with baseline csv-base-hashes.json | PASS | {"fingerprint":"sha256:1e424d3ef0f4931e1eb2edcf614469e0c59ba8b9d79401ce9126bfb6283522f9","csv":{"turnsSha256":"5fb253619f9534c2c1075eb6d5b412df4981ac1d319ad09ebc940f9d13ff6e4e","callsSha256":"5d4ae1e985dc5ab965599a3af849caa22538922f66082440d3120dbe4a1a3188","fixedExportUntil":"2026-12-18T09:37:16Z", |
| baseline referenced artifact files exist + sha | PASS | {"files":{"firstPageSamples":{"exists":true,"match":true},"baseBrowserEvidence":{"exists":true,"match":true},"dataSnapshot":{"exists":true,"match":true},"baseLegacyWrites":{"exists":true,"match":true}},"bad":[]} |
| contract spec/plan/suite sha match worktree files | PASS | {"spec":{"want":"f8177e79ef5212cebef1ed5a926be0e21a8e7fd01aa762631f982d625ee3aff2","got":"f8177e79ef5212cebef1ed5a926be0e21a8e7fd01aa762631f982d625ee3aff2"},"plan":{"want":"a754c296f48987a207dfa938ec35861e1ef9cf4e0668e5b237b3750c17b202fa","got":"a754c296f48987a207dfa938ec35861e1ef9cf4e0668e5b237b375 |
| contract caseIds/elementIds/excludedCases frozen | PASS | {"caseIds":["ATU-R0","ATU-01","ATU-02","ATU-03","ATU-04","ATU-05","ATU-06","ATU-07","ATU-08","ATU-09","ATU-11","ATU-12","ATU-13","ATU-D","ATU-E"],"excludedCases":["ATU-10"],"traceSchemaVersion":1} |
| fixtures paths exist & hashes match | PASS | {"seedPlan":"566d0f33ff932de01280eed6616828568425ed1ea1e4e72f6817d2359c095ac3","expected":"6f15727e5d73b041102cccb577eff9066a0482597d6707337a77caf5d4c0e66d","objectBindings":"97155070055220eeec2c40482309a258253fe8542fcc1062423c6dfcc73aa878"} |
| preparedArtifacts all exist & sha match (18 artifacts) | PASS | [] |
| prepare-check READY & preflight(resolved) READY | PASS | {"prepare":"READY","preflight":"READY","probes":{"webuiHealth":{"reachable":true,"status":200,"elapsedMs":15.54},"mcpProbe":{"reachable":true,"status":401,"elapsedMs":3.84}}} |
| outputSlots caseEvidencePath/oracleDir/preflightDir/runnerOutDir/cleanupDir/auditDir present | PASS | ["caseEvidencePath","browserEvidenceDir","scaleCheckArtifact","runnerOutDir","oracleDir","preflightDir","cleanupDir","auditDir","note"] |
| object-bindings contains 117 scenario bindings (all 113 required + 4 PERF) | PASS | {"count":117} |
| db row counts match seed (60 turns / 101 access_log / 9 spans / 9 trace_events / 6 maintenance) | PASS | {"turns":60,"access":101,"spans":9,"traceEvents":9,"maintenance":6} |
| db per-group seed counts match plan (SRC 10/43, FU 6/0, SH 24/32, STEP 9/9, EXP 7/12, DEEPLINK 4/5) | PASS | {"dbTurnGroups":{"DEEPLINK":4,"EXP":7,"FU":6,"SH":24,"SRC":10,"STEP":9},"dbAccessGroups":{"DEEPLINK":5,"EXP":12,"SH":32,"SRC":43,"STEP":9},"groupMismatch":[]} |
| expectedCounts numeric fields (turns/calls/queryCalls/steps) equal isolated DB rows (99 comparisons) | PASS | [] |
| db identity verification rows still present (8 rows, classes/eval_mark as recorded) | PASS | [{"user_id":"atu_r3_no_audit_reader","request_id":"atu-r3-verify-no-audit-reader-init","call_access_class":"interactive","eval_mark":0},{"user_id":"atu_r3_no_audit_reader","request_id":"atu-r3-verify-no-audit-reader","call_access_class":"interactive","eval_mark":0},{"user_id":"atu_r3_interactive_mcp |

## 隔离库原始行事实

- turns=60, access_log=101, access_trace_span=9, trace_events=9, audit_maintenance_log(actor='atu-atu-seed')=6
- access_log call_access_class NULL/非NULL: {"total":101,"nullRows":101,"nonNullRows":0}
- access_log delivery/status 非空计数: {"deliverySet":0,"primarySet":0,"transportSet":0,"executionSet":0,"usabilitySet":0,"authSet":0}
- base legacy rows (request_id LIKE 'atu-base-%')=5, r3 identity verify rows=8
- 分组 access_log: [{"grp":"DEEPLINK","c":5},{"grp":"EXP","c":12},{"grp":"SH","c":32},{"grp":"SRC","c":43},{"grp":"STEP","c":9}]
- 分组 turns: [{"grp":"DEEPLINK","c":4},{"grp":"EXP","c":7},{"grp":"FU","c":6},{"grp":"SH","c":24},{"grp":"SRC","c":10},{"grp":"STEP","c":9}]
- 分组 spans: [{"grp":"STEP","c":9}]
- inferred_turns 全库=165444（未由 seed 播种，来自 scale 历史基线）

## 夹具缺口与审计发现（G1–G10）

### G1 call_access_class not populated by seed
- 证据: access_log rows LIKE 'atu-atu-%' have call_access_class NULL for all 101 rows; atu-seed insertAccessLog writes column access_class which is not a column in the migrated schema
- 影响: SRC/TOKEN/classification scenarios cannot rely on seeded call_access_class; DB oracle must treat it as NULL

### G2 delivery/ledger terminal facts absent for seeded rows
- 证据: delivery_status/primary_status/transport_status/execution_status/usability_status/authorization_status are NULL for all 101 seeded access_log rows
- 影响: SH-07/08/09 and STEP delivery-terminal scenarios lack seeded REQ-0219 ledger facts; must be BLOCKED unless live capture supplies them

### G3 object-bindings remained 'planned'
- 证据: object-bindings.json has 117 bindings with statuses ["planned"], no resolved row repository references
- 影响: resolved object bindings are not row-level pointers; runner cannot resolve per-object ids from bindings

### G4 real-seed-receipt marks all 45 live scenarios blocked (live=0)
- 证据: probeLiveStack probes unauthenticated MCP (401) so mcp=false; blocked list contains READ/TOKEN/MISC/PERF markers
- 影响: live scenarios have no seeded rows nor live probe evidence yet; all remain pending/BLOCKED

### G5 fault injection endpoints not enabled
- 证据: compose override does not set LUCY_AUDIT_TEST_FAULTS=1; FAULT-* scenarios cannot get 503/500 synthesis evidence
- 影响: FAULT scenarios BLOCKED

### G6 browser evidence is 4 coarse probe steps, not case-level
- 证据: browser/atu-v043-browser-evidence.json records page-load/list/drawer/calls-tab probe with overallPass, no per case/element assertion
- 影响: cannot substitute for case-level browser evidence for ATU-01..13/ATU-E

### G7 case-level drivers (Wm/Dto/Tr/Browser) not implemented in this run
- 证据: no fixture-evidence/<scenario>.json or runner/case-results/<case>.json exists yet; ATU-D Dto artifact pending
- 影响: 15-case runner will report BLOCKED until drivers produce case evidence

### G8 base legacy rows carry migrated schema default call_access_class=interactive
- 证据: base 0.42.3 wrote access_log rows with request_id LIKE 'atu-base-%' into migrated volume where call_access_class defaults to 'interactive' (not NULL)
- 影响: base legacy rows are valid pre-change rows but are not physical proof of unclassified-NULL state

### G9 seed receipt records container-internal paths
- 证据: fixture-output/seed-receipt.json seedPlanPath/objectBindingsPath point to /tmp/atu-r3/fixture-output/... inside candidate container; host copies live under run/fixture-output/
- 影响: path provenance mismatch documented; hashes match host copies

### G10 scenario-plan.json emitted by seed differs in bytes from prewritten plan
- 证据: fixture-output/scenario-plan.json sha e96046f551623928... vs prewritten plan sha 566d0f33ff932de0... (seed rewrites run-time fields)
- 影响: frozen plan is fixture/scenario-plan.prewritten.json; emitted plan is a seeding by-product, not the frozen contract

## 真值边界声明

- expected.json 由 Spec v1.3.2 / fixture plan 独立推导生成（scripts/uat/atu-expected-scenarios.mjs），未读取被测 API 输出。
- 本审计仅校验 expected/resolved 与隔离 sqlite 原始行、冻结文件哈希、身份验证记录；未运行产品 list/facets/counter 接口作为真值。
- 审计脚本: audit/audit-script.mjs（脚本哈希与执行元数据记录于 audit/audit-run-meta.json）。
