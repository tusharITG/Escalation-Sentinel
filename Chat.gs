function postIncidentToChat_(event, cfg) {
  var cardMessage = buildIncidentChatMessage_(event);

  if (cfg.chat_space_name) {
    var threadKey = 'incident-' + event.mailbox_id + '-' + event.thread_id;

    // Prefer service account auth (supports cardsV2 + interactive buttons)
    var saKeyJson = PropertiesService.getScriptProperties().getProperty('SERVICE_ACCOUNT_KEY') || '';
    if (saKeyJson) {
      return postChatMessageByServiceAccount_(cfg.chat_space_name, cardMessage, threadKey, saKeyJson);
    }

    // Fallback: user token auth (text-only — cards are rejected by the API)
    console.warn('[Chat] SERVICE_ACCOUNT_KEY not set. Falling back to user-token auth (text-only, no cards/buttons). Set SERVICE_ACCOUNT_KEY script property for rich card delivery.');
    return postChatMessageByUserToken_(cfg.chat_space_name, cardMessage, threadKey);
  }

  if (cfg.chat_webhook_url) {
    UrlFetchApp.fetch(cfg.chat_webhook_url, {
      method: 'post',
      contentType: 'application/json',
      muteHttpExceptions: true,
      payload: JSON.stringify(cardMessage)
    });
    return '';
  }

  throw new Error('No chat delivery configuration found. Set chat_space_name or chat_webhook_url.');
}

function postChatTextMessage_(spaceName, text) {
  var textMessage = {text: text};
  return postChatMessageByUserToken_(spaceName, textMessage, 'heartbeat-alert');
}

function postChatMessageByUserToken_(spaceName, message, threadKey) {
  var normalizedSpace = normalizeChatSpaceName_(spaceName);
  var baseUrl = 'https://chat.googleapis.com/v1/' + normalizedSpace + '/messages';
  var url = baseUrl + '?threadKey=' + encodeURIComponent(threadKey || '');

  var first = sendChatMessageHttp_(url, message);
  var code = first.code;
  var text = first.text;
  var json = first.json;

  if (code >= 200 && code < 300) {
    return json && json.name ? json.name : '';
  }

  // Chat API does not allow card payloads with user credentials. Fallback to text-only.
  if (code === 400 && /Message cannot have cards/i.test(text || '')) {
    console.warn('[Chat] Card payload rejected (user token auth). Cards require app/service-account auth. Set SERVICE_ACCOUNT_KEY for rich cards with interactive buttons.');
    var fallback = sendChatMessageHttp_(url, toTextOnlyMessage_(message));
    if (fallback.code >= 200 && fallback.code < 300) {
      return fallback.json && fallback.json.name ? fallback.json.name : '';
    }
    throw new Error('Chat post failed with code ' + fallback.code + ': ' + fallback.text);
  }

  throw new Error('Chat post failed with code ' + code + ': ' + text);
}

function sendChatMessageHttp_(url, payload) {
  var resp = UrlFetchApp.fetch(url, {
    method: 'post',
    contentType: 'application/json',
    headers: {
      Authorization: 'Bearer ' + ScriptApp.getOAuthToken()
    },
    muteHttpExceptions: true,
    payload: JSON.stringify(payload)
  });

  var code = resp.getResponseCode();
  var text = resp.getContentText() || '';
  var json = safeJsonParse_(text, {});

  return {
    code: code,
    text: text,
    json: json
  };
}

// ── Service Account Auth (supports cardsV2 + interactive buttons) ────

function postChatMessageByServiceAccount_(spaceName, message, threadKey, saKeyJson) {
  var token = getServiceAccountToken_(saKeyJson);
  var normalizedSpace = normalizeChatSpaceName_(spaceName);
  var url = 'https://chat.googleapis.com/v1/' + normalizedSpace + '/messages'
    + '?threadKey=' + encodeURIComponent(threadKey || '')
    + '&messageReplyOption=REPLY_MESSAGE_FALLBACK_TO_NEW_THREAD';

  var resp = UrlFetchApp.fetch(url, {
    method: 'post',
    contentType: 'application/json',
    headers: {
      Authorization: 'Bearer ' + token
    },
    muteHttpExceptions: true,
    payload: JSON.stringify(message)
  });

  var code = resp.getResponseCode();
  var text = resp.getContentText() || '';

  if (code >= 200 && code < 300) {
    var json = safeJsonParse_(text, {});
    console.log('[Chat] Service account card message delivered. name=' + (json.name || ''));
    return json.name || '';
  }

  console.error('[Chat] SA post failed. code=' + code + ' body=' + (text || '').slice(0, 500));
  throw new Error('[Chat] Service account post failed with code ' + code + ': ' + text);
}

