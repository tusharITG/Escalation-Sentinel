var ES_CONFIG = {
  VERSION: '1.3.0',
  SHEETS: {
    EVENTS_LOG: 'events_log',
    THREAD_STATE: 'thread_state',
    ACTION_AUDIT: 'action_audit',
    ERRORS: 'errors',
    OPS_METRICS: 'ops_metrics',
    CONFIG: 'config',
    RULES: 'rules',
    IGNORE_SENDERS: 'ignore_senders',
    MANAGER_MAP: 'manager_map',
    INCIDENT_GROUPS: 'incident_groups',
    RULE_FP_STATS: 'rule_fp_stats',
    HEARTBEATS: 'heartbeats',
    SPOKES: 'spokes'
  },
  INCIDENT_STATUS: {
    OPEN: 'OPEN',
    ACK_OPEN: 'ACK_OPEN',
    FP_MARKED: 'FP_MARKED',
    ESCALATED: 'ESCALATED'
  },
  FINAL_STATE: {
    NONE: 'none',
    DISPUTE: 'dispute',
    ESCALATION: 'escalation'
  },
  ACTION_IDS: {
    ACKNOWLEDGE: 'ack',
    MARK_FP: 'mark_fp',
    UNDO: 'undo'
  },
  EVENT_REASON: {
    ALERTED: 'alerted',
    SUPPRESSED_DEDUP: 'suppressed_dedup',
    SUPPRESSED_FP: 'suppressed_fp',
    IGNORED_SENDER: 'ignored_sender',
    NOT_MONITORED_RECIPIENT: 'not_monitored_recipient',
    BELOW_THRESHOLD: 'below_threshold',
    API_UNAVAILABLE: 'api_unavailable',
    CHAT_DELIVERY_FAILED: 'chat_delivery_failed',
    DRY_RUN: 'dry_run',
    HARDLIST_MATCH: 'hardlist_match'
  },
  DEFAULTS: {
    poll_interval_min: 5,
    lookback_min: 30,
    max_threads_per_run: 25,
    max_events_per_run: 10,
    spoke_max_run_ms: 240000,
    spoke_delivery_mode: 'direct',
    safe_band_max: 0.39,
    ambig_band_max: 0.74,
    rule_dispute_threshold: 0.65,
    rule_escalation_threshold: 0.8,
    api_dispute_threshold: 0.8,
    api_escalation_threshold: 0.9,
    api_timeout_ms: 8000,
    api_retry_window_min: 15,
    undo_ttl_min: 10,
    dedup_ttl_days: 30,
    retention_days: 90,
    week_range_count: 8,
    api_endpoint: '',
    api_key: '',
    api_key_header: 'Authorization',
    api_model: '',
    chat_space_name: '',
    chat_webhook_url: '',
    leadership_emails: '',
    ignore_emails: '',
    ignore_domains: '',
    internal_domains: '',
    monitored_addresses: '',
    redaction_max_len: 280,
    fp_rate_threshold: 0.30,
    fp_weight_decay_factor: 0.7,
    fp_min_matches_for_decay: 5,
    heartbeat_stale_multiplier: 2.5,
    escalation_email_delay_min: 30,
    escalation_email_enabled: true,
    enable_dashboard_dark_mode: true,
    enable_tv_mode: true,
    dry_run: false
  },
  CONFIG_KEYS: [
    'poll_interval_min',
    'lookback_min',
    'max_threads_per_run',
    'max_events_per_run',
    'spoke_max_run_ms',
    'spoke_delivery_mode',
    'safe_band_max',
    'ambig_band_max',
    'rule_dispute_threshold',
    'rule_escalation_threshold',
    'api_dispute_threshold',
    'api_escalation_threshold',
    'api_timeout_ms',
    'api_retry_window_min',
    'api_endpoint',
    'api_key',
    'api_key_header',
    'api_model',
    'chat_space_name',
    'chat_webhook_url',
    'leadership_emails',
    'ignore_emails',
    'ignore_domains',
    'internal_domains',
    'monitored_addresses',
    'undo_ttl_min',
    'dedup_ttl_days',
    'retention_days',
    'week_range_count',
    'redaction_max_len',
    'fp_rate_threshold',
    'fp_weight_decay_factor',
    'fp_min_matches_for_decay',
    'heartbeat_stale_multiplier',
    'escalation_email_delay_min',
    'escalation_email_enabled',
    'enable_dashboard_dark_mode',
    'enable_tv_mode',
    'dry_run'
  ]
};

function getScriptConfig_() {
  var props = PropertiesService.getScriptProperties();
  return {
    spreadsheetId: props.getProperty('SPREADSHEET_ID') || '',
    hubEndpoint: props.getProperty('HUB_ENDPOINT_URL') || '',
    mailboxId: props.getProperty('MAILBOX_ID') || (Session.getActiveUser().getEmail() || 'unknown_mailbox'),
    projectEnv: props.getProperty('PROJECT_ENV') || 'test',
    deploymentId: props.getProperty('DEPLOYMENT_ID') || '',
    scriptVersion: ES_CONFIG.VERSION
  };
}

