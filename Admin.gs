function onOpen() {
  var ui = SpreadsheetApp.getUi();
  ui.createMenu('Escalation Sentinel')
    .addItem('Setup Project Sheets', 'setupProject')
    .addItem('Stabilize + Diagnose Run', 'stabilizeAndDiagnoseNow')
    .addItem('Debug Chat Card Delivery', 'debugChatCardDelivery')
    .addItem('Run API Probe', 'runApiProbe')
    .addItem('Run API Limit Probe', 'runApiLimitWindowProbe')
    .addItem('Run API Path Probe', 'runApiPathProbe')
    .addItem('Install Spoke Trigger', 'installSpokeTrigger')
    .addItem('Install Heartbeat Monitor', 'installHeartbeatTrigger')
    .addItem('Check Heartbeats Now', 'checkHeartbeats')
    .addItem('Install Email Escalation Trigger', 'installEmailEscalationTrigger')
    .addItem('Check Unacknowledged Now', 'checkUnacknowledgedIncidents')
    .addItem('Run Spoke Polling Now', 'runSpokePolling')
    .addItem('Run Retention Cleanup', 'cleanupRetention_')
    .addItem('Open Spoke Manager', 'openSpokeManagerSidebar')
    .addSeparator()
    .addItem('Seed Sample Ignore Rules', 'seedSampleIgnoreSenders')
    .addItem('Seed Sample Manager Map', 'seedSampleManagerMap')
    .addItem('Run Local Smoke Test', 'runLocalSmokeTest')
    .addItem('Run All Feature Tests', 'runAllFeatureTests')
    .addItem('Create Generic Test Drafts', 'createGenericTestEmailDrafts')
    .addItem('Run Generic Event Replay (dry_run)', 'runGenericSpokeEventReplay')
    .addToUi();
}

function seedSampleIgnoreSenders() {
  var ss = getSpreadsheet_();
  var sheet = ss.getSheetByName(ES_CONFIG.SHEETS.IGNORE_SENDERS);
  if (!sheet) {
    throw new Error('Missing ignore_senders sheet. Run setupProject() first.');
  }

  sheet.appendRow(['domain', 'internal.example.com', true, 'Ignore internal operations domain', Session.getActiveUser().getEmail(), nowIso_()]);
  sheet.appendRow(['email', 'noreply@example.com', true, 'Ignore bot sender', Session.getActiveUser().getEmail(), nowIso_()]);
}

function seedSampleManagerMap() {
  var ss = getSpreadsheet_();
  var sheet = ss.getSheetByName(ES_CONFIG.SHEETS.MANAGER_MAP);
  if (!sheet) {
    throw new Error('Missing manager_map sheet. Run setupProject() first.');
  }

  sheet.appendRow(['examplebrand.com', 'manager.one@yourcompany.com', 'Manager One', true, 'Sample mapping', Session.getActiveUser().getEmail(), nowIso_()]);
  sheet.appendRow(['anotherbrand.com', 'manager.two@yourcompany.com', 'Manager Two', true, 'Sample mapping', Session.getActiveUser().getEmail(), nowIso_()]);
}

function runLocalSmokeTest() {
  var sample = {
    event_type: 'spoke_email_event',
    event_id: generateId_('evt'),
    mailbox_id: getScriptConfig_().mailboxId,
    thread_id: 'thread_smoke_test',
    message_id: 'msg_smoke_test',
    message_date: nowIso_(),
    sender_email: 'client@examplebrand.com',
    sender_domain: 'examplebrand.com',
    to_emails: [getScriptConfig_().mailboxId],
    cc_emails: ['manager@yourcompany.com'],
    to_cc_present: true,
    subject: 'Urgent: checkout not working and we are losing money',
    latest_body: 'This is urgent. Checkout not working and we are losing money right now.',
    redacted_snippet: 'This is urgent. Checkout not working and we are losing money right now.'
  };

  return processSpokeEvent_(sample);
}

function stabilizeAndDiagnoseNow() {
  setupProject();

  var applied = applyFastStabilityProfile_();
  var validation = validateSetup();
  var poll = runSpokePolling();
  var snapshot = getQuickOpsSnapshot_();

  var report = {
    at: nowIso_(),
    applied_config: applied,
    validation: validation,
    poll: poll,
    snapshot: snapshot
  };

  console.log(JSON.stringify(report, null, 2));
  return report;
}

