function setupProject() {
  var scriptCfg = getScriptConfig_();
  if (!scriptCfg.spreadsheetId) {
    throw new Error('Set Script Property SPREADSHEET_ID before setupProject().');
  }

  var ss = SpreadsheetApp.openById(scriptCfg.spreadsheetId);
  ensureSheetsAndHeaders_(ss);
  seedDefaults_(ss);
  return 'Escalation Sentinel setup complete.';
}

function ensureSheetsAndHeaders_(ss) {
  ensureSheet_(ss, ES_CONFIG.SHEETS.EVENTS_LOG, [
    'timestamp', 'event_id', 'mailbox_id', 'thread_id', 'message_id', 'sender_email', 'sender_domain',
    'to_emails', 'cc_emails', 'to_cc_present', 'sender_external', 'recipient_match_mode', 'recipient_confidence',
    'manager_email', 'manager_name', 'week_key', 'subject', 'redacted_snippet', 'rule_score', 'matched_rules',
    'hardlist_match', 'api_label', 'api_confidence', 'api_status', 'rule_state', 'api_state', 'final_state',
    'degraded', 'ignored', 'ignore_match_type', 'reason_code', 'dedup_key', 'incident_id', 'detect_to_alert_ms',
    'script_version', 'env'
  ]);

  ensureSheet_(ss, ES_CONFIG.SHEETS.THREAD_STATE, [
    'updated_at', 'mailbox_id', 'thread_id', 'subject', 'last_sender', 'last_state', 'incident_status',
    'last_alerted_at', 'last_event_id', 'last_dedup_key', 'suppressed_fp', 'undo_expires_at', 'chat_message_name',
    'last_action', 'last_action_by', 'last_action_at', 'incident_id', 'manager_email', 'manager_name', 'recipient_confidence',
    'matched_rules', 'sender_domain', 'email_escalated_at'
  ]);

  ensureSheet_(ss, ES_CONFIG.SHEETS.ACTION_AUDIT, [
    'timestamp', 'audit_id', 'incident_id', 'mailbox_id', 'thread_id', 'action_id', 'actor_email',
    'previous_state', 'new_state', 'accepted', 'reason_code', 'message_name', 'undo_expiry', 'notes'
  ]);

  ensureSheet_(ss, ES_CONFIG.SHEETS.ERRORS, [
    'timestamp', 'error_id', 'source', 'mailbox_id', 'thread_id', 'event_id', 'error_message', 'error_stack', 'payload_json'
  ]);

  ensureSheet_(ss, ES_CONFIG.SHEETS.OPS_METRICS, [
    'timestamp', 'metric_name', 'metric_value', 'mailbox_id', 'thread_id', 'event_id', 'details'
  ]);

  ensureSheet_(ss, ES_CONFIG.SHEETS.CONFIG, ['key', 'value', 'description']);
  ensureSheet_(ss, ES_CONFIG.SHEETS.RULES, ['rule_id', 'enabled', 'category', 'weight', 'type', 'pattern', 'severity', 'notes']);
  ensureSheet_(ss, ES_CONFIG.SHEETS.IGNORE_SENDERS, ['type', 'value', 'enabled', 'notes', 'updated_by', 'updated_at']);
  ensureSheet_(ss, ES_CONFIG.SHEETS.MANAGER_MAP, ['client_domain', 'manager_email', 'manager_name', 'enabled', 'notes', 'updated_by', 'updated_at']);
  ensureSheet_(ss, ES_CONFIG.SHEETS.HEARTBEATS, [
    'mailbox_id', 'last_heartbeat_at', 'last_run_status', 'events_delivered', 'errors', 'duration_ms'
  ]);
  ensureSheet_(ss, ES_CONFIG.SHEETS.RULE_FP_STATS, [
    'rule_id', 'total_matches', 'fp_matches', 'fp_rate',
    'original_weight', 'current_weight', 'last_decay_at', 'decay_count'
  ]);
  ensureSheet_(ss, ES_CONFIG.SHEETS.SPOKES, [
    'mailbox_id', 'display_name', 'internal_domains', 'monitored_addresses',
    'status', 'script_project_id', 'deployment_url', 'added_by', 'added_at', 'notes'
  ]);
  ensureSheet_(ss, ES_CONFIG.SHEETS.INCIDENT_GROUPS, [
    'updated_at', 'group_id', 'sender_domain', 'incident_count', 'open_incident_count',
    'latest_incident_id', 'latest_subject', 'latest_state', 'latest_alerted_at',
    'manager_email', 'manager_name', 'first_seen_at'
  ]);
}