function getRuntimeConfig_() {
  var scriptCfg = getScriptConfig_();
  var cfg = cloneObject_(ES_CONFIG.DEFAULTS);

  if (scriptCfg.spreadsheetId) {
    var ss = SpreadsheetApp.openById(scriptCfg.spreadsheetId);
    var sheet = ss.getSheetByName(ES_CONFIG.SHEETS.CONFIG);
    if (sheet) {
      var values = sheet.getDataRange().getValues();
      for (var i = 1; i < values.length; i += 1) {
        var key = normalizeKey_((values[i][0] || '').toString());
        if (!key) {
          continue;
        }
        cfg[key] = coerceConfigValue_(key, values[i][1]);
      }
    }

    cfg.ignore_emails = joinCsvValues_(cfg.ignore_emails, loadIgnoreSendersByType_(ss, 'email'));
    cfg.ignore_domains = joinCsvValues_(cfg.ignore_domains, loadIgnoreSendersByType_(ss, 'domain'));
  }

  cfg.leadershipEmailsSet = csvToSet_(cfg.leadership_emails);
  cfg.ignoreEmailsSet = csvToSet_(cfg.ignore_emails);
  cfg.ignoreDomainsSet = csvToSet_(cfg.ignore_domains);
  cfg.internalDomainsSet = csvToSet_(cfg.internal_domains);
  cfg.monitoredAddressesSet = csvToSet_(joinCsvValues_(cfg.monitored_addresses, scriptCfg.mailboxId));

  validateConfigSet_(cfg.ignore_emails, cfg.ignoreEmailsSet, 'ignore_emails');
  validateConfigSet_(cfg.ignore_domains, cfg.ignoreDomainsSet, 'ignore_domains');
  validateConfigSet_(cfg.internal_domains, cfg.internalDomainsSet, 'internal_domains');
  validateConfigSet_(cfg.leadership_emails, cfg.leadershipEmailsSet, 'leadership_emails');

  cfg.poll_interval_min = numberOrDefault_(cfg.poll_interval_min, ES_CONFIG.DEFAULTS.poll_interval_min);
  cfg.lookback_min = numberOrDefault_(cfg.lookback_min, ES_CONFIG.DEFAULTS.lookback_min);
  cfg.max_threads_per_run = numberOrDefault_(cfg.max_threads_per_run, ES_CONFIG.DEFAULTS.max_threads_per_run);
  cfg.max_events_per_run = numberOrDefault_(cfg.max_events_per_run, ES_CONFIG.DEFAULTS.max_events_per_run);
  cfg.spoke_max_run_ms = numberOrDefault_(cfg.spoke_max_run_ms, ES_CONFIG.DEFAULTS.spoke_max_run_ms);
  cfg.spoke_delivery_mode = normalizeKey_(cfg.spoke_delivery_mode || ES_CONFIG.DEFAULTS.spoke_delivery_mode);
  if (cfg.spoke_delivery_mode !== 'hub' && cfg.spoke_delivery_mode !== 'direct') {
    cfg.spoke_delivery_mode = ES_CONFIG.DEFAULTS.spoke_delivery_mode;
  }
  cfg.safe_band_max = numberOrDefault_(cfg.safe_band_max, ES_CONFIG.DEFAULTS.safe_band_max);
  cfg.ambig_band_max = numberOrDefault_(cfg.ambig_band_max, ES_CONFIG.DEFAULTS.ambig_band_max);
  cfg.rule_dispute_threshold = numberOrDefault_(cfg.rule_dispute_threshold, ES_CONFIG.DEFAULTS.rule_dispute_threshold);
  cfg.rule_escalation_threshold = numberOrDefault_(cfg.rule_escalation_threshold, ES_CONFIG.DEFAULTS.rule_escalation_threshold);
  cfg.api_dispute_threshold = numberOrDefault_(cfg.api_dispute_threshold, ES_CONFIG.DEFAULTS.api_dispute_threshold);
  cfg.api_escalation_threshold = numberOrDefault_(cfg.api_escalation_threshold, ES_CONFIG.DEFAULTS.api_escalation_threshold);
  cfg.api_timeout_ms = numberOrDefault_(cfg.api_timeout_ms, ES_CONFIG.DEFAULTS.api_timeout_ms);
  cfg.api_retry_window_min = numberOrDefault_(cfg.api_retry_window_min, ES_CONFIG.DEFAULTS.api_retry_window_min);
  cfg.undo_ttl_min = numberOrDefault_(cfg.undo_ttl_min, ES_CONFIG.DEFAULTS.undo_ttl_min);
  cfg.dedup_ttl_days = numberOrDefault_(cfg.dedup_ttl_days, ES_CONFIG.DEFAULTS.dedup_ttl_days);
  cfg.retention_days = numberOrDefault_(cfg.retention_days, ES_CONFIG.DEFAULTS.retention_days);
  cfg.week_range_count = numberOrDefault_(cfg.week_range_count, ES_CONFIG.DEFAULTS.week_range_count);
  cfg.redaction_max_len = numberOrDefault_(cfg.redaction_max_len, ES_CONFIG.DEFAULTS.redaction_max_len);
  cfg.fp_rate_threshold = numberOrDefault_(cfg.fp_rate_threshold, ES_CONFIG.DEFAULTS.fp_rate_threshold);
  cfg.fp_weight_decay_factor = numberOrDefault_(cfg.fp_weight_decay_factor, ES_CONFIG.DEFAULTS.fp_weight_decay_factor);
  cfg.fp_min_matches_for_decay = numberOrDefault_(cfg.fp_min_matches_for_decay, ES_CONFIG.DEFAULTS.fp_min_matches_for_decay);
  cfg.heartbeat_stale_multiplier = numberOrDefault_(cfg.heartbeat_stale_multiplier, ES_CONFIG.DEFAULTS.heartbeat_stale_multiplier);
  cfg.escalation_email_delay_min = numberOrDefault_(cfg.escalation_email_delay_min, ES_CONFIG.DEFAULTS.escalation_email_delay_min);

  return cfg;
}