function applyFastStabilityProfile_() {
  var updates = {
    lookback_min: 30,
    max_threads_per_run: 20,
    max_events_per_run: 5,
    spoke_max_run_ms: 90000,
    spoke_delivery_mode: 'direct',
    api_retry_window_min: 1
  };

  upsertConfigValues_(updates);
  return updates;
}

function upsertConfigValues_(updates) {
  var ss = getSpreadsheet_();
  var sheet = ss.getSheetByName(ES_CONFIG.SHEETS.CONFIG);
  if (!sheet) {
    throw new Error('Missing config sheet. Run setupProject() first.');
  }

  var values = sheet.getDataRange().getValues();
  var rowByKey = {};

  for (var i = 1; i < values.length; i += 1) {
    var key = normalizeKey_((values[i][0] || '').toString());
    if (key) {
      rowByKey[key] = i + 1;
    }
  }

  var keys = Object.keys(updates || {});
  for (var j = 0; j < keys.length; j += 1) {
    var k = normalizeKey_(keys[j]);
    var v = updates[keys[j]];

    if (rowByKey[k]) {
      sheet.getRange(rowByKey[k], 2).setValue(v);
    } else {
      sheet.appendRow([k, v, configDescription_(k)]);
    }
  }
}

function getQuickOpsSnapshot_() {
  var ss = getSpreadsheet_();
  var events = getSheetLastRowObject_(ss, ES_CONFIG.SHEETS.EVENTS_LOG);
  var errors = getSheetLastRowObject_(ss, ES_CONFIG.SHEETS.ERRORS);
  var state = getSheetLastRowObject_(ss, ES_CONFIG.SHEETS.THREAD_STATE);
  var metrics = getSheetLastRowObject_(ss, ES_CONFIG.SHEETS.OPS_METRICS);

  return {
    events_last: events,
    errors_last: errors,
    thread_state_last: state,
    metrics_last: metrics
  };
}

function getSheetLastRowObject_(ss, sheetName) {
  var sheet = ss.getSheetByName(sheetName);
  if (!sheet || sheet.getLastRow() <= 1) {
    return null;
  }

  var lastRow = sheet.getLastRow();
  var headers = sheet.getRange(1, 1, 1, sheet.getLastColumn()).getValues()[0];
  var data = sheet.getRange(lastRow, 1, 1, sheet.getLastColumn()).getValues()[0];
  var out = {};

  for (var i = 0; i < headers.length; i += 1) {
    out[headers[i]] = data[i];
  }
  return out;
}

function runApiProbe() {
  var cfg = getRuntimeConfig_();
  var scriptCfg = getScriptConfig_();
  var endpoint = resolveClassifierEndpoint_(cfg);
  var keyPresent = !!(cfg.api_key || PropertiesService.getScriptProperties().getProperty('API_KEY'));

  var event = {
    mailbox_id: scriptCfg.mailboxId,
    thread_id: 'thread_api_probe_' + new Date().getTime(),
    sender_email: 'client@examplebrand.com',
    subject: 'Campaign is live and CEO needs immediate update on conversion drop',
    latest_body: 'Our CEO is involved and campaign is live. Conversion rate drop started after the latest change. Please investigate urgently.'
  };

  var apiResult = callClassifierWithRetry_(event, cfg);
  var out = {
    at: nowIso_(),
    endpoint: endpoint,
    api_model: cfg.api_model || '',
    key_present: keyPresent,
    api_result: apiResult
  };

  console.log(JSON.stringify(out, null, 2));
  return out;
}

function runApiLimitWindowProbe() {
  var probe = runApiProbe();
  var apiResult = probe.api_result || {};
  var windowReport = getApiLimitWindowReport_(apiResult);

  var out = {
    at: nowIso_(),
    endpoint: probe.endpoint,
    api_model: probe.api_model,
    key_present: probe.key_present,
    limit_window: windowReport,
    api_result: apiResult
  };

  console.log(JSON.stringify(out, null, 2));
  return out;
}

