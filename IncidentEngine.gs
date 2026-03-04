function processSpokeEvent_(incomingEvent) {
  var startedMs = new Date().getTime();
  var cfg = getRuntimeConfig_();
  var scriptCfg = getScriptConfig_();

  var event = normalizeSpokeEvent_(incomingEvent, scriptCfg);

  try {
    var ignoreDecision = isIgnoredSender_(event.sender_email, cfg);
    if (ignoreDecision.ignored) {
      event.ignored = true;
      event.ignore_match_type = ignoreDecision.type;
      event.final_state = ES_CONFIG.FINAL_STATE.NONE;
      event.reason_code = ES_CONFIG.EVENT_REASON.IGNORED_SENDER;
      event.api_status = 'skipped';
      logEvent_(event);
      logMetric_('ignored_sender_events', 1, event);
      return {status: 'ignored', event: event};
    }

    event.sender_external = isExternalSender_(event.sender_domain, cfg);

    var recipientDecision = getRecipientMatchDecision_(event, cfg);
    event.recipient_match_mode = recipientDecision.mode;
    event.recipient_confidence = recipientDecision.confidence;

    var manager = resolveManagerByDomain_(event.sender_domain);
    event.manager_email = manager.manager_email;
    event.manager_name = manager.manager_name;
    event.week_key = getIsoWeekKey_(new Date(event.message_date));

    if (!event.sender_external || recipientDecision.mode === 'none') {
      event.final_state = ES_CONFIG.FINAL_STATE.NONE;
      event.reason_code = ES_CONFIG.EVENT_REASON.NOT_MONITORED_RECIPIENT;
      event.api_status = 'skipped';
      logEvent_(event);
      logMetric_('not_monitored_recipient_events', 1, event);
      return {status: 'not_monitored_recipient', event: event};
    }

    var rules = getCachedRules_();
    var evalResult = evaluateRules_(event.subject, event.latest_body, rules);

    event.rule_score = evalResult.score;
    event.matched_rules = evalResult.matched_rules;
    event.hardlist_match = evalResult.hardlist_match;

    // Track rule match counts for FP feedback loop (non-fatal)
    try {
      incrementRuleMatchCounts_(evalResult.matched_rules);
    } catch (matchCountErr) {
      logError_('processSpokeEvent.incrementRuleMatchCounts', matchCountErr, event);
    }
    event.rule_state = stateForRuleScore_(event.rule_score, cfg);
    event.api_status = 'skipped';
    event.api_label = '';
    event.api_confidence = 0;
    event.api_state = ES_CONFIG.FINAL_STATE.NONE;
    event.ignored = false;
    event.ignore_match_type = 'none';

    // Check subject-urgency override: high-signal subject keywords bypass the safe_band gate
    var subjectUrgencyOverride = hasSubjectUrgencyOverride_(event.subject);
    event.subject_urgency_override = subjectUrgencyOverride;

    if (event.hardlist_match) {
      event.final_state = ES_CONFIG.FINAL_STATE.ESCALATION;
      event.reason_code = ES_CONFIG.EVENT_REASON.HARDLIST_MATCH;
    } else if (event.rule_score <= cfg.safe_band_max && !subjectUrgencyOverride) {
      event.final_state = ES_CONFIG.FINAL_STATE.NONE;
      event.reason_code = ES_CONFIG.EVENT_REASON.BELOW_THRESHOLD;
      logEvent_(event);
      return {status: 'below_threshold', event: event};
    } else {
      if (subjectUrgencyOverride && event.rule_score <= cfg.safe_band_max) {
        console.log('[IncidentEngine] Subject urgency override fired for: "' + event.subject + '" (rule_score=' + event.rule_score + '). Bypassing safe_band_max gate → calling API.');
      }

      var apiResult = callClassifierWithRetry_(event, cfg);
      event.api_status = apiResult.status || 'unknown';
      event.api_label = apiResult.label || '';
      event.api_confidence = Number(apiResult.confidence || 0);
      event.api_state = stateForApiResponse_(apiResult, cfg);

      if (apiResult.success) {
        if (event.rule_state !== ES_CONFIG.FINAL_STATE.NONE && event.api_state !== ES_CONFIG.FINAL_STATE.NONE) {
          // Standard fusion: both rule and API agree on a non-NONE state
          event.final_state = maxState_(event.rule_state, event.api_state);
        } else if (subjectUrgencyOverride && event.api_state !== ES_CONFIG.FINAL_STATE.NONE) {
          // Safety net: subject urgency + API agreement = trust API alone
          // (rule_score is low so rule_state=NONE, but subject is clearly urgent and API confirms)
          event.final_state = event.api_state;
          event.reason_code = 'api_override';
          console.log('[IncidentEngine] API override path: subject urgency + API state=' + event.api_state + ' → final_state=' + event.final_state);
        } else {
          event.final_state = ES_CONFIG.FINAL_STATE.NONE;
          event.reason_code = ES_CONFIG.EVENT_REASON.BELOW_THRESHOLD;
          logEvent_(event);
          return {status: 'below_threshold', event: event};
        }
      } else {
        var isHighRiskBand = event.rule_score > cfg.ambig_band_max;
        if (isHighRiskBand && event.rule_state !== ES_CONFIG.FINAL_STATE.NONE) {
          event.final_state = event.rule_state;
          event.degraded = true;
          event.reason_code = ES_CONFIG.EVENT_REASON.API_UNAVAILABLE;
        } else {
          event.final_state = ES_CONFIG.FINAL_STATE.NONE;
          event.reason_code = ES_CONFIG.EVENT_REASON.API_UNAVAILABLE;
          logEvent_(event);
          return {status: 'api_unavailable_no_alert', event: event};
        }
      }
    }

    event.dedup_key = buildDedupKey_(event.mailbox_id, event.thread_id, event.final_state);

    var lockResult = withScriptLock_(function() {
      var threadState = getThreadState_(event.mailbox_id, event.thread_id);
      var suppress = shouldSuppressAlert_(threadState, event.final_state, cfg);
      if (suppress.suppressed) {
        return {suppressed: true, reason: suppress.reason, incident_id: threadState ? threadState.incident_id : ''};
      }

      var incidentId = threadState && threadState.incident_id ? threadState.incident_id : generateId_('inc');

      var chatMessageName = '';
      if (!cfg.dry_run) {
        try {
          chatMessageName = postIncidentToChat_(event, cfg);
        } catch (chatErr) {
          chatMessageName = 'DELIVERY_FAILED';
          event.degraded = true;
          event.reason_code = ES_CONFIG.EVENT_REASON.CHAT_DELIVERY_FAILED;
          logError_('processSpokeEvent.postIncidentToChat', chatErr, event);
          logMetric_('chat_delivery_failed', 1, event);
        }
      } else {
        event.reason_code = ES_CONFIG.EVENT_REASON.DRY_RUN;
      }

      var incidentStatus = event.final_state === ES_CONFIG.FINAL_STATE.ESCALATION
        ? ES_CONFIG.INCIDENT_STATUS.ESCALATED
        : ES_CONFIG.INCIDENT_STATUS.OPEN;

      upsertThreadState_({
        mailbox_id: event.mailbox_id,
        thread_id: event.thread_id,
        subject: event.subject,
        last_sender: event.sender_email,
        last_state: event.final_state,
        incident_status: incidentStatus,
        last_alerted_at: nowIso_(),
        last_event_id: event.event_id,
        last_dedup_key: event.dedup_key,
        suppressed_fp: false,
        undo_expires_at: '',
        chat_message_name: chatMessageName,
        last_action: '',
        last_action_by: '',
        last_action_at: '',
        incident_id: incidentId,
        manager_email: event.manager_email,
        manager_name: event.manager_name,
        recipient_confidence: event.recipient_confidence,
        matched_rules: (event.matched_rules || []).join(','),
        sender_domain: event.sender_domain || ''
      });

      return {suppressed: false, incident_id: incidentId, chatMessageName: chatMessageName};
    });

    if (lockResult.suppressed) {
      event.reason_code = lockResult.reason;
      event.incident_id = lockResult.incident_id;
      logEvent_(event);
      return {status: 'suppressed', reason: lockResult.reason, event: event};
    }

    event.incident_id = lockResult.incident_id;

    // Upsert incident group by sender domain (non-fatal)
    try {
      upsertIncidentGroup_(event);
    } catch (groupErr) {
      logError_('processSpokeEvent.upsertIncidentGroup', groupErr, event);
    }

    var detectedAtMs = asUtcMs_(event.message_date);
    if (!isNaN(detectedAtMs)) {
      event.detect_to_alert_ms = Math.max(0, new Date().getTime() - detectedAtMs);
    }

    if (!event.reason_code) {
      event.reason_code = ES_CONFIG.EVENT_REASON.ALERTED;
    }

    logEvent_(event);
    logMetric_('incident_alerted', 1, event);
    logMetric_('event_processing_duration_ms', new Date().getTime() - startedMs, event);

    return {status: 'alerted', event: event};
  } catch (err) {
    logError_('processSpokeEvent', err, event);
    throw err;
  }
}

