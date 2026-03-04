function validateSetup() {
  var scriptCfg = getScriptConfig_();
  var cfg = getRuntimeConfig_();
  var issues = [];
  var warnings = [];

  if (!scriptCfg.spreadsheetId) {
    issues.push('Missing Script Property SPREADSHEET_ID.');
  }
  if (cfg.spoke_delivery_mode === 'hub' && !scriptCfg.hubEndpoint) {
    issues.push('HUB_ENDPOINT_URL is required when spoke_delivery_mode=hub.');
  } else if (!scriptCfg.hubEndpoint) {
    warnings.push('HUB_ENDPOINT_URL is missing. This is fine for spoke_delivery_mode=direct.');
  }
  if (!cfg.chat_space_name && !cfg.chat_webhook_url) {
    issues.push('Set chat_space_name (preferred) or chat_webhook_url in config.');
  }
  if (!cfg.api_endpoint && !looksLikeGeminiModel_(cfg.api_model)) {
    issues.push('Set api_endpoint in config, or set api_model to a Gemini model (direct Gemini mode).');
  }
  if (!cfg.leadership_emails) {
    issues.push('Set leadership_emails to enforce dashboard/action access controls.');
  }
  if (!cfg.internal_domains) {
    warnings.push('internal_domains is empty. External/internal sender detection may be inaccurate.');
  }
  if (!cfg.monitored_addresses) {
    warnings.push('monitored_addresses is empty. MAILBOX_ID fallback will be used for To/Cc matching.');
  }

  // ── MAILBOX_ID check ──
  var explicitMailboxId = PropertiesService.getScriptProperties().getProperty('MAILBOX_ID') || '';
  if (!explicitMailboxId) {
    var fallbackEmail = '';
    try { fallbackEmail = Session.getActiveUser().getEmail(); } catch (e) { /* ignore */ }
    warnings.push('MAILBOX_ID script property is not explicitly set. Falling back to Session.getActiveUser().getEmail() = "' + (fallbackEmail || 'unknown') + '". Set MAILBOX_ID explicitly to avoid ambiguity on Workspace accounts.');
  }

  // ── Broad consumer domains in internal_domains ──
  var broadDomains = ['gmail.com', 'yahoo.com', 'hotmail.com', 'outlook.com', 'aol.com', 'icloud.com', 'live.com'];
  for (var bd = 0; bd < broadDomains.length; bd++) {
    if (cfg.internalDomainsSet && cfg.internalDomainsSet[broadDomains[bd]]) {
      warnings.push('internal_domains contains broad consumer domain "' + broadDomains[bd] + '". This will classify ALL emails from ' + broadDomains[bd] + ' as internal (ignoring them). This is almost certainly wrong.');
    }
  }

  // ── Service account check for Chat cards ──
  if (cfg.chat_space_name) {
    var saKey = PropertiesService.getScriptProperties().getProperty('SERVICE_ACCOUNT_KEY') || '';
    if (!saKey) {
      warnings.push('chat_space_name is set but SERVICE_ACCOUNT_KEY is missing. Chat alerts will be text-only (no rich cards or interactive buttons). Set SERVICE_ACCOUNT_KEY with the service account JSON key for full card delivery.');
    } else {
      var saData = safeJsonParse_(saKey, null);
      if (!saData || !saData.client_email || !saData.private_key) {
        issues.push('SERVICE_ACCOUNT_KEY is set but invalid — missing client_email or private_key. Card delivery will fail.');
      }
    }
  }

  try {
    var ss = getSpreadsheet_();
    var managerSheet = ss.getSheetByName(ES_CONFIG.SHEETS.MANAGER_MAP);
    if (!managerSheet || managerSheet.getLastRow() <= 1) {
      warnings.push('manager_map has no active rows. All incidents will appear as Unassigned.');
    }
  } catch (err) {
    warnings.push('Could not validate manager_map sheet: ' + err.message);
  }

  return {
    ok: issues.length === 0,
    issues: issues,
    warnings: warnings,
    script: scriptCfg,
    effective_config: {
      poll_interval_min: cfg.poll_interval_min,
      lookback_min: cfg.lookback_min,
      max_threads_per_run: cfg.max_threads_per_run,
      max_events_per_run: cfg.max_events_per_run,
      spoke_max_run_ms: cfg.spoke_max_run_ms,
      spoke_delivery_mode: cfg.spoke_delivery_mode,
      safe_band_max: cfg.safe_band_max,
      ambig_band_max: cfg.ambig_band_max,
      rule_dispute_threshold: cfg.rule_dispute_threshold,
      rule_escalation_threshold: cfg.rule_escalation_threshold,
      api_dispute_threshold: cfg.api_dispute_threshold,
      api_escalation_threshold: cfg.api_escalation_threshold,
      ignore_emails_count: Object.keys(cfg.ignoreEmailsSet || {}).length,
      ignore_domains_count: Object.keys(cfg.ignoreDomainsSet || {}).length,
      internal_domains_count: Object.keys(cfg.internalDomainsSet || {}).length,
      monitored_addresses_count: Object.keys(cfg.monitoredAddressesSet || {}).length,
      week_range_count: cfg.week_range_count
    }
  };
}