function runApiPathProbe() {
  var cfg = getRuntimeConfig_();
  var scriptCfg = getScriptConfig_();

  var probeEvent = normalizeSpokeEvent_({
    event_type: 'spoke_email_event',
    event_id: generateId_('evt'),
    mailbox_id: scriptCfg.mailboxId,
    thread_id: 'thread_api_path_probe',
    message_id: 'msg_api_path_probe',
    message_date: nowIso_(),
    sender_email: 'client@examplebrand.com',
    sender_domain: 'examplebrand.com',
    to_emails: [scriptCfg.mailboxId],
    cc_emails: [],
    to_cc_present: true,
    subject: 'Campaign is live and conversion rate drop after latest change',
    latest_body: 'The campaign is live and we saw a conversion rate drop. Please check urgently. Leadership wants an update.',
    redacted_snippet: 'API path probe'
  }, scriptCfg);

  var rules = getCachedRules_();
  var evalResult = evaluateRules_(probeEvent.subject, probeEvent.latest_body, rules);
  var shouldCallApi = !evalResult.hardlist_match && evalResult.score > cfg.safe_band_max;
  var apiResult = shouldCallApi ? callClassifierWithRetry_(probeEvent, cfg) : null;

  var out = {
    at: nowIso_(),
    probe_event: {
      mailbox_id: probeEvent.mailbox_id,
      sender_email: probeEvent.sender_email,
      subject: probeEvent.subject
    },
    rule_score: evalResult.score,
    hardlist_match: evalResult.hardlist_match,
    matched_rules: evalResult.matched_rules,
    safe_band_max: cfg.safe_band_max,
    ambig_band_max: cfg.ambig_band_max,
    should_call_api: shouldCallApi,
    api_result: apiResult
  };

  console.log(JSON.stringify(out, null, 2));
  return out;
}

// ── Heartbeat Monitor ──────────────────────────────────────────────

function checkHeartbeats() {
  var cfg = getRuntimeConfig_();
  var staleThresholdMs = cfg.poll_interval_min * 60 * 1000 * cfg.heartbeat_stale_multiplier;
  var staleSpokes = getStaleHeartbeats_(staleThresholdMs);

  var report = {
    at: nowIso_(),
    stale_threshold_ms: staleThresholdMs,
    stale_threshold_min: Math.round(staleThresholdMs / 60000),
    stale_count: staleSpokes.length,
    stale_spokes: staleSpokes
  };

  if (staleSpokes.length > 0) {
    console.warn('[Heartbeat] ' + staleSpokes.length + ' stale spoke(s) detected!');
    // Post alert to Chat
    try {
      var spokeNames = staleSpokes.map(function(s) {
        var ageMin = Math.round(s.age_ms / 60000);
        return s.mailbox_id + ' (last seen ' + ageMin + 'min ago, status: ' + s.last_run_status + ')';
      }).join('\n• ');

      var alertText = '⚠️ *Heartbeat Alert: Stale Spoke(s) Detected*\n\n'
        + 'The following spoke(s) have not reported a heartbeat within the expected interval ('
        + report.stale_threshold_min + ' min):\n\n• ' + spokeNames
        + '\n\nPlease investigate immediately.';

      var chatSpaceName = normalizeChatSpaceName_(cfg.chat_space_name);
      if (chatSpaceName) {
        postChatTextMessage_(chatSpaceName, alertText);
      }
    } catch (chatErr) {
      console.error('[Heartbeat] Failed to post stale alert to Chat: ' + (chatErr.message || String(chatErr)));
    }
  } else {
    console.log('[Heartbeat] All spokes healthy.');
  }

  console.log(JSON.stringify(report, null, 2));
  return report;
}

function installHeartbeatTrigger() {
  var existing = ScriptApp.getProjectTriggers();
  for (var i = 0; i < existing.length; i++) {
    if (existing[i].getHandlerFunction() === 'checkHeartbeats') {
      ScriptApp.deleteTrigger(existing[i]);
    }
  }

  ScriptApp.newTrigger('checkHeartbeats')
    .timeBased()
    .everyMinutes(10)
    .create();

  return 'Heartbeat monitor trigger installed (every 10 minutes).';
}