function normalizeSpokeEvent_(incomingEvent, scriptCfg) {
  var event = cloneObject_(incomingEvent || {});
  event.event_id = event.event_id || generateId_('evt');
  event.mailbox_id = event.mailbox_id || scriptCfg.mailboxId;
  event.thread_id = event.thread_id || '';
  event.message_id = event.message_id || '';
  event.message_date = event.message_date || nowIso_();
  event.sender_email = normalizeEmail_(event.sender_email || '');
  event.sender_domain = event.sender_domain || extractDomain_(event.sender_email);
  event.to_emails = uniqueArray_((event.to_emails || []).map(normalizeEmail_));
  event.cc_emails = uniqueArray_((event.cc_emails || []).map(normalizeEmail_));
  event.to_cc_present = event.to_emails.length + event.cc_emails.length > 0;
  event.sender_external = false;
  event.recipient_match_mode = 'none';
  event.recipient_confidence = 'none';
  event.manager_email = 'unassigned@local';
  event.manager_name = 'Unassigned';
  event.week_key = getIsoWeekKey_(new Date(event.message_date));
  event.subject = event.subject || '';
  event.latest_body = normalizeBodyText_(event.latest_body || '');
  event.redacted_snippet = event.redacted_snippet || redactText_(event.latest_body, ES_CONFIG.DEFAULTS.redaction_max_len);
  event.rule_score = 0;
  event.matched_rules = [];
  event.hardlist_match = '';
  event.api_label = '';
  event.api_confidence = 0;
  event.api_status = '';
  event.rule_state = ES_CONFIG.FINAL_STATE.NONE;
  event.api_state = ES_CONFIG.FINAL_STATE.NONE;
  event.final_state = ES_CONFIG.FINAL_STATE.NONE;
  event.degraded = false;
  event.ignored = false;
  event.ignore_match_type = 'none';
  event.reason_code = '';
  event.dedup_key = '';
  event.incident_id = '';
  event.subject_urgency_override = false;
  event.detect_to_alert_ms = '';
  event.script_version = ES_CONFIG.VERSION;
  event.env = scriptCfg.projectEnv;
  return event;
}

