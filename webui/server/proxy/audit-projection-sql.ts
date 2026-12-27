// The SQL is fixed at worker construction, never supplied by a request.
// B8/B18: keep attempt, attribution and classification columns in the same INSERT.
export const auditProjectionSql = {
  insert: `
      INSERT INTO access_log
        (ts, user_id, token_label, token_hash_prefix, lucy_session_id, lucy_turn_id, turn_attribution_mode, turn_attribution_confidence, turn_attribution_reason, association_status, original_turn_id, original_attribution_mode, original_association_status, original_attribution_confidence, original_reason, effective_turn_id, effective_attribution_mode, effective_association_status, effective_attribution_confidence, effective_reason, lucy_platform, client, client_version, client_ip, client_forwarded_for, user_agent, device_name, tool, tables, args_summary, args_exec, attempts, query_hash, query_length, query_operation, query_preview, query_artifact_ref, generated_sql, outcome, error_detail, duration_ms, response_bytes, response_row_count, response_column_count, response_truncated, request_id, trace_id, role_ids, permission_snapshot_hash, effective_tables_count, decision_reason, policy_version, capability_digest, skill_uri, skill_version, skill_file_version, skill_action, skill_roles_allowed, matched_role_id, compiler_reason, failure_dimension, applied_version, applied_business_date, applied_value_kind, actor_id, actor_kind, wiki_injected_keys, wiki_versions, eval_mark, is_slow_call, slow_basis, result_empty, turn_wall_clock_ms, reported_client, reported_client_version, attempt_id, parent_attempt_id, event_type, instance_id, credential_principal_id, classification_version, attribution_rule_version, transport_sub_type, transport_status, authorization_status, execution_status, usability_status, primary_status, derivation_version, delivery_status, null_reason, legacy_outcome, digest_kind, digest_version, preview_version, ingress_event_id, operation_id, ingress_kind, direct_write, endpoint_id, ledger_seq, client_call_id, client_event_id, upstream_operation_id, rpc_request_id, retry_of, reported_role, observed_role_ids, observed_protocol, inferred_client, inference_method, inference_confidence, inference_rule_version, error_category, ip_source, trusted_source, rejection_fingerprint, call_access_class, shape_mode, sql_text, sql_missing_reason, sql_sent, sql_exec, error_detail_replaced, av_sources_json, av_caliber_ref_json, av_cutoff_status, sql_original_bytes, sql_sha256, response_columns_json, next_step_kind, timeout_diagnostics_json, cost_capture_json)
      VALUES
        (@ts, @userId, @tokenLabel, @tokenHashPrefix, @lucySessionId, @lucyTurnId, @turnAttributionMode, @turnAttributionConfidence, @turnAttributionReason, @associationStatus, @originalTurnId, @originalAttributionMode, @originalAssociationStatus, @originalAttributionConfidence, @originalReason, @effectiveTurnId, @effectiveAttributionMode, @effectiveAssociationStatus, @effectiveAttributionConfidence, @effectiveReason, @lucyPlatform, @client, @clientVersion, @clientIp, @clientForwardedFor, @userAgent, @deviceName, @tool, @tables, @argsSummary, @argsExec, @attempts, @queryHash, @queryLength, @queryOperation, @queryPreview, @queryArtifactRef, @generatedSql, @outcome, @errorDetail, @durationMs, @responseBytes, @responseRowCount, @responseColumnCount, @responseTruncated, @requestId, @traceId, @roleIds, @permissionSnapshotHash, @effectiveTablesCount, @decisionReason, @policyVersion, @capabilityDigest, @skillUri, @skillVersion, @skillFileVersion, @skillAction, @skillRolesAllowed, @matchedRoleId, @compilerReason, @failureDimension, @appliedVersion, @appliedBusinessDate, @appliedValueKind, @actorId, @actorKind, @wikiInjectedKeys, @wikiVersions, @evalMark, @isSlowCall, @slowBasis, @resultEmpty, @turnWallClockMs, @reportedClient, @reportedClientVersion, @attemptId, @parentAttemptId, @eventType, @instanceId, @credentialPrincipalId, @classificationVersion, @attributionRuleVersion, @transportSubType, @transportStatus, @authorizationStatus, @executionStatus, @usabilityStatus, @primaryStatus, @derivationVersion, @deliveryStatus, @nullReason, @legacyOutcome, @digestKind, @digestVersion, @previewVersion, @ingressEventId, @operationId, @ingressKind, @directWrite, @endpointId, @ledgerSeq, @clientCallId, @clientEventId, @upstreamOperationId, @rpcRequestId, @retryOf, @reportedRole, @observedRoleIds, @observedProtocol, @inferredClient, @inferenceMethod, @inferenceConfidence, @inferenceRuleVersion, @errorCategory, @ipSource, @trustedSource, @rejectionFingerprint, @callAccessClass, @shapeMode, @sqlText, @sqlMissingReason, @sqlSent, @sqlExec, @errorDetailReplaced, @avSourcesJson, @avCaliberRefJson, @avCutoffStatus, @sqlOriginalBytes, @sqlSha256, @responseColumnsJson, @nextStepKind, @timeoutDiagnosticsJson, @costCaptureJson)
      ON CONFLICT(operation_id) DO NOTHING
    `,
  span: `
  INSERT INTO access_trace_span
    (span_id, trace_id, access_log_id, parent_span_id, seq, stage, started_at_ms, duration_ms,
     status, reason_code, reason_param, error_category, attrs_json, derivation_version)
  VALUES
    (@spanId, @traceId, @accessLogId, @parentSpanId, @seq, @stage, @startedAtMs, @durationMs,
     @status, @reasonCode, @reasonParam, @errorCategory, @attrsJson, @derivationVersion)
`,
  inquiry: `
        UPDATE conversation_turns
        SET inquiry_access_class = CASE
          WHEN @accessClass = 'probe' THEN 'probe'
          WHEN inquiry_access_class IS NULL THEN COALESCE(inquiry_base_access_class, @accessClass)
          ELSE inquiry_access_class
        END
        WHERE turn_id = @turnId
      `,
  // REQ-0331: source-delivery state table shared by owner schema init and the
  // worker's on-demand preparation for older databases.
  sourceDeliverySchema: `
    CREATE TABLE IF NOT EXISTS access_log_source_delivery (
      access_log_id          INTEGER PRIMARY KEY REFERENCES access_log(id) ON DELETE CASCADE,
      source_state           TEXT NOT NULL,
      source_expected_count  INTEGER NOT NULL DEFAULT 0,
      source_written_count   INTEGER NOT NULL DEFAULT 0,
      source_expected_json   TEXT,
      source_error_code      TEXT,
      source_attempt_count   INTEGER NOT NULL DEFAULT 0,
      source_next_attempt_at INTEGER NOT NULL DEFAULT 0,
      source_updated_at      TEXT
    );
    CREATE INDEX IF NOT EXISTS idx_alsd_source_due
      ON access_log_source_delivery(source_next_attempt_at, access_log_id)
      WHERE source_state = 'pending';
    CREATE INDEX IF NOT EXISTS idx_alsd_source_failed
      ON access_log_source_delivery(source_error_code, access_log_id)
      WHERE source_state = 'failed';
  `,
  sourceDeliveryInsert: `
    INSERT INTO access_log_source_delivery
      (access_log_id, source_state, source_expected_count, source_written_count,
       source_expected_json, source_error_code, source_attempt_count,
       source_next_attempt_at, source_updated_at)
    VALUES
      (@accessLogId, @state, @expectedCount, @writtenCount,
       @expectedJson, @errorCode, @attemptCount,
       @nextAttemptAt, @updatedAt)
  `
} as const;