function ensureSheet_(ss, name, headers) {
  var sheet = ss.getSheetByName(name);
  if (!sheet) {
    sheet = ss.insertSheet(name);
  }

  var existingHeaders = sheet.getRange(1, 1, 1, headers.length).getValues()[0];
  var shouldWriteHeaders = false;

  for (var i = 0; i < headers.length; i += 1) {
    if ((existingHeaders[i] || '') !== headers[i]) {
      shouldWriteHeaders = true;
      break;
    }
  }

  if (shouldWriteHeaders) {
    sheet.getRange(1, 1, 1, headers.length).setValues([headers]);
    sheet.setFrozenRows(1);
  }

  return sheet;
}

function seedDefaults_(ss) {
  seedConfig_(ss.getSheetByName(ES_CONFIG.SHEETS.CONFIG));
  seedRules_(ss.getSheetByName(ES_CONFIG.SHEETS.RULES));
}

function seedConfig_(sheet) {
  var existing = {};
  var values = sheet.getDataRange().getValues();
  for (var i = 1; i < values.length; i += 1) {
    var key = normalizeKey_((values[i][0] || '').toString());
    if (key) {
      existing[key] = true;
    }
  }

  var rows = [];
  ES_CONFIG.CONFIG_KEYS.forEach(function(key) {
    if (!existing[key]) {
      rows.push([key, ES_CONFIG.DEFAULTS[key], configDescription_(key)]);
    }
  });

  if (rows.length) {
    sheet.getRange(sheet.getLastRow() + 1, 1, rows.length, 3).setValues(rows);
  }
}

function configDescription_(key) {
  var map = {
    poll_interval_min: 'Spoke poll interval in minutes.',
    lookback_min: 'Spoke Gmail lookback window.',
    max_threads_per_run: 'Max Gmail threads scanned per polling run.',
    max_events_per_run: 'Max events emitted per polling run to keep runs within quota/time.',
    spoke_max_run_ms: 'Hard time budget for one spoke polling run in milliseconds.',
    spoke_delivery_mode: 'Spoke delivery path: direct (same project processing) or hub (HTTP to HUB_ENDPOINT_URL).',
    safe_band_max: 'Rule score upper bound for no-API safe band.',
    ambig_band_max: 'Rule score upper bound for API ambiguous band.',
    rule_dispute_threshold: 'Rule-only dispute threshold.',
    rule_escalation_threshold: 'Rule-only escalation threshold.',
    api_dispute_threshold: 'Classifier confidence needed for dispute.',
    api_escalation_threshold: 'Classifier confidence needed for escalation.',
    api_timeout_ms: 'Classifier request timeout in ms.',
    api_retry_window_min: 'Max retry window for classifier failures.',
    api_endpoint: 'Classifier endpoint URL. Optional when using direct Gemini mode with api_model.',
    api_key: 'Classifier API key (prefer Script Property API_KEY).',
    api_key_header: 'Header used for API key.',
    api_model: 'Classifier model identifier (e.g., gemini-2.0-flash for direct Gemini mode).',
    chat_space_name: 'Chat API space name, e.g. spaces/AAAA.',
    chat_webhook_url: 'Fallback webhook if Chat API is not configured.',
    leadership_emails: 'Comma-separated users allowed for actions and dashboard.',
    ignore_emails: 'Comma-separated exact emails to ignore.',
    ignore_domains: 'Comma-separated domains to ignore; subdomains included.',
    internal_domains: 'Comma-separated internal domains. Internal senders are excluded from monitoring eligibility.',
    monitored_addresses: 'Comma-separated monitored mailbox aliases checked against To/Cc.',
    undo_ttl_min: 'Undo window in minutes.',
    dedup_ttl_days: 'Dedup window in days.',
    retention_days: 'Retention period for event data.',
    week_range_count: 'Number of calendar weeks shown in manager/week dashboard views.',
    redaction_max_len: 'Max length for dashboard snippets.',
    enable_dashboard_dark_mode: 'Enable dashboard dark mode toggle.',
    enable_tv_mode: 'Enable fullscreen TV mode.',
    dry_run: 'If true, no Chat messages are posted.'
  };
  return map[key] || '';
}