// ── Tiered Notifications: Email Escalation ─────────────────────────

function checkUnacknowledgedIncidents() {
  var cfg = getRuntimeConfig_();

  if (!cfg.escalation_email_enabled) {
    console.log('[EmailEscalation] Feature disabled via escalation_email_enabled=false.');
    return {at: nowIso_(), enabled: false, escalated: 0};
  }

  var delayMs = cfg.escalation_email_delay_min * 60 * 1000;
  var now = new Date().getTime();
  var leadershipEmails = Object.keys(cfg.leadershipEmailsSet);

  if (!leadershipEmails.length) {
    console.warn('[EmailEscalation] No leadership_emails configured. Skipping.');
    return {at: nowIso_(), escalated: 0, reason: 'no_leadership_emails'};
  }

  var ss = getSpreadsheet_();
  var bundle = getThreadStateMap_();
  var keys = Object.keys(bundle.map);
  var escalated = 0;

  for (var i = 0; i < keys.length; i++) {
    var row = bundle.map[keys[i]];
    var status = row.incident_status || '';

    // Only escalate OPEN or ESCALATED (not ACK_OPEN, not FP_MARKED)
    if (status !== ES_CONFIG.INCIDENT_STATUS.OPEN && status !== ES_CONFIG.INCIDENT_STATUS.ESCALATED) {
      continue;
    }

    // Skip if already email-escalated
    if (row.email_escalated_at) {
      continue;
    }

    // Check if past delay threshold
    var alertedAt = new Date(row.last_alerted_at || 0);
    if (isNaN(alertedAt.getTime())) continue;

    var ageMs = now - alertedAt.getTime();
    if (ageMs < delayMs) continue;

    // This incident is eligible for email escalation
    var ageMin = Math.round(ageMs / 60000);
    var subject = '⚠️ Unacknowledged ' + (row.last_state || 'incident').toUpperCase() + ': ' + (row.subject || '(no subject)');
    var body = 'An incident has been unacknowledged for ' + ageMin + ' minutes.\n\n'
      + 'Subject: ' + (row.subject || '(no subject)') + '\n'
      + 'State: ' + (row.last_state || 'unknown') + '\n'
      + 'Status: ' + status + '\n'
      + 'Manager: ' + (row.manager_name || 'Unassigned') + '\n'
      + 'Sender: ' + (row.last_sender || 'unknown') + '\n'
      + 'Alerted: ' + (row.last_alerted_at || 'unknown') + '\n'
      + 'Incident ID: ' + (row.incident_id || 'unknown') + '\n\n'
      + 'Please acknowledge or investigate this incident immediately.\n\n'
      + '— Escalation Sentinel v' + ES_CONFIG.VERSION;

    try {
      MailApp.sendEmail({
        to: leadershipEmails.join(','),
        subject: subject,
        body: body
      });

      // Mark as email-escalated — update the column directly
      bundle.sheet.getRange(row.rowIndex, 23).setValue(nowIso_()); // column 23 = email_escalated_at (1-based)
      escalated++;
      console.log('[EmailEscalation] Sent email for incident ' + row.incident_id + ' (' + ageMin + 'min old)');
    } catch (mailErr) {
      console.error('[EmailEscalation] Failed to send email for incident ' + row.incident_id + ': ' + (mailErr.message || String(mailErr)));
    }
  }

  var report = {
    at: nowIso_(),
    delay_min: cfg.escalation_email_delay_min,
    leadership_count: leadershipEmails.length,
    escalated: escalated
  };

  console.log(JSON.stringify(report, null, 2));
  return report;
}

function installEmailEscalationTrigger() {
  var existing = ScriptApp.getProjectTriggers();
  for (var i = 0; i < existing.length; i++) {
    if (existing[i].getHandlerFunction() === 'checkUnacknowledgedIncidents') {
      ScriptApp.deleteTrigger(existing[i]);
    }
  }

  ScriptApp.newTrigger('checkUnacknowledgedIncidents')
    .timeBased()
    .everyMinutes(10)
    .create();

  return 'Email escalation trigger installed (every 10 minutes).';
}