function getServiceAccountToken_(saKeyJson) {
  // Check cache first (token valid for 59 minutes)
  var cache = CacheService.getScriptCache();
  var cached = cache.get('sa_chat_token_v1');
  if (cached) {
    return cached;
  }

  var keyData = safeJsonParse_(saKeyJson, null);
  if (!keyData || !keyData.client_email || !keyData.private_key) {
    throw new Error('[Chat] SERVICE_ACCOUNT_KEY is invalid — missing client_email or private_key. Check Script Properties.');
  }

  // Normalize private_key — copy/paste from JSON often converts \n to literal \\n
  if (keyData.private_key && keyData.private_key.indexOf('\\n') >= 0 && keyData.private_key.indexOf('\n') < 0) {
    keyData.private_key = keyData.private_key.replace(/\\n/g, '\n');
    console.log('[Chat] Normalized private_key newlines (\\\\n → \\n).');
  }

  var nowSec = Math.floor(new Date().getTime() / 1000);
  var header = { alg: 'RS256', typ: 'JWT' };
  var claimSet = {
    iss: keyData.client_email,
    scope: 'https://www.googleapis.com/auth/chat.bot',
    aud: 'https://oauth2.googleapis.com/token',
    iat: nowSec,
    exp: nowSec + 3600
  };

  // base64url encode without padding (JWT requires no trailing '=')
  var headerB64 = Utilities.base64EncodeWebSafe(JSON.stringify(header)).replace(/=+$/, '');
  var claimB64 = Utilities.base64EncodeWebSafe(JSON.stringify(claimSet)).replace(/=+$/, '');
  var signingInput = headerB64 + '.' + claimB64;

  // Sign with the PEM private key (GAS expects the PEM string with headers)
  var signature = Utilities.computeRsaSha256Signature(
    Utilities.newBlob(signingInput).getBytes(),
    keyData.private_key
  );
  var signatureB64 = Utilities.base64EncodeWebSafe(signature).replace(/=+$/, '');
  var jwt = signingInput + '.' + signatureB64;

  // Exchange JWT for access token
  var tokenResp = UrlFetchApp.fetch('https://oauth2.googleapis.com/token', {
    method: 'post',
    contentType: 'application/x-www-form-urlencoded',
    muteHttpExceptions: true,
    payload: 'grant_type=' + encodeURIComponent('urn:ietf:params:oauth:grant-type:jwt-bearer')
      + '&assertion=' + encodeURIComponent(jwt)
  });

  var tokenCode = tokenResp.getResponseCode();
  var tokenText = tokenResp.getContentText() || '';

  if (tokenCode < 200 || tokenCode >= 300) {
    throw new Error('[Chat] Service account token exchange failed (HTTP ' + tokenCode + '): ' + tokenText);
  }

  var tokenData = safeJsonParse_(tokenText, {});
  var accessToken = tokenData.access_token || '';
  if (!accessToken) {
    throw new Error('[Chat] Service account token exchange returned no access_token: ' + tokenText);
  }

  // Cache for 59 minutes (token is valid for 60)
  cache.put('sa_chat_token_v1', accessToken, 3540);
  console.log('[Chat] Service account token acquired and cached (59 min). SA email=' + keyData.client_email);
  return accessToken;
}

// ── Text-Only Fallback ──────────────────────────────────────────────

function toTextOnlyMessage_(message) {
  return {
    text: (message && message.text) ? message.text : 'Escalation Sentinel alert.'
  };
}

function normalizeChatSpaceName_(raw) {
  var value = (raw || '').toString().trim();
  if (!value) {
    throw new Error('chat_space_name is empty.');
  }
  if (value.indexOf('spaces/') === 0) {
    return value;
  }
  return 'spaces/' + value;
}