function seedRules_(sheet) {
  if (sheet.getLastRow() > 1) {
    return;
  }

  var rows = getDefaultRuleRows_();
  if (rows.length) {
    sheet.getRange(2, 1, rows.length, 8).setValues(rows);
  }
}

function getSpreadsheet_() {
  var scriptCfg = getScriptConfig_();
  if (!scriptCfg.spreadsheetId) {
    throw new Error('Script Property SPREADSHEET_ID is required.');
  }
  return SpreadsheetApp.openById(scriptCfg.spreadsheetId);
}

function appendRow_(sheetName, row) {
  var ss = getSpreadsheet_();
  var sheet = ss.getSheetByName(sheetName);
  if (!sheet) {
    throw new Error('Missing sheet: ' + sheetName);
  }
  sheet.appendRow(row);
}

function logError_(source, err, context) {
  var payload = context ? JSON.stringify(context).slice(0, 45000) : '';
  appendRow_(ES_CONFIG.SHEETS.ERRORS, [
    nowIso_(),
    generateId_('err'),
    source || '',
    context && context.mailbox_id ? context.mailbox_id : '',
    context && context.thread_id ? context.thread_id : '',
    context && context.event_id ? context.event_id : '',
    err && err.message ? err.message : String(err),
    err && err.stack ? err.stack : '',
    payload
  ]);
}

function logMetric_(metricName, metricValue, context) {
  appendRow_(ES_CONFIG.SHEETS.OPS_METRICS, [
    nowIso_(),
    metricName || '',
    metricValue,
    context && context.mailbox_id ? context.mailbox_id : '',
    context && context.thread_id ? context.thread_id : '',
    context && context.event_id ? context.event_id : '',
    context ? JSON.stringify(context).slice(0, 45000) : ''
  ]);
}

function logEvent_(event) {
  appendRow_(ES_CONFIG.SHEETS.EVENTS_LOG, [
    nowIso_(),
    event.event_id || '',
    event.mailbox_id || '',
    event.thread_id || '',
    event.message_id || '',
    event.sender_email || '',
    event.sender_domain || '',
    toCsvCell_(event.to_emails || []),
    toCsvCell_(event.cc_emails || []),
    !!event.to_cc_present,
    !!event.sender_external,
    event.recipient_match_mode || 'none',
    event.recipient_confidence || 'none',
    event.manager_email || 'unassigned@local',
    event.manager_name || 'Unassigned',
    event.week_key || '',
    event.subject || '',
    event.redacted_snippet || '',
    nonEmpty_(event.rule_score, ''),
    toCsvCell_(event.matched_rules || []),
    event.hardlist_match || '',
    event.api_label || '',
    nonEmpty_(event.api_confidence, ''),
    event.api_status || '',
    event.rule_state || '',
    event.api_state || '',
    event.final_state || '',
    !!event.degraded,
    !!event.ignored,
    event.ignore_match_type || '',
    event.reason_code || '',
    event.dedup_key || '',
    event.incident_id || '',
    nonEmpty_(event.detect_to_alert_ms, ''),
    event.script_version || ES_CONFIG.VERSION,
    event.env || getScriptConfig_().projectEnv
  ]);
}

