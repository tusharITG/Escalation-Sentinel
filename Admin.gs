function onOpen() {
  var ui = SpreadsheetApp.getUi();
  ui.createMenu('Escalation Sentinel')
    .addItem('Setup Project Sheets', 'setupProject')
    .addItem('Stabilize + Diagnose Run', 'stabilizeAndDiagnoseNow')
    .addItem('Run API Probe', 'runApiProbe')
    .addItem('Run API Limit Probe', 'runApiLimitWindowProbe')
    .addItem('Run API Path Probe', 'runApiPathProbe')
    .addItem('Install Spoke Trigger', 'installSpokeTrigger')
    .addItem('Run Spoke Polling Now', 'runSpokePolling')
    .addItem('Run Retention Cleanup', 'cleanupRetention_')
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