function buildIncidentChatMessage_(event) {
  var severity = event.final_state === ES_CONFIG.FINAL_STATE.ESCALATION ? 'ESCALATION' : 'DISPUTE';
  var headline = '[' + severity + '] ' + (event.subject || 'No subject');
  var degradedText = event.degraded ? 'Yes' : 'No';

  return {
    text: headline,
    cardsV2: [
      {
        cardId: 'incident_' + event.incident_id,
        card: {
          header: {
            title: headline,
            subtitle: 'Mailbox: ' + event.mailbox_id,
            imageType: 'SQUARE'
          },
          sections: [
            {
              widgets: [
                {
                  decoratedText: {
                    topLabel: 'Sender',
                    text: event.sender_email || 'Unknown'
                  }
                },
                {
                  decoratedText: {
                    topLabel: 'Signal',
                    text: 'Rule score: ' + Number(event.rule_score || 0).toFixed(3) + ' | API: ' + (event.api_label || 'none') + ' (' + Number(event.api_confidence || 0).toFixed(2) + ')'
                  }
                },
                {
                  decoratedText: {
                    topLabel: 'Matched Rules',
                    text: event.matched_rules && event.matched_rules.length ? event.matched_rules.join(', ') : 'None'
                  }
                },
                {
                  decoratedText: {
                    topLabel: 'Manager',
                    text: (event.manager_name || 'Unassigned') + ' (' + (event.manager_email || 'unassigned@local') + ')'
                  }
                },
                {
                  decoratedText: {
                    topLabel: 'Recipient Confidence',
                    text: event.recipient_confidence || 'none'
                  }
                },
                {
                  decoratedText: {
                    topLabel: 'Degraded',
                    text: degradedText
                  }
                },
                {
                  textParagraph: {
                    text: event.redacted_snippet || ''
                  }
                }
              ]
            },
            {
              widgets: [
                {
                  buttonList: {
                    buttons: [
                      buildActionButton_(ES_CONFIG.ACTION_IDS.ACKNOWLEDGE, 'Acknowledge', event),
                      buildActionButton_(ES_CONFIG.ACTION_IDS.MARK_FP, 'Mark FP', event),
                      buildActionButton_(ES_CONFIG.ACTION_IDS.UNDO, 'Undo', event)
                    ]
                  }
                }
              ]
            }
          ]
        }
      }
    ]
  };
}

function buildActionButton_(actionId, text, event) {
  return {
    text: text,
    onClick: {
      action: {
        function: actionId,
        parameters: [
          {key: 'incident_id', value: event.incident_id || ''},
          {key: 'mailbox_id', value: event.mailbox_id || ''},
          {key: 'thread_id', value: event.thread_id || ''},
          {key: 'message_name', value: event.chat_message_name || ''}
        ]
      }
    }
  };
}

function handleChatEvent_(chatEvent) {
  var eventType = (chatEvent && chatEvent.type) || '';
  if (eventType === 'ADDED_TO_SPACE') {
    return jsonResponse_({text: 'Escalation Sentinel connected.'});
  }

  if (eventType === 'CARD_CLICKED') {
    return handleChatAction_(chatEvent);
  }

  return jsonResponse_({text: 'Unsupported event type: ' + eventType});
}

function handleChatAction_(chatEvent) {
  var cfg = getRuntimeConfig_();
  var actorEmail = getChatActorEmail_(chatEvent);

  if (Object.keys(cfg.leadershipEmailsSet).length && !isLeadershipUser_(actorEmail, cfg)) {
    logActionAudit_({
      incident_id: '',
      mailbox_id: '',
      thread_id: '',
      action_id: inferActionId_(chatEvent),
      actor_email: actorEmail,
      previous_state: '',
      new_state: '',
      accepted: false,
      reason_code: 'unauthorized',
      message_name: maybeExtractMessageIdFromEvent_(chatEvent),
      undo_expiry: '',
      notes: 'User is not in leadership allowlist.'
    });
    return actionResponse_('Unauthorized: you are not allowed to perform this action.');
  }

  var actionId = inferActionId_(chatEvent);
  var params = extractActionParams_(chatEvent);
  var incidentId = params.incident_id || '';

  var stateRow = getThreadStateByIncidentId_(incidentId);
  if (!stateRow) {
    logActionAudit_({
      incident_id: incidentId,
      mailbox_id: '',
      thread_id: '',
      action_id: actionId,
      actor_email: actorEmail,
      previous_state: '',
      new_state: '',
      accepted: false,
      reason_code: 'incident_not_found',
      message_name: maybeExtractMessageIdFromEvent_(chatEvent),
      undo_expiry: '',
      notes: 'No thread state found for incident.'
    });
    return actionResponse_('Incident not found. It may have been archived.');
  }

  var result;
  if (actionId === ES_CONFIG.ACTION_IDS.ACKNOWLEDGE) {
    result = applyAcknowledgeAction_(stateRow, actorEmail, cfg, maybeExtractMessageIdFromEvent_(chatEvent));
  } else if (actionId === ES_CONFIG.ACTION_IDS.MARK_FP) {
    result = applyMarkFpAction_(stateRow, actorEmail, cfg, maybeExtractMessageIdFromEvent_(chatEvent));
  } else if (actionId === ES_CONFIG.ACTION_IDS.UNDO) {
    result = applyUndoAction_(stateRow, actorEmail, cfg, maybeExtractMessageIdFromEvent_(chatEvent));
  } else {
    result = {accepted: false, reason_code: 'unknown_action', message: 'Unknown action requested.'};
  }

  return actionResponse_(result.message);
}