function getThreadStateMap_() {
  var ss = getSpreadsheet_();
  var sheet = ss.getSheetByName(ES_CONFIG.SHEETS.THREAD_STATE);
  var values = sheet.getDataRange().getValues();
  var map = {};

  for (var i = 1; i < values.length; i += 1) {
    var row = values[i];
    var key = row[1] + '|' + row[2];
    map[key] = {
      rowIndex: i + 1,
      updated_at: row[0],
      mailbox_id: row[1],
      thread_id: row[2],
      subject: row[3],
      last_sender: row[4],
      last_state: row[5],
      incident_status: row[6],
      last_alerted_at: row[7],
      last_event_id: row[8],
      last_dedup_key: row[9],
      suppressed_fp: row[10],
      undo_expires_at: row[11],
      chat_message_name: row[12],
      last_action: row[13],
      last_action_by: row[14],
      last_action_at: row[15],
      incident_id: row[16],
      manager_email: row[17],
      manager_name: row[18],
      recipient_confidence: row[19],
      matched_rules: row[20] || '',
      sender_domain: row[21] || '',
      email_escalated_at: row[22] || ''
    };
  }

  return {sheet: sheet, map: map};
}

function upsertThreadState_(state) {
  return withScriptLock_(function() {
    var bundle = getThreadStateMap_();
    var key = state.mailbox_id + '|' + state.thread_id;
    var existing = bundle.map[key];
    var row = [
      nowIso_(),
      state.mailbox_id || '',
      state.thread_id || '',
      state.subject || '',
      state.last_sender || '',
      state.last_state || '',
      state.incident_status || '',
      state.last_alerted_at || '',
      state.last_event_id || '',
      state.last_dedup_key || '',
      !!state.suppressed_fp,
      state.undo_expires_at || '',
      state.chat_message_name || '',
      state.last_action || '',
      state.last_action_by || '',
      state.last_action_at || '',
      state.incident_id || '',
      state.manager_email || 'unassigned@local',
      state.manager_name || 'Unassigned',
      state.recipient_confidence || 'none',
      state.matched_rules || '',
      state.sender_domain || '',
      state.email_escalated_at || ''
    ];

    if (existing) {
      bundle.sheet.getRange(existing.rowIndex, 1, 1, row.length).setValues([row]);
    } else {
      bundle.sheet.appendRow(row);
    }
  });
}

function getThreadState_(mailboxId, threadId) {
  var bundle = getThreadStateMap_();
  return bundle.map[(mailboxId || '') + '|' + (threadId || '')] || null;
}

function getThreadStateByIncidentId_(incidentId) {
  if (!incidentId) {
    return null;
  }

  var bundle = getThreadStateMap_();
  var keys = Object.keys(bundle.map);
  for (var i = 0; i < keys.length; i += 1) {
    var row = bundle.map[keys[i]];
    if (row.incident_id === incidentId) {
      return row;
    }
  }

  return null;
}

function logActionAudit_(entry) {
  appendRow_(ES_CONFIG.SHEETS.ACTION_AUDIT, [
    nowIso_(),
    generateId_('audit'),
    entry.incident_id || '',
    entry.mailbox_id || '',
    entry.thread_id || '',
    entry.action_id || '',
    entry.actor_email || '',
    entry.previous_state || '',
    entry.new_state || '',
    !!entry.accepted,
    entry.reason_code || '',
    entry.message_name || '',
    entry.undo_expiry || '',
    entry.notes || ''
  ]);
}

function getLatestActionAuditForIncident_(incidentId) {
  if (!incidentId) {
    return null;
  }

  var ss = getSpreadsheet_();
  var sheet = ss.getSheetByName(ES_CONFIG.SHEETS.ACTION_AUDIT);
  if (!sheet || sheet.getLastRow() <= 1) {
    return null;
  }

  var values = sheet.getRange(2, 1, sheet.getLastRow() - 1, sheet.getLastColumn()).getValues();
  for (var i = values.length - 1; i >= 0; i -= 1) {
    if (values[i][2] === incidentId) {
      return {
        timestamp: values[i][0],
        audit_id: values[i][1],
        incident_id: values[i][2],
        mailbox_id: values[i][3],
        thread_id: values[i][4],
        action_id: values[i][5],
        actor_email: values[i][6],
        previous_state: values[i][7],
        new_state: values[i][8],
        accepted: values[i][9],
        reason_code: values[i][10],
        message_name: values[i][11],
        undo_expiry: values[i][12],
        notes: values[i][13]
      };
    }
  }

  return null;
}

// ── Incident Groups ──────────────────────────────────────────────────