function isExternalSender_(senderDomain, cfg) {
  return !!senderDomain && !isDomainInSet_(senderDomain, cfg.internalDomainsSet);
}

function getRecipientMatchDecision_(event, cfg) {
  var recipients = uniqueArray_((event.to_emails || []).concat(event.cc_emails || []));
  var hasToCc = recipients.length > 0;

  if (!event.sender_external) {
    return {mode: 'none', confidence: 'none'};
  }

  if (anyEmailInSet_(recipients, cfg.monitoredAddressesSet)) {
    return {mode: 'strict_to_cc', confidence: 'high'};
  }

  if (!hasToCc) {
    return {mode: 'fallback_missing_to_cc', confidence: 'low'};
  }

  return {mode: 'none', confidence: 'none'};
}

function getCachedRules_() {
  var cache = CacheService.getScriptCache();
  var raw = cache.get('rules_cache_v1');
  if (raw) {
    var parsed = safeJsonParse_(raw, null);
    if (Array.isArray(parsed)) {
      return parsed;
    }
  }

  var rules = loadRules_();
  cache.put('rules_cache_v1', JSON.stringify(rules), 300);
  return rules;
}

function getCachedManagerMap_() {
  var cache = CacheService.getScriptCache();
  var raw = cache.get('manager_map_cache_v1');
  if (raw) {
    var parsed = safeJsonParse_(raw, null);
    if (Array.isArray(parsed)) {
      return parsed;
    }
  }

  var ss = getSpreadsheet_();
  var sheet = ss.getSheetByName(ES_CONFIG.SHEETS.MANAGER_MAP);
  var rows = [];

  if (sheet && sheet.getLastRow() > 1) {
    var values = sheet.getRange(2, 1, sheet.getLastRow() - 1, 7).getValues();
    for (var i = 0; i < values.length; i += 1) {
      var domain = (values[i][0] || '').toString().trim().toLowerCase();
      var managerEmail = normalizeEmail_(values[i][1] || '');
      var managerName = (values[i][2] || '').toString().trim();
      var enabled = normalizeKey_((values[i][3] || 'true').toString()) !== 'false';
      if (!enabled || !domain) {
        continue;
      }
      rows.push({
        client_domain: domain,
        manager_email: managerEmail || 'unassigned@local',
        manager_name: managerName || 'Unassigned'
      });
    }
  }

  cache.put('manager_map_cache_v1', JSON.stringify(rows), 300);
  return rows;
}