function inferActionId_(chatEvent) {
  if (chatEvent.common && chatEvent.common.invokedFunction) {
    return chatEvent.common.invokedFunction;
  }

  if (chatEvent.commonEventObject && chatEvent.commonEventObject.invokedFunction) {
    return chatEvent.commonEventObject.invokedFunction;
  }

  if (chatEvent.action && chatEvent.action.actionMethodName) {
    return chatEvent.action.actionMethodName;
  }

  return '';
}

function extractActionParams_(chatEvent) {
  var out = {};
  var params = [];

  if (chatEvent.common && chatEvent.common.parameters) {
    params = chatEvent.common.parameters;
  } else if (chatEvent.commonEventObject && chatEvent.commonEventObject.parameters) {
    params = chatEvent.commonEventObject.parameters;
  } else if (chatEvent.action && chatEvent.action.parameters) {
    params = chatEvent.action.parameters;
  }

  for (var i = 0; i < params.length; i += 1) {
    var key = params[i].key || params[i].name || '';
    if (key) {
      out[key] = params[i].value;
    }
  }

  return out;
}

function applyAcknowledgeAction_(stateRow, actorEmail, cfg, messageName) {
  var previousStatus = stateRow.incident_status || ES_CONFIG.INCIDENT_STATUS.OPEN;
  var newStatus = ES_CONFIG.INCIDENT_STATUS.ACK_OPEN;
  var undoExpiry = computeUndoExpiry_(cfg.undo_ttl_min);

  upsertThreadState_({
    mailbox_id: stateRow.mailbox_id,
    thread_id: stateRow.thread_id,
    subject: stateRow.subject,
    last_sender: stateRow.last_sender,
    last_state: stateRow.last_state,
    incident_status: newStatus,
    last_alerted_at: stateRow.last_alerted_at,
    last_event_id: stateRow.last_event_id,
    last_dedup_key: stateRow.last_dedup_key,
    suppressed_fp: false,
    undo_expires_at: undoExpiry,
    chat_message_name: stateRow.chat_message_name,
    last_action: ES_CONFIG.ACTION_IDS.ACKNOWLEDGE,
    last_action_by: actorEmail,
    last_action_at: nowIso_(),
    incident_id: stateRow.incident_id,
    manager_email: stateRow.manager_email || 'unassigned@local',
    manager_name: stateRow.manager_name || 'Unassigned',
    recipient_confidence: stateRow.recipient_confidence || 'none'
  });

  logActionAudit_({
    incident_id: stateRow.incident_id,
    mailbox_id: stateRow.mailbox_id,
    thread_id: stateRow.thread_id,
    action_id: ES_CONFIG.ACTION_IDS.ACKNOWLEDGE,
    actor_email: actorEmail,
    previous_state: previousStatus,
    new_state: newStatus,
    accepted: true,
    reason_code: 'ok',
    message_name: messageName,
    undo_expiry: undoExpiry,
    notes: 'Concern acknowledged as valid and kept open.'
  });

  return {
    accepted: true,
    reason_code: 'ok',
    message: 'Acknowledged. Incident remains open for visibility. Undo available for ' + cfg.undo_ttl_min + ' minutes.'
  };
}