function upsertIncidentGroup_(event) {
  return withScriptLock_(function() {
    var ss = getSpreadsheet_();
    var sheet = ss.getSheetByName(ES_CONFIG.SHEETS.INCIDENT_GROUPS);
    if (!sheet) return;

    var domain = (event.sender_domain || '').toLowerCase();
    if (!domain) return;

    var values = sheet.getDataRange().getValues();
    var existingRow = -1;

    for (var i = 1; i < values.length; i++) {
      if ((values[i][2] || '').toString().toLowerCase() === domain) {
        existingRow = i + 1;
        break;
      }
    }

    if (existingRow > 0) {
      var currentCount = Number(values[existingRow - 1][3] || 0) + 1;
      var openCount = Number(values[existingRow - 1][4] || 0);
      var incidentStatus = event.incident_status || ES_CONFIG.INCIDENT_STATUS.OPEN;
      if (incidentStatus !== ES_CONFIG.INCIDENT_STATUS.FP_MARKED) {
        openCount += 1;
      }
      sheet.getRange(existingRow, 1, 1, 12).setValues([[
        nowIso_(),
        values[existingRow - 1][1],  // preserve group_id
        domain,
        currentCount,
        openCount,
        event.incident_id || '',
        event.subject || '',
        event.final_state || '',
        nowIso_(),
        event.manager_email || 'unassigned@local',
        event.manager_name || 'Unassigned',
        values[existingRow - 1][11]  // preserve first_seen_at
      ]]);
    } else {
      var groupId = generateId_('grp');
      sheet.appendRow([
        nowIso_(),
        groupId,
        domain,
        1,
        1,
        event.incident_id || '',
        event.subject || '',
        event.final_state || '',
        nowIso_(),
        event.manager_email || 'unassigned@local',
        event.manager_name || 'Unassigned',
        nowIso_()
      ]);
    }
  });
}

function getIncidentGroups_() {
  var ss = getSpreadsheet_();
  return loadSheetObjects_(ss, ES_CONFIG.SHEETS.INCIDENT_GROUPS);
}

// ── Heartbeats ──────────────────────────────────────────────────────

function writeHeartbeat_(mailboxId, runResult) {
  var ss = getSpreadsheet_();
  var sheet = ss.getSheetByName(ES_CONFIG.SHEETS.HEARTBEATS);
  if (!sheet) return;

  var values = sheet.getDataRange().getValues();
  var existingRow = -1;

  for (var i = 1; i < values.length; i++) {
    if ((values[i][0] || '').toString().toLowerCase() === (mailboxId || '').toLowerCase()) {
      existingRow = i + 1;
      break;
    }
  }

  var runStatus = runResult.early_stop || 'ok';
  var row = [
    mailboxId || '',
    nowIso_(),
    runStatus,
    Number(runResult.delivered_events || 0),
    Number(runResult.errors || 0),
    Number(runResult.duration_ms || 0)
  ];

  if (existingRow > 0) {
    sheet.getRange(existingRow, 1, 1, 6).setValues([row]);
  } else {
    sheet.appendRow(row);
  }
}

function getStaleHeartbeats_(staleThresholdMs) {
  var ss = getSpreadsheet_();
  var sheet = ss.getSheetByName(ES_CONFIG.SHEETS.HEARTBEATS);
  if (!sheet || sheet.getLastRow() <= 1) return [];

  var values = sheet.getDataRange().getValues();
  var now = new Date().getTime();
  var stale = [];

  for (var i = 1; i < values.length; i++) {
    var lastBeat = new Date(values[i][1] || 0);
    if (isNaN(lastBeat.getTime())) continue;

    var ageMs = now - lastBeat.getTime();
    if (ageMs > staleThresholdMs) {
      stale.push({
        mailbox_id: values[i][0] || '',
        last_heartbeat_at: values[i][1] || '',
        last_run_status: values[i][2] || '',
        events_delivered: Number(values[i][3] || 0),
        errors: Number(values[i][4] || 0),
        duration_ms: Number(values[i][5] || 0),
        age_ms: ageMs
      });
    }
  }

  return stale;
}

// ── Rule FP Stats ────────────────────────────────────────────────────