function resolveManagerByDomain_(senderDomain) {
  var map = getCachedManagerMap_();
  var domain = (senderDomain || '').toLowerCase();
  var best = null;

  for (var i = 0; i < map.length; i += 1) {
    if (isDomainMatch_(domain, map[i].client_domain)) {
      if (!best || map[i].client_domain.length > best.client_domain.length) {
        best = map[i];
      }
    }
  }

  if (best) {
    return {
      manager_email: best.manager_email,
      manager_name: best.manager_name
    };
  }

  return {
    manager_email: 'unassigned@local',
    manager_name: 'Unassigned'
  };
}

function shouldSuppressAlert_(threadState, finalState, cfg) {
  if (!threadState) {
    return {suppressed: false, reason: ''};
  }

  var suppressedFp = String(threadState.suppressed_fp).toLowerCase() === 'true';
  if (suppressedFp && threadState.last_state === finalState) {
    return {suppressed: true, reason: ES_CONFIG.EVENT_REASON.SUPPRESSED_FP};
  }

  var previousState = threadState.last_state || ES_CONFIG.FINAL_STATE.NONE;
  if (previousState === finalState) {
    if (threadState.last_alerted_at) {
      var lastAlertMs = new Date(threadState.last_alerted_at).getTime();
      var ttlMs = cfg.dedup_ttl_days * 24 * 60 * 60 * 1000;
      if (!isNaN(lastAlertMs) && (new Date().getTime() - lastAlertMs) < ttlMs) {
        return {suppressed: true, reason: ES_CONFIG.EVENT_REASON.SUPPRESSED_DEDUP};
      }
    }
  }

  if (stateRank_(finalState) < stateRank_(previousState)) {
    return {suppressed: true, reason: ES_CONFIG.EVENT_REASON.SUPPRESSED_DEDUP};
  }

  return {suppressed: false, reason: ''};
}