function applyMarkFpAction_(stateRow, actorEmail, cfg, messageName) {
  var previousStatus = stateRow.incident_status || ES_CONFIG.INCIDENT_STATUS.OPEN;
  var newStatus = ES_CONFIG.INCIDENT_STATUS.FP_MARKED;
  var undoExpiry = computeUndoExpiry_(cfg.undo_ttl_min);

  upsertThreadState_({
    mailbox_id: stateRow.mailbox_id,
    thread_id: stateRow.thread_id,
    subject: stateRow.subject,
    last_sender: stateRow.last_sender,
    last_state: stateRow.last_state,
    incident_status: newStatus,
    last_alerted_at: stateRow.last_alerted_at,
    last_event_id: stateRow.last_event_id,
    last_dedup_key: stateRow.last_dedup_key,
    suppressed_fp: true,
    undo_expires_at: undoExpiry,
    chat_message_name: stateRow.chat_message_name,
    last_action: ES_CONFIG.ACTION_IDS.MARK_FP,
    last_action_by: actorEmail,
    last_action_at: nowIso_(),
    incident_id: stateRow.incident_id,
    manager_email: stateRow.manager_email || 'unassigned@local',
    manager_name: stateRow.manager_name || 'Unassigned',
    recipient_confidence: stateRow.recipient_confidence || 'none',
    matched_rules: stateRow.matched_rules || '',
    sender_domain: stateRow.sender_domain || ''
  });

  // FP Feedback Loop: increment FP counts for matched rules and trigger weight decay
  try {
    var matchedRulesCsv = stateRow.matched_rules || '';
    if (matchedRulesCsv) {
      var matchedRuleIds = matchedRulesCsv.split(',').map(function(r) { return r.trim(); }).filter(function(r) { return !!r; });
      if (matchedRuleIds.length) {
        incrementRuleFpCounts_(matchedRuleIds);
        applyFpWeightDecay_(cfg);
      }
    }
  } catch (fpErr) {
    console.error('[Chat] FP feedback loop error: ' + (fpErr.message || String(fpErr)));
  }

  logActionAudit_({
    incident_id: stateRow.incident_id,
    mailbox_id: stateRow.mailbox_id,
    thread_id: stateRow.thread_id,
    action_id: ES_CONFIG.ACTION_IDS.MARK_FP,
    actor_email: actorEmail,
    previous_state: previousStatus,
    new_state: newStatus,
    accepted: true,
    reason_code: 'ok',
    message_name: messageName,
    undo_expiry: undoExpiry,
    notes: 'Marked as false positive and suppression enabled for same thread+state.'
  });

  return {
    accepted: true,
    reason_code: 'ok',
    message: 'Marked as false positive. Same thread/state alerts are now suppressed. Undo available for ' + cfg.undo_ttl_min + ' minutes.'
  };
}