function loadIgnoreSendersByType_(ss, type) {
  var sheet = ss.getSheetByName(ES_CONFIG.SHEETS.IGNORE_SENDERS);
  if (!sheet) {
    return '';
  }

  var values = sheet.getDataRange().getValues();
  var collected = [];

  for (var i = 1; i < values.length; i += 1) {
    var ruleType = normalizeKey_((values[i][0] || '').toString());
    var value = (values[i][1] || '').toString().trim().toLowerCase();
    var enabled = normalizeKey_((values[i][2] || 'true').toString());

    if (ruleType === type && value && enabled !== 'false') {
      collected.push(value);
    }
  }

  return collected.join(',');
}

function joinCsvValues_(baseCsv, extraCsv) {
  if (!extraCsv) {
    return baseCsv || '';
  }
  if (!baseCsv) {
    return extraCsv;
  }
  return baseCsv + ',' + extraCsv;
}

function coerceConfigValue_(key, value) {
  if (value === null || value === undefined) {
    return '';
  }

  var normalized = value.toString().trim();
  if (!normalized) {
    return '';
  }

  if (isNumericConfigKey_(key)) {
    return Number(normalized);
  }

  if (isBooleanConfigKey_(key)) {
    return normalized.toLowerCase() === 'true';
  }

  return normalized;
}

function isNumericConfigKey_(key) {
  return {
    poll_interval_min: true,
    lookback_min: true,
    max_threads_per_run: true,
    max_events_per_run: true,
    spoke_max_run_ms: true,
    safe_band_max: true,
    ambig_band_max: true,
    rule_dispute_threshold: true,
    rule_escalation_threshold: true,
    api_dispute_threshold: true,
    api_escalation_threshold: true,
    api_timeout_ms: true,
    api_retry_window_min: true,
    undo_ttl_min: true,
    dedup_ttl_days: true,
    retention_days: true,
    week_range_count: true,
    redaction_max_len: true,
    fp_rate_threshold: true,
    fp_weight_decay_factor: true,
    fp_min_matches_for_decay: true,
    heartbeat_stale_multiplier: true,
    escalation_email_delay_min: true
  }[key] === true;
}

function isBooleanConfigKey_(key) {
  return {
    escalation_email_enabled: true,
    enable_dashboard_dark_mode: true,
    enable_tv_mode: true,
    dry_run: true
  }[key] === true;
}

function normalizeKey_(value) {
  return (value || '').toString().trim().toLowerCase().replace(/\s+/g, '_');
}

function csvToSet_(raw) {
  var set = {};
  if (!raw) {
    return set;
  }

  raw.toString().split(/[,;\r\n]+/).forEach(function(item) {
    var normalized = item.trim().toLowerCase();
    if (normalized) {
      set[normalized] = true;
    }
  });

  return set;
}

function validateConfigSet_(rawCsv, setObj, fieldName) {
  var raw = (rawCsv || '').toString().trim();
  if (!raw) {
    return;
  }

  var keys = Object.keys(setObj);
  if (keys.length === 0) {
    console.warn('[Config] "' + fieldName + '" has value but produced empty set — check for unsupported delimiters. Raw: ' + raw.slice(0, 120));
  }

  for (var i = 0; i < keys.length; i += 1) {
    var entry = keys[i];
    if (entry.indexOf('@') === -1 && entry.indexOf('.') === -1) {
      console.warn('[Config] "' + fieldName + '" entry looks malformed (no @ or .): "' + entry + '"');
    }
  }
}

function numberOrDefault_(value, fallback) {
  var parsed = Number(value);
  return isNaN(parsed) ? fallback : parsed;
}

function isLeadershipUser_(email, cfg) {
  if (!email) {
    return false;
  }
  return !!cfg.leadershipEmailsSet[email.toLowerCase()];
}
