// ── Spoke Management Sidebar ─────────────────────────────────────────
// F6: Centralized spoke registry + sidebar UI for managing Gmail spokes.

function openSpokeManagerSidebar() {
  var html = HtmlService.createHtmlOutputFromFile('SpokeManagerView')
    .setTitle('Spoke Manager')
    .setWidth(420);
  SpreadsheetApp.getUi().showSidebar(html);
}

function getSpokeList() {
  var ss = getSpreadsheet_();
  var spokesSheet = ss.getSheetByName(ES_CONFIG.SHEETS.SPOKES);
  if (!spokesSheet || spokesSheet.getLastRow() <= 1) {
    return [];
  }

  var values = spokesSheet.getDataRange().getValues();
  var spokes = [];

  for (var i = 1; i < values.length; i++) {
    spokes.push({
      mailbox_id: values[i][0] || '',
      display_name: values[i][1] || '',
      internal_domains: values[i][2] || '',
      monitored_addresses: values[i][3] || '',
      status: values[i][4] || 'active',
      script_project_id: values[i][5] || '',
      deployment_url: values[i][6] || '',
      added_by: values[i][7] || '',
      added_at: values[i][8] || '',
      notes: values[i][9] || ''
    });
  }

  // Enrich with heartbeat data
  var heartbeats = loadHeartbeatMap_();

  for (var j = 0; j < spokes.length; j++) {
    var hb = heartbeats[spokes[j].mailbox_id.toLowerCase()] || null;
    spokes[j].heartbeat = hb;
    spokes[j].health = getSpokeHealth_(spokes[j], hb);
  }

  return spokes;
}

function loadHeartbeatMap_() {
  var ss = getSpreadsheet_();
  var sheet = ss.getSheetByName(ES_CONFIG.SHEETS.HEARTBEATS);
  if (!sheet || sheet.getLastRow() <= 1) return {};

  var values = sheet.getDataRange().getValues();
  var map = {};

  for (var i = 1; i < values.length; i++) {
    var mbId = (values[i][0] || '').toString().toLowerCase();
    if (mbId) {
      map[mbId] = {
        last_heartbeat_at: values[i][1] || '',
        last_run_status: values[i][2] || '',
        events_delivered: Number(values[i][3] || 0),
        errors: Number(values[i][4] || 0),
        duration_ms: Number(values[i][5] || 0)
      };
    }
  }

  return map;
}

function getSpokeHealth_(spoke, heartbeat) {
  if (spoke.status === 'disabled') {
    return 'disabled';
  }

  if (!heartbeat || !heartbeat.last_heartbeat_at) {
    return 'unknown';
  }

  var cfg = getRuntimeConfig_();
  var staleThresholdMs = cfg.poll_interval_min * 60 * 1000 * cfg.heartbeat_stale_multiplier;
  var lastBeat = new Date(heartbeat.last_heartbeat_at);
  if (isNaN(lastBeat.getTime())) return 'unknown';

  var ageMs = new Date().getTime() - lastBeat.getTime();
  if (ageMs > staleThresholdMs) {
    return 'stale';
  }

  if (heartbeat.last_run_status && heartbeat.last_run_status !== 'ok') {
    return 'warning';
  }

  return 'healthy';
}

function addSpoke(spokeData) {
  if (!spokeData || !spokeData.mailbox_id) {
    return {ok: false, error: 'mailbox_id is required.'};
  }

  var mailboxId = spokeData.mailbox_id.toString().trim().toLowerCase();
  if (!mailboxId || mailboxId.indexOf('@') === -1) {
    return {ok: false, error: 'mailbox_id must be a valid email address.'};
  }

  var ss = getSpreadsheet_();
  var sheet = ss.getSheetByName(ES_CONFIG.SHEETS.SPOKES);
  if (!sheet) {
    return {ok: false, error: 'Missing spokes sheet. Run setupProject() first.'};
  }

  // Check for duplicates
  var values = sheet.getDataRange().getValues();
  for (var i = 1; i < values.length; i++) {
    if ((values[i][0] || '').toString().toLowerCase() === mailboxId) {
      return {ok: false, error: 'Spoke already exists: ' + mailboxId};
    }
  }

  var row = [
    mailboxId,
    spokeData.display_name || '',
    spokeData.internal_domains || '',
    spokeData.monitored_addresses || '',
    'active',
    spokeData.script_project_id || '',
    spokeData.deployment_url || '',
    Session.getActiveUser().getEmail() || 'unknown',
    nowIso_(),
    spokeData.notes || ''
  ];

  sheet.appendRow(row);
  return {ok: true, mailbox_id: mailboxId};
}

function updateSpokeStatus(mailboxId, newStatus) {
  if (!mailboxId) {
    return {ok: false, error: 'mailbox_id is required.'};
  }

  var validStatuses = {active: true, disabled: true};
  if (!validStatuses[newStatus]) {
    return {ok: false, error: 'Invalid status. Use "active" or "disabled".'};
  }

  var ss = getSpreadsheet_();
  var sheet = ss.getSheetByName(ES_CONFIG.SHEETS.SPOKES);
  if (!sheet) {
    return {ok: false, error: 'Missing spokes sheet.'};
  }

  var values = sheet.getDataRange().getValues();
  var targetMailbox = mailboxId.toString().trim().toLowerCase();

  for (var i = 1; i < values.length; i++) {
    if ((values[i][0] || '').toString().toLowerCase() === targetMailbox) {
      sheet.getRange(i + 1, 5).setValue(newStatus); // column 5 = status (1-based)
      return {ok: true, mailbox_id: targetMailbox, status: newStatus};
    }
  }

  return {ok: false, error: 'Spoke not found: ' + mailboxId};
}

function removeSpoke(mailboxId) {
  return updateSpokeStatus(mailboxId, 'disabled');
}

function generateSpokeSetupScript(mailboxId) {
  if (!mailboxId) {
    return {ok: false, error: 'mailbox_id is required.'};
  }

  var scriptCfg = getScriptConfig_();
  var snippet = '// ── Escalation Sentinel Spoke Setup ──────────────────\n'
    + '// Paste this into the Apps Script project for: ' + mailboxId + '\n'
    + '// Then run setupProject() and installSpokeTrigger()\n\n'
    + '// Step 1: Set Script Properties (Run > Run function > setInitialProperties)\n'
    + 'function setInitialProperties() {\n'
    + '  var props = PropertiesService.getScriptProperties();\n'
    + '  props.setProperties({\n'
    + '    SPREADSHEET_ID: \'' + (scriptCfg.spreadsheetId || 'YOUR_SPREADSHEET_ID') + '\',\n'
    + '    MAILBOX_ID: \'' + mailboxId + '\',\n'
    + '    PROJECT_ENV: \'production\',\n'
    + '    DEPLOYMENT_ID: \'\'\n'
    + '  });\n'
    + '  Logger.log(\'Script properties set for: ' + mailboxId + '\');\n'
    + '}\n\n'
    + '// Step 2: Copy all .gs files from the hub project to this project.\n'
    + '// Step 3: Run setupProject() from the menu.\n'
    + '// Step 4: Run installSpokeTrigger() from the menu.\n'
    + '// Step 5: Verify by running runSpokePolling() from the menu.\n';

  return {ok: true, snippet: snippet};
}