function applyUndoAction_(stateRow, actorEmail, cfg, messageName) {
  var latest = getLatestActionAuditForIncident_(stateRow.incident_id);
  var currentStatus = stateRow.incident_status || ES_CONFIG.INCIDENT_STATUS.OPEN;

  if (!latest || !latest.accepted || latest.action_id === ES_CONFIG.ACTION_IDS.UNDO) {
    logActionAudit_({
      incident_id: stateRow.incident_id,
      mailbox_id: stateRow.mailbox_id,
      thread_id: stateRow.thread_id,
      action_id: ES_CONFIG.ACTION_IDS.UNDO,
      actor_email: actorEmail,
      previous_state: currentStatus,
      new_state: currentStatus,
      accepted: false,
      reason_code: 'nothing_to_undo',
      message_name: messageName,
      undo_expiry: '',
      notes: 'No previous action available for undo.'
    });
    return {accepted: false, reason_code: 'nothing_to_undo', message: 'No recent action is available to undo.'};
  }

  if (!latest.undo_expiry || new Date(latest.undo_expiry).getTime() < new Date().getTime()) {
    logActionAudit_({
      incident_id: stateRow.incident_id,
      mailbox_id: stateRow.mailbox_id,
      thread_id: stateRow.thread_id,
      action_id: ES_CONFIG.ACTION_IDS.UNDO,
      actor_email: actorEmail,
      previous_state: currentStatus,
      new_state: currentStatus,
      accepted: false,
      reason_code: 'undo_expired',
      message_name: messageName,
      undo_expiry: latest.undo_expiry || '',
      notes: 'Undo window expired.'
    });
    return {accepted: false, reason_code: 'undo_expired', message: 'Undo window expired.'};
  }

  var restoredStatus = latest.previous_state || ES_CONFIG.INCIDENT_STATUS.OPEN;
  var restoreSuppression = restoredStatus === ES_CONFIG.INCIDENT_STATUS.FP_MARKED;

  upsertThreadState_({
    mailbox_id: stateRow.mailbox_id,
    thread_id: stateRow.thread_id,
    subject: stateRow.subject,
    last_sender: stateRow.last_sender,
    last_state: stateRow.last_state,
    incident_status: restoredStatus,
    last_alerted_at: stateRow.last_alerted_at,
    last_event_id: stateRow.last_event_id,
    last_dedup_key: stateRow.last_dedup_key,
    suppressed_fp: restoreSuppression,
    undo_expires_at: '',
    chat_message_name: stateRow.chat_message_name,
    last_action: ES_CONFIG.ACTION_IDS.UNDO,
    last_action_by: actorEmail,
    last_action_at: nowIso_(),
    incident_id: stateRow.incident_id,
    manager_email: stateRow.manager_email || 'unassigned@local',
    manager_name: stateRow.manager_name || 'Unassigned',
    recipient_confidence: stateRow.recipient_confidence || 'none'
  });

  logActionAudit_({
    incident_id: stateRow.incident_id,
    mailbox_id: stateRow.mailbox_id,
    thread_id: stateRow.thread_id,
    action_id: ES_CONFIG.ACTION_IDS.UNDO,
    actor_email: actorEmail,
    previous_state: currentStatus,
    new_state: restoredStatus,
    accepted: true,
    reason_code: 'ok',
    message_name: messageName,
    undo_expiry: '',
    notes: 'Reverted previous action: ' + latest.action_id
  });

  return {
    accepted: true,
    reason_code: 'ok',
    message: 'Undo applied. Incident state restored to ' + restoredStatus + '.'
  };
}

function computeUndoExpiry_(minutes) {
  var dt = new Date();
  dt.setMinutes(dt.getMinutes() + Number(minutes || 10));
  return dt.toISOString();
}

function getChatActorEmail_(chatEvent) {
  var email = '';
  if (chatEvent && chatEvent.user && chatEvent.user.email) {
    email = chatEvent.user.email;
  } else if (chatEvent && chatEvent.userEmail) {
    email = chatEvent.userEmail;
  }
  return normalizeEmail_(email || '');
}

function normalizeAppsScriptChatEvent_(chatEvent, forcedType, forcedActionId) {
  var evt = cloneObject_(chatEvent || {});

  if (forcedType && !evt.type) {
    evt.type = forcedType;
  }

  evt.common = evt.common || {};

  if (!evt.common.invokedFunction && evt.commonEventObject && evt.commonEventObject.invokedFunction) {
    evt.common.invokedFunction = evt.commonEventObject.invokedFunction;
  }

  if (forcedActionId) {
    evt.common.invokedFunction = forcedActionId;
  }

  if ((!evt.common.parameters || !evt.common.parameters.length) && evt.commonEventObject && evt.commonEventObject.parameters) {
    evt.common.parameters = evt.commonEventObject.parameters;
  }

  return evt;
}

function onAddedToSpace(e) {
  return handleChatEvent_(normalizeAppsScriptChatEvent_(e, 'ADDED_TO_SPACE'));
}

function onMessage(e) {
  return handleChatEvent_(normalizeAppsScriptChatEvent_(e, 'MESSAGE'));
}

function onRemovedFromSpace(e) {
  return jsonResponse_({text: 'Escalation Sentinel disconnected.'});
}

function onAppCommand(e) {
  return handleChatEvent_(normalizeAppsScriptChatEvent_(e, 'MESSAGE'));
}

function onCardClick(e) {
  return handleChatEvent_(normalizeAppsScriptChatEvent_(e, 'CARD_CLICKED'));
}

function ack(e) {
  return handleChatAction_(normalizeAppsScriptChatEvent_(e, 'CARD_CLICKED', ES_CONFIG.ACTION_IDS.ACKNOWLEDGE));
}