function incrementRuleMatchCounts_(matchedRuleIds) {
  if (!matchedRuleIds || !matchedRuleIds.length) return;

  var ss = getSpreadsheet_();
  var sheet = ss.getSheetByName(ES_CONFIG.SHEETS.RULE_FP_STATS);
  if (!sheet) return;

  var values = sheet.getDataRange().getValues();
  var ruleRowMap = {};
  for (var i = 1; i < values.length; i++) {
    ruleRowMap[String(values[i][0] || '').trim()] = i + 1;
  }

  // Load rules to get original weights for new entries
  var rulesMap = {};
  try {
    var rules = getCachedRules_();
    for (var r = 0; r < rules.length; r++) {
      rulesMap[rules[r].rule_id] = rules[r].weight;
    }
  } catch (e) { /* non-fatal */ }

  for (var j = 0; j < matchedRuleIds.length; j++) {
    var ruleId = matchedRuleIds[j];
    var existingRowNum = ruleRowMap[ruleId];

    if (existingRowNum) {
      var currentTotal = Number(values[existingRowNum - 1][1] || 0) + 1;
      var fpMatches = Number(values[existingRowNum - 1][2] || 0);
      var fpRate = currentTotal > 0 ? Number((fpMatches / currentTotal).toFixed(4)) : 0;
      sheet.getRange(existingRowNum, 2, 1, 3).setValues([[currentTotal, fpMatches, fpRate]]);
    } else {
      var originalWeight = rulesMap[ruleId] || 0;
      sheet.appendRow([ruleId, 1, 0, 0, originalWeight, originalWeight, '', 0]);
      ruleRowMap[ruleId] = sheet.getLastRow();
    }
  }
}

function incrementRuleFpCounts_(matchedRuleIds) {
  if (!matchedRuleIds || !matchedRuleIds.length) return;

  var ss = getSpreadsheet_();
  var sheet = ss.getSheetByName(ES_CONFIG.SHEETS.RULE_FP_STATS);
  if (!sheet) return;

  var values = sheet.getDataRange().getValues();
  var ruleRowMap = {};
  for (var i = 1; i < values.length; i++) {
    ruleRowMap[String(values[i][0] || '').trim()] = i + 1;
  }

  for (var j = 0; j < matchedRuleIds.length; j++) {
    var ruleId = matchedRuleIds[j];
    var existingRowNum = ruleRowMap[ruleId];

    if (existingRowNum) {
      var totalMatches = Number(values[existingRowNum - 1][1] || 0);
      var fpMatches = Number(values[existingRowNum - 1][2] || 0) + 1;
      var fpRate = totalMatches > 0 ? Number((fpMatches / totalMatches).toFixed(4)) : 0;
      sheet.getRange(existingRowNum, 3, 1, 2).setValues([[fpMatches, fpRate]]);
    }
    // If no existing row, skip — can't have FP without a match first
  }
}

// ── Retention ────────────────────────────────────────────────────────

function cleanupRetention_() {
  var cfg = getRuntimeConfig_();
  var retentionMs = cfg.retention_days * 24 * 60 * 60 * 1000;
  var cutoff = new Date(new Date().getTime() - retentionMs);
  cleanupSheetByDate_(ES_CONFIG.SHEETS.EVENTS_LOG, 1, cutoff);
  cleanupSheetByDate_(ES_CONFIG.SHEETS.ACTION_AUDIT, 1, cutoff);
  cleanupSheetByDate_(ES_CONFIG.SHEETS.ERRORS, 1, cutoff);
  cleanupSheetByDate_(ES_CONFIG.SHEETS.OPS_METRICS, 1, cutoff);
}

function cleanupSheetByDate_(sheetName, dateColIdxOneBased, cutoff) {
  var ss = getSpreadsheet_();
  var sheet = ss.getSheetByName(sheetName);
  if (!sheet || sheet.getLastRow() <= 1) {
    return;
  }

  var values = sheet.getRange(2, 1, sheet.getLastRow() - 1, sheet.getLastColumn()).getValues();
  for (var i = values.length - 1; i >= 0; i -= 1) {
    var dt = new Date(values[i][dateColIdxOneBased - 1]);
    if (dt && dt < cutoff) {
      sheet.deleteRow(i + 2);
    }
  }
}