function mark_fp(e) {
  return handleChatAction_(normalizeAppsScriptChatEvent_(e, 'CARD_CLICKED', ES_CONFIG.ACTION_IDS.MARK_FP));
}

function undo(e) {
  return handleChatAction_(normalizeAppsScriptChatEvent_(e, 'CARD_CLICKED', ES_CONFIG.ACTION_IDS.UNDO));
}

// ── Chat Card Delivery Diagnostics ──────────────────────────────────

function debugChatCardDelivery() {
  var cfg = getRuntimeConfig_();
  var report = {
    at: nowIso_(),
    version: ES_CONFIG.VERSION,
    chat_space_name: cfg.chat_space_name || '(empty)',
    chat_webhook_url: cfg.chat_webhook_url ? '(set)' : '(empty)',
    steps: [],
    service_account_key_present: false,
    service_account_key_valid: false,
    service_account_email: '',
    token_exchange_ok: false,
    token_exchange_error: '',
    card_post_ok: false,
    card_post_error: '',
    card_post_response_code: 0,
    card_post_response_body: '',
    verdict: ''
  };

  // Step 1: Check SERVICE_ACCOUNT_KEY presence
  var saKeyJson = PropertiesService.getScriptProperties().getProperty('SERVICE_ACCOUNT_KEY') || '';
  report.service_account_key_present = !!saKeyJson;
  report.steps.push({step: 1, name: 'SERVICE_ACCOUNT_KEY presence', ok: !!saKeyJson});

  if (!saKeyJson) {
    report.verdict = 'FAIL: SERVICE_ACCOUNT_KEY not set in Script Properties. Cards require service account auth. User token auth only supports text-only messages.';
    console.log(JSON.stringify(report, null, 2));
    return report;
  }

  // Step 2: Validate JSON structure
  var keyData = safeJsonParse_(saKeyJson, null);
  if (!keyData) {
    report.steps.push({step: 2, name: 'JSON parse', ok: false, detail: 'SERVICE_ACCOUNT_KEY is not valid JSON'});
    report.verdict = 'FAIL: SERVICE_ACCOUNT_KEY is not valid JSON. Ensure it is the full JSON key file content (not just the private key).';
    console.log(JSON.stringify(report, null, 2));
    return report;
  }

  var hasClientEmail = !!keyData.client_email;
  var hasPrivateKey = !!keyData.private_key;
  report.service_account_key_valid = hasClientEmail && hasPrivateKey;
  report.service_account_email = keyData.client_email || '(missing)';
  report.steps.push({step: 2, name: 'JSON structure', ok: hasClientEmail && hasPrivateKey, detail: 'client_email=' + hasClientEmail + ', private_key=' + hasPrivateKey});

  if (!hasClientEmail || !hasPrivateKey) {
    report.verdict = 'FAIL: SERVICE_ACCOUNT_KEY JSON is missing ' + (!hasClientEmail ? 'client_email' : 'private_key') + '. Use the full JSON key file from Google Cloud Console.';
    console.log(JSON.stringify(report, null, 2));
    return report;
  }

  // Step 3: Check private_key format
  var pkNeedsNormalization = keyData.private_key.indexOf('\\n') >= 0 && keyData.private_key.indexOf('\n') < 0;
  var pkHasHeaders = keyData.private_key.indexOf('-----BEGIN') >= 0;
  report.steps.push({step: 3, name: 'Private key format', ok: pkHasHeaders, detail: 'has_PEM_headers=' + pkHasHeaders + ', needs_newline_fix=' + pkNeedsNormalization});

  if (!pkHasHeaders) {
    report.verdict = 'FAIL: private_key does not contain PEM headers (-----BEGIN PRIVATE KEY-----). The key may be truncated or corrupt.';
    console.log(JSON.stringify(report, null, 2));
    return report;
  }

  // Step 4: Token exchange
  try {
    CacheService.getScriptCache().remove('sa_chat_token_v1');
    var token = getServiceAccountToken_(saKeyJson);
    report.token_exchange_ok = true;
    report.steps.push({step: 4, name: 'JWT token exchange', ok: true, detail: 'Token acquired (length=' + token.length + ')'});
  } catch (err) {
    report.token_exchange_error = err.message || String(err);
    report.steps.push({step: 4, name: 'JWT token exchange', ok: false, detail: report.token_exchange_error});
    report.verdict = 'FAIL: Token exchange failed. Check that: (1) Chat API is enabled in GCP, (2) Service account exists and key is not expired, (3) private_key is not corrupted. Error: ' + report.token_exchange_error;
    console.log(JSON.stringify(report, null, 2));
    return report;
  }

  // Step 5: Check chat_space_name
  if (!cfg.chat_space_name) {
    report.steps.push({step: 5, name: 'chat_space_name', ok: false, detail: 'Not configured'});
    report.verdict = 'FAIL: chat_space_name not set in config sheet. Cannot post cards without a target space.';
    console.log(JSON.stringify(report, null, 2));
    return report;
  }
  report.steps.push({step: 5, name: 'chat_space_name', ok: true, detail: cfg.chat_space_name});

  // Step 6: Post a test card
  var testCard = {
    text: '[DEBUG] Escalation Sentinel card delivery test — ' + nowIso_(),
    cardsV2: [{
      cardId: 'debug_test_' + new Date().getTime(),
      card: {
        header: {
          title: '✅ Card Delivery Test',
          subtitle: 'If you see this as a rich card with a header and styled content, service account card delivery is working correctly.'
        },
        sections: [{
          widgets: [
            {decoratedText: {topLabel: 'Service Account', text: keyData.client_email}},
            {decoratedText: {topLabel: 'Script Version', text: ES_CONFIG.VERSION}},
            {decoratedText: {topLabel: 'Tested At', text: nowIso_()}},
            {textParagraph: {text: '<b>Next steps:</b> Run <code>runLocalSmokeTest()</code> to verify full incident cards with interactive buttons.'}}
          ]
        }]
      }
    }]
  };

  var normalizedSpace = normalizeChatSpaceName_(cfg.chat_space_name);
  var url = 'https://chat.googleapis.com/v1/' + normalizedSpace + '/messages';

  try {
    var token2 = getServiceAccountToken_(saKeyJson);
    var resp = UrlFetchApp.fetch(url, {
      method: 'post',
      contentType: 'application/json',
      headers: {Authorization: 'Bearer ' + token2},
      muteHttpExceptions: true,
      payload: JSON.stringify(testCard)
    });
    report.card_post_response_code = resp.getResponseCode();
    report.card_post_response_body = (resp.getContentText() || '').slice(0, 2000);
    report.card_post_ok = resp.getResponseCode() >= 200 && resp.getResponseCode() < 300;

    if (report.card_post_ok) {
      report.steps.push({step: 6, name: 'Post test card', ok: true, detail: 'HTTP ' + report.card_post_response_code});
      report.verdict = 'SUCCESS: Card delivery is working. Check your Chat space for the test card. If you previously saw text-only alerts, they should now render as rich cards.';
    } else {
      report.steps.push({step: 6, name: 'Post test card', ok: false, detail: 'HTTP ' + report.card_post_response_code + ': ' + report.card_post_response_body.slice(0, 300)});

      if (report.card_post_response_code === 403) {
        report.verdict = 'FAIL (403 Forbidden): The Chat app (service account) has not been added to the space "' + cfg.chat_space_name + '". Add the app to the space first: open the space → click the space name → Apps & integrations → Add apps → find your bot.';
      } else if (report.card_post_response_code === 404) {
        report.verdict = 'FAIL (404 Not Found): The space "' + cfg.chat_space_name + '" was not found. Verify the chat_space_name config value (format: spaces/AAAA1234).';
      } else if (report.card_post_response_code === 401) {
        report.verdict = 'FAIL (401 Unauthorized): The access token was rejected. The service account may not have the chat.bot scope enabled, or Chat API is not enabled in GCP.';
      } else {
        report.verdict = 'FAIL: Card post returned HTTP ' + report.card_post_response_code + '. Response: ' + report.card_post_response_body.slice(0, 500);
      }
    }
  } catch (err) {
    report.card_post_error = err.message || String(err);
    report.steps.push({step: 6, name: 'Post test card', ok: false, detail: report.card_post_error});
    report.verdict = 'FAIL: Card post threw an exception: ' + report.card_post_error;
  }

  console.log(JSON.stringify(report, null, 2));
  return report;
}
